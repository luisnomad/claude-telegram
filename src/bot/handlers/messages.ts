import { Bot, Context } from "grammy";
import { config } from "../../config";
import { getTopicSession, listTopicSessions } from "../../db";
import { GENERAL_THREAD_ID, getThreadId, isForumSupergroup, isGeneralTopic } from "../../topic";
import type { Orchestrator } from "../orchestrator";
import {
  deleteMessage,
  sendProgressClaudeReply,
  sendProgressHtmlReply,
  sendProgressReply,
  sendTopicError,
  sendTopicReply
} from "../telegram";
import {
  buildContextWarningHtml,
  buildContextWarningKeyboard,
  resultIntroHtml
} from "../ui";
import { newActionToken, nowIso, topicInitKey } from "../state";

export function registerMessageHandlers(bot: Bot<Context>, app: Orchestrator): void {
  bot.on("message:text", async ctx => {
    if (!(await app.ensureAuthorized(ctx))) {
      return;
    }

    const text = ctx.message.text.trim();
    if (text.startsWith("/")) {
      return;
    }

    if (ctx.chat?.type === "supergroup") {
      if (!isForumSupergroup(ctx)) {
        await ctx.reply("Topics must be enabled in this group before I can work here.");
        return;
      }

      const threadId = getThreadId(ctx);

      if (isGeneralTopic(threadId)) {
        await app.promptGeneralLauncher(ctx, text);
        return;
      }

      const init = app.state.pendingTopicInitializations.get(topicInitKey(ctx.chat.id, threadId));
      if (init) {
        init.queuedPrompts.push(text);
        if (!init.notifiedAt) {
          init.notifiedAt = nowIso();
          await sendTopicReply(
            bot,
            ctx.chat.id,
            threadId,
            "This topic is still starting up. I queued your message and will process it as soon as the session is ready."
          );
        }
        return;
      }

      const binding = await app.requireBoundTopic(
        ctx.chat.id,
        threadId,
        message => sendTopicReply(bot, ctx.chat!.id, threadId, message)
      );
      if (!binding) {
        return;
      }

      const progress = await sendTopicReply(bot, ctx.chat.id, threadId, "Working on it, please wait...");
      try {
        const result = await app.sessionService.continueTopicTurn(ctx.chat.id, binding, text);
        const updatedBinding = getTopicSession(String(ctx.chat.id), threadId) ?? binding;
        await app.handleTurnOutcome(ctx.chat.id, threadId, updatedBinding, String(ctx.from!.id), result, binding, text);
      } catch (error) {
        await sendTopicError(bot, ctx.chat.id, threadId, "I couldn't finish that turn", error);
      } finally {
        await deleteMessage(bot, progress);
      }
      return;
    }

    if (ctx.chat?.type === "private") {
      const sessions = listTopicSessions(String(ctx.from!.id));
      if (sessions.length === 0) {
        const progress = await sendProgressReply(ctx, "Creating a new private session, please wait...");
        try {
          const binding = await app.sessionService.createSessionForTopic(ctx.from!.id, GENERAL_THREAD_ID, "Direct session", text);
          await sendProgressHtmlReply(ctx, resultIntroHtml(binding, text));
        } catch (error) {
          await sendTopicError(bot, ctx.from!.id, GENERAL_THREAD_ID, "I couldn't start the private session", error);
        } finally {
          await deleteMessage(bot, progress);
        }
        return;
      }

      const latest = sessions[0]!;
      const progress = await sendProgressReply(ctx, "Working on it, please wait...");
      try {
        const result = await app.sessionService.continueTopicTurn(ctx.from!.id, latest, text);
        if (!config.claudeDangerouslySkipPermissions && result.permissionDenials.length > 0) {
          const updatedBinding = getTopicSession(String(ctx.from!.id), GENERAL_THREAD_ID) ?? latest;
          await app.handleTurnOutcome(
            ctx.from!.id,
            GENERAL_THREAD_ID,
            updatedBinding,
            String(ctx.from!.id),
            {
              ...result,
              text: ""
            },
            latest,
            text
          );
        } else if (!result.text.trim()) {
          await ctx.reply("Claude completed the turn but did not return a visible reply.");
        } else {
          await sendProgressClaudeReply(ctx, result.text);
          const updatedBinding = getTopicSession(String(ctx.from!.id), GENERAL_THREAD_ID) ?? latest;
          if (!latest.warning && updatedBinding.warning) {
            const token = newActionToken();
            app.state.pendingTopicActions.set(token, {
              chatId: String(ctx.from!.id),
              threadId: GENERAL_THREAD_ID,
              userId: String(ctx.from!.id),
              action: "handoff_reset",
              createdAt: nowIso()
            });
            await ctx.reply(buildContextWarningHtml(updatedBinding), {
              parse_mode: "HTML",
              reply_markup: buildContextWarningKeyboard(token)
            });
          }
        }
      } catch (error) {
        await sendTopicError(bot, ctx.from!.id, GENERAL_THREAD_ID, "I couldn't finish that turn", error);
      } finally {
        await deleteMessage(bot, progress);
      }
    }
  });
}
