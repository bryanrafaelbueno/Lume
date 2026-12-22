import { validateWebhookUrl } from "@lume/core/webhooks";

export interface BrowsedPage {
  url: string;
  title: string;
  text: string;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function htmlToText(html: string): { title: string; text: string } {
  const titleMatch =
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) ??
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]!).replace(/\s+/g, " ").trim() : "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const body = cleaned
    .replace(/<\/(p|div|section|article|header|footer|li|h[1-6]|tr|blockquote|pre)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { title, text };
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [];
  const urls: string[] = [];
  for (const match of matches) {
    const candidate = match.replace(/[.,;:!?)\]]+$/, "");
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (!urls.includes(parsed.toString())) urls.push(parsed.toString());
    } catch {
      // Ignore malformed URLs in the message.
    }
    if (urls.length >= 2) break;
  }
  return urls;
}

export async function fetchPageText(url: string, options: { allowPrivate: boolean }): Promise<BrowsedPage | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!options.allowPrivate && validateWebhookUrl(parsed.toString())) return null;
  try {
    const response = await fetch(parsed, {
      headers: {
        "user-agent": "LumeAI/1.0",
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const finalUrl = response.url || parsed.toString();
    if (!options.allowPrivate && validateWebhookUrl(finalUrl)) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!/text\/html|application\/xhtml\+xml|text\/plain/i.test(contentType)) return null;
    const raw = (await response.text()).slice(0, 500_000);
    if (/text\/plain/i.test(contentType)) {
      const text = raw.replace(/\s+/g, " ").trim().slice(0, 12_000);
      if (!text) return null;
      return { url: finalUrl, title: finalUrl, text };
    }
    const { title, text } = htmlToText(raw);
    if (!text) return null;
    return { url: finalUrl, title: title || finalUrl, text: text.slice(0, 12_000) };
  } catch {
    return null;
  }
}

export async function browseUrls(urls: string[], options: { allowPrivate: boolean }): Promise<BrowsedPage[]> {
  const unique = [...new Set(urls)].slice(0, 2);
  const pages = await Promise.all(unique.map((url) => fetchPageText(url, options)));
  return pages.filter((page): page is BrowsedPage => page !== null);
}
