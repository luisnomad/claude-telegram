import { Bot, Context, InlineKeyboard } from "grammy";
import { renderMarkdownToTelegramHtml } from "../markdown";

export type SentMessageRef = {
  chatId: number | string;
  messageId: number;
};

const TELEGRAM_SAFE_HTML_LIMIT = 3500;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function htmlBold(text: string): string {
  return `<b>${escapeHtml(text)}</b>`;
}

export function htmlCode(text: string): string {
  return `<code>${escapeHtml(text)}</code>`;
}

export async function sendTopicReply(
  bot: Bot<Context>,
  chatId: number | string,
  threadId: number,
  text: string
): Promise<SentMessageRef> {
  const params = threadId === 1 ? {} : { message_thread_id: threadId };
  const sent = await bot.api.sendMessage(chatId, text, params);
  return {
    chatId: sent.chat.id,
    messageId: sent.message_id
  };
}

export async function sendTopicHtmlReply(
  bot: Bot<Context>,
  chatId: number | string,
  threadId: number,
  html: string,
  replyMarkup?: InlineKeyboard
): Promise<SentMessageRef> {
  const params = threadId === 1 ? {} : { message_thread_id: threadId };
  const sent = await bot.api.sendMessage(chatId, html, {
    ...params,
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
  return {
    chatId: sent.chat.id,
    messageId: sent.message_id
  };
}

export async function sendTopicClaudeReply(
  bot: Bot<Context>,
  chatId: number | string,
  threadId: number,
  markdown: string
): Promise<SentMessageRef> {
  const html = renderMarkdownToTelegramHtml(markdown);
  if (html) {
    return sendTopicHtmlReplyChunks(bot, chatId, threadId, html);
  }

  return sendTopicReplyChunks(bot, chatId, threadId, markdown);
}

export async function sendProgressReply(ctx: Context, text: string): Promise<SentMessageRef> {
  const sent = await ctx.reply(text);
  return {
    chatId: sent.chat.id,
    messageId: sent.message_id
  };
}

export async function sendProgressHtmlReply(ctx: Context, html: string): Promise<SentMessageRef> {
  const sent = await ctx.reply(html, { parse_mode: "HTML" });
  return {
    chatId: sent.chat.id,
    messageId: sent.message_id
  };
}

export async function sendProgressClaudeReply(ctx: Context, markdown: string): Promise<SentMessageRef> {
  const html = renderMarkdownToTelegramHtml(markdown);
  if (html) {
    return sendProgressHtmlReplyChunks(ctx, html);
  }

  return sendProgressReplyChunks(ctx, markdown);
}

export async function deleteMessage(bot: Bot<Context>, ref: SentMessageRef | null | undefined): Promise<void> {
  if (!ref) {
    return;
  }

  await bot.api.deleteMessage(ref.chatId, ref.messageId).catch(() => {});
}

export async function sendTopicError(
  bot: Bot<Context>,
  chatId: number | string,
  threadId: number,
  context: string,
  error: unknown
): Promise<void> {
  const detail = error instanceof Error ? error.message.trim().split("\n")[0] : String(error);
  const lines = [
    `<b>${escapeHtml(context)}</b>`,
    "Please try again."
  ];

  if (detail) {
    lines.push(`Reason: ${htmlCode(detail.slice(0, 300))}`);
  }

  await sendTopicHtmlReply(bot, chatId, threadId, lines.join("\n"));
}

export async function editMessageHtml(ctx: Context, html: string, replyMarkup?: InlineKeyboard): Promise<void> {
  await ctx.editMessageText(html, {
    parse_mode: "HTML",
    ...(replyMarkup ? { reply_markup: replyMarkup } : {})
  });
}

export async function sendTopicHtmlReplyChunks(
  bot: Bot<Context>,
  chatId: number | string,
  threadId: number,
  html: string
): Promise<SentMessageRef> {
  const chunks = splitTelegramHtml(html);
  let last: SentMessageRef | null = null;
  for (const chunk of chunks) {
    last = await sendTopicHtmlReply(bot, chatId, threadId, chunk);
  }
  return last ?? sendTopicHtmlReply(bot, chatId, threadId, html);
}

export async function sendTopicReplyChunks(
  bot: Bot<Context>,
  chatId: number | string,
  threadId: number,
  text: string
): Promise<SentMessageRef> {
  const chunks = splitPlainText(text);
  let last: SentMessageRef | null = null;
  for (const chunk of chunks) {
    last = await sendTopicReply(bot, chatId, threadId, chunk);
  }
  return last ?? sendTopicReply(bot, chatId, threadId, text);
}

export async function sendProgressHtmlReplyChunks(ctx: Context, html: string): Promise<SentMessageRef> {
  const chunks = splitTelegramHtml(html);
  let last: SentMessageRef | null = null;
  for (const chunk of chunks) {
    last = await sendProgressHtmlReply(ctx, chunk);
  }
  return last ?? sendProgressHtmlReply(ctx, html);
}

export async function sendProgressReplyChunks(ctx: Context, text: string): Promise<SentMessageRef> {
  const chunks = splitPlainText(text);
  let last: SentMessageRef | null = null;
  for (const chunk of chunks) {
    last = await sendProgressReply(ctx, chunk);
  }
  return last ?? sendProgressReply(ctx, text);
}

function splitTelegramHtml(html: string): string[] {
  if (html.length <= TELEGRAM_SAFE_HTML_LIMIT) {
    return [html];
  }

  const blocks = html.split(/\n\n+/).filter(Boolean);
  const chunks: string[] = [];
  let current = "";

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) {
      chunks.push(trimmed);
    }
    current = "";
  };

  for (const block of blocks) {
    const candidates = splitOversizedHtmlBlock(block);
    for (const candidate of candidates) {
      const next = current ? `${current}\n\n${candidate}` : candidate;
      if (next.length <= TELEGRAM_SAFE_HTML_LIMIT) {
        current = next;
      } else {
        pushCurrent();
        if (candidate.length <= TELEGRAM_SAFE_HTML_LIMIT) {
          current = candidate;
        } else {
          chunks.push(candidate.slice(0, TELEGRAM_SAFE_HTML_LIMIT));
        }
      }
    }
  }

  pushCurrent();
  return chunks.length > 0 ? chunks : splitPlainText(html);
}

function splitOversizedHtmlBlock(block: string): string[] {
  if (block.length <= TELEGRAM_SAFE_HTML_LIMIT) {
    return [block];
  }

  const codeMatch = block.match(/^<pre><code(?: class="[^"]+")?>([\s\S]*)<\/code><\/pre>$/);
  if (codeMatch) {
    const openTag = block.match(/^<pre><code(?: class="[^"]+")?>/)?.[0] ?? "<pre><code>";
    const content = codeMatch[1] ?? "";
    const closeTag = "</code></pre>";
    const budget = TELEGRAM_SAFE_HTML_LIMIT - openTag.length - closeTag.length;
    return splitByBudget(content, budget).map(part => `${openTag}${part}</code></pre>`);
  }

  return splitPlainText(block, TELEGRAM_SAFE_HTML_LIMIT);
}

function splitPlainText(text: string, budget = TELEGRAM_SAFE_HTML_LIMIT): string[] {
  if (text.length <= budget) {
    return [text];
  }

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > budget) {
    let cut = remaining.lastIndexOf("\n", budget);
    if (cut < Math.floor(budget * 0.5)) {
      cut = remaining.lastIndexOf(" ", budget);
    }
    if (cut < Math.floor(budget * 0.5)) {
      cut = budget;
    }
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trimStart();
  }

  if (remaining.trim()) {
    chunks.push(remaining.trim());
  }

  return chunks;
}

function splitByBudget(text: string, budget: number): string[] {
  const parts: string[] = [];
  let remaining = text;

  while (remaining.length > budget) {
    let cut = remaining.lastIndexOf("\n", budget);
    if (cut < Math.floor(budget * 0.5)) {
      cut = budget;
    }
    parts.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut);
  }

  if (remaining) {
    parts.push(remaining);
  }

  return parts;
}
