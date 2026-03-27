import { randomUUID } from "node:crypto";

export type ProjectMatch = {
  path: string;
  modifiedAtMs: number;
  reason: string;
};

export type ActiveTopicProject = {
  title: string;
  workdir: string;
  threadId: number;
};

export type PendingLauncher = {
  chatId: number | string;
  threadId: number;
  userId: string;
  seedText: string;
  createdAt: string;
};

export type PendingProjectPicker = {
  launcherToken: string;
  userId: string;
  matches: ProjectMatch[];
};

export type PendingProjectBrowser = {
  chatId: number | string;
  threadId: number;
  userId: string;
  currentWorkdir: string | null;
  currentTitle: string | null;
  activeTopics: ActiveTopicProject[];
  matches: ProjectMatch[];
};

export type PendingPermissionRequest = {
  batchId: string;
  chatId: string;
  threadId: number;
  sessionId: string;
  title: string;
  requestedByUserId: string;
  toolName: string;
  toolInput: unknown;
  messageId: number;
  createdAt: string;
};

export type PendingTopicInitialization = {
  userId: string;
  queuedPrompts: string[];
  notifiedAt: string | null;
  createdAt: string;
};

export type PendingTopicAction = {
  chatId: string;
  threadId: number;
  userId: string;
  action: "handoff_reset";
  createdAt: string;
};

export type PendingState = {
  pendingLaunchers: Map<string, PendingLauncher>;
  pendingProjectMatches: Map<string, PendingProjectPicker>;
  pendingProjectBrowsers: Map<string, PendingProjectBrowser>;
  pendingPermissionRequests: Map<string, PendingPermissionRequest>;
  pendingTopicInitializations: Map<string, PendingTopicInitialization>;
  pendingTopicActions: Map<string, PendingTopicAction>;
};

export function createPendingState(): PendingState {
  return {
    pendingLaunchers: new Map(),
    pendingProjectMatches: new Map(),
    pendingProjectBrowsers: new Map(),
    pendingPermissionRequests: new Map(),
    pendingTopicInitializations: new Map(),
    pendingTopicActions: new Map()
  };
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newActionToken(): string {
  return randomUUID().slice(0, 8);
}

export function topicInitKey(chatId: number | string, threadId: number): string {
  return `${String(chatId)}:${threadId}`;
}
