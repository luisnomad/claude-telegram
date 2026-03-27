import { basename } from "node:path";
import { InlineKeyboard } from "grammy";
import { SUPPORTED_EFFORTS, SUPPORTED_MODELS } from "../claude";
import { config } from "../config";
import type { ChatKind, SessionBinding } from "../types";
import type { ActiveTopicProject, ProjectMatch } from "./state";
import { escapeHtml, htmlBold, htmlCode } from "./telegram";

export const PROJECT_PAGE_SIZE = 10;

export function chatKindFromType(chatType: string | undefined): ChatKind {
  return chatType === "private" ? "dm" : "group";
}

export function runtimeScopeLabel(chatKind: ChatKind): string {
  return chatKind === "dm" ? "session" : "topic";
}

export function runtimeContainerLabel(chatKind: ChatKind): string {
  return chatKind === "dm" ? "DM" : "topic";
}

export function currentRuntimeLabel(chatKind: ChatKind): string {
  return chatKind === "dm" ? "Current session" : "Current topic";
}

export function boundRuntimeLabel(chatKind: ChatKind): string {
  return chatKind === "dm" ? "this DM session" : "this topic";
}

export function groupOnlyCommandMessage(command: string): string {
  if (command === "/new") {
    return "Use /new inside an allowed forum supergroup. In DMs, just send a message to start a single direct session.";
  }

  if (command === "/projects") {
    return "Use /projects inside an allowed forum supergroup. In DMs, use /project find, /project use, or /project new to manage the single direct session.";
  }

  return `Use ${command} inside an allowed forum supergroup.`;
}

export function commandArgs(text: string | undefined, command: string): string {
  if (!text) {
    return "";
  }

  return text.replace(new RegExp(`^/${command}(?:@\\w+)?\\s*`), "").trim();
}

export function bindingSummary(binding: SessionBinding | null, chatKind: ChatKind): string {
  if (!binding) {
    return [
      `No active Claude session is bound to ${boundRuntimeLabel(chatKind)}.`,
      `Default model: ${config.defaultClaudeModel}`,
      `Default effort: ${config.defaultClaudeEffort}`,
      `Default root: ${config.defaultClaudeWorkdir}`
    ].join("\n");
  }

  return [
    `Title: ${binding.title}`,
    `Session: ${binding.sessionId}`,
    `Model: ${binding.model}`,
    `Effort: ${binding.effort}`,
    `Workdir: ${binding.workdir}`,
    `Turns: ${binding.turnCount}`,
    `Output tokens: ${binding.cumulativeOutputTokens}`,
    `Cost: $${binding.cumulativeCostUsd.toFixed(2)}`,
    `Warning: ${binding.warning ? "yes" : "no"}`,
    `Updated: ${binding.updatedAt}`
  ].join("\n");
}

export function bindingSummaryWithAccount(binding: SessionBinding | null, subscriptionType: string, chatKind: ChatKind): string {
  return [
    bindingSummary(binding, chatKind),
    `Subscription: ${subscriptionType}`
  ].join("\n");
}

export function formatRelativeTimestamp(modifiedAtMs: number): string {
  const diffHours = Math.max(0, Math.round((Date.now() - modifiedAtMs) / (1000 * 60 * 60)));
  if (diffHours < 24) {
    return `${diffHours}h`;
  }

  const diffDays = Math.round(diffHours / 24);
  if (diffDays < 30) {
    return `${diffDays}d`;
  }

  const diffMonths = Math.round(diffDays / 30);
  return `${diffMonths}mo`;
}

export function displayProjectName(path: string): string {
  return basename(path) || path;
}

export function hasExplicitProjectWorkdir(workdir: string): boolean {
  return workdir !== config.defaultClaudeWorkdir;
}

export function projectTitleFromWorkdir(workdir: string): string | null {
  if (!hasExplicitProjectWorkdir(workdir)) {
    return null;
  }

  const label = displayProjectName(workdir).trim();
  return label || null;
}

export function isWeakTopicTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase();
  if (!normalized) {
    return true;
  }

  if (normalized.length > 32) {
    return true;
  }

  const weakPhrases = [
    "hi",
    "hey",
    "hello",
    "new project",
    "direct session",
    "i'd like to chat with you",
    "id like to chat with you",
    "let's discuss this",
    "lets discuss this",
    "i have an idea",
    "let's talk",
    "lets talk"
  ];

  if (weakPhrases.includes(normalized)) {
    return true;
  }

  const wordCount = normalized.split(/\s+/).length;
  return wordCount > 5;
}

export function normalizeTopicTitle(title: string): string {
  return title
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 48)
    .trim();
}

export function shortToolName(toolName: string): string {
  return toolName.split("__").pop() ?? toolName;
}

export function displayToolName(toolName: string): string {
  return shortToolName(toolName)
    .replace(/^gmail_/, "")
    .replace(/^gcal_/, "")
    .replace(/_/g, " ")
    .trim();
}

export function formatJsonSnippet(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function buildLauncherKeyboard(token: string): InlineKeyboard {
  return new InlineKeyboard()
    .text("New Project", `launch:new:${token}`)
    .text("Use Existing", `launch:existing:${token}`)
    .row()
    .text("Cancel", `launch:cancel:${token}`);
}

export function buildPermissionKeyboard(token: string, expanded = false): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (!expanded) {
    keyboard.text("Details", `perm:more:${token}`).row();
  }
  keyboard.text("✅ Once", `perm:allow-once:${token}`);
  keyboard.text("✅ Session", `perm:allow-session:${token}`).row();
  keyboard.text("✅ Topic", `perm:allow-topic:${token}`);
  keyboard.text("❌ Deny", `perm:deny:${token}`);
  return keyboard;
}

export function buildContextWarningKeyboard(token: string): InlineKeyboard {
  return new InlineKeyboard().text("Handoff + Reset", `topic:handoff-reset:${token}`);
}

export function buildPermissionMessageHtml(
  request: {
    title: string;
    sessionId: string;
    toolName: string;
    toolInput: unknown;
  },
  expanded = false,
  status?: string
): string {
  const lines = [
    "<b>Permission needed</b>",
    `Tool: ${htmlBold(displayToolName(request.toolName))}`,
    "Choose how long this approval should last."
  ];

  if (expanded) {
    lines.push("");
    lines.push("Input:");
    lines.push(`<pre><code>${escapeHtml(formatJsonSnippet(request.toolInput))}</code></pre>`);
  }

  if (status) {
    lines.push("");
    lines.push(status);
  }

  return lines.join("\n");
}

export function buildContextWarningHtml(binding: SessionBinding): string {
  return [
    "<b>Context is getting heavy</b>",
    `This topic has ${htmlBold(String(binding.turnCount))} turns and is starting to build up meaningful context pressure.`,
    `If you want a fresh slate, use ${htmlCode("/reset")} or tap the button below.`
  ].join("\n");
}

export function buildPermissionRetryPrompt(toolName: string): string {
  return [
    `The user approved ${toolName}.`,
    "Continue the interrupted task and retry the previous request now.",
    "Do not ask for the same permission again unless a different tool is required."
  ].join("\n");
}

export function buildProjectMatchesKeyboard(token: string, matches: ProjectMatch[], page: number): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const start = page * PROJECT_PAGE_SIZE;
  const slice = matches.slice(start, start + PROJECT_PAGE_SIZE);

  for (const [offset, match] of slice.entries()) {
    const index = start + offset;
    const label = displayProjectName(match.path);
    keyboard.text(`${label} · ${formatRelativeTimestamp(match.modifiedAtMs)}`, `launch:pick:${token}:${index}`).row();
  }

  const totalPages = Math.max(1, Math.ceil(matches.length / PROJECT_PAGE_SIZE));
  if (totalPages > 1) {
    if (page > 0) {
      keyboard.text("Previous", `launch:page:${token}:${page - 1}`);
    }
    if (page < totalPages - 1) {
      keyboard.text("Next", `launch:page:${token}:${page + 1}`);
    }
    keyboard.row();
  }

  keyboard.text("Create New Project", `launch:new:${token}`).row();
  keyboard.text("Cancel", `launch:cancel:${token}`);
  return keyboard;
}

export function buildProjectsBrowserKeyboard(token: string, matches: ProjectMatch[], page: number): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const start = page * PROJECT_PAGE_SIZE;
  const slice = matches.slice(start, start + PROJECT_PAGE_SIZE);

  for (const [offset, match] of slice.entries()) {
    const index = start + offset;
    const label = displayProjectName(match.path);
    keyboard.text(`${label} · ${formatRelativeTimestamp(match.modifiedAtMs)}`, `projects:pick:${token}:${index}`).row();
  }

  const totalPages = Math.max(1, Math.ceil(matches.length / PROJECT_PAGE_SIZE));
  if (totalPages > 1) {
    if (page > 0) {
      keyboard.text("Previous", `projects:page:${token}:${page - 1}`);
    }
    if (page < totalPages - 1) {
      keyboard.text("Next", `projects:page:${token}:${page + 1}`);
    }
    keyboard.row();
  }

  keyboard.text("Cancel", `projects:cancel:${token}`);
  return keyboard;
}

export function buildModelKeyboard(binding: SessionBinding): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const model of SUPPORTED_MODELS) {
    const selected = binding.model === model ? "• " : "";
    keyboard.text(`${selected}${model}`, `model:set:${model}`);
    if (model === "sonnet[1m]" || model === "opus[1m]" || model === "opus") {
      keyboard.row();
    }
  }
  return keyboard;
}

export function buildEffortKeyboard(binding: SessionBinding): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  for (const effort of SUPPORTED_EFFORTS) {
    const selected = binding.effort === effort ? "• " : "";
    keyboard.text(`${selected}${effort}`, `effort:set:${effort}`);
  }
  return keyboard;
}

export function buildProjectsBrowserText(
  state: {
    currentWorkdir: string | null;
    currentTitle: string | null;
    activeTopics: ActiveTopicProject[];
    matches: Array<{ path: string }>;
  },
  page: number
): string {
  const lines = [
    `Current topic project: ${state.currentWorkdir ? htmlBold(displayProjectName(state.currentWorkdir)) : "none"}`,
    `Current topic title: ${state.currentTitle ? escapeHtml(state.currentTitle) : "none"}`,
    ""
  ];

  if (state.activeTopics.length > 0) {
    lines.push("Active project topics in this group:");
    for (const topic of state.activeTopics.slice(0, 8)) {
      lines.push(`- ${escapeHtml(topic.title)} -> ${htmlBold(displayProjectName(topic.workdir))}`);
    }
    lines.push("");
  }

  const totalPages = Math.max(1, Math.ceil(state.matches.length / PROJECT_PAGE_SIZE));
  lines.push(`Available existing projects (${state.matches.length} total, page ${page + 1}/${totalPages}):`);
  lines.push("Choosing one will create a new topic for that project.");
  return lines.join("\n");
}

export function effortMessage(binding: SessionBinding | null, chatKind: ChatKind): string {
  return [
    `Available effort levels: ${SUPPORTED_EFFORTS.join(", ")}`,
    `Default effort: ${config.defaultClaudeEffort}`,
    "Effort is supported on Sonnet 4.6 and Opus 4.6. `max` is Opus-only.",
    binding ? `${currentRuntimeLabel(chatKind)} effort: ${binding.effort}` : `No active Claude session is bound to ${boundRuntimeLabel(chatKind)}.`
  ].join("\n");
}

export function projectMessage(binding: SessionBinding | null, chatKind: ChatKind): string {
  return [
    `Default root: ${config.defaultClaudeWorkdir}`,
    binding ? `${currentRuntimeLabel(chatKind)} workdir: ${binding.workdir}` : `No active Claude session is bound to ${boundRuntimeLabel(chatKind)}.`
  ].join("\n");
}

export function resultIntro(binding: SessionBinding, seedText: string): string {
  return [
    `Started session ${binding.sessionId}.`,
    `Model: ${binding.model}`,
    `Effort: ${binding.effort}`,
    `Workdir: ${binding.workdir}`,
    `Seeded from: ${seedText}`
  ].join("\n");
}

export function resultIntroHtml(binding: SessionBinding, seedText: string): string {
  return [
    `Started session ${htmlCode(binding.sessionId)}.`,
    `Project: ${htmlBold(displayProjectName(binding.workdir))}`,
    `Model: ${htmlCode(binding.model)}`,
    `Effort: ${htmlCode(binding.effort)}`,
    `Workdir: ${htmlCode(binding.workdir)}`,
    `Seeded from: ${escapeHtml(seedText)}`
  ].join("\n");
}
