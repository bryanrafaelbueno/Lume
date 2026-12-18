export interface ParsedMailBody {
  text: string;
  html: string | null;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(x?[0-9a-f]+);/gi, (match, code: string) => {
      const parsed = Number.parseInt(
        code.toLowerCase().startsWith("x") ? code.slice(1) : code,
        code.toLowerCase().startsWith("x") ? 16 : 10,
      );
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 0x10ffff) return match;
      try {
        return String.fromCodePoint(parsed);
      } catch {
        return match;
      }
    });
}

export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section|article)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function sanitizeEmailHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|iframe|object|embed|form|meta|base|link)\b[\s\S]*?(?:<\/\1>|\/?>)/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src|xlink:href)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=$2#$2")
    .replace(/(href|src|xlink:href)\s*=\s*javascript:[^\s>]+/gi, '$1="#"')
    .replace(/(href|src)\s*=\s*(["'])\s*data:text\/html[^"']*\2/gi, "$1=$2#$2");
}

export function encodeMailBody(text: string, html?: string | null): string {
  const cleanHtml = typeof html === "string" && html.trim() ? sanitizeEmailHtml(html) : "";
  if (!cleanHtml.trim()) return text;
  return JSON.stringify({ lumeMailBody: 1, text, html: cleanHtml });
}

export function decodeMailBody(stored: string): ParsedMailBody {
  const raw = typeof stored === "string" ? stored : "";
  if (raw.trimStart().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { lumeMailBody?: unknown; text?: unknown; html?: unknown };
      if (parsed.lumeMailBody === 1) {
        const html = typeof parsed.html === "string" && parsed.html.trim() ? parsed.html : null;
        const textValue = typeof parsed.text === "string" ? parsed.text : html ? htmlToText(html) : "";
        return { text: textValue, html };
      }
    } catch {
      // Plain text email body that happens to start with a brace.
    }
  }
  return { text: raw, html: null };
}
