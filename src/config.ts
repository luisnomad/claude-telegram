import "dotenv/config";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { ClaudeEffort, ClaudeModel } from "./types";

const modelSchema = z.enum(["haiku", "sonnet", "sonnet[1m]", "opus", "opus[1m]"]);
const effortSchema = z.enum(["low", "medium", "high", "max"]);

const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().min(1),
  ALLOWED_USER_IDS: z.string().min(1),
  ALLOWED_GROUP_IDS: z.string().optional().default(""),
  CLAUDE_BIN: z.string().min(1).default("claude"),
  CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS: z.string().optional().default("false"),
  CLAUDE_MODEL: modelSchema.optional().default("sonnet"),
  CLAUDE_EFFORT: effortSchema.optional().default("medium"),
  CLAUDE_WORKDIR: z.string().optional().default(""),
  POLICY_FILE: z.string().optional().default("./policy/model-policy.md"),
  DATA_DIR: z.string().optional().default("./data")
});

function parseCsvIds(raw: string): Set<string> {
  return new Set(
    raw
      .split(",")
      .map(value => value.trim())
      .filter(Boolean)
  );
}

function parseNumericIds(raw: string, label: string): Set<string> {
  const ids = [...parseCsvIds(raw)];
  for (const id of ids) {
    if (!/^-?\d+$/.test(id)) {
      throw new Error(`Invalid ${label} value "${id}". Expected comma-separated numeric Telegram IDs.`);
    }
  }

  return new Set(ids);
}

function expandHome(path: string): string {
  if (path.startsWith("~/")) {
    return resolve(process.env.HOME ?? "", path.slice(2));
  }

  return resolve(path);
}

function parseBoolean(value: string): boolean {
  return /^(1|true|yes|on)$/i.test(value.trim());
}

const env = envSchema.parse(process.env);

export const config = {
  telegramBotToken: env.TELEGRAM_BOT_TOKEN,
  allowedUserIds: parseNumericIds(env.ALLOWED_USER_IDS, "ALLOWED_USER_IDS"),
  allowedGroupIds: parseNumericIds(env.ALLOWED_GROUP_IDS, "ALLOWED_GROUP_IDS"),
  claudeBin: env.CLAUDE_BIN,
  claudeDangerouslySkipPermissions: parseBoolean(env.CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS),
  defaultClaudeModel: env.CLAUDE_MODEL as ClaudeModel,
  defaultClaudeEffort: env.CLAUDE_EFFORT as ClaudeEffort,
  defaultClaudeWorkdir: env.CLAUDE_WORKDIR ? expandHome(env.CLAUDE_WORKDIR) : process.cwd(),
  policyFile: expandHome(env.POLICY_FILE),
  dataDir: expandHome(env.DATA_DIR)
};

mkdirSync(config.dataDir, { recursive: true });
mkdirSync(resolve(config.dataDir, "handoffs"), { recursive: true });
