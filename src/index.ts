import { Bot, Context, GrammyError, HttpError } from "grammy";
import { getClaudeAccountInfo } from "./account";
import { config } from "./config";
import { createOrchestrator } from "./bot/orchestrator";
import { registerCommandHandlers } from "./bot/handlers/commands";
import { registerCallbackHandlers } from "./bot/handlers/callbacks";
import { registerMessageHandlers } from "./bot/handlers/messages";

const bot = new Bot<Context>(config.telegramBotToken);
const app = createOrchestrator(bot);

bot.use(async (ctx, next) => {
  const message = ctx.message ?? ctx.editedMessage;
  console.log("Incoming update", {
    updateId: ctx.update.update_id,
    chatId: ctx.chat?.id,
    chatType: ctx.chat?.type,
    isForum: (ctx.chat as { is_forum?: boolean } | undefined)?.is_forum ?? false,
    threadId: message?.message_thread_id,
    fromId: ctx.from?.id,
    senderChatId: message?.sender_chat?.id,
    text: "text" in (message ?? {}) ? message?.text : undefined
  });
  await next();
});

registerCommandHandlers(bot, app);
registerCallbackHandlers(bot, app);
registerMessageHandlers(bot, app);

bot.catch(err => {
  const ctx = err.ctx;
  console.error(`Telegram update ${ctx.update.update_id} failed`, err.error);

  if (err.error instanceof GrammyError) {
    console.error("Telegram API error:", err.error.description);
    return;
  }

  if (err.error instanceof HttpError) {
    console.error("HTTP error:", err.error);
  }
});

console.log("Starting Telegram Claude orchestrator...");
void getClaudeAccountInfo().then(account => {
  console.log(`Detected Claude subscription: ${account.subscriptionType}`);
}).catch(error => {
  console.warn("Failed to read Claude auth status:", error);
});

try {
  await bot.start();
} catch (error) {
  if (error instanceof GrammyError && error.error_code === 409) {
    console.error("Telegram polling conflict: another process is already using this bot token.");
    console.error("Stop the official Claude Telegram plugin or any other running bot instance, then retry.");
    process.exit(1);
  }

  throw error;
}
