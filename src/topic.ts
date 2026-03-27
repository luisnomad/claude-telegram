import type { Context } from "grammy";
import type { ClaudeEffort, ClaudeModel } from "./types";

type CreatedTopic = {
  message_thread_id: number;
  name: string;
};

export const GENERAL_THREAD_ID = 1;

export function getThreadId(ctx: Context): number {
  const callbackMessage = ctx.callbackQuery?.message;
  const callbackThreadId =
    callbackMessage && "message_thread_id" in callbackMessage ? callbackMessage.message_thread_id : undefined;
  const threadId =
    ctx.message?.message_thread_id ??
    ctx.editedMessage?.message_thread_id ??
    callbackThreadId;
  return threadId ?? GENERAL_THREAD_ID;
}

export function isForumSupergroup(ctx: Context): boolean {
  return ctx.chat?.type === "supergroup" && Boolean((ctx.chat as { is_forum?: boolean }).is_forum);
}

export function isGeneralTopic(threadId: number): boolean {
  return threadId === GENERAL_THREAD_ID;
}

export function deriveTopicTitle(seedText: string): string {
  const cleaned = seedText
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\/\w+\s*/, "");

  if (!cleaned) {
    return "New project";
  }

  const compact = cleaned.length > 60 ? `${cleaned.slice(0, 57).trimEnd()}...` : cleaned;
  return compact;
}

export function applyWarningPrefix(title: string, warning: boolean): string {
  const base = title.replace(/^⚠️\s*/, "");
  return warning ? `⚠️ ${base}` : base;
}

export function formatTopicRuntimeBadge(model: ClaudeModel, effort: ClaudeEffort): string {
  if (model === "haiku") {
    return "[H]";
  }

  if (model === "sonnet") {
    return "[S]";
  }

  if (model === "sonnet[1m]") {
    const effortBadge = {
      low: "L",
      medium: "M",
      high: "H",
      max: "H"
    }[effort];

    return `[S1M:${effortBadge}]`;
  }

  if (model === "opus[1m]") {
    const effortBadge = {
      low: "L",
      medium: "M",
      high: "H",
      max: "X"
    }[effort];

    return `[O1M:${effortBadge}]`;
  }

  const effortBadge = {
    low: "L",
    medium: "M",
    high: "H",
    max: "X"
  }[effort];

  return `[O:${effortBadge}]`;
}

export function formatTopicDisplayTitle(
  title: string,
  model: ClaudeModel,
  effort: ClaudeEffort,
  warning: boolean
): string {
  const cleanTitle = title.replace(/^⚠️\s*/, "").replace(/^\[[^\]]+\]\s*/, "");
  const withBadge = `${formatTopicRuntimeBadge(model, effort)} ${cleanTitle}`.trim();
  return applyWarningPrefix(withBadge, warning);
}

export async function ensureForumEnabled(ctx: Context): Promise<boolean> {
  if (ctx.chat?.type !== "supergroup") {
    return false;
  }

  return Boolean((ctx.chat as { is_forum?: boolean }).is_forum);
}

export async function createProjectTopic(ctx: Context, name: string): Promise<CreatedTopic> {
  if (!ctx.chat) {
    throw new Error("missing chat");
  }

  return ctx.api.createForumTopic(ctx.chat.id, name);
}
