import { Bot, Context } from "grammy";
import {
  calculateContextPressure,
  buildHandoffPrompt,
  buildSeedPrompt,
  buildTelegramTurnPrompt,
  type ClaudeRunResult,
  modelSupportsEffort,
  normalizeEffortForModel,
  runClaudeTurn,
  suggestTopicTitle,
  writeHandoffFile
} from "../claude";
import { config } from "../config";
import {
  archiveTopicSession,
  getTopicSession,
  insertTopicHistory,
  listApprovedTools,
  listApprovedToolsForSession,
  listTopicHistory,
  saveHandoff,
  upsertTopicSession
} from "../db";
import {
  formatTopicDisplayTitle
} from "../topic";
import type { SessionBinding } from "../types";
import { nowIso } from "./state";
import { isWeakTopicTitle, normalizeTopicTitle, projectTitleFromWorkdir } from "./ui";

export function createSessionService(bot: Bot<Context>) {
  function defaultBinding(chatId: string, threadId: number, title: string, sessionId: string): SessionBinding {
    const timestamp = nowIso();
    return {
      chatId,
      threadId,
      sessionId,
      title,
      model: config.defaultClaudeModel,
      effort: normalizeEffortForModel(config.defaultClaudeModel, config.defaultClaudeEffort),
      workdir: config.defaultClaudeWorkdir,
      warning: false,
      turnCount: 0,
      cumulativeOutputTokens: 0,
      cumulativeCostUsd: 0,
      archivedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
  }

  async function syncTopicTitle(
    chatId: number | string,
    binding: SessionBinding,
    previousWarning?: boolean
  ): Promise<void> {
    if (binding.threadId === 1) {
      return;
    }

    const visibleTitle = formatTopicDisplayTitle(binding.title, binding.model, binding.effort, binding.warning);

    if (previousWarning !== undefined && previousWarning === binding.warning) {
      // Still rename on profile changes, just not when explicitly known to be unchanged.
    }

    await bot.api.editForumTopic(chatId, binding.threadId, { name: visibleTitle }).catch(() => {});
  }

  function allowedToolsForTopic(chatId: number | string, threadId: number, sessionId?: string): string[] {
    const tools = new Set(listApprovedTools(String(chatId), threadId));
    if (sessionId) {
      for (const toolName of listApprovedToolsForSession(String(chatId), threadId, sessionId)) {
        tools.add(toolName);
      }
    }
    return [...tools];
  }

  function applyRunMetrics(binding: SessionBinding, result: ClaudeRunResult): SessionBinding {
    const turnCount = binding.turnCount + 1;
    const cumulativeOutputTokens = binding.cumulativeOutputTokens + (result.outputTokens ?? 0);
    const cumulativeCostUsd = binding.cumulativeCostUsd + (result.totalCostUsd ?? 0);
    const pressure = calculateContextPressure({
      turnCount,
      cumulativeOutputTokens,
      cumulativeCostUsd,
      lastTurnOutputTokens: result.outputTokens ?? 0,
      lastTurnCostUsd: result.totalCostUsd ?? 0
    });

    return {
      ...binding,
      turnCount,
      cumulativeOutputTokens,
      cumulativeCostUsd,
      warning: pressure.warning,
      updatedAt: nowIso()
    };
  }

  async function persistBinding(
    chatId: number | string,
    binding: SessionBinding,
    previousSessionId?: string
  ): Promise<void> {
    upsertTopicSession(binding);
    if (previousSessionId === undefined || previousSessionId !== binding.sessionId) {
      insertTopicHistory(binding);
    }
    await syncTopicTitle(chatId, binding);
  }

  async function createSessionForTopic(
    chatId: number | string,
    threadId: number,
    title: string,
    seedText: string
  ): Promise<SessionBinding> {
    const initial = defaultBinding(String(chatId), threadId, title, "");
    const result = await runClaudeTurn(buildSeedPrompt(seedText), {
      model: initial.model,
      effort: initial.effort,
      workdir: initial.workdir,
      allowedTools: allowedToolsForTopic(chatId, threadId)
    });

    const binding: SessionBinding = {
      ...applyRunMetrics(initial, result),
      sessionId: result.sessionId
    };

    await persistBinding(chatId, binding);
    return binding;
  }

  async function createSessionForTopicWithProfile(
    chatId: number | string,
    threadId: number,
    title: string,
    seedText: string,
    workdir: string
  ): Promise<SessionBinding> {
    const initial = {
      ...defaultBinding(String(chatId), threadId, title, ""),
      workdir
    };
    const result = await runClaudeTurn(buildSeedPrompt(seedText), {
      model: initial.model,
      effort: initial.effort,
      workdir: initial.workdir,
      allowedTools: allowedToolsForTopic(chatId, threadId)
    });

    const binding: SessionBinding = {
      ...applyRunMetrics(initial, result),
      sessionId: result.sessionId
    };

    await persistBinding(chatId, binding);
    return binding;
  }

  async function continueTopicTurn(
    chatId: number | string,
    binding: SessionBinding,
    prompt: string,
    extraAllowedTools: string[] = []
  ): Promise<ClaudeRunResult> {
    const result = await runClaudeTurn(buildTelegramTurnPrompt(prompt), {
      sessionId: binding.sessionId,
      model: binding.model,
      effort: binding.effort,
      workdir: binding.workdir,
      allowedTools: [...new Set([
        ...allowedToolsForTopic(chatId, binding.threadId, binding.sessionId),
        ...extraAllowedTools
      ])]
    });

    const updated: SessionBinding = {
      ...applyRunMetrics(binding, result),
      sessionId: result.sessionId
    };

    await persistBinding(chatId, updated, binding.sessionId);
    return result;
  }

  async function saveTopicHandoff(
    chatId: string,
    threadId: number
  ): Promise<{ message: string; binding: SessionBinding | null }> {
    const current = getTopicSession(chatId, threadId);
    if (!current) {
      return {
        binding: null,
        message: "There is no active session bound to this topic yet."
      };
    }

    const handoff = await runClaudeTurn(buildHandoffPrompt(current), {
      sessionId: current.sessionId,
      model: current.model,
      effort: current.effort,
      workdir: current.workdir,
      allowedTools: allowedToolsForTopic(chatId, threadId, current.sessionId)
    });
    const handoffPath = await writeHandoffFile(chatId, threadId, current.sessionId, handoff.text);
    saveHandoff({
      chatId,
      threadId,
      sessionId: current.sessionId,
      filePath: handoffPath,
      summary: handoff.text,
      createdAt: nowIso()
    });

    return {
      binding: current,
      message: [
        "Handoff saved.",
        `Session: ${current.sessionId}`,
        `File: ${handoffPath}`
      ].join("\n")
    };
  }

  async function resetTopicSession(chatId: number | string, threadId: number): Promise<string> {
    const current = getTopicSession(String(chatId), threadId);
    if (!current) {
      return "There is no active session bound to this topic yet.";
    }

    const handoff = await runClaudeTurn(buildHandoffPrompt(current), {
      sessionId: current.sessionId,
      model: current.model,
      effort: current.effort,
      workdir: current.workdir,
      allowedTools: allowedToolsForTopic(chatId, threadId, current.sessionId)
    });
    const handoffPath = await writeHandoffFile(String(chatId), threadId, current.sessionId, handoff.text);
    saveHandoff({
      chatId: String(chatId),
      threadId,
      sessionId: current.sessionId,
      filePath: handoffPath,
      summary: handoff.text,
      createdAt: nowIso()
    });

    archiveTopicSession(String(chatId), threadId, nowIso());

    const next = await runClaudeTurn(
      [
        "Continue this project from the following handoff.",
        "Use the handoff as the working context for a fresh session.",
        "",
        handoff.text
      ].join("\n"),
      {
        model: current.model,
        effort: current.effort,
        workdir: current.workdir,
        allowedTools: allowedToolsForTopic(chatId, threadId)
      }
    );

    const updated: SessionBinding = {
      ...current,
      sessionId: next.sessionId,
      turnCount: 1,
      cumulativeOutputTokens: next.outputTokens ?? 0,
      cumulativeCostUsd: next.totalCostUsd ?? 0,
      warning: calculateContextPressure({
        turnCount: 1,
        cumulativeOutputTokens: next.outputTokens ?? 0,
        cumulativeCostUsd: next.totalCostUsd ?? 0,
        lastTurnOutputTokens: next.outputTokens ?? 0,
        lastTurnCostUsd: next.totalCostUsd ?? 0
      }).warning,
      archivedAt: null,
      updatedAt: nowIso()
    };

    await persistBinding(chatId, updated, current.sessionId);

    return [
      "Session reset complete.",
      `Old session archived: ${current.sessionId}`,
      `New session: ${next.sessionId}`,
      `Model: ${updated.model}`,
      `Effort: ${updated.effort}`,
      `Workdir: ${updated.workdir}`,
      `Handoff: ${handoffPath}`
    ].join("\n");
  }

  async function resumeTopicSession(chatId: number | string, threadId: number): Promise<string> {
    const current = getTopicSession(String(chatId), threadId);
    if (current) {
      return [
        "This topic already has an active session.",
        [
          `Title: ${current.title}`,
          `Session: ${current.sessionId}`,
          `Model: ${current.model}`,
          `Effort: ${current.effort}`,
          `Workdir: ${current.workdir}`,
          `Turns: ${current.turnCount}`,
          `Output tokens: ${current.cumulativeOutputTokens}`,
          `Cost: $${current.cumulativeCostUsd.toFixed(2)}`,
          `Warning: ${current.warning ? "yes" : "no"}`,
          `Updated: ${current.updatedAt}`
        ].join("\n")
      ].join("\n\n");
    }

    const history = listTopicHistory(String(chatId), threadId);
    if (history.length === 0) {
      return "No prior sessions were found for this topic.";
    }

    const latest = {
      ...history[0]!,
      archivedAt: null,
      updatedAt: nowIso()
    };

    await persistBinding(chatId, latest);
    return `Rebound this topic to archived session ${latest.sessionId}.`;
  }

  async function updateTopicProfile(
    chatId: number | string,
    threadId: number,
    patch: Partial<Pick<SessionBinding, "model" | "effort" | "workdir" | "title">>
  ): Promise<SessionBinding | null> {
    const current = getTopicSession(String(chatId), threadId);
    if (!current) {
      return null;
    }

    const updated: SessionBinding = {
      ...current,
      ...patch,
      updatedAt: nowIso()
    };

    await persistBinding(chatId, updated, current.sessionId);
    return updated;
  }

  async function maybeRefineTopicTitle(
    chatId: number | string,
    binding: SessionBinding,
    latestUserPrompt: string,
    latestAssistantReply: string
  ): Promise<void> {
    const projectTitle = projectTitleFromWorkdir(binding.workdir);
    if (projectTitle && binding.title !== projectTitle) {
      await updateTopicProfile(chatId, binding.threadId, { title: projectTitle });
      return;
    }

    if (!isWeakTopicTitle(binding.title)) {
      return;
    }

    try {
      const suggested = normalizeTopicTitle(
        await suggestTopicTitle({
          currentTitle: binding.title,
          latestUserPrompt,
          latestAssistantReply,
          workdir: binding.workdir
        })
      );

      if (!suggested || suggested === binding.title) {
        return;
      }

      await updateTopicProfile(chatId, binding.threadId, { title: suggested });
    } catch {
      // Title refinement is nice to have, not critical path.
    }
  }

  return {
    createSessionForTopic,
    createSessionForTopicWithProfile,
    continueTopicTurn,
    saveTopicHandoff,
    resetTopicSession,
    resumeTopicSession,
    updateTopicProfile,
    maybeRefineTopicTitle
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
