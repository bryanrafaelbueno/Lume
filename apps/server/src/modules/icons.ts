import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, errors } from "../lib/errors";

const SVGL_API = "https://api.svgl.app";
const THESVG_JSON = "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/src/data/icons.json";
const THESVG_CDN = "https://thesvg.org";
const CATALOG_TTL_MS = 60 * 60 * 1000;
const SVG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SVG_BYTES = 2 * 1024 * 1024;
const MAX_SVG_CACHE_ENTRIES = 1000;

// Same open catalogs used by Delta.tools' icon picker: SVGL + theSVG.
const ALLOWED_ICON_HOSTS = new Set([
  "api.svgl.app",
  "svgl.app",
  "thesvg.org",
  "cdn.jsdelivr.net",
  "api.iconify.design",
]);

export interface CatalogIcon {
  id: number;
  title: string;
  categories: string[];
  url: string;
  source: "svgl" | "thesvg";
  aliases?: string[];
}

export interface IconCatalog {
  icons: CatalogIcon[];
  categories: Array<{ category: string; total: number }>;
  total: number;
}

interface SvglRaw {
  id?: number;
  title?: unknown;
  category?: unknown;
  route?: unknown;
}

interface TheSvgRaw {
  slug?: unknown;
  title?: unknown;
  aliases?: unknown;
  categories?: unknown;
  variants?: Record<string, unknown>;
}

let catalogCache: { at: number; data: IconCatalog } | null = null;
const svgCache = new Map<string, { at: number; body: string }>();

export function isAllowedIconUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && ALLOWED_ICON_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

export function monochromeSvg(svg: string, hex: string): string {
  const color = hex.toLowerCase();
  let out = svg.replace(/\s(fill|stroke|stop-color)="([^"]*)"/g, (_match, prop: string, value: string) => {
    if (value === "none" || value === "transparent") return ` ${prop}="none"`;
    return ` ${prop}="${color}"`;
  });
  out = out.replace(/(fill|stroke|stop-color)\s*:\s*([^;"']+)/g, (_match, prop: string, value: string) => {
    if (value.trim() === "none" || value.trim() === "transparent") return `${prop}:none`;
    return `${prop}:${color}`;
  });
  out = out.replace(/^<svg\b([^>]*)>/, (match, attrs: string) => {
    if (/\bfill=/.test(attrs)) return match;
    return `<svg${attrs} fill="${color}">`;
  });
  return out;
}

function sanitizeSvg(svg: string): string {
  return svg.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

function ensureSvgNamespace(svg: string): string {
  return svg.trim().replace(/^<svg\b([^>]*)>/, (match, attrs: string) => {
    if (/\bxmlns\s*=/.test(attrs)) return match;
    return `<svg${attrs} xmlns="http://www.w3.org/2000/svg">`;
  });
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  if (typeof value === "string" && value.length > 0) return [value];
  return [];
}

function normalizeSvgl(rows: unknown[]): CatalogIcon[] {
  return rows.flatMap((raw, index) => {
    const item = raw as SvglRaw;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const route = Array.isArray(item.route)
      ? item.route.find((entry): entry is string => typeof entry === "string")
      : typeof item.route === "string"
        ? item.route
        : item.route && typeof item.route === "object"
          ? Object.values(item.route as Record<string, unknown>).find(
              (entry): entry is string => typeof entry === "string",
            )
          : undefined;
    if (!title || !route) return [];
    if (!/^https:\/\/(?:[\w-]+\.)?svgl\.app\//.test(route)) return [];
    const file = route.split("/").pop();
    const url = file ? `${SVGL_API}/svg/${file}` : route;
    if (!isAllowedIconUrl(url)) return [];
    return [
      {
        id: typeof item.id === "number" ? item.id : index,
        title,
        categories: asStringArray(item.category),
        url,
        source: "svgl" as const,
      },
    ];
  });
}

function normalizeTheSvg(rows: unknown[]): CatalogIcon[] {
  return rows.flatMap((raw, index) => {
    const item = raw as TheSvgRaw;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const slug = typeof item.slug === "string" ? item.slug.trim() : "";
    if (!title) return [];
    const variants = item.variants && typeof item.variants === "object" ? item.variants : {};
    const variant =
      (typeof variants.default === "string" && variants.default) ||
      (typeof variants.color === "string" && variants.color) ||
      (slug ? `/icons/${slug}/default.svg` : "");
    if (!variant) return [];
    const path = variant.startsWith("http") ? variant : `${THESVG_CDN}${variant.startsWith("/") ? "" : "/"}${variant}`;
    if (!isAllowedIconUrl(path)) return [];
    const aliases = asStringArray(item.aliases);
    return [
      {
        id: -1_000_000 - index,
        title,
        categories: asStringArray(item.categories),
        url: path,
        source: "thesvg" as const,
        ...(aliases.length > 0 ? { aliases } : {}),
      },
    ];
  });
}

export function buildIconCatalog(svglRows: unknown[], svglCategories: unknown[], thesvgRows: unknown[]): IconCatalog {
  const svglIcons = normalizeSvgl(svglRows);
  const thesvgIcons = normalizeTheSvg(thesvgRows);
  const icons = [...svglIcons, ...thesvgIcons];
  const counts = new Map<string, number>();
  for (const row of svglCategories) {
    const entry = row as { category?: unknown; total?: unknown };
    if (typeof entry.category === "string" && typeof entry.total === "number") {
      counts.set(entry.category, entry.total);
    }
  }
  for (const icon of thesvgIcons) {
    for (const category of icon.categories) {
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
  }
  const categories = [...counts.entries()]
    .map(([category, total]) => ({ category, total }))
    .filter((entry) => entry.total > 0)
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  return { icons, categories, total: icons.length };
}

async function fetchUpstream(url: string, accept: string, timeoutMs: number): Promise<Response> {
  return fetch(url, {
    headers: { accept, "user-agent": "LumeWorkspace/1.0 icon-catalog" },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetchUpstream(url, "application/json", 10_000);
  if (!response.ok) throw new Error(`Upstream ${response.status} for ${url}`);
  return response.json();
}

export async function getIconCatalog(): Promise<IconCatalog> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.data;
  const [svglResult, categoriesResult, thesvgResult] = await Promise.allSettled([
    fetchJson(SVGL_API),
    fetchJson(`${SVGL_API}/categories`),
    fetchJson(THESVG_JSON),
  ]);
  const svglRows = svglResult.status === "fulfilled" && Array.isArray(svglResult.value) ? svglResult.value : [];
  const svglCategories =
    categoriesResult.status === "fulfilled" && Array.isArray(categoriesResult.value) ? categoriesResult.value : [];
  const thesvgRows = thesvgResult.status === "fulfilled" && Array.isArray(thesvgResult.value) ? thesvgResult.value : [];
  if (svglRows.length === 0 && thesvgRows.length === 0) {
    throw new AppError(502, "icon_catalog_error", "Could not load the remote icon catalog. Try again shortly.");
  }
  const data = buildIconCatalog(svglRows, svglCategories, thesvgRows);
  if (data.icons.length > 0) catalogCache = { at: Date.now(), data };
  return data;
}

async function loadSvg(url: string, color: string | null): Promise<string> {
  const key = `${url}|${color ?? ""}`;
  const cached = svgCache.get(key);
  if (cached && Date.now() - cached.at < SVG_CACHE_TTL_MS) return cached.body;
  const response = await fetchUpstream(url, "image/svg+xml,text/plain,*/*", 12_000);
  if (!response.ok) throw new AppError(502, "icon_proxy_error", `Could not load icon (HTTP ${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_SVG_BYTES) throw new AppError(502, "icon_proxy_error", "Icon file is too large.");
  let body = ensureSvgNamespace(sanitizeSvg(buffer.toString("utf8")));
  if (color) body = ensureSvgNamespace(monochromeSvg(body, color));
  else body = body.replace(/currentColor/g, "#94a3b8");
  if (svgCache.size >= MAX_SVG_CACHE_ENTRIES) {
    const oldest = svgCache.keys().next().value;
    if (oldest) svgCache.delete(oldest);
  }
  svgCache.set(key, { at: Date.now(), body });
  return body;
}

export function registerIconRoutes(app: FastifyInstance): void {
  app.get("/api/icons/catalog", async (_request, reply) => {
    const catalog = await getIconCatalog();
    reply.header("cache-control", "public, max-age=600");
    return catalog;
  });

  app.get("/api/icons/svg", async (request, reply) => {
    const query = z
      .object({
        url: z.string().url().max(1000),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
      })
      .parse(request.query);
    if (!isAllowedIconUrl(query.url)) throw errors.validation("Icon host is not allowed.");
    const body = await loadSvg(query.url, query.color?.toLowerCase() ?? null);
    reply.header("cache-control", "public, max-age=86400");
    reply.type("image/svg+xml; charset=utf-8");
    return body;
  });
}
