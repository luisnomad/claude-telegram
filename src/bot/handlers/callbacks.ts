import { Bot, Context } from "grammy";
import {
  modelSupportsEffort,
  normalizeEffortForModel
} from "../../claude";
import { getClaudeAccountInfo } from "../../account";
import { config } from "../../config";
import { approveToolForSession, approveToolForTopic, getTopicSession } from "../../db";
import type { ClaudeEffort, ClaudeModel } from "../../types";
import { getThreadId } from "../../topic";
import type { Orchestrator } from "../orchestrator";
import {
  deleteMessage,
  editMessageHtml,
  htmlBold,
  htmlCode,
  sendTopicError,
  sendTopicHtmlReply,
  sendTopicReply
} from "../telegram";
import {
  buildEffortKeyboard,
  buildLauncherKeyboard,
  buildModelKeyboard,
  buildPermissionKeyboard,
  buildPermissionMessageHtml,
  buildPermissionRetryPrompt,
  buildProjectMatchesKeyboard,
  buildProjectsBrowserKeyboard,
  buildProjectsBrowserText,
  chatKindFromType,
  displayProjectName,
  resultIntroHtml
} from "../ui";
import { newActionToken, nowIso } from "../state";

export function registerCallbackHandlers(bot: Bot<Context>, app: Orchestrator): void {
  bot.callbackQuery(/^launch:(new|existing|cancel):([a-z0-9-]+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, action, token] = ctx.match;
    const launcher = app.state.pendingLaunchers.get(token);
    if (!launcher) {
      await ctx.answerCallbackQuery({ text: "This launcher expired. Send the message again.", show_alert: true });
      return;
    }

    if (launcher.userId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This action belongs to another user.", show_alert: true });
      return;
    }

    if (action === "cancel") {
      app.state.pendingLaunchers.delete(token);
      await editMessageHtml(ctx, "Launcher cancelled.");
      await ctx.answerCallbackQuery();
      return;
    }

    if (action === "new") {
      await editMessageHtml(ctx, "Creating a new topic and session, please wait...");
      const binding = await app.createTopicFromSeed(ctx, launcher.seedText);
      await sendTopicHtmlReply(bot, ctx.chat!.id, binding.threadId, resultIntroHtml(binding, launcher.seedText));
      app.state.pendingLaunchers.delete(token);
      await ctx.answerCallbackQuery();
      return;
    }

    const matches = await app.findExistingProjectMatches(launcher.seedText, ctx.chat!.id);
    if (matches.length === 0) {
      await editMessageHtml(
        ctx,
        [
          `<b>No matching project folders found under</b> ${htmlCode(config.defaultClaudeWorkdir)}.`,
          "Tap New Project to create a fresh topic instead."
        ].join("\n"),
        buildLauncherKeyboard(token)
      );
      await ctx.answerCallbackQuery();
      return;
    }

    const matchToken = newActionToken();
    app.state.pendingProjectMatches.set(matchToken, {
      launcherToken: token,
      userId: launcher.userId,
      matches: matches.map(match => ({
        path: match.path,
        modifiedAtMs: match.modifiedAtMs,
        reason: match.reason
      }))
    });

    await editMessageHtml(
      ctx,
      "Choose an existing project to bind before starting the topic.",
      buildProjectMatchesKeyboard(matchToken, matches, 0)
    );
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^launch:page:([a-z0-9-]+):(\d+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, token, pageRaw] = ctx.match;
    const pending = app.state.pendingProjectMatches.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "This project picker expired. Try again.", show_alert: true });
      return;
    }

    if (pending.userId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This action belongs to another user.", show_alert: true });
      return;
    }

    const page = Number(pageRaw);
    await editMessageHtml(
      ctx,
      "Choose an existing project to bind before starting the topic.",
      buildProjectMatchesKeyboard(token, pending.matches, page)
    );
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^launch:pick:([a-z0-9-]+):(\d+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, token, indexRaw] = ctx.match;
    const pending = app.state.pendingProjectMatches.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "This project picker expired. Try again.", show_alert: true });
      return;
    }

    if (pending.userId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This action belongs to another user.", show_alert: true });
      return;
    }

    const launcher = app.state.pendingLaunchers.get(pending.launcherToken);
    if (!launcher) {
      await ctx.answerCallbackQuery({ text: "This launcher expired. Send the message again.", show_alert: true });
      return;
    }

    const match = pending.matches[Number(indexRaw)];
    if (!match) {
      await ctx.answerCallbackQuery({ text: "Invalid project selection.", show_alert: true });
      return;
    }

    await editMessageHtml(ctx, `Creating a new topic for ${htmlBold(displayProjectName(match.path))}, please wait...`);
    const binding = await app.createTopicFromSeed(ctx, launcher.seedText, match.path);
    await sendTopicHtmlReply(
      bot,
      ctx.chat!.id,
      binding.threadId,
      [
        resultIntroHtml(binding, launcher.seedText),
        `Bound to existing project: ${htmlBold(displayProjectName(match.path))}`
      ].join("\n")
    );

    app.state.pendingProjectMatches.delete(token);
    app.state.pendingLaunchers.delete(pending.launcherToken);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^projects:page:([a-z0-9-]+):(\d+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, token, pageRaw] = ctx.match;
    const browser = app.state.pendingProjectBrowsers.get(token);
    if (!browser) {
      await ctx.answerCallbackQuery({ text: "This project browser expired. Run /projects again.", show_alert: true });
      return;
    }

    if (browser.userId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This action belongs to another user.", show_alert: true });
      return;
    }

    const page = Number(pageRaw);
    await editMessageHtml(
      ctx,
      buildProjectsBrowserText(browser, page),
      buildProjectsBrowserKeyboard(token, browser.matches, page)
    );
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^projects:pick:([a-z0-9-]+):(\d+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, token, indexRaw] = ctx.match;
    const browser = app.state.pendingProjectBrowsers.get(token);
    if (!browser) {
      await ctx.answerCallbackQuery({ text: "This project browser expired. Run /projects again.", show_alert: true });
      return;
    }

    if (browser.userId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This action belongs to another user.", show_alert: true });
      return;
    }

    const match = browser.matches[Number(indexRaw)];
    if (!match) {
      await ctx.answerCallbackQuery({ text: "Invalid project selection.", show_alert: true });
      return;
    }

    await editMessageHtml(ctx, `Creating a new topic for ${htmlBold(displayProjectName(match.path))}, please wait...`);
    const binding = await app.createTopicForExistingProject(ctx, match.path);
    await sendTopicHtmlReply(
      bot,
      ctx.chat!.id,
      binding.threadId,
      [
        `Started session ${htmlCode(binding.sessionId)}.`,
        `Project: ${htmlBold(displayProjectName(binding.workdir))}`,
        `Project path: ${htmlCode(binding.workdir)}`,
        "This topic was opened from /projects."
      ].join("\n")
    );

    app.state.pendingProjectBrowsers.delete(token);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^projects:cancel:([a-z0-9-]+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, token] = ctx.match;
    app.state.pendingProjectBrowsers.delete(token);
    await editMessageHtml(ctx, "Project browser cancelled.");
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^model:set:(.+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const requestedModel = ctx.match[1] as ClaudeModel;
    const threadId = getThreadId(ctx);
    const chatKind = chatKindFromType(ctx.chat?.type);
    const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
    if (!current) {
      await ctx.answerCallbackQuery();
      return;
    }

    const account = await getClaudeAccountInfo();
    if (await app.requiresModelConfirmation(account.subscriptionType, requestedModel)) {
      await ctx.editMessageText(await app.buildModelWarningMessage(account.subscriptionType, requestedModel));
      await ctx.answerCallbackQuery();
      return;
    }

    const updated = await app.sessionService.updateTopicProfile(ctx.chat!.id, threadId, {
      model: requestedModel,
      effort: normalizeEffortForModel(requestedModel, current.effort)
    });
    if (!updated) {
      await ctx.answerCallbackQuery({ text: "Unable to update topic model.", show_alert: true });
      return;
    }

    await ctx.editMessageText(
      [
        `${chatKind === "dm" ? "Session" : "Topic"} model set to ${updated.model}.`,
        `Effective effort: ${updated.effort}${modelSupportsEffort(updated.model) ? "" : " (ignored for this model)"}`
      ].join("\n"),
      { reply_markup: buildModelKeyboard(updated) }
    );
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^effort:set:(.+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const requestedEffort = ctx.match[1] as ClaudeEffort;
    const threadId = getThreadId(ctx);
    const chatKind = chatKindFromType(ctx.chat?.type);
    const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
    if (!current) {
      await ctx.answerCallbackQuery();
      return;
    }

    if (!modelSupportsEffort(current.model)) {
      await ctx.editMessageText(`Effort is not configurable for ${current.model}.`);
      await ctx.answerCallbackQuery();
      return;
    }

    if ((current.model === "sonnet" || current.model === "sonnet[1m]") && requestedEffort === "max") {
      await ctx.editMessageText("`max` effort is Opus-only. Use `low`, `medium`, or `high` with Sonnet.");
      await ctx.answerCallbackQuery();
      return;
    }

    const updated = await app.sessionService.updateTopicProfile(ctx.chat!.id, threadId, {
      effort: normalizeEffortForModel(current.model, requestedEffort)
    });
    if (!updated) {
      await ctx.answerCallbackQuery({ text: "Unable to update topic effort.", show_alert: true });
      return;
    }

    await ctx.editMessageText(`${chatKind === "dm" ? "Session" : "Topic"} effort set to ${updated.effort}.`, {
      reply_markup: buildEffortKeyboard(updated)
    });
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery(/^perm:(allow-once|allow-session|allow-topic|deny|more):([a-z0-9-]+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, action, token] = ctx.match;
    const pending = app.state.pendingPermissionRequests.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "This permission request expired.", show_alert: true }).catch(() => {});
      return;
    }

    if (pending.requestedByUserId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This permission request belongs to another user.", show_alert: true }).catch(() => {});
      return;
    }

    const current = getTopicSession(pending.chatId, pending.threadId);
    if (!current || current.sessionId !== pending.sessionId) {
      app.state.pendingPermissionRequests.delete(token);
      await ctx.answerCallbackQuery({ text: "This session changed. Send the request again.", show_alert: true }).catch(() => {});
      return;
    }

    if (action === "more") {
      await editMessageHtml(
        ctx,
        buildPermissionMessageHtml({
          title: pending.title,
          sessionId: pending.sessionId,
          toolName: pending.toolName,
          toolInput: pending.toolInput
        }, true),
        buildPermissionKeyboard(token, true)
      );
      await ctx.answerCallbackQuery().catch(() => {});
      return;
    }

    if (action === "deny") {
      app.state.pendingPermissionRequests.delete(token);
      await app.clearPermissionBatch(pending.batchId);
      await editMessageHtml(
        ctx,
        buildPermissionMessageHtml({
          title: pending.title,
          sessionId: pending.sessionId,
          toolName: pending.toolName,
          toolInput: pending.toolInput
        }, true, "❌ Permission denied.")
      );
      await ctx.answerCallbackQuery({ text: "Denied" }).catch(() => {});
      return;
    }

    const approvedAt = nowIso();
    let status = "✅ Permission approved. Continuing the task...";
    let callbackText = "Allowed";
    const extraAllowedTools = [pending.toolName];

    if (action === "allow-session") {
      approveToolForSession(pending.chatId, pending.threadId, pending.sessionId, pending.toolName, approvedAt);
      status = "✅ Allowed for this session. Continuing the task...";
      callbackText = "Allowed for session";
    } else if (action === "allow-topic") {
      approveToolForTopic(pending.chatId, pending.threadId, pending.toolName, approvedAt);
      status = "✅ Allowed for this topic. Continuing the task...";
      callbackText = "Allowed for topic";
    } else {
      status = "✅ Allowed once. Continuing the task...";
      callbackText = "Allowed once";
    }

    await editMessageHtml(
      ctx,
      buildPermissionMessageHtml({
        title: pending.title,
        sessionId: pending.sessionId,
        toolName: pending.toolName,
        toolInput: pending.toolInput
      }, false, status)
    );
    await ctx.answerCallbackQuery({ text: callbackText }).catch(() => {});

    try {
      await app.clearPermissionBatch(pending.batchId, token);
      const result = await app.sessionService.continueTopicTurn(
        pending.chatId,
        current,
        buildPermissionRetryPrompt(pending.toolName),
        extraAllowedTools
      );
      const updatedBinding = getTopicSession(pending.chatId, pending.threadId) ?? current;
      await app.handleTurnOutcome(
        pending.chatId,
        pending.threadId,
        updatedBinding,
        pending.requestedByUserId,
        result,
        current,
        buildPermissionRetryPrompt(pending.toolName)
      );

      const callbackMessage = ctx.callbackQuery.message;
      if (callbackMessage) {
        await deleteMessage(bot, {
          chatId: callbackMessage.chat.id,
          messageId: callbackMessage.message_id
        });
      }
    } catch (error) {
      await editMessageHtml(
        ctx,
        buildPermissionMessageHtml({
          title: pending.title,
          sessionId: pending.sessionId,
          toolName: pending.toolName,
          toolInput: pending.toolInput
        }, false, "❌ The continuation failed after approval.")
      ).catch(() => {});
      await sendTopicError(bot, pending.chatId, pending.threadId, "The approved action failed", error);
    } finally {
      app.state.pendingPermissionRequests.delete(token);
    }
  });

  bot.callbackQuery(/^topic:handoff-reset:([a-z0-9-]+)$/, async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const [, token] = ctx.match;
    const pending = app.state.pendingTopicActions.get(token);
    if (!pending) {
      await ctx.answerCallbackQuery({ text: "This action expired.", show_alert: true }).catch(() => {});
      return;
    }

    if (pending.userId !== String(ctx.from!.id)) {
      await ctx.answerCallbackQuery({ text: "This action belongs to another user.", show_alert: true }).catch(() => {});
      return;
    }

    if (pending.action !== "handoff_reset") {
      await ctx.answerCallbackQuery().catch(() => {});
      return;
    }

    await ctx.answerCallbackQuery({ text: "Resetting topic..." }).catch(() => {});

    try {
      await editMessageHtml(ctx, "<b>Refreshing topic...</b>");
      const message = await app.sessionService.resetTopicSession(pending.chatId, pending.threadId);
      await sendTopicReply(bot, pending.chatId, pending.threadId, message);

      const callbackMessage = ctx.callbackQuery.message;
      if (callbackMessage) {
        await deleteMessage(bot, {
          chatId: callbackMessage.chat.id,
          messageId: callbackMessage.message_id
        });
      }
    } finally {
      app.state.pendingTopicActions.delete(token);
    }
  });
}
