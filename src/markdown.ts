import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: false
});

type MarkdownToken = ReturnType<MarkdownIt["parse"]>[number];

type RenderContext = {
  listDepth: number;
};

export function renderMarkdownToTelegramHtml(markdownText: string): string {
  const source = markdownText.trim();
  if (!source) {
    return "";
  }

  const tokens = markdown.parse(source, {});
  const html = normalizeSpacing(renderBlockTokens(tokens, { listDepth: 0 }).trim());
  return html || escapeHtml(source);
}

function renderBlockTokens(tokens: MarkdownToken[], context: RenderContext): string {
  const blocks: string[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;

    if (token.type === "inline") {
      const html = renderInlineTokens(token.children ?? []);
      if (html.trim()) {
        blocks.push(html.trim());
      }
      continue;
    }

    if (token.type === "fence" || token.type === "code_block") {
      blocks.push(renderCodeBlock(token.content, token.info));
      continue;
    }

    if (token.type === "hr") {
      continue;
    }

    if (token.type === "html_block") {
      const escaped = escapeHtml(token.content).trim();
      if (escaped) {
        blocks.push(escaped);
      }
      continue;
    }

    if (token.nesting !== 1) {
      continue;
    }

    const closeIndex = findMatchingClose(tokens, index);
    const innerTokens = tokens.slice(index + 1, closeIndex);

    switch (token.type) {
      case "paragraph_open": {
        const html = renderBlockTokens(innerTokens, context).trim();
        if (html) {
          blocks.push(html);
        }
        break;
      }
      case "heading_open": {
        const html = renderBlockTokens(innerTokens, context).trim();
        if (html) {
          blocks.push(`<b>${html}</b>`);
        }
        break;
      }
      case "bullet_list_open": {
        const html = renderList(innerTokens, context.listDepth, false, 1);
        if (html) {
          blocks.push(html);
        }
        break;
      }
      case "ordered_list_open": {
        const start = Number(token.attrGet("start") ?? "1");
        const html = renderList(innerTokens, context.listDepth, true, start);
        if (html) {
          blocks.push(html);
        }
        break;
      }
      case "blockquote_open": {
        const html = renderBlockTokens(innerTokens, context).trim();
        if (html) {
          blocks.push(
            html
              .split("\n")
              .map(line => line.trim() ? `&gt; ${line}` : "&gt;")
              .join("\n")
          );
        }
        break;
      }
      case "table_open": {
        const html = renderTable(innerTokens, context);
        if (html) {
          blocks.push(html);
        }
        break;
      }
      default: {
        const html = renderBlockTokens(innerTokens, context).trim();
        if (html) {
          blocks.push(html);
        }
        break;
      }
    }

    index = closeIndex;
  }

  return blocks.join("\n\n");
}

function renderInlineTokens(tokens: MarkdownToken[]): string {
  let html = "";

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;

    switch (token.type) {
      case "text":
        html += escapeHtml(token.content);
        break;
      case "softbreak":
      case "hardbreak":
        html += "\n";
        break;
      case "code_inline":
        html += `<code>${escapeHtml(token.content)}</code>`;
        break;
      case "html_inline":
        html += escapeHtml(token.content);
        break;
      case "image": {
        const src = token.attrGet("src");
        const alt = escapeHtml(token.content || "image");
        html += src ? `<a href="${escapeHtmlAttribute(src)}">${alt}</a>` : alt;
        break;
      }
      case "link_open": {
        const closeIndex = findMatchingClose(tokens, index);
        const href = token.attrGet("href") ?? "";
        const inner = renderInlineTokens(tokens.slice(index + 1, closeIndex)).trim() || escapeHtml(href);
        html += `<a href="${escapeHtmlAttribute(href)}">${inner}</a>`;
        index = closeIndex;
        break;
      }
      case "strong_open": {
        const closeIndex = findMatchingClose(tokens, index);
        html += `<b>${renderInlineTokens(tokens.slice(index + 1, closeIndex))}</b>`;
        index = closeIndex;
        break;
      }
      case "em_open": {
        const closeIndex = findMatchingClose(tokens, index);
        html += `<i>${renderInlineTokens(tokens.slice(index + 1, closeIndex))}</i>`;
        index = closeIndex;
        break;
      }
      case "s_open": {
        const closeIndex = findMatchingClose(tokens, index);
        html += `<s>${renderInlineTokens(tokens.slice(index + 1, closeIndex))}</s>`;
        index = closeIndex;
        break;
      }
      default:
        if (token.content) {
          html += escapeHtml(token.content);
        }
        break;
    }
  }

  return html;
}

function renderList(tokens: MarkdownToken[], depth: number, ordered: boolean, start: number): string {
  const items: string[] = [];
  let counter = start;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.type !== "list_item_open") {
      continue;
    }

    const closeIndex = findMatchingClose(tokens, index);
    const inner = renderBlockTokens(tokens.slice(index + 1, closeIndex), { listDepth: depth + 1 }).trim();
    const marker = ordered ? `${counter}.` : "•";
    items.push(formatListItem(inner, depth, marker));
    counter += 1;
    index = closeIndex;
  }

  return items.join("\n");
}

function formatListItem(content: string, depth: number, marker: string): string {
  const indent = "  ".repeat(depth);
  const childIndent = "  ".repeat(depth + 1);
  const continuationIndent = indent + " ".repeat(marker.length + 1);
  const lines = content.split("\n").filter(line => line.trim().length > 0);

  if (lines.length === 0) {
    return `${indent}${marker}`;
  }

  return lines
    .map((line, index) => {
      if (index === 0) {
        return `${indent}${marker} ${line}`;
      }

      if (line.startsWith(childIndent)) {
        return line;
      }

      return `${continuationIndent}${line}`;
    })
    .join("\n");
}

function renderTable(tokens: MarkdownToken[], context: RenderContext): string {
  const rows: string[] = [];
  let inHeader = false;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;

    if (token.type === "thead_open") {
      inHeader = true;
      continue;
    }

    if (token.type === "thead_close") {
      inHeader = false;
      continue;
    }

    if (token.type !== "tr_open") {
      continue;
    }

    const closeIndex = findMatchingClose(tokens, index);
    const cells: string[] = [];

    for (let cellIndex = index + 1; cellIndex < closeIndex; cellIndex += 1) {
      const cell = tokens[cellIndex]!;
      if (cell.type !== "th_open" && cell.type !== "td_open") {
        continue;
      }

      const cellCloseIndex = findMatchingClose(tokens, cellIndex);
      const cellHtml = renderBlockTokens(tokens.slice(cellIndex + 1, cellCloseIndex), context).trim();
      cells.push(inHeader ? `<b>${cellHtml}</b>` : cellHtml);
      cellIndex = cellCloseIndex;
    }

    if (cells.length > 0) {
      rows.push(cells.join(" | "));
    }

    index = closeIndex;
  }

  return rows.join("\n");
}

function renderCodeBlock(content: string, info: string): string {
  const language = info.trim().split(/\s+/)[0];
  const escaped = escapeHtml(content.replace(/\n$/, ""));

  if (language) {
    return `<pre><code class="language-${escapeHtmlAttribute(language)}">${escaped}</code></pre>`;
  }

  return `<pre><code>${escaped}</code></pre>`;
}

function findMatchingClose(tokens: MarkdownToken[], startIndex: number): number {
  let level = 0;

  for (let index = startIndex; index < tokens.length; index += 1) {
    level += tokens[index]!.nesting;
    if (index > startIndex && level === 0) {
      return index;
    }
  }

  return startIndex;
}

function normalizeSpacing(html: string): string {
  return html
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(text: string): string {
  return escapeHtml(text).replace(/"/g, "&quot;");
}
