import { Bot, Context } from "grammy";
import {
  SUPPORTED_MODELS,
  SUPPORTED_EFFORTS,
  modelSupportsEffort,
  normalizeEffortForModel
} from "../../claude";
import { getClaudeAccountInfo } from "../../account";
import { bootstrapIdentityFiles } from "../../identity";
import { config } from "../../config";
import { getTopicSession, listTopicSessions } from "../../db";
import {
  createProjectDirectory,
  ensureExistingDirectory,
  findProjectMatches,
  listRecentProjects,
  resolveProjectPath
} from "../../projects";
import { getExtendedContextPolicy, loadPolicyFile } from "../../policy";
import type { ClaudeEffort, ClaudeModel, SessionBinding } from "../../types";
import { ensureForumEnabled, getThreadId } from "../../topic";
import type { Orchestrator } from "../orchestrator";
import {
  deleteMessage,
  sendProgressReply,
  sendTopicError,
  sendTopicHtmlReply
} from "../telegram";
import { newActionToken } from "../state";
import {
  bindingSummaryWithAccount,
  buildEffortKeyboard,
  buildModelKeyboard,
  buildProjectsBrowserKeyboard,
  buildProjectsBrowserText,
  chatKindFromType,
  commandArgs,
  displayProjectName,
  effortMessage,
  groupOnlyCommandMessage,
  projectMessage,
  projectTitleFromWorkdir,
  resultIntroHtml
} from "../ui";

async function modelsMessage(
  binding: SessionBinding | null,
  subscriptionType: string,
  chatKind: "dm" | "group"
): Promise<string> {
  const policy = await getExtendedContextPolicy(subscriptionType);
  return [
    `Available models: ${SUPPORTED_MODELS.join(", ")}`,
    `Default model: ${config.defaultClaudeModel}`,
    `Subscription: ${subscriptionType}`,
    policy.summary,
    binding ? `Current ${chatKind === "dm" ? "session" : "topic"} model: ${binding.model}` : `No active Claude session is bound to ${chatKind === "dm" ? "this DM session" : "this topic"}.`
  ].join("\n");
}

export function registerCommandHandlers(bot: Bot<Context>, app: Orchestrator): void {
  bot.command("status", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    const binding = getTopicSession(String(ctx.chat!.id), threadId);
    const account = await getClaudeAccountInfo();
    const chatKind = chatKindFromType(ctx.chat?.type);
    await ctx.reply(bindingSummaryWithAccount(binding, account.subscriptionType, chatKind));
  });

  bot.command("models", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const binding = getTopicSession(String(ctx.chat!.id), getThreadId(ctx));
    const account = await getClaudeAccountInfo();
    const chatKind = chatKindFromType(ctx.chat?.type);
    await ctx.reply(await modelsMessage(binding, account.subscriptionType, chatKind));
  });

  bot.command("model", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    const binding = getTopicSession(String(ctx.chat!.id), threadId);
    const raw = commandArgs(ctx.message?.text, "model");
    const requestedModel = raw.replace(/\s+confirm$/i, "").trim() as ClaudeModel;
    const hasConfirm = /\s+confirm$/i.test(raw);
    const account = await getClaudeAccountInfo();
    const chatKind = chatKindFromType(ctx.chat?.type);

    if (!raw) {
      if (!binding) {
        await ctx.reply(await modelsMessage(binding, account.subscriptionType, chatKind));
        return;
      }

      await ctx.reply(await modelsMessage(binding, account.subscriptionType, chatKind), {
        reply_markup: buildModelKeyboard(binding)
      });
      return;
    }

    if (!SUPPORTED_MODELS.includes(requestedModel)) {
      await ctx.reply(`Unsupported model. Use one of: ${SUPPORTED_MODELS.join(", ")}`);
      return;
    }

    if ((await app.requiresModelConfirmation(account.subscriptionType, requestedModel)) && !hasConfirm) {
      await ctx.reply(await app.buildModelWarningMessage(account.subscriptionType, requestedModel));
      return;
    }

    const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
    if (!current) {
      return;
    }

    const updated = await app.sessionService.updateTopicProfile(ctx.chat!.id, threadId, {
      model: requestedModel,
      effort: normalizeEffortForModel(requestedModel, current.effort)
    });

    await ctx.reply(
      updated
        ? [
            `${chatKind === "dm" ? "Session" : "Topic"} model set to ${updated.model}.`,
            `Effective effort: ${updated.effort}${modelSupportsEffort(updated.model) ? "" : " (ignored for this model)"}`
          ].join("\n")
        : `Unable to update ${chatKind === "dm" ? "session" : "topic"} model.`
    );
  });

  bot.command("effort", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    const binding = getTopicSession(String(ctx.chat!.id), threadId);
    const raw = commandArgs(ctx.message?.text, "effort");
    const chatKind = chatKindFromType(ctx.chat?.type);

    if (!raw) {
      if (!binding) {
        await ctx.reply(effortMessage(binding, chatKind));
        return;
      }

      await ctx.reply(effortMessage(binding, chatKind), {
        reply_markup: buildEffortKeyboard(binding)
      });
      return;
    }

    if (!SUPPORTED_EFFORTS.includes(raw as ClaudeEffort)) {
      await ctx.reply(`Unsupported effort. Use one of: ${SUPPORTED_EFFORTS.join(", ")}`);
      return;
    }

    const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
    if (!current) {
      return;
    }

    if (!modelSupportsEffort(current.model)) {
      await ctx.reply(`Effort is not configurable for ${current.model}.`);
      return;
    }

    if ((current.model === "sonnet" || current.model === "sonnet[1m]") && raw === "max") {
      await ctx.reply("`max` effort is Opus-only. Use `low`, `medium`, or `high` with Sonnet.");
      return;
    }

    const updated = await app.sessionService.updateTopicProfile(ctx.chat!.id, threadId, {
      effort: normalizeEffortForModel(current.model, raw as ClaudeEffort)
    });

    await ctx.reply(updated ? `${chatKind === "dm" ? "Session" : "Topic"} effort set to ${updated.effort}.` : `Unable to update ${chatKind === "dm" ? "session" : "topic"} effort.`);
  });

  bot.command("project", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    const binding = getTopicSession(String(ctx.chat!.id), threadId);
    const raw = commandArgs(ctx.message?.text, "project");
    const chatKind = chatKindFromType(ctx.chat?.type);

    if (!raw) {
      await ctx.reply(projectMessage(binding, chatKind));
      return;
    }

    const [subcommand, ...rest] = raw.split(/\s+/);
    const tail = rest.join(" ").trim();

    if (subcommand === "find") {
      if (!tail) {
        await ctx.reply("Usage: /project find <query>");
        return;
      }

      const matches = await findProjectMatches(config.defaultClaudeWorkdir, tail);
      if (matches.length === 0) {
        await ctx.reply(`No matching project folders found under ${config.defaultClaudeWorkdir}.`);
        return;
      }

      await ctx.reply(
        [
          `Matches under ${config.defaultClaudeWorkdir}:`,
          ...matches.map((match, index) => `${index + 1}. ${match.path} (${match.reason})`)
        ].join("\n")
      );
      return;
    }

    if (subcommand === "use") {
      if (!tail) {
        await ctx.reply("Usage: /project use <path>");
        return;
      }

      const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
      if (!current) {
        return;
      }

      const resolved = resolveProjectPath(config.defaultClaudeWorkdir, tail);
      const exists = await ensureExistingDirectory(resolved);
      if (!exists) {
        await ctx.reply(`Directory not found: ${resolved}`);
        return;
      }

      const updated = await app.sessionService.updateTopicProfile(ctx.chat!.id, threadId, {
        workdir: resolved,
        title: projectTitleFromWorkdir(resolved) ?? current.title
      });

      await ctx.reply(updated ? `${chatKind === "dm" ? "Session" : "Topic"} workdir set to ${updated.workdir}.` : `Unable to update ${chatKind === "dm" ? "session" : "topic"} workdir.`);
      return;
    }

    if (subcommand === "new") {
      if (!tail) {
        await ctx.reply("Usage: /project new <name>");
        return;
      }

      const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
      if (!current) {
        return;
      }

      const created = await createProjectDirectory(config.defaultClaudeWorkdir, tail);
      const updated = await app.sessionService.updateTopicProfile(ctx.chat!.id, threadId, {
        workdir: created,
        title: projectTitleFromWorkdir(created) ?? current.title
      });

      await ctx.reply(updated ? `Created and bound ${chatKind === "dm" ? "session" : "topic"} workdir: ${updated.workdir}` : "Unable to create project directory.");
      return;
    }

    if (subcommand === "bootstrap-identity") {
      const current = await app.requireBoundTopic(ctx.chat!.id, threadId, text => ctx.reply(text), chatKind);
      if (!current) {
        return;
      }

      const result = await bootstrapIdentityFiles(current.workdir);
      await ctx.reply(
        [
          `Bootstrapped identity files for ${displayProjectName(current.workdir)}.`,
          `CLAUDE.md: ${result.claudeMdPath}`,
          `SOUL.md: ${result.soulPath}`,
          `IDENTITY.md: ${result.identityPath}`,
          result.created.length > 0 ? `Created: ${result.created.join(", ")}` : "Created: none",
          result.updated.length > 0 ? `Updated: ${result.updated.join(", ")}` : "Updated: none",
          result.skipped.length > 0 ? `Already present: ${result.skipped.join(", ")}` : "Already present: none"
        ].join("\n")
      );
      return;
    }

    await ctx.reply("Usage: /project, /project find <query>, /project use <path>, /project new <name>, /project bootstrap-identity");
  });

  bot.command("projects", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    if (ctx.chat?.type !== "supergroup") {
      await ctx.reply(groupOnlyCommandMessage("/projects"));
      return;
    }

    if (!(await ensureForumEnabled(ctx))) {
      await ctx.reply("Topics must be enabled in this group before I can work here.");
      return;
    }

    const threadId = getThreadId(ctx);
    const binding = getTopicSession(String(ctx.chat.id), threadId);
    const activeTopics = listTopicSessions(String(ctx.chat.id))
      .filter(item => item.threadId !== threadId)
      .filter(item => item.workdir)
      .map(item => ({
        title: item.title,
        workdir: item.workdir,
        threadId: item.threadId
      }));

    const matches = await listRecentProjects(config.defaultClaudeWorkdir, {
      excludePaths: app.activeWorkdirsForChat(ctx.chat.id)
    });

    if (matches.length === 0) {
      await ctx.reply("No unbound existing projects were found under the configured root.");
      return;
    }

    const token = newActionToken();
    app.state.pendingProjectBrowsers.set(token, {
      chatId: ctx.chat.id,
      threadId,
      userId: String(ctx.from!.id),
      currentWorkdir: binding?.workdir ?? null,
      currentTitle: binding?.title ?? null,
      activeTopics,
      matches: matches.map(match => ({
        path: match.path,
        modifiedAtMs: match.modifiedAtMs,
        reason: match.reason
      }))
    });

    await ctx.reply(
      buildProjectsBrowserText({
        currentWorkdir: binding?.workdir ?? null,
        currentTitle: binding?.title ?? null,
        activeTopics,
        matches
      }, 0),
      {
        parse_mode: "HTML",
        reply_markup: buildProjectsBrowserKeyboard(token, matches, 0)
      }
    );
  });

  bot.command("account", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const account = await getClaudeAccountInfo(true);
    const policy = await getExtendedContextPolicy(account.subscriptionType);
    await ctx.reply(
      [
        `Logged in: ${account.loggedIn ? "yes" : "no"}`,
        `Auth: ${account.authMethod}`,
        `Provider: ${account.apiProvider}`,
        `Email: ${account.email ?? "unknown"}`,
        `Subscription: ${account.subscriptionType}`,
        `Checked: ${account.checkedAt}`,
        policy.summary,
        `Policy file: ${policy.filePath}`,
        `Policy source: ${policy.sourceUrl}`,
        `Policy verified: ${policy.verifiedAt}`
      ].join("\n")
    );
  });

  bot.command("policy", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const policy = await loadPolicyFile(true);
    await ctx.reply(
      [
        `Policy file: ${policy.filePath}`,
        `Verified: ${policy.verifiedAt}`,
        `Source: ${policy.sourceUrl}`,
        `Loaded: ${policy.loadedAt}`,
        ...policy.notes.map(note => `- ${note}`)
      ].join("\n")
    );
  });

  bot.command("handoff", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    const progress = await sendProgressReply(ctx, "Creating a handoff document, please wait...");
    try {
      const result = await app.sessionService.saveTopicHandoff(String(ctx.chat!.id), threadId);
      await ctx.reply(result.message);
    } finally {
      await deleteMessage(bot, progress);
    }
  });

  bot.command("reset", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    const progress = await sendProgressReply(ctx, "Resetting this topic with a fresh session, please wait...");
    try {
      await ctx.reply(await app.sessionService.resetTopicSession(ctx.chat!.id, threadId));
    } finally {
      await deleteMessage(bot, progress);
    }
  });

  bot.command("resume", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const threadId = getThreadId(ctx);
    await ctx.reply(await app.sessionService.resumeTopicSession(ctx.chat!.id, threadId));
  });

  bot.command("new", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    if (ctx.chat?.type !== "supergroup") {
      await ctx.reply(groupOnlyCommandMessage("/new"));
      return;
    }

    if (!(await ensureForumEnabled(ctx))) {
      await ctx.reply("Topics must be enabled in this group before I can work here.");
      return;
    }

    const sourceText = commandArgs(ctx.message?.text, "new") || "New project";
    const progress = await sendProgressReply(ctx, "Creating a new topic and session, please wait...");
    try {
      const binding = await app.createTopicFromSeed(ctx, sourceText);
      await sendTopicHtmlReply(bot, ctx.chat.id, binding.threadId, resultIntroHtml(binding, sourceText));
    } catch (error) {
      await sendTopicError(bot, ctx.chat!.id, getThreadId(ctx), "I couldn't create the new topic", error);
    } finally {
      await deleteMessage(bot, progress);
    }
  });
}
