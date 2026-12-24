import { type SearchDocument, type SearchObjectType, searchDocuments } from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap, requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";

const TYPE_MAP: Record<string, SearchObjectType> = {
  page: "page",
  database: "database",
  record: "record",
  comment: "comment",
  template: "template",
  agent: "agent",
  file: "file",
};

export async function rebuildSearchIndex(
  db: AppContext["db"],
  workspaceId: string,
): Promise<{ pages: number; records: number; comments: number }> {
  const pages = await db.query<{
    id: string;
    parent_id: string | null;
    title: string;
    icon: string | null;
  }>(
    "SELECT id, parent_id, title, icon FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL AND in_trash = false",
    [workspaceId],
  );
  const blocks = await db.query<{
    page_id: string;
    type: string;
    content: Record<string, unknown>;
    rich_text: Array<{ text: string }>;
  }>(
    "SELECT b.page_id, b.type, b.content, b.rich_text FROM blocks b JOIN pages p ON p.id = b.page_id WHERE b.workspace_id = $1 AND b.archived = false AND p.deleted_at IS NULL AND p.in_trash = false",
    [workspaceId],
  );
  const contentByPage = new Map<string, string[]>();
  for (const block of blocks.rows) {
    const text =
      (block.rich_text ?? []).map((span) => span.text).join("") ||
      String(block.content.code ?? block.content.expression ?? "");
    if (text) {
      const list = contentByPage.get(block.page_id) ?? [];
      list.push(text);
      contentByPage.set(block.page_id, list);
    }
  }
  await db.query("DELETE FROM search_index WHERE workspace_id = $1", [workspaceId]);
  let pagesCount = 0;
  let recordsCount = 0;
  let commentsCount = 0;
  for (const page of pages.rows) {
    const text = (contentByPage.get(page.id) ?? []).join("\n").slice(0, 20_000);
    await db.query(
      `INSERT INTO search_index (id, workspace_id, object_type, object_id, parent_id, title, content, metadata)
       VALUES ($1, $2, 'page', $3, $4, $5, $6, $7::jsonb)`,
      [
        newId("sdx"),
        workspaceId,
        page.id,
        page.parent_id,
        page.title || "Untitled",
        text,
        JSON.stringify({ pageId: page.id, parentId: page.parent_id, icon: page.icon }),
      ],
    );
    pagesCount += 1;
  }
  const records = await db.query<{
    id: string;
    page_id: string | null;
    properties: Record<string, unknown>;
  }>(
    "SELECT r.id, r.page_id, r.properties FROM records r JOIN data_sources ds ON ds.id = r.data_source_id WHERE ds.workspace_id = $1 AND r.deleted_at IS NULL AND r.is_template = false",
    [workspaceId],
  );
  for (const record of records.rows) {
    const values = Object.values(record.properties ?? {})
      .flatMap((value) => (Array.isArray(value) ? value : [value]))
      .filter((value) => typeof value === "string" || typeof value === "number")
      .map(String);
    await db.query(
      `INSERT INTO search_index (id, workspace_id, object_type, object_id, parent_id, title, content, metadata)
       VALUES ($1, $2, 'record', $3, $4, $5, $6, $7::jsonb)
       ON CONFLICT (workspace_id, object_type, object_id) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, metadata = EXCLUDED.metadata, updated_at = now()`,
      [
        newId("sdx"),
        workspaceId,
        record.id,
        record.page_id,
        values[0] ?? "Record",
        values.join(" ").slice(0, 5000),
        JSON.stringify({ pageId: record.page_id }),
      ],
    );
    recordsCount += 1;
  }
  const comments = await db.query<{ id: string; page_id: string; content: string }>(
    "SELECT id, page_id, content FROM comments WHERE workspace_id = $1 AND deleted_at IS NULL",
    [workspaceId],
  );
  for (const comment of comments.rows) {
    await db.query(
      `INSERT INTO search_index (id, workspace_id, object_type, object_id, parent_id, title, content, metadata)
       VALUES ($1, $2, 'comment', $3, $4, 'Comment', $5, $6::jsonb)
       ON CONFLICT (workspace_id, object_type, object_id) DO UPDATE SET content = EXCLUDED.content, updated_at = now()`,
      [
        newId("sdx"),
        workspaceId,
        comment.id,
        comment.page_id,
        comment.content.slice(0, 5000),
        JSON.stringify({ pageId: comment.page_id }),
      ],
    );
    commentsCount += 1;
  }
  await db.query(
    "UPDATE jobs SET status = 'done', result = $2::jsonb, updated_at = now() WHERE workspace_id = $1 AND type = 'search.reindex' AND status IN ('queued','running')",
    [workspaceId, JSON.stringify({ pages: pagesCount, records: recordsCount, comments: commentsCount })],
  );
  return { pages: pagesCount, records: recordsCount, comments: commentsCount };
}

export function registerSearchRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/search", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const query = z
      .object({
        q: z.string().max(200).default(""),
        types: z.string().optional(),
        scope: z.enum(["workspace", "page", "recent", "favorites"]).default("workspace"),
        pageId: z.string().optional(),
        titleOnly: z.enum(["true", "false"]).optional(),
        archived: z.enum(["exclude", "only", "all"]).default("exclude"),
        createdBy: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        cursor: z.string().optional(),
      })
      .parse(request.query);
    const indexed = await db.query<{
      object_type: string;
      object_id: string;
      parent_id: string | null;
      title: string;
      content: string;
      metadata: Record<string, unknown>;
      updated_at: string;
    }>(
      "SELECT object_type, object_id, parent_id, title, content, metadata, updated_at FROM search_index WHERE workspace_id = $1",
      [wid],
    );
    const favorited = await db.query<{ page_id: string }>("SELECT page_id FROM favorites WHERE user_id = $1", [
      auth.userId,
    ]);
    const recent = await db.query<{ page_id: string }>(
      "SELECT page_id FROM recent_items WHERE user_id = $1 AND workspace_id = $2 ORDER BY accessed_at DESC LIMIT 50",
      [auth.userId, wid],
    );
    const favoriteIds = favorited.rows.map((row) => row.page_id);
    const recentIds = recent.rows.map((row) => row.page_id);
    const favoriteSet = new Set(favoriteIds);
    const recentSet = new Set(recentIds);
    const documents: SearchDocument[] = indexed.rows.map((row) => {
      const metaPageId =
        typeof row.metadata.pageId === "string"
          ? row.metadata.pageId
          : row.object_type === "page"
            ? row.object_id
            : null;
      const pageLevel = metaPageId ? (map.levels.get(metaPageId) ?? "none") : "none";
      const type = TYPE_MAP[row.object_type] ?? "page";
      let accessible = pageLevel !== "none";
      if (map.capabilities && !map.capabilities.includes("read_content")) accessible = false;
      if (type === "comment" && map.capabilities && !map.capabilities.includes("read_comments")) accessible = false;
      return {
        id: row.object_id,
        type,
        workspaceId: wid,
        title: row.title,
        content: row.content,
        updatedAt: row.updated_at,
        accessible,
        metadata: { ...row.metadata, pageId: metaPageId },
      };
    });
    let creatorFiltered = documents;
    if (query.createdBy) {
      const [createdPages, createdRecords, createdComments] = await Promise.all([
        db.query<{ id: string }>("SELECT id FROM pages WHERE workspace_id = $1 AND created_by = $2", [
          wid,
          query.createdBy,
        ]),
        db.query<{ id: string }>("SELECT id FROM records WHERE workspace_id = $1 AND created_by = $2", [
          wid,
          query.createdBy,
        ]),
        db.query<{ id: string }>("SELECT id FROM comments WHERE workspace_id = $1 AND author_id = $2", [
          wid,
          query.createdBy,
        ]),
      ]);
      const createdByType: Record<string, Set<string>> = {
        page: new Set(createdPages.rows.map((row) => row.id)),
        record: new Set(createdRecords.rows.map((row) => row.id)),
        comment: new Set(createdComments.rows.map((row) => row.id)),
      };
      creatorFiltered = documents.filter((document) => createdByType[document.type]?.has(document.id) === true);
    }
    const archivedRows = await db.query<{ id: string }>(
      "SELECT id FROM pages WHERE workspace_id = $1 AND is_archived = true",
      [wid],
    );
    const archivedSet = new Set(archivedRows.rows.map((row) => row.id));
    const archivedFiltered = creatorFiltered.filter((document) => {
      const pageId = typeof document.metadata?.pageId === "string" ? document.metadata.pageId : null;
      const archived = Boolean(pageId && archivedSet.has(pageId));
      if (query.archived === "exclude") return !archived;
      if (query.archived === "only") return archived;
      return true;
    });
    // Expand "recent"/"favorites" scope to include pages and child records/comments sharing the page id.
    const scopedDocuments =
      query.scope === "recent" || query.scope === "favorites"
        ? archivedFiltered.filter((document) => {
            const pageId = typeof document.metadata?.pageId === "string" ? document.metadata.pageId : null;
            const set = query.scope === "recent" ? recentSet : favoriteSet;
            return pageId !== null && set.has(pageId);
          })
        : archivedFiltered;
    let result: ReturnType<typeof searchDocuments>;
    try {
      result = searchDocuments(scopedDocuments, {
        text: query.q,
        ...(query.types
          ? {
              types: query.types
                .split(",")
                .map((type) => type.trim())
                .filter((type): type is SearchObjectType => type in TYPE_MAP)
                .map((type) => TYPE_MAP[type]!),
            }
          : {}),
        scope: query.scope,
        ...(query.pageId ? { pageId: query.pageId } : {}),
        ...(query.titleOnly === "true" ? { titleOnly: true } : {}),
        recentIds,
        favoriteIds,
        limit: query.limit,
        ...(query.cursor ? { cursor: query.cursor } : {}),
      });
    } catch (error) {
      if (error instanceof Error && error.message.toLowerCase().includes("cursor")) {
        throw errors.validation(error.message);
      }
      throw error;
    }
    const verifiedPages = await db.query<{ id: string; verification_expires_at: string | null }>(
      `SELECT id, verification_expires_at FROM pages
       WHERE workspace_id = $1 AND verified_at IS NOT NULL AND deleted_at IS NULL AND in_trash = false
         AND (verification_expires_at IS NULL OR verification_expires_at > now())`,
      [wid],
    );
    const verifiedMap = new Map(
      verifiedPages.rows.map((row) => [
        row.id,
        row.verification_expires_at ? new Date(row.verification_expires_at).toISOString() : null,
      ]),
    );
    return {
      results: result.results.map((hit) => {
        const pageId = typeof hit.document.metadata?.pageId === "string" ? hit.document.metadata.pageId : null;
        const verified = pageId ? verifiedMap.has(pageId) : false;
        return {
          ...hit.document,
          metadata: undefined,
          pageId,
          icon: typeof hit.document.metadata?.icon === "string" ? hit.document.metadata.icon : null,
          verified,
          verificationExpiresAt: verified && pageId ? (verifiedMap.get(pageId) ?? null) : null,
          archived: Boolean(pageId && archivedSet.has(pageId)),
          score: hit.score,
          snippet: hit.snippet,
        };
      }),
      total: result.total,
      nextCursor: result.nextCursor,
      index: { indexedAt: null },
    };
  });

  app.post("/api/workspaces/:wid/search/reindex", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest") throw errors.forbidden();
    const jobId = newId("job");
    await db.query(
      "INSERT INTO jobs (id, workspace_id, type, payload, status) VALUES ($1, $2, 'search.reindex', $3::jsonb, 'queued')",
      [jobId, wid, JSON.stringify({ requestedBy: auth.userId })],
    );
    const result = await rebuildSearchIndex(db, wid);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "search.reindexed",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { ...result },
    });
    reply.code(202);
    return { ok: true, jobId, result };
  });

  app.get("/api/workspaces/:wid/search/status", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const counts = await db.query<{ object_type: string; count: string }>(
      "SELECT object_type, count(*)::text AS count FROM search_index WHERE workspace_id = $1 GROUP BY object_type",
      [wid],
    );
    const jobs = await db.query<{
      id: string;
      status: string;
      created_at: string;
      result: Record<string, unknown> | null;
    }>(
      "SELECT id, status, created_at, result FROM jobs WHERE workspace_id = $1 AND type = 'search.reindex' ORDER BY created_at DESC LIMIT 5",
      [wid],
    );
    return {
      counts: Object.fromEntries(counts.rows.map((row) => [row.object_type, Number(row.count)])),
      lastJobs: jobs.rows.map((row) => ({
        id: row.id,
        status: row.status,
        createdAt: row.created_at,
        result: row.result,
      })),
    };
  });
}
