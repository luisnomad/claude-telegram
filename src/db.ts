import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { config } from "./config";
import type { HandoffRecord, SessionBinding } from "./types";

const db = new DatabaseSync(join(config.dataDir, "orchestrator.sqlite"));

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS topic_sessions (
    chat_id TEXT NOT NULL,
    thread_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    title TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'sonnet',
    effort TEXT NOT NULL DEFAULT 'medium',
    workdir TEXT NOT NULL DEFAULT '',
    warning INTEGER NOT NULL DEFAULT 0,
    turn_count INTEGER NOT NULL DEFAULT 0,
    cumulative_output_tokens INTEGER NOT NULL DEFAULT 0,
    cumulative_cost_usd REAL NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (chat_id, thread_id)
  );

  CREATE TABLE IF NOT EXISTS topic_session_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    thread_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    title TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT 'sonnet',
    effort TEXT NOT NULL DEFAULT 'medium',
    workdir TEXT NOT NULL DEFAULT '',
    warning INTEGER NOT NULL DEFAULT 0,
    turn_count INTEGER NOT NULL DEFAULT 0,
    cumulative_output_tokens INTEGER NOT NULL DEFAULT 0,
    cumulative_cost_usd REAL NOT NULL DEFAULT 0,
    archived_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS handoffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    thread_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS topic_allowed_tools (
    chat_id TEXT NOT NULL,
    thread_id INTEGER NOT NULL,
    tool_name TEXT NOT NULL,
    approved_at TEXT NOT NULL,
    PRIMARY KEY (chat_id, thread_id, tool_name)
  );

  CREATE TABLE IF NOT EXISTS session_allowed_tools (
    chat_id TEXT NOT NULL,
    thread_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    approved_at TEXT NOT NULL,
    PRIMARY KEY (chat_id, thread_id, session_id, tool_name)
  );
`);

for (const statement of [
  `ALTER TABLE topic_sessions ADD COLUMN model TEXT NOT NULL DEFAULT 'sonnet'`,
  `ALTER TABLE topic_sessions ADD COLUMN effort TEXT NOT NULL DEFAULT 'medium'`,
  `ALTER TABLE topic_sessions ADD COLUMN workdir TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE topic_sessions ADD COLUMN turn_count INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE topic_sessions ADD COLUMN cumulative_output_tokens INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE topic_sessions ADD COLUMN cumulative_cost_usd REAL NOT NULL DEFAULT 0`,
  `ALTER TABLE topic_session_history ADD COLUMN model TEXT NOT NULL DEFAULT 'sonnet'`,
  `ALTER TABLE topic_session_history ADD COLUMN effort TEXT NOT NULL DEFAULT 'medium'`,
  `ALTER TABLE topic_session_history ADD COLUMN workdir TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE topic_session_history ADD COLUMN turn_count INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE topic_session_history ADD COLUMN cumulative_output_tokens INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE topic_session_history ADD COLUMN cumulative_cost_usd REAL NOT NULL DEFAULT 0`
]) {
  try {
    db.exec(statement);
  } catch {
    // Column already exists.
  }
}

const upsertTopicSessionStmt = db.prepare(`
  INSERT INTO topic_sessions (
    chat_id, thread_id, session_id, title, model, effort, workdir, warning, turn_count, cumulative_output_tokens, cumulative_cost_usd, archived_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(chat_id, thread_id) DO UPDATE SET
    session_id = excluded.session_id,
    title = excluded.title,
    model = excluded.model,
    effort = excluded.effort,
    workdir = excluded.workdir,
    warning = excluded.warning,
    turn_count = excluded.turn_count,
    cumulative_output_tokens = excluded.cumulative_output_tokens,
    cumulative_cost_usd = excluded.cumulative_cost_usd,
    archived_at = excluded.archived_at,
    updated_at = excluded.updated_at
`);

const getTopicSessionStmt = db.prepare(`
  SELECT
    chat_id as chatId,
    thread_id as threadId,
    session_id as sessionId,
    title,
    model,
    effort,
    workdir,
    warning,
    turn_count as turnCount,
    cumulative_output_tokens as cumulativeOutputTokens,
    cumulative_cost_usd as cumulativeCostUsd,
    archived_at as archivedAt,
    created_at as createdAt,
    updated_at as updatedAt
  FROM topic_sessions
  WHERE chat_id = ? AND thread_id = ?
`);

const insertHandoffStmt = db.prepare(`
  INSERT INTO handoffs (
    chat_id, thread_id, session_id, file_path, summary, created_at
  ) VALUES (?, ?, ?, ?, ?, ?)
`);

const listTopicSessionsStmt = db.prepare(`
  SELECT
    chat_id as chatId,
    thread_id as threadId,
    session_id as sessionId,
    title,
    model,
    effort,
    workdir,
    warning,
    turn_count as turnCount,
    cumulative_output_tokens as cumulativeOutputTokens,
    cumulative_cost_usd as cumulativeCostUsd,
    archived_at as archivedAt,
    created_at as createdAt,
    updated_at as updatedAt
  FROM topic_sessions
  WHERE chat_id = ?
  ORDER BY updated_at DESC
`);

const insertTopicHistoryStmt = db.prepare(`
  INSERT INTO topic_session_history (
    chat_id, thread_id, session_id, title, model, effort, workdir, warning, turn_count, cumulative_output_tokens, cumulative_cost_usd, archived_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const listTopicHistoryStmt = db.prepare(`
  SELECT
    chat_id as chatId,
    thread_id as threadId,
    session_id as sessionId,
    title,
    model,
    effort,
    workdir,
    warning,
    turn_count as turnCount,
    cumulative_output_tokens as cumulativeOutputTokens,
    cumulative_cost_usd as cumulativeCostUsd,
    archived_at as archivedAt,
    created_at as createdAt,
    updated_at as updatedAt
  FROM topic_session_history
  WHERE chat_id = ? AND thread_id = ?
  ORDER BY updated_at DESC
`);

const listHandoffsStmt = db.prepare(`
  SELECT
    id,
    chat_id as chatId,
    thread_id as threadId,
    session_id as sessionId,
    file_path as filePath,
    summary,
    created_at as createdAt
  FROM handoffs
  WHERE chat_id = ? AND thread_id = ?
  ORDER BY created_at DESC
`);

const approveToolForTopicStmt = db.prepare(`
  INSERT INTO topic_allowed_tools (
    chat_id, thread_id, tool_name, approved_at
  ) VALUES (?, ?, ?, ?)
  ON CONFLICT(chat_id, thread_id, tool_name) DO UPDATE SET
    approved_at = excluded.approved_at
`);

const listApprovedToolsStmt = db.prepare(`
  SELECT tool_name as toolName
  FROM topic_allowed_tools
  WHERE chat_id = ? AND thread_id = ?
  ORDER BY approved_at ASC
`);

const approveToolForSessionStmt = db.prepare(`
  INSERT INTO session_allowed_tools (
    chat_id, thread_id, session_id, tool_name, approved_at
  ) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(chat_id, thread_id, session_id, tool_name) DO UPDATE SET
    approved_at = excluded.approved_at
`);

const listApprovedToolsForSessionStmt = db.prepare(`
  SELECT tool_name as toolName
  FROM session_allowed_tools
  WHERE chat_id = ? AND thread_id = ? AND session_id = ?
  ORDER BY approved_at ASC
`);

export function upsertTopicSession(binding: SessionBinding): void {
  upsertTopicSessionStmt.run(
    binding.chatId,
    binding.threadId,
    binding.sessionId,
    binding.title,
    binding.model,
    binding.effort,
    binding.workdir,
    binding.warning ? 1 : 0,
    binding.turnCount,
    binding.cumulativeOutputTokens,
    binding.cumulativeCostUsd,
    binding.archivedAt,
    binding.createdAt,
    binding.updatedAt
  );
}

export function insertTopicHistory(binding: SessionBinding): void {
  insertTopicHistoryStmt.run(
    binding.chatId,
    binding.threadId,
    binding.sessionId,
    binding.title,
    binding.model,
    binding.effort,
    binding.workdir,
    binding.warning ? 1 : 0,
    binding.turnCount,
    binding.cumulativeOutputTokens,
    binding.cumulativeCostUsd,
    binding.archivedAt,
    binding.createdAt,
    binding.updatedAt
  );
}

export function getTopicSession(chatId: string, threadId: number): SessionBinding | null {
  return (getTopicSessionStmt.get(chatId, threadId) as unknown as SessionBinding | undefined) ?? null;
}

export function listTopicSessions(chatId: string): SessionBinding[] {
  return listTopicSessionsStmt.all(chatId) as unknown as SessionBinding[];
}

export function listTopicHistory(chatId: string, threadId: number): SessionBinding[] {
  return listTopicHistoryStmt.all(chatId, threadId) as unknown as SessionBinding[];
}

export function archiveTopicSession(chatId: string, threadId: number, archivedAt: string): void {
  const current = getTopicSession(chatId, threadId);
  if (!current) {
    return;
  }

  insertTopicHistory({
    ...current,
    archivedAt,
    updatedAt: archivedAt
  });
}

export function saveHandoff(record: Omit<HandoffRecord, "id">): number {
  const result = insertHandoffStmt.run(
    record.chatId,
    record.threadId,
    record.sessionId,
    record.filePath,
    record.summary,
    record.createdAt
  );

  return Number(result.lastInsertRowid);
}

export function listHandoffs(chatId: string, threadId: number): HandoffRecord[] {
  return listHandoffsStmt.all(chatId, threadId) as unknown as HandoffRecord[];
}

export function approveToolForTopic(chatId: string, threadId: number, toolName: string, approvedAt: string): void {
  approveToolForTopicStmt.run(chatId, threadId, toolName, approvedAt);
}

export function listApprovedTools(chatId: string, threadId: number): string[] {
  return (listApprovedToolsStmt.all(chatId, threadId) as Array<{ toolName: string }>).map(row => row.toolName);
}

export function approveToolForSession(
  chatId: string,
  threadId: number,
  sessionId: string,
  toolName: string,
  approvedAt: string
): void {
  approveToolForSessionStmt.run(chatId, threadId, sessionId, toolName, approvedAt);
}

export function listApprovedToolsForSession(chatId: string, threadId: number, sessionId: string): string[] {
  return (
    listApprovedToolsForSessionStmt.all(chatId, threadId, sessionId) as Array<{ toolName: string }>
  ).map(row => row.toolName);
}
