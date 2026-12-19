/** Import/export mapping and validation (FUN-096, FUN-097). */

import {
  type BlockRecord,
  type BlockType,
  blockToPlainText,
  isSafeUrl,
  RICH_TEXT_COLORS,
  type RichTextSpan,
  textToRichText,
} from "./blocks";
import { dateMentionInfo } from "./mentions";

export interface ParsedBlock {
  type: BlockType;
  richText?: RichTextSpan[];
  content: Record<string, unknown>;
}

export interface PortableExport {
  format: "lume-portable-export";
  version: 1;
  exportedAt: string;
  workspace: { id: string; name: string };
  pages: Array<{
    id: string;
    title: string;
    parentId: string | null;
    icon?: string | null;
    archivedAt?: string | null;
    blocks: ParsedBlock[];
  }>;
  databases?: Array<{ id: string; name: string; properties: unknown[]; records: unknown[] }>;
}

export interface CsvParseResult {
  headers: string[];
  rows: Array<Record<string, string>>;
}

/** Parses CSV (RFC 4180-style quoting) used by database import (VFY-TC-017). */
export function parseCsv(input: string): CsvParseResult {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const text = input.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell !== "")) rows.push(row);
  }
  if (inQuotes) throw new Error("Invalid CSV: unclosed quotes");
  const headers = rows[0]?.map((header) => header.trim()) ?? [];
  if (headers.length === 0) return { headers: [], rows: [] };
  if (new Set(headers).size !== headers.length) throw new Error("Invalid CSV: duplicate headers");
  const records: Array<Record<string, string>> = [];
  for (const cells of rows.slice(1)) {
    if (cells.length > headers.length) throw new Error("Invalid CSV: row has more columns than the header");
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = cells[index] ?? "";
    });
    records.push(record);
  }
  return { headers, rows: records };
}

export function toCsv(rows: ReadonlyArray<Record<string, unknown>>, columns?: readonly string[]): string {
  const headers = columns ? [...columns] : [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const csvEscape = (value: unknown): string => {
    if (value === null || value === undefined) return "";
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) lines.push(headers.map((header) => csvEscape(row[header])).join(","));
  return `${lines.join("\n")}\n`;
}

/** Parses inline Markdown into rich text spans. */
export function parseInlineMarkdown(text: string): RichTextSpan[] {
  const spans: RichTextSpan[] = [];
  const pattern =
    /(\*\*\*[^*\n]+\*\*\*|___[^_\n]+___|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|~~[^~\n]+~~|\[[^\]]+\]\((?:[^()]+|\([^)]*\))*\)|<https?:\/\/[^>\s]+>)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) spans.push({ text: text.slice(lastIndex, match.index) });
    const token = match[0];
    if (token.startsWith("***") || token.startsWith("___")) {
      spans.push({ text: token.slice(3, -3), annotations: { bold: true, italic: true } });
    } else if (token.startsWith("**") || token.startsWith("__")) {
      spans.push({ text: token.slice(2, -2), annotations: { bold: true } });
    } else if (token.startsWith("`")) {
      spans.push({ text: token.slice(1, -1), annotations: { code: true } });
    } else if (token.startsWith("~~")) {
      spans.push({ text: token.slice(2, -2), annotations: { strikethrough: true } });
    } else if (token.startsWith("<")) {
      const url = token.slice(1, -1);
      if (isSafeUrl(url)) spans.push({ text: url, link: { url } });
      else spans.push({ text: token });
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch && isSafeUrl(linkMatch[2]!)) {
        spans.push({ text: linkMatch[1]!, link: { url: linkMatch[2]! } });
      } else {
        spans.push({ text: token });
      }
    } else {
      spans.push({ text: token.slice(1, -1), annotations: { italic: true } });
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) spans.push({ text: text.slice(lastIndex) });
  return spans.length > 0 ? spans : [];
}

/** Converts Lume-flavored Markdown into blocks (FUN-096). */
export function markdownToBlocks(markdown: string): ParsedBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ParsedBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.startsWith("```")) {
      const language = line.slice(3).trim() || "plain text";
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index]!.startsWith("```")) {
        code.push(lines[index]!);
        index += 1;
      }
      index += 1;
      blocks.push({
        type: "code",
        richText: textToRichText(code.join("\n")),
        content: { language, code: code.join("\n") },
      });
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      const level = Math.min(4, line.match(/^#+/)?.[0].length ?? 1);
      const type = `heading_${level}` as BlockType;
      blocks.push({
        type,
        richText: parseInlineMarkdown(line.replace(/^#{1,6}\s+/, "")),
        content: {},
      });
      index += 1;
      continue;
    }
    if (/^(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+/.test(line)) {
      const checked = /\[[xX]\]/.test(line);
      blocks.push({
        type: "to_do",
        richText: parseInlineMarkdown(line.replace(/^(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+/, "")),
        content: { checked },
      });
      index += 1;
      continue;
    }
    if (/^[-*+]\s+/.test(line)) {
      blocks.push({
        type: "bulleted_list_item",
        richText: parseInlineMarkdown(line.replace(/^[-*+]\s+/, "")),
        content: {},
      });
      index += 1;
      continue;
    }
    if (/^\d+[.)]\s+/.test(line)) {
      blocks.push({
        type: "numbered_list_item",
        richText: parseInlineMarkdown(line.replace(/^\d+[.)]\s+/, "")),
        content: {},
      });
      index += 1;
      continue;
    }
    if (line.startsWith("> ")) {
      blocks.push({ type: "quote", richText: parseInlineMarkdown(line.slice(2)), content: {} });
      index += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push({ type: "divider", content: {} });
      index += 1;
      continue;
    }
    if (
      line.trim().includes("|") &&
      index + 1 < lines.length &&
      /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1]!.trim())
    ) {
      const parseRow = (rowLine: string) =>
        rowLine
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());
      const rows: string[][] = [parseRow(line)];
      index += 2;
      while (index < lines.length && lines[index]!.trim() !== "" && lines[index]!.includes("|")) {
        rows.push(parseRow(lines[index]!));
        index += 1;
      }
      blocks.push({ type: "table", richText: [], content: { rows } });
      continue;
    }
    if (/^\$\$.+\$\$$/.test(line.trim())) {
      blocks.push({ type: "equation", content: { expression: line.trim().slice(2, -2) } });
      index += 1;
      continue;
    }
    if (/^!\[([^\]]*)\]\(([^)]+)\)$/.test(line.trim())) {
      const match = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line.trim())!;
      if (isSafeUrl(match[2]!)) {
        blocks.push({ type: "image", content: { url: match[2]!, caption: match[1] ?? "" } });
      }
      index += 1;
      continue;
    }
    if (line.trim() === "") {
      index += 1;
      continue;
    }
    const paragraph = [line.trim()];
    index += 1;
    while (
      index < lines.length &&
      lines[index]!.trim() !== "" &&
      !/^(#{1,4}\s|[-*+]\s|\d+[.)]\s|>\s|```)/.test(lines[index]!)
    ) {
      paragraph.push(lines[index]!.trim());
      index += 1;
    }
    blocks.push({
      type: "paragraph",
      richText: parseInlineMarkdown(paragraph.join(" ")),
      content: {},
    });
  }
  return blocks;
}

export function spansToMarkdown(spans: readonly RichTextSpan[] | undefined): string {
  if (!spans) return "";
  return spans
    .map((span) => {
      let text = span.text;
      if (span.annotations?.code) text = `\`${text}\``;
      if (span.annotations?.bold) text = `**${text}**`;
      if (span.annotations?.italic) text = `*${text}*`;
      if (span.annotations?.strikethrough) text = `~~${text}~~`;
      if (span.mention?.type === "page" && span.mention.id) {
        text = `[${text}](/app/page/${span.mention.id})`;
      } else if (span.link?.url) {
        text = `[${text}](${span.link.url})`;
      }
      return text;
    })
    .join("");
}

export function blocksToMarkdown(blocks: readonly (BlockRecord | ParsedBlock)[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "heading_1":
        lines.push(`# ${spansToMarkdown(block.richText)}`);
        break;
      case "heading_2":
        lines.push(`## ${spansToMarkdown(block.richText)}`);
        break;
      case "heading_3":
        lines.push(`### ${spansToMarkdown(block.richText)}`);
        break;
      case "heading_4":
        lines.push(`#### ${spansToMarkdown(block.richText)}`);
        break;
      case "bulleted_list_item":
        lines.push(`- ${spansToMarkdown(block.richText)}`);
        break;
      case "numbered_list_item":
        lines.push(`1. ${spansToMarkdown(block.richText)}`);
        break;
      case "to_do":
        lines.push(`- [${block.content.checked ? "x" : " "}] ${spansToMarkdown(block.richText)}`);
        break;
      case "quote":
        lines.push(`> ${spansToMarkdown(block.richText)}`);
        break;
      case "callout":
        lines.push(`> ${spansToMarkdown(block.richText) || String(block.content.text ?? "")}`);
        break;
      case "divider":
        lines.push("---");
        break;
      case "code":
        lines.push(
          `\`\`\`${String(block.content.language ?? "plain text")}\n${String(block.content.code ?? blockToPlainText(block as BlockRecord))}\n\`\`\``,
        );
        break;
      case "equation":
        lines.push(`$$${String(block.content.expression ?? "")}$$`);
        break;
      case "image":
        lines.push(`![${String(block.content.caption ?? "")}](${String(block.content.url ?? "")})`);
        break;
      case "table": {
        const rows = Array.isArray(block.content.rows) ? (block.content.rows as string[][]) : [];
        if (rows.length > 0) {
          lines.push(`| ${rows[0]!.join(" | ")} |`);
          lines.push(`| ${rows[0]!.map(() => "---").join(" | ")} |`);
          for (const row of rows.slice(1)) lines.push(`| ${row.join(" | ")} |`);
        }
        break;
      }
      default: {
        const text = spansToMarkdown(block.richText) || blockToPlainText(block as BlockRecord);
        if (text) lines.push(text);
      }
    }
  }
  return `${lines.join("\n\n")}\n`;
}

/** Very small HTML-to-blocks converter for pasted/imported HTML. */
export function htmlToBlocks(html: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const cleaned = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
  const tokenPattern = /<(h[1-6]|p|li|blockquote|pre|hr)[^>]*>([\s\S]*?)<\/\1>|<hr\s*\/?>/gi;
  let match: RegExpExecArray | null;
  let found = false;
  while ((match = tokenPattern.exec(cleaned)) !== null) {
    found = true;
    const tag = (match[1] ?? "hr").toLowerCase();
    const inner = match[2] ?? "";
    const text = decodeHtml(stripTags(inner)).trim();
    if (tag === "hr") {
      blocks.push({ type: "divider", content: {} });
      continue;
    }
    if (tag === "pre") {
      blocks.push({
        type: "code",
        richText: textToRichText(text),
        content: { language: "plain text", code: text },
      });
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Math.min(Number(tag.slice(1)), 4);
      blocks.push({
        type: `heading_${level}` as BlockType,
        richText: parseInlineMarkdown(text),
        content: {},
      });
      continue;
    }
    if (tag === "li") {
      blocks.push({ type: "bulleted_list_item", richText: parseInlineMarkdown(text), content: {} });
      continue;
    }
    if (tag === "blockquote") {
      blocks.push({ type: "quote", richText: parseInlineMarkdown(text), content: {} });
      continue;
    }
    if (text) blocks.push({ type: "paragraph", richText: parseInlineMarkdown(text), content: {} });
  }
  if (!found) {
    const text = decodeHtml(stripTags(cleaned)).trim();
    if (text) {
      for (const paragraph of text.split(/\n{2,}/)) {
        if (paragraph.trim())
          blocks.push({
            type: "paragraph",
            richText: textToRichText(paragraph.trim()),
            content: {},
          });
      }
    }
  }
  return blocks;
}

function stripTags(html: string): string {
  return html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
}

function decodeHtml(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/** Validates a portable import payload, rejecting unsafe links and malformed blocks. */
export function validatePortableExport(payload: unknown): string[] {
  const errors: string[] = [];
  if (typeof payload !== "object" || payload === null) return ["Invalid payload"];
  const data = payload as Record<string, unknown>;
  if (data.format !== "lume-portable-export") errors.push("Unrecognized format (expected lume-portable-export)");
  if (data.version !== 1) errors.push("Unsupported export version");
  if (!Array.isArray(data.pages)) errors.push("pages must be a list");
  else {
    data.pages.forEach((page, pageIndex) => {
      if (typeof page !== "object" || page === null) {
        errors.push(`Invalid page ${pageIndex}`);
        return;
      }
      const record = page as Record<string, unknown>;
      if (typeof record.title !== "string") errors.push(`Page ${pageIndex} has no title`);
      if (!Array.isArray(record.blocks)) {
        errors.push(`Page ${pageIndex} has no blocks`);
        return;
      }
      record.blocks.forEach((block, blockIndex) => {
        if (typeof block !== "object" || block === null) {
          errors.push(`Invalid block ${blockIndex} on page ${pageIndex}`);
          return;
        }
        const blockRecord = block as Record<string, unknown>;
        if (typeof blockRecord.type !== "string") {
          errors.push(`Block ${blockIndex} has no type`);
          return;
        }
        if (blockRecord.richText && !Array.isArray(blockRecord.richText)) {
          errors.push(`Block ${blockIndex} has invalid richText`);
          return;
        }
        for (const span of (blockRecord.richText as RichTextSpan[] | undefined) ?? []) {
          if (span.link && !isSafeUrl(span.link.url)) errors.push(`Block ${blockIndex} contains an unsafe link`);
        }
        const content = blockRecord.content as Record<string, unknown> | undefined;
        if (content && typeof content.url === "string" && !isSafeUrl(content.url)) {
          errors.push(`Block ${blockIndex} contains an unsafe URL`);
        }
      });
    });
  }
  return errors;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function spansToHtml(spans: readonly RichTextSpan[] | undefined): string {
  if (!spans) return "";
  return spans
    .map((span) => {
      let html = escapeHtml(span.text).replace(/\n/g, "<br>");
      if (span.annotations?.code) html = `<code>${html}</code>`;
      if (span.annotations?.bold) html = `<strong>${html}</strong>`;
      if (span.annotations?.italic) html = `<em>${html}</em>`;
      if (span.annotations?.underline) html = `<u>${html}</u>`;
      if (span.annotations?.strikethrough) html = `<s>${html}</s>`;
      const backgroundColor = span.annotations?.backgroundColor;
      if (
        backgroundColor &&
        backgroundColor !== "default" &&
        (RICH_TEXT_COLORS as readonly string[]).includes(backgroundColor)
      ) {
        html = `<span style="background-color: var(--color-block-bg-${backgroundColor}); border-radius: 3px">${html}</span>`;
      }
      const color = span.annotations?.color;
      if (color && color !== "default" && (RICH_TEXT_COLORS as readonly string[]).includes(color)) {
        html = `<span style="color: var(--color-block-text-${color})">${html}</span>`;
      }
      if (span.mention?.type === "page" && span.mention.id && /^[A-Za-z0-9_-]+$/.test(span.mention.id)) {
        html = `<a href="/app/page/${span.mention.id}" class="inline-page-mention">${html}</a>`;
      } else if (span.mention?.type === "date") {
        const info = dateMentionInfo(span.mention.date);
        html = `<span class="inline-date-mention" data-mention-date="${escapeHtml(info.key)}">${escapeHtml(info.label)}</span>`;
      } else if (span.mention?.type === "user" && span.mention.id && /^[A-Za-z0-9_-]+$/.test(span.mention.id)) {
        html = `<span class="inline-user-mention" data-mention-user-id="${escapeHtml(span.mention.id)}">${html}</span>`;
      } else if (span.link?.url && isSafeUrl(span.link.url)) {
        html = `<a href="${escapeHtml(span.link.url)}" rel="noopener noreferrer">${html}</a>`;
      }
      return html;
    })
    .join("");
}

export function blocksToHtml(blocks: readonly (BlockRecord | ParsedBlock)[]): string {
  return blocks
    .map((block) => {
      const inner = spansToHtml(block.richText) || escapeHtml(blockToPlainText(block as BlockRecord));
      switch (block.type) {
        case "heading_1":
          return `<h1>${inner}</h1>`;
        case "heading_2":
          return `<h2>${inner}</h2>`;
        case "heading_3":
          return `<h3>${inner}</h3>`;
        case "heading_4":
          return `<h4>${inner}</h4>`;
        case "bulleted_list_item":
          return `<ul><li>${inner}</li></ul>`;
        case "numbered_list_item":
          return `<ol><li>${inner}</li></ol>`;
        case "to_do":
          return `<p><input type="checkbox" disabled ${block.content.checked ? "checked" : ""}> ${inner}</p>`;
        case "quote":
          return `<blockquote>${inner}</blockquote>`;
        case "callout":
          return `<aside class="callout">${inner}</aside>`;
        case "divider":
          return "<hr>";
        case "toggle": {
          const children =
            "children" in block && block.children && block.children.length > 0 ? blocksToHtml(block.children) : "";
          return `<details><summary>${inner}</summary>${children}</details>`;
        }
        case "code":
          return `<pre><code>${escapeHtml(String(block.content.code ?? ""))}</code></pre>`;
        case "equation":
          return `<p class="equation">${escapeHtml(String(block.content.expression ?? ""))}</p>`;
        case "image":
          return `<figure><img src="${escapeHtml(String(block.content.url ?? ""))}" alt="${escapeHtml(String(block.content.caption ?? ""))}"><figcaption>${escapeHtml(String(block.content.caption ?? ""))}</figcaption></figure>`;
        default:
          return `<p>${inner}</p>`;
      }
    })
    .join("\n");
}
