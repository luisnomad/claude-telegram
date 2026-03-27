import type { Bot, Context } from "grammy";
import { config } from "./config";

export type AccessDecision =
  | { kind: "allow"; scope: "dm" | "group" }
  | { kind: "ignore"; reason: string }
  | { kind: "leave"; reason: string };

export function decideAccess(ctx: Context): AccessDecision {
  const chat = ctx.chat;
  const from = ctx.from;
  const senderChatId = ctx.message?.sender_chat?.id ?? ctx.editedMessage?.sender_chat?.id;

  if (!chat || !from) {
    console.warn("Ignoring update without usable sender", {
      chatId: chat?.id,
      chatType: chat?.type,
      fromId: from?.id,
      senderChatId
    });
    return { kind: "ignore", reason: "missing-chat-or-sender" };
  }

  const chatId = String(chat.id);
  const userId = String(from.id);

  if (chat.type === "private") {
    if (!config.allowedUserIds.has(userId)) {
      console.warn("Ignoring unauthorized DM user", { chatId, userId });
      return { kind: "ignore", reason: "unauthorized-dm-user" };
    }

    console.log("Allowing DM update", { chatId, userId });
    return { kind: "allow", scope: "dm" };
  }

  if (chat.type !== "supergroup" && chat.type !== "group") {
    console.warn("Ignoring unsupported chat type", { chatId, chatType: chat.type, userId });
    return { kind: "ignore", reason: "unsupported-chat-type" };
  }

  if (!config.allowedGroupIds.has(chatId)) {
    console.warn("Group not allowlisted", { chatId, userId, senderChatId });
    return { kind: "leave", reason: "unauthorized-group" };
  }

  if (!config.allowedUserIds.has(userId)) {
    console.warn("Ignoring unauthorized group user", { chatId, userId, senderChatId });
    return { kind: "ignore", reason: "unauthorized-group-user" };
  }

  console.log("Allowing group update", { chatId, userId, senderChatId });
  return { kind: "allow", scope: "group" };
}

export async function enforceAccess(bot: Bot, ctx: Context, decision: AccessDecision): Promise<boolean> {
  if (decision.kind === "leave" && ctx.chat) {
    console.warn(`Leaving unauthorized group ${ctx.chat.id}: ${decision.reason}`);
    await bot.api.leaveChat(ctx.chat.id).catch(() => {});
    return false;
  }

  return decision.kind === "allow";
}
