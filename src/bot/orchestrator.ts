import { Bot, Context } from "grammy";
import { decideAccess, enforceAccess } from "../access";
import {
  type ClaudeRunResult,
  modelUsesPaidExtendedContext
} from "../claude";
import { config } from "../config";
import { getTopicSession, listTopicSessions } from "../db";
import { findProjectMatches } from "../projects";
import {
  createProjectTopic,
  deriveTopicTitle,
  formatTopicDisplayTitle
} from "../topic";
import { getExtendedContextPolicy, modelNeedsBillingConfirmation } from "../policy";
import type { ChatKind, ClaudeModel, PermissionDenial, SessionBinding } from "../types";
import {
  createPendingState,
  newActionToken,
  nowIso,
  topicInitKey
} from "./state";
import { createSessionService } from "./session-service";
import {
  deleteMessage,
  sendTopicClaudeReply,
  sendTopicError,
  sendTopicHtmlReply,
  sendTopicReply
} from "./telegram";
import {
  buildContextWarningHtml,
  buildContextWarningKeyboard,
  buildLauncherKeyboard,
  buildPermissionKeyboard,
  buildPermissionMessageHtml,
  buildPermissionRetryPrompt,
  displayProjectName,
  projectTitleFromWorkdir
} from "./ui";

export function createOrchestrator(bot: Bot<Context>) {
  const state = createPendingState();
  const sessionService = createSessionService(bot);

  async function ensureAuthorized(ctx: Context): Promise<boolean> {
    const decision = decideAccess(ctx);
    return enforceAccess(bot, ctx, decision);
  }

  async function requireBoundTopic(
    chatId: number | string,
    threadId: number,
    reply: (text: string) => Promise<unknown>,
    chatKind: ChatKind = "group"
  ): Promise<SessionBinding | null> {
    const binding = getTopicSession(String(chatId), threadId);
    if (!binding) {
      if (state.pendingTopicInitializations.has(topicInitKey(chatId, threadId))) {
        await reply(
          chatKind === "dm"
            ? "This DM session is still starting up. I queued your message and will process it as soon as the session is ready."
            : "This topic is still starting up. I queued your message and will process it as soon as the session is ready."
        );
        return null;
      }
      await reply(
        chatKind === "dm"
          ? "This DM does not have an active Claude session yet. Send a plain message to start one."
          : "This topic does not have an active session yet. Start from General or seed this topic first."
      );
      return null;
    }

    return binding;
  }

  async function flushQueuedTopicPrompts(chatId: number | string, binding: SessionBinding): Promise<void> {
    const key = topicInitKey(chatId, binding.threadId);
    const pending = state.pendingTopicInitializations.get(key);
    if (!pending) {
      return;
    }

    state.pendingTopicInitializations.delete(key);
    if (pending.queuedPrompts.length === 0) {
      return;
    }

    await sendTopicReply(bot, chatId, binding.threadId, `Topic is ready. Processing ${pending.queuedPrompts.length} queued message(s)...`);

    let current = getTopicSession(String(chatId), binding.threadId) ?? binding;
    for (const prompt of pending.queuedPrompts) {
      try {
        const result = await sessionService.continueTopicTurn(chatId, current, prompt);
        const updatedBinding = getTopicSession(String(chatId), binding.threadId) ?? current;
        const paused = await handleTurnOutcome(chatId, binding.threadId, updatedBinding, pending.userId, result, current, prompt);
        current = getTopicSession(String(chatId), binding.threadId) ?? updatedBinding;
        if (paused) {
          break;
        }
      } catch (error) {
        await sendTopicError(bot, chatId, binding.threadId, "Queued message failed", error);
        break;
      }
    }
  }

  async function createTopicFromSeed(
    ctx: Context,
    seedText: string,
    workdir = config.defaultClaudeWorkdir
  ): Promise<SessionBinding> {
    const baseTitle = projectTitleFromWorkdir(workdir) ?? deriveTopicTitle(seedText);
    const visibleTitle = formatTopicDisplayTitle(baseTitle, config.defaultClaudeModel, config.defaultClaudeEffort, false);
    const topic = await createProjectTopic(ctx, visibleTitle);
    state.pendingTopicInitializations.set(topicInitKey(ctx.chat!.id, topic.message_thread_id), {
      userId: String(ctx.from!.id),
      queuedPrompts: [],
      notifiedAt: null,
      createdAt: nowIso()
    });

    try {
      const binding = await sessionService.createSessionForTopicWithProfile(
        ctx.chat!.id,
        topic.message_thread_id,
        baseTitle,
        seedText,
        workdir
      );
      await flushQueuedTopicPrompts(ctx.chat!.id, binding);
      return binding;
    } catch (error) {
      state.pendingTopicInitializations.delete(topicInitKey(ctx.chat!.id, topic.message_thread_id));
      throw error;
    }
  }

  async function createTopicForExistingProject(ctx: Context, projectPath: string): Promise<SessionBinding> {
    const title = deriveTopicTitle(projectPath.split("/").pop() || projectPath);
    const visibleTitle = formatTopicDisplayTitle(title, config.defaultClaudeModel, config.defaultClaudeEffort, false);
    const topic = await createProjectTopic(ctx, visibleTitle);
    state.pendingTopicInitializations.set(topicInitKey(ctx.chat!.id, topic.message_thread_id), {
      userId: String(ctx.from!.id),
      queuedPrompts: [],
      notifiedAt: null,
      createdAt: nowIso()
    });
    const seedText = [
      `Let's work on the existing project at ${projectPath}.`,
      "Inspect the repository, summarize the current state, and wait for the next concrete task if needed."
    ].join("\n");

    try {
      const binding = await sessionService.createSessionForTopicWithProfile(
        ctx.chat!.id,
        topic.message_thread_id,
        title,
        seedText,
        projectPath
      );
      await flushQueuedTopicPrompts(ctx.chat!.id, binding);
      return binding;
    } catch (error) {
      state.pendingTopicInitializations.delete(topicInitKey(ctx.chat!.id, topic.message_thread_id));
      throw error;
    }
  }

  async function promptGeneralLauncher(ctx: Context, seedText: string): Promise<void> {
    const token = newActionToken();
    state.pendingLaunchers.set(token, {
      chatId: ctx.chat!.id,
      threadId: ctx.message?.message_thread_id ?? 1,
      userId: String(ctx.from!.id),
      seedText,
      createdAt: nowIso()
    });

    await ctx.reply("Choose how to start from this message.", {
      reply_markup: buildLauncherKeyboard(token)
    });
  }

  function activeWorkdirsForChat(chatId: number | string): Set<string> {
    return new Set(
      listTopicSessions(String(chatId))
        .map(binding => binding.workdir)
        .filter(Boolean)
    );
  }

  async function clearPermissionBatch(batchId: string, keepToken?: string): Promise<void> {
    const entries = [...state.pendingPermissionRequests.entries()]
      .filter(([token, request]) => request.batchId === batchId && token !== keepToken);

    for (const [token, request] of entries) {
      state.pendingPermissionRequests.delete(token);
      await deleteMessage(bot, {
        chatId: request.chatId,
        messageId: request.messageId
      });
    }
  }

  function permissionRequestFingerprint(sessionId: string, toolName: string, toolInput: unknown): string {
    return `${sessionId}:${toolName}:${stableJson(toolInput)}`;
  }

  function stableJson(value: unknown): string {
    if (value === null || value === undefined) {
      return "null";
    }

    if (Array.isArray(value)) {
      return `[${value.map(entry => stableJson(entry)).join(",")}]`;
    }

    if (typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`);
      return `{${entries.join(",")}}`;
    }

    return JSON.stringify(value);
  }

  async function sendPermissionRequests(
    chatId: number | string,
    threadId: number,
    binding: SessionBinding,
    deniedByUserId: string,
    denials: PermissionDenial[]
  ): Promise<void> {
    const seen = new Set<string>();
    const batchId = newActionToken();

    for (const denial of denials) {
      const fingerprint = permissionRequestFingerprint(binding.sessionId, denial.toolName, denial.toolInput);
      if (seen.has(fingerprint)) {
        continue;
      }
      seen.add(fingerprint);

      const alreadyPending = [...state.pendingPermissionRequests.values()].some(request =>
        request.chatId === String(chatId) &&
        request.threadId === threadId &&
        permissionRequestFingerprint(request.sessionId, request.toolName, request.toolInput) === fingerprint
      );

      if (alreadyPending) {
        continue;
      }

      const token = newActionToken();
      const sent = await sendTopicHtmlReply(
        bot,
        chatId,
        threadId,
        buildPermissionMessageHtml({
          title: binding.title,
          sessionId: binding.sessionId,
          toolName: denial.toolName,
          toolInput: denial.toolInput
        }),
        buildPermissionKeyboard(token)
      );

      state.pendingPermissionRequests.set(token, {
        batchId,
        chatId: String(chatId),
        threadId,
        sessionId: binding.sessionId,
        title: binding.title,
        requestedByUserId: deniedByUserId,
        toolName: denial.toolName,
        toolInput: denial.toolInput,
        messageId: sent.messageId,
        createdAt: nowIso()
      });
    }
  }

  async function handleTurnOutcome(
    chatId: number | string,
    threadId: number,
    binding: SessionBinding,
    requestedByUserId: string,
    result: ClaudeRunResult,
    previousBinding: SessionBinding,
    latestUserPrompt?: string
  ): Promise<boolean> {
    if (!config.claudeDangerouslySkipPermissions && result.permissionDenials.length > 0) {
      await sendPermissionRequests(chatId, threadId, binding, requestedByUserId, result.permissionDenials);
      return true;
    }

    if (!result.text.trim()) {
      await sendTopicReply(bot, chatId, threadId, "Claude completed the turn but did not return a visible reply.");
      return false;
    }

    await sendTopicClaudeReply(bot, chatId, threadId, result.text);
    if (latestUserPrompt) {
      const updatedBinding = getTopicSession(String(chatId), threadId) ?? binding;
      await sessionService.maybeRefineTopicTitle(chatId, updatedBinding, latestUserPrompt, result.text);
    }
    const latestBinding = getTopicSession(String(chatId), threadId) ?? binding;
    if (!previousBinding.warning && latestBinding.warning) {
      const token = newActionToken();
      state.pendingTopicActions.set(token, {
        chatId: String(chatId),
        threadId,
        userId: requestedByUserId,
        action: "handoff_reset",
        createdAt: nowIso()
      });
      await sendTopicHtmlReply(
        bot,
        chatId,
        threadId,
        buildContextWarningHtml(latestBinding),
        buildContextWarningKeyboard(token)
      );
    }
    return false;
  }

  async function buildModelWarningMessage(subscriptionType: string, requestedModel: ClaudeModel): Promise<string> {
    const policy = await getExtendedContextPolicy(subscriptionType);
    return [
      `Warning: ${requestedModel} uses the 1M context window.`,
      `Detected subscription: ${subscriptionType}`,
      policy.summary,
      `Run \`/model ${requestedModel} confirm\` if you want to use it anyway.`
    ].join("\n");
  }

  async function requiresModelConfirmation(subscriptionType: string, requestedModel: ClaudeModel): Promise<boolean> {
    return (
      modelUsesPaidExtendedContext(requestedModel) &&
      await modelNeedsBillingConfirmation(subscriptionType, requestedModel)
    );
  }

  async function findExistingProjectMatches(seedText: string, chatId: number | string) {
    return findProjectMatches(config.defaultClaudeWorkdir, deriveTopicTitle(seedText), {
      excludePaths: activeWorkdirsForChat(chatId)
    });
  }

  return {
    state,
    sessionService,
    ensureAuthorized,
    requireBoundTopic,
    createTopicFromSeed,
    createTopicForExistingProject,
    promptGeneralLauncher,
    activeWorkdirsForChat,
    clearPermissionBatch,
    handleTurnOutcome,
    buildModelWarningMessage,
    requiresModelConfirmation,
    findExistingProjectMatches
  };
}

export type Orchestrator = ReturnType<typeof createOrchestrator>;
