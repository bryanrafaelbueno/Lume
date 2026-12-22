import type { AppConfig } from "../config";
import type { DbClient } from "../db/client";
import { decryptSecret } from "../lib/secrets";

export type WebSearchProvider = "none" | "tavily" | "brave" | "serper";

export interface WebSearchRuntimeConfig {
  provider: WebSearchProvider;
  apiKey: string | null;
  baseUrl: string | null;
  configured: boolean;
  source: "workspace" | "none";
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

function normalizeProvider(value: unknown): WebSearchProvider {
  return value === "tavily" || value === "brave" || value === "serper" ? value : "none";
}

export async function resolveWebSearchConfig(
  db: DbClient,
  config: AppConfig,
  workspaceId: string,
): Promise<WebSearchRuntimeConfig> {
  const row = await db.query<{ settings: Record<string, unknown> }>("SELECT settings FROM workspaces WHERE id = $1", [
    workspaceId,
  ]);
  const raw = (row.rows[0]?.settings?.webSearchConfig ?? null) as {
    provider?: unknown;
    apiKeyEnc?: string | null;
    baseUrl?: string | null;
  } | null;
  if (!raw || typeof raw !== "object") {
    return { provider: "none", apiKey: null, baseUrl: null, configured: false, source: "none" };
  }
  const provider = normalizeProvider(raw.provider);
  let apiKey: string | null = null;
  if (typeof raw.apiKeyEnc === "string" && raw.apiKeyEnc) {
    try {
      apiKey = decryptSecret(config.signingSecret, raw.apiKeyEnc);
    } catch {
      apiKey = null;
    }
  }
  const baseUrl = typeof raw.baseUrl === "string" && raw.baseUrl.trim() ? raw.baseUrl.trim() : null;
  return {
    provider,
    apiKey,
    baseUrl,
    configured: provider !== "none" && Boolean(apiKey),
    source: provider === "none" ? "none" : "workspace",
  };
}

function cleanText(value: unknown, max = 500): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function cleanUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export async function webSearch(query: string, runtime: WebSearchRuntimeConfig, limit = 5): Promise<WebSearchResult[]> {
  if (!runtime.configured || runtime.provider === "none" || !runtime.apiKey) return [];
  const maxResults = Math.max(1, Math.min(8, Math.trunc(limit)));
  const timeout = AbortSignal.timeout(10_000);
  const results: WebSearchResult[] = [];
  if (runtime.provider === "tavily") {
    const base = (runtime.baseUrl || "https://api.tavily.com").replace(/\/+$/, "");
    const response = await fetch(`${base}/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: runtime.apiKey, query, max_results: maxResults }),
      signal: timeout,
    });
    if (!response.ok) throw new Error(`Tavily returned HTTP ${response.status}`);
    const data = (await response.json()) as { results?: Array<{ title?: unknown; url?: unknown; content?: unknown }> };
    for (const item of data.results ?? []) {
      const url = cleanUrl(item.url);
      if (!url) continue;
      results.push({
        title: cleanText(item.title, 200) || url,
        url,
        snippet: cleanText(item.content, 500),
      });
    }
  } else if (runtime.provider === "brave") {
    const base = (runtime.baseUrl || "https://api.search.brave.com").replace(/\/+$/, "");
    const response = await fetch(`${base}/res/v1/web/search?q=${encodeURIComponent(query)}&count=${maxResults}`, {
      headers: { accept: "application/json", "x-subscription-token": runtime.apiKey },
      signal: timeout,
    });
    if (!response.ok) throw new Error(`Brave Search returned HTTP ${response.status}`);
    const data = (await response.json()) as {
      web?: { results?: Array<{ title?: unknown; url?: unknown; description?: unknown }> };
    };
    for (const item of data.web?.results ?? []) {
      const url = cleanUrl(item.url);
      if (!url) continue;
      results.push({
        title: cleanText(item.title, 200) || url,
        url,
        snippet: cleanText(item.description, 500),
      });
    }
  } else {
    const base = (runtime.baseUrl || "https://google.serper.dev").replace(/\/+$/, "");
    const response = await fetch(`${base}/search`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": runtime.apiKey },
      body: JSON.stringify({ q: query, num: maxResults }),
      signal: timeout,
    });
    if (!response.ok) throw new Error(`Serper returned HTTP ${response.status}`);
    const data = (await response.json()) as {
      organic?: Array<{ title?: unknown; link?: unknown; snippet?: unknown }>;
    };
    for (const item of data.organic ?? []) {
      const url = cleanUrl(item.link);
      if (!url) continue;
      results.push({
        title: cleanText(item.title, 200) || url,
        url,
        snippet: cleanText(item.snippet, 500),
      });
    }
  }
  return results.slice(0, maxResults);
}
