import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireAuth } from "../lib/auth";
import { AppError } from "../lib/errors";

interface UnsplashPhoto {
  id?: unknown;
  alt_description?: unknown;
  description?: unknown;
  urls?: { raw?: unknown; full?: unknown; regular?: unknown; small?: unknown; thumb?: unknown };
  user?: { name?: unknown; links?: { html?: unknown } };
  links?: { html?: unknown };
}

interface CoverPhoto {
  id: string;
  title: string;
  thumbUrl: string;
  url: string;
  photographer: string;
  photographerUrl: string | null;
  sourceUrl: string | null;
}

const UNSPLASH_API = "https://api.unsplash.com/search/photos";

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function normalizePhoto(raw: UnsplashPhoto, index: number): CoverPhoto | null {
  const regular = asString(raw.urls?.regular) || asString(raw.urls?.full) || asString(raw.urls?.raw);
  const thumb = asString(raw.urls?.small) || asString(raw.urls?.thumb) || regular;
  if (!regular) return null;
  const title = asString(raw.alt_description) || asString(raw.description) || `Unsplash photo ${index + 1}`;
  return {
    id: asString(raw.id, `unsplash-${index}`),
    title: title.slice(0, 120),
    thumbUrl: thumb,
    url: regular,
    photographer: asString(raw.user?.name, "Unsplash"),
    photographerUrl: asString(raw.user?.links?.html) || null,
    sourceUrl: asString(raw.links?.html) || null,
  };
}

export function registerCoverRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config } = ctx;

  app.get("/api/covers/search", async (request) => {
    requireAuth(request);
    const { query } = z.object({ query: z.string().trim().max(80).default("") }).parse(request.query);
    const term = query || "landscape";
    if (!config.unsplashAccessKey) {
      return { results: [] as CoverPhoto[], live: false, provider: "unsplash" };
    }
    const url = new URL(UNSPLASH_API);
    url.searchParams.set("query", term);
    url.searchParams.set("per_page", "18");
    url.searchParams.set("page", "1");
    url.searchParams.set("orientation", "landscape");
    url.searchParams.set("content_filter", "high");
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          Authorization: `Client-ID ${config.unsplashAccessKey}`,
          "Accept-Version": "v1",
          accept: "application/json",
          "user-agent": "LumeWorkspace/1.0 page-cover-picker",
        },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new AppError(
        502,
        "cover_search_unavailable",
        "Unsplash is unavailable right now. Pick from the built-in collection or upload your own image.",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        502,
        "cover_search_unauthorized",
        "Unsplash search is not configured correctly. Pick from the built-in collection or upload your own image.",
      );
    }
    if (!response.ok) {
      throw new AppError(
        502,
        "cover_search_failed",
        "Could not search Unsplash right now. Pick from the built-in collection or upload your own image.",
      );
    }
    const data = (await response.json().catch(() => null)) as { results?: UnsplashPhoto[] } | null;
    const results = (Array.isArray(data?.results) ? data.results : [])
      .map((photo, index) => normalizePhoto(photo, index))
      .filter((photo): photo is CoverPhoto => Boolean(photo))
      .slice(0, 18);
    return { results, live: true, provider: "unsplash" };
  });
}
