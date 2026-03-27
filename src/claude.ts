import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { config } from "./config";
import { runShellCommand, runStreamingCommand } from "./process";
import type { ClaudeEffort, ClaudeModel, PermissionDenial, SessionBinding } from "./types";

export const SUPPORTED_MODELS: ClaudeModel[] = ["haiku", "sonnet", "sonnet[1m]", "opus", "opus[1m]"];
export const SUPPORTED_EFFORTS: ClaudeEffort[] = ["low", "medium", "high", "max"];

export type ClaudeTurnOptions = {
  sessionId?: string;
  model: ClaudeModel;
  effort: ClaudeEffort;
  workdir: string;
  allowedTools?: string[];
};

export type ClaudeRunResult = {
  sessionId: string;
  text: string;
  totalCostUsd: number | null;
  outputTokens: number | null;
  permissionDenials: PermissionDenial[];
};

type StreamResultEnvelope = {
  type: "result";
  result: string;
  session_id: string;
  total_cost_usd?: number;
  usage?: {
    output_tokens?: number;
  };
  permission_denials?: Array<{
    tool_name?: string;
    tool_use_id?: string;
    tool_input?: unknown;
  }>;
};

type StreamSystemEnvelope = {
  type: "system";
  subtype: "init";
  session_id: string;
};

type JsonResultEnvelope = {
  type: "result";
  result: string;
};

export function newSessionId(): string {
  return randomUUID();
}

function buildArgs(prompt: string, options: ClaudeTurnOptions): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-chrome"
  ];

  if (config.claudeDangerouslySkipPermissions) {
    args.push("--dangerously-skip-permissions");
  } else {
    args.push("--permission-mode", "default");
  }

  args.push("--model", options.model);

  if ((options.allowedTools?.length ?? 0) > 0) {
    args.push("--allowedTools", options.allowedTools!.join(","));
  }

  if (modelSupportsEffort(options.model)) {
    args.push("--effort", normalizeEffortForModel(options.model, options.effort));
  }

  if (options.sessionId) {
    args.push("--resume", options.sessionId);
  } else {
    args.push("--session-id", newSessionId());
  }

  args.push(prompt);

  return args;
}

export async function runClaudeTurn(prompt: string, options: ClaudeTurnOptions): Promise<ClaudeRunResult> {
  let sessionId = options.sessionId ?? "";
  let payload: StreamResultEnvelope | null = null;
  const stderrLines: string[] = [];

  const { stdout, stderr, exitCode } = await runStreamingCommand(
    [config.claudeBin, ...buildArgs(prompt, options)],
    options.workdir,
    {
      onStdoutLine: line => {
        if (!line.trim()) {
          return;
        }

        try {
          const event = JSON.parse(line) as StreamResultEnvelope | StreamSystemEnvelope;
          if (event.type === "system" && event.subtype === "init") {
            sessionId = event.session_id;
            return;
          }

          if (event.type === "result") {
            payload = event;
          }
        } catch {
          // Ignore non-JSON noise.
        }
      },
      onStderrLine: line => {
        if (line.trim()) {
          stderrLines.push(line);
        }
      }
    }
  );

  if (!payload) {
    throw new Error(stderrLines.join("\n") || stderr || stdout || `Claude exited with code ${exitCode}`);
  }

  const finalPayload = payload as StreamResultEnvelope;
  const permissionDenials = new Map<string, PermissionDenial>();

  for (const item of finalPayload.permission_denials ?? []) {
    if (!item.tool_name || !item.tool_use_id) {
      continue;
    }

    const fingerprint = `${item.tool_name}:${JSON.stringify(item.tool_input ?? null)}`;
    if (!permissionDenials.has(fingerprint)) {
      permissionDenials.set(fingerprint, {
        toolName: item.tool_name,
        toolUseId: item.tool_use_id,
        toolInput: item.tool_input ?? null
      });
    }
  }

  return {
    sessionId: finalPayload.session_id || sessionId,
    text: finalPayload.result,
    totalCostUsd: finalPayload.total_cost_usd ?? null,
    outputTokens: finalPayload.usage?.output_tokens ?? null,
    permissionDenials: [...permissionDenials.values()]
  };
}

export function buildSeedPrompt(seedText: string): string {
  return [
    "You are continuing work from a Telegram project topic.",
    "Treat this as the start of a dedicated session for the project described below.",
    "",
    ...telegramReplyGuidance(),
    "",
    "User seed prompt:",
    seedText.trim()
  ].join("\n");
}

export function buildTelegramTurnPrompt(prompt: string): string {
  return [
    ...telegramReplyGuidance(),
    "",
    "User message:",
    prompt.trim()
  ].join("\n");
}

export function buildHandoffPrompt(binding: SessionBinding): string {
  return [
    "Create a concise project handoff in markdown.",
    "The handoff must include these sections with short bullet lists:",
    "1. Project",
    "2. Current State",
    "3. Decisions",
    "4. Open Tasks",
    "5. Risks",
    "6. Next Best Prompt",
    "",
    `Topic title: ${binding.title}`,
    `Session ID: ${binding.sessionId}`,
    `Model: ${binding.model}`,
    `Effort: ${binding.effort}`,
    `Workdir: ${binding.workdir}`
  ].join("\n");
}

function telegramReplyGuidance(): string[] {
  return [
    "You are replying through a Telegram bot, often to a user on a phone.",
    "Prefer concise, scannable answers with short sections or bullets when helpful.",
    "Avoid wide tables and very large fixed-width blocks unless the user explicitly asks for them.",
    "If content would be wide or dense, rewrite it into narrow mobile-friendly prose or lists instead."
  ];
}

export function buildTopicTitlePrompt(params: {
  currentTitle: string;
  latestUserPrompt: string;
  latestAssistantReply: string;
  workdir: string;
}): string {
  return [
    "Produce an extremely concise Telegram topic title.",
    "Return only the title text. No quotes, no markdown, no explanation.",
    "Use 2 to 4 words when possible.",
    "If this is clearly about a specific project folder, prefer the folder name.",
    "Examples: Calendar planning, Email checking, locationbot, Trip ideas",
    "",
    `Current title: ${params.currentTitle}`,
    `Workdir: ${params.workdir}`,
    "",
    "Latest user message:",
    params.latestUserPrompt.trim(),
    "",
    "Latest assistant reply excerpt:",
    params.latestAssistantReply.trim().slice(0, 500)
  ].join("\n");
}

export async function suggestTopicTitle(params: {
  currentTitle: string;
  latestUserPrompt: string;
  latestAssistantReply: string;
  workdir: string;
}): Promise<string> {
  const args = [
    config.claudeBin,
    "-p",
    "--output-format",
    "json",
    "--no-chrome",
    "--no-session-persistence",
    "--tools",
    "",
    "--model",
    "haiku",
    buildTopicTitlePrompt(params)
  ];

  const { stdout } = await runShellCommand(args, params.workdir);
  const payload = JSON.parse(stdout) as JsonResultEnvelope;
  return payload.result.trim();
}

export function modelSupportsEffort(model: ClaudeModel): boolean {
  return model !== "haiku";
}

export function normalizeEffortForModel(model: ClaudeModel, effort: ClaudeEffort): ClaudeEffort {
  if (model === "haiku") {
    return "medium";
  }

  if ((model === "sonnet" || model === "sonnet[1m]") && effort === "max") {
    return "high";
  }

  return effort;
}

export function modelUsesPaidExtendedContext(model: ClaudeModel): boolean {
  return model === "sonnet[1m]";
}

export async function writeHandoffFile(
  chatId: string,
  threadId: number,
  sessionId: string,
  markdown: string
): Promise<string> {
  const fileName = `${chatId}-${threadId}-${sessionId}.md`;
  const filePath = join(config.dataDir, "handoffs", fileName);
  await writeFile(filePath, markdown, "utf8");
  return filePath;
}

export function shouldWarnAboutContext(result: ClaudeRunResult): boolean {
  return calculateContextPressure({
    turnCount: 1,
    cumulativeOutputTokens: result.outputTokens ?? 0,
    cumulativeCostUsd: result.totalCostUsd ?? 0,
    lastTurnOutputTokens: result.outputTokens ?? 0,
    lastTurnCostUsd: result.totalCostUsd ?? 0
  }).warning;
}

export function calculateContextPressure(params: {
  turnCount: number;
  cumulativeOutputTokens: number;
  cumulativeCostUsd: number;
  lastTurnOutputTokens: number;
  lastTurnCostUsd: number;
}): { warning: boolean; score: number } {
  let score = 0;

  if (params.turnCount >= 20) score += 1;
  if (params.turnCount >= 35) score += 1;
  if (params.turnCount >= 50) score += 1;

  if (params.cumulativeOutputTokens >= 16000) score += 1;
  if (params.cumulativeOutputTokens >= 32000) score += 1;
  if (params.cumulativeOutputTokens >= 64000) score += 1;

  if (params.cumulativeCostUsd >= 0.75) score += 1;
  if (params.cumulativeCostUsd >= 1.5) score += 1;
  if (params.cumulativeCostUsd >= 3) score += 1;

  if (params.lastTurnOutputTokens >= 8000) score += 1;
  if (params.lastTurnCostUsd >= 0.5) score += 1;

  return {
    warning: score >= 3,
    score
  };
}
