export type ClaudeModel = "haiku" | "sonnet" | "sonnet[1m]" | "opus" | "opus[1m]";

export type ClaudeEffort = "low" | "medium" | "high" | "max";

export type ChatKind = "dm" | "group";

export type TopicKey = {
  chatId: string;
  threadId: number;
};

export type SessionBinding = {
  chatId: string;
  threadId: number;
  sessionId: string;
  title: string;
  model: ClaudeModel;
  effort: ClaudeEffort;
  workdir: string;
  warning: boolean;
  turnCount: number;
  cumulativeOutputTokens: number;
  cumulativeCostUsd: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PermissionDenial = {
  toolName: string;
  toolUseId: string;
  toolInput: unknown;
};

export type HandoffRecord = {
  id: number;
  chatId: string;
  threadId: number;
  sessionId: string;
  filePath: string;
  summary: string;
  createdAt: string;
};
