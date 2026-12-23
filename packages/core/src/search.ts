/** Global search ranking and ACL filtering (FUN-073, FUN-074). */

export type SearchObjectType = "page" | "database" | "record" | "comment" | "template" | "agent" | "file";

export interface SearchDocument {
  id: string;
  type: SearchObjectType;
  workspaceId: string;
  title: string;
  content: string;
  updatedAt?: string;
  accessible: boolean;
  metadata?: Record<string, unknown>;
}

export interface SearchQuery {
  text: string;
  types?: readonly SearchObjectType[];
  scope?: "workspace" | "page" | "recent" | "favorites";
  pageId?: string;
  recentIds?: readonly string[];
  favoriteIds?: readonly string[];
  limit?: number;
  cursor?: string | null;
  titleOnly?: boolean;
}

export interface SearchHit {
  document: SearchDocument;
  score: number;
  snippet: string;
}

export interface SearchResponse {
  results: SearchHit[];
  total: number;
  nextCursor: string | null;
}

export function normalizeSearchText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function tokenizeSearch(text: string): string[] {
  return normalizeSearchText(text)
    .split(/[^a-z0-9_]+/i)
    .filter((token) => token.length > 0);
}

/** Ranks a document: title exact/prefix matches dominate; content matches add relevance. */
export function rankDocument(
  document: SearchDocument,
  normalizedText: string,
  tokens: readonly string[],
  favorite = false,
): number {
  const title = normalizeSearchText(document.title);
  const content = normalizeSearchText(document.content);
  let score = 0;
  if (normalizedText.length > 0) {
    if (title === normalizedText) score += 120;
    else if (title.startsWith(normalizedText)) score += 80;
    else if (title.includes(normalizedText)) score += 55;
    if (content.includes(normalizedText)) score += 25;
    for (const token of tokens) {
      if (title.split(/[^a-z0-9_]+/i).includes(token)) score += 30;
      else if (title.includes(token)) score += 18;
      if (content.includes(token)) score += 8;
    }
    if (score === 0) return 0;
  } else {
    score = 1;
  }
  if (document.updatedAt) {
    const ageDays = Math.max(0, (Date.now() - Date.parse(document.updatedAt)) / 86_400_000);
    score += Math.max(0, 8 - Math.log2(ageDays + 1) * 2);
  }
  if (favorite) score += 4;
  if (document.type === "page") score += 1;
  return Math.round(score * 100) / 100;
}

export function buildSnippet(content: string, tokens: readonly string[], radius = 70): string {
  const clean = content.replace(/\s+/g, " ").trim();
  if (clean.length <= radius * 2) return clean;
  const normalized = normalizeSearchText(clean);
  let index = -1;
  for (const token of tokens) {
    index = normalized.indexOf(token);
    if (index >= 0) break;
  }
  if (index < 0) return `${clean.slice(0, radius * 2)}…`;
  const start = Math.max(0, index - radius);
  const end = Math.min(clean.length, index + radius);
  return `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
}

/**
 * Executes a search honoring ACL (`accessible`), object filters, scope, recents and cursor pagination.
 * The index itself is rebuilt asynchronously by the server; this function only ranks candidates.
 */
export function searchDocuments(documents: readonly SearchDocument[], query: SearchQuery): SearchResponse {
  const normalizedText = normalizeSearchText(query.text.trim());
  const tokens = tokenizeSearch(query.text);
  const favorites = new Set(query.favoriteIds ?? []);
  const recentIds = new Set(query.recentIds ?? []);

  if (query.scope === "recent") {
    const candidates = documents
      .filter((document) => document.accessible && recentIds.has(document.id))
      .filter((document) => !query.types || query.types.includes(document.type));
    const ordered = [...(query.recentIds ?? [])]
      .map((id) => candidates.find((document) => document.id === id))
      .filter((document): document is SearchDocument => Boolean(document));
    return paginate(
      ordered.map((document) => ({
        document,
        score: 1,
        snippet: buildSnippet(document.content, tokens),
      })),
      query.limit,
      query.cursor,
    );
  }

  if (query.scope === "favorites") {
    const hits = documents
      .filter((document) => document.accessible && favorites.has(document.id))
      .filter((document) => !query.types || query.types.includes(document.type))
      .map((document) => ({ document, score: 1, snippet: buildSnippet(document.content, tokens) }));
    return paginate(hits, query.limit, query.cursor);
  }

  const hits: SearchHit[] = [];
  for (const document of documents) {
    if (!document.accessible) continue;
    if (query.types && query.types.length > 0 && !query.types.includes(document.type)) continue;
    if (query.scope === "page" && query.pageId) {
      const pageId = document.metadata?.pageId;
      const parentId = document.metadata?.parentId;
      if (document.id !== query.pageId && pageId !== query.pageId && parentId !== query.pageId) continue;
    }
    const searchable = query.titleOnly ? { ...document, content: "" } : document;
    const score = rankDocument(searchable, normalizedText, tokens, favorites.has(document.id));
    if (score <= 0) continue;
    // Explicit query with no matching text should not return unrelated documents;
    // partial token matches are allowed (e.g. natural-language questions).
    if (normalizedText.length > 0) {
      const combined = normalizeSearchText(`${searchable.title} ${searchable.content}`);
      const phraseMatch = combined.includes(normalizedText);
      const anyTokenMatch = tokens.some((token) => combined.includes(token));
      if (!phraseMatch && !anyTokenMatch) continue;
    }
    hits.push({ document, score, snippet: buildSnippet(searchable.content, tokens) });
  }
  hits.sort((a, b) => b.score - a.score || a.document.title.localeCompare(b.document.title));
  return paginate(hits, query.limit, query.cursor);
}

function paginate(
  hits: SearchHit[],
  limitRaw: number | undefined,
  cursorRaw: string | null | undefined,
): SearchResponse {
  const limit = Math.min(Math.max(1, Math.trunc(limitRaw ?? 20)), 100);
  let offset = 0;
  if (cursorRaw) {
    const parsed = Number.parseInt(decodeCursor(cursorRaw), 10);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Invalid search cursor");
    offset = parsed;
  }
  const page = hits.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const nextCursor = nextOffset < hits.length ? encodeCursor(String(nextOffset)) : null;
  return { results: page, total: hits.length, nextCursor };
}

function encodeCursor(value: string): string {
  const base64 = btoa(value);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCursor(value: string): string {
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return atob(padded);
}
