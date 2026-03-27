import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { config } from "./config";

const subscriptionRuleSchema = z.object({
  sonnet1mExtraUsage: z.boolean(),
  opus1mExtraUsage: z.boolean(),
  summary: z.string().min(1)
});

const policySchema = z.object({
  verifiedAt: z.string().min(1),
  sourceUrl: z.string().url(),
  notes: z.array(z.string()).default([]),
  subscriptionRules: z.object({
    max: subscriptionRuleSchema,
    pro: subscriptionRuleSchema,
    team: subscriptionRuleSchema,
    enterprise: subscriptionRuleSchema,
    unknown: subscriptionRuleSchema
  })
});

export type SubscriptionRule = z.infer<typeof subscriptionRuleSchema>;
export type PolicyFile = z.infer<typeof policySchema> & {
  loadedAt: string;
  filePath: string;
  fileMtimeMs: number;
};

let cachedPolicy: PolicyFile | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function extractFrontmatter(markdown: string): string {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) {
    throw new Error("Policy file is missing YAML-like frontmatter.");
  }

  return match[1]!;
}

function parseSimpleValue(raw: string): string | boolean {
  const trimmed = raw.trim();
  if (trimmed === "true") {
    return true;
  }
  if (trimmed === "false") {
    return false;
  }
  return trimmed.replace(/^"(.*)"$/, "$1");
}

function parseFrontmatter(frontmatter: string): Record<string, unknown> {
  const lines = frontmatter.split("\n");
  const root: Record<string, unknown> = {};
  const stack: Array<{ indent: number; value: Record<string, unknown> }> = [{ indent: -1, value: root }];

  for (const rawLine of lines) {
    if (!rawLine.trim()) {
      continue;
    }

    const indent = rawLine.match(/^ */)?.[0].length ?? 0;
    const line = rawLine.trim();

    while (stack.length > 1 && indent <= stack[stack.length - 1]!.indent) {
      stack.pop();
    }

    const current = stack[stack.length - 1]!.value;

    if (line.startsWith("- ")) {
      const key = "__list__";
      const list = (current[key] as unknown[] | undefined) ?? [];
      list.push(parseSimpleValue(line.slice(2)));
      current[key] = list;
      continue;
    }

    const separator = line.indexOf(":");
    if (separator === -1) {
      continue;
    }

    const key = line.slice(0, separator).trim();
    const rest = line.slice(separator + 1).trim();

    if (!rest) {
      const nested: Record<string, unknown> = {};
      current[key] = nested;
      stack.push({ indent, value: nested });
      continue;
    }

    current[key] = parseSimpleValue(rest);
  }

  return convertLists(root) as Record<string, unknown>;
}

function convertLists(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(convertLists);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;
  if (Object.keys(record).length === 1 && "__list__" in record) {
    return ((record.__list__ as unknown[]) ?? []).map(convertLists);
  }

  for (const [key, child] of Object.entries(record)) {
    record[key] = convertLists(child);
  }

  return record;
}

function matchRule(subscriptionType: string, policy: PolicyFile): SubscriptionRule {
  const normalized = subscriptionType.toLowerCase();

  if (normalized === "max") {
    return policy.subscriptionRules.max;
  }

  if (normalized === "pro") {
    return policy.subscriptionRules.pro;
  }

  if (normalized.includes("team")) {
    return policy.subscriptionRules.team;
  }

  if (normalized === "enterprise") {
    return policy.subscriptionRules.enterprise;
  }

  return policy.subscriptionRules.unknown;
}

export async function loadPolicyFile(forceRefresh = false): Promise<PolicyFile> {
  const fileStat = await stat(config.policyFile);
  if (cachedPolicy && !forceRefresh && cachedPolicy.fileMtimeMs === fileStat.mtimeMs) {
    return cachedPolicy;
  }

  const markdown = await readFile(config.policyFile, "utf8");
  const frontmatter = extractFrontmatter(markdown);
  const parsed = policySchema.parse(parseFrontmatter(frontmatter));

  cachedPolicy = {
    ...parsed,
    loadedAt: nowIso(),
    filePath: config.policyFile,
    fileMtimeMs: fileStat.mtimeMs
  };

  return cachedPolicy;
}

export async function getExtendedContextPolicy(subscriptionType: string): Promise<{
  sourceUrl: string;
  verifiedAt: string;
  summary: string;
  sonnet1mExtraUsage: boolean;
  opus1mExtraUsage: boolean;
  notes: string[];
  filePath: string;
}> {
  const policy = await loadPolicyFile();
  const rule = matchRule(subscriptionType, policy);
  return {
    sourceUrl: policy.sourceUrl,
    verifiedAt: policy.verifiedAt,
    summary: rule.summary,
    sonnet1mExtraUsage: rule.sonnet1mExtraUsage,
    opus1mExtraUsage: rule.opus1mExtraUsage,
    notes: policy.notes,
    filePath: policy.filePath
  };
}

export async function modelNeedsBillingConfirmation(subscriptionType: string, model: string): Promise<boolean> {
  const policy = await getExtendedContextPolicy(subscriptionType);
  return (model === "sonnet[1m]" && policy.sonnet1mExtraUsage) || (model === "opus[1m]" && policy.opus1mExtraUsage);
}
