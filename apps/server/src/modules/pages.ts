import {
  canPerform,
  generateFractionalIndex,
  getPlanLimits,
  markdownToBlocks,
  type RichTextSpan,
  rebalancePositions,
  UPLOAD_LIMITS,
} from "@lume/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import type { DbClient } from "../db/client";
import {
  type AccessResult,
  assertPageUnlocked,
  buildWorkspaceAccessMap,
  findEditablePublicPage,
  type PageRow,
  requirePageAccess,
  requirePageView,
} from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { publishEvent, recordAudit, removeSearchDocument } from "../lib/events";
import { newId } from "../lib/ids";
import { isNotificationEnabled } from "../lib/notificationPreferences";
import { signFileAccess } from "../lib/storage";
import {
  type BlockNode,
  type BlockRow,
  buildBlockTree,
  duplicatePageTree,
  getPageRow,
  listBlocksFlat,
  maybeSnapshotPage,
  nextPositionInSet,
  normalizeCodeAndEquationText,
  rebuildPageDerivedData,
  recordPageEditor,
  snapshotPage,
  updateBlockRow,
  validateBlockPayload,
  validateRichText,
} from "../services/pageService";
import { pageVerificationJson } from "./pageVerification";

function pageJson(page: PageRow) {
  return {
    id: page.id,
    workspaceId: page.workspace_id,
    parentType: page.parent_type,
    parentId: page.parent_id,
    title: page.title,
    icon: page.icon,
    cover: page.cover,
    layout: page.layout ?? {},
    isLocked: page.is_locked,
    isArchived: page.is_archived,
    archivedAt: page.archived_at ?? null,
    archivedBy: page.archived_by ?? null,
    inTrash: page.in_trash,
    trashedAt: page.trashed_at,
    position: page.position,
    teamspaceId: page.teamspace_id,
    createdBy: page.created_by,
    updatedBy: page.updated_by,
    createdAt: page.created_at,
    updatedAt: page.updated_at,
    generalAccess: page.general_access,
    publicSlug: page.public_slug,
    publicLevel: page.public_level,
    publicExpiresAt: page.public_expires_at,
    unlinkedFromParent: page.unlinked_from_parent,
    unlinkedFromTeamspace: page.unlinked_from_teamspace,
    inPrivateSection: page.in_private_section,
    isTemplate: page.is_template,
    verified: Boolean(
      page.verified_at &&
        (!page.verification_expires_at || new Date(page.verification_expires_at).getTime() > Date.now()),
    ),
    verificationExpiresAt: page.verification_expires_at ?? null,
  };
}

function validatePageLayout(layout: Record<string, unknown> | undefined) {
  if (!layout) return;
  if (layout.coverPosition !== undefined) {
    const coverPosition = layout.coverPosition;
    if (
      typeof coverPosition !== "number" ||
      !Number.isFinite(coverPosition) ||
      coverPosition < 0 ||
      coverPosition > 1
    ) {
      throw errors.validation("Cover position must be between 0 and 1");
    }
  }
  if (layout.outline !== undefined && typeof layout.outline !== "boolean") {
    throw errors.validation("Outline must be a boolean");
  }
  if (layout.pageDiscussions !== undefined && typeof layout.pageDiscussions !== "boolean") {
    throw errors.validation("Page discussions must be a boolean");
  }
  if (
    layout.inlineComments !== undefined &&
    layout.inlineComments !== "default" &&
    layout.inlineComments !== "minimal"
  ) {
    throw errors.validation("Inline comments must be default or minimal");
  }
  if (layout.databasePage !== undefined) {
    const raw = layout.databasePage;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw errors.validation("Database page layout must be an object");
    }
    const record = raw as Record<string, unknown>;
    if (record.structure !== undefined && record.structure !== "simple" && record.structure !== "tabs") {
      throw errors.validation("Database page structure must be simple or tabs");
    }
    if (
      record.inlineComments !== undefined &&
      record.inlineComments !== "default" &&
      record.inlineComments !== "minimal"
    ) {
      throw errors.validation("Inline comments must be default or minimal");
    }
    for (const key of [
      "pageDiscussions",
      "propertyIcons",
      "fullWidth",
      "databaseTemplates",
      "propertyLabels",
      "headerBacklinks",
    ]) {
      if (record[key] !== undefined && typeof record[key] !== "boolean") {
        throw errors.validation(`Database page ${key} must be a boolean`);
      }
    }
    if (record.moduleOrder !== undefined) {
      const allowed = ["header", "properties", "discussions", "content"];
      if (
        !Array.isArray(record.moduleOrder) ||
        record.moduleOrder.some((item) => typeof item !== "string" || !allowed.includes(item))
      ) {
        throw errors.validation("Database page moduleOrder must contain header, properties, discussions or content");
      }
    }
    for (const key of ["headerProperties", "hiddenProperties", "propertyOrder"]) {
      const value = record[key];
      if (
        value !== undefined &&
        (!Array.isArray(value) ||
          value.some((item) => typeof item !== "string" || item.length === 0 || item.length > 200))
      ) {
        throw errors.validation(`Database page ${key} must be an array of property names`);
      }
    }
    if (
      record.panelPageIds !== undefined &&
      (!Array.isArray(record.panelPageIds) ||
        record.panelPageIds.some((item) => typeof item !== "string" || item.length === 0 || item.length > 200))
    ) {
      throw errors.validation("Database page panelPageIds must be an array of page ids");
    }
    if (record.propertySections !== undefined) {
      if (!Array.isArray(record.propertySections) || record.propertySections.length > 20) {
        throw errors.validation("Database page propertySections must be an array of sections");
      }
      const ids = new Set<string>();
      for (const rawSection of record.propertySections) {
        if (!rawSection || typeof rawSection !== "object" || Array.isArray(rawSection)) {
          throw errors.validation("Database page section must include an id, title and propertyNames");
        }
        const section = rawSection as Record<string, unknown>;
        if (
          typeof section.id !== "string" ||
          section.id.trim().length === 0 ||
          section.id.length > 100 ||
          typeof section.title !== "string" ||
          section.title.trim().length === 0 ||
          section.title.length > 120 ||
          !Array.isArray(section.propertyNames) ||
          section.propertyNames.some((item) => typeof item !== "string" || item.length === 0 || item.length > 200)
        ) {
          throw errors.validation("Database page section must include an id, title and propertyNames");
        }
        if (ids.has(section.id)) throw errors.validation("Database page section ids must be unique");
        ids.add(section.id);
      }
    }
    if (record.tabs !== undefined) {
      if (!Array.isArray(record.tabs) || record.tabs.length === 0 || record.tabs.length > 10) {
        throw errors.validation("Database page tabs must be an array of tabs");
      }
      const ids = new Set<string>();
      const allowedModules = ["header", "properties", "discussions", "content"];
      for (const rawTab of record.tabs) {
        if (!rawTab || typeof rawTab !== "object" || Array.isArray(rawTab)) {
          throw errors.validation("Database page tab must include an id, title and modules");
        }
        const tab = rawTab as Record<string, unknown>;
        if (
          typeof tab.id !== "string" ||
          tab.id.trim().length === 0 ||
          tab.id.length > 100 ||
          typeof tab.title !== "string" ||
          tab.title.trim().length === 0 ||
          tab.title.length > 120 ||
          !Array.isArray(tab.modules)
        ) {
          throw errors.validation("Database page tab must include an id, title and modules");
        }
        if (tab.modules.some((item) => typeof item !== "string" || !allowedModules.includes(item))) {
          throw errors.validation("Database page tab modules must contain header, properties, discussions or content");
        }
        if (ids.has(tab.id)) throw errors.validation("Database page tab ids must be unique");
        ids.add(tab.id);
      }
    }
  }
}

function insightUpdateSummary(action: string, metadata: Record<string, unknown>): string {
  if (action === "page.updated") {
    const fields = Array.isArray(metadata.fields)
      ? (metadata.fields as unknown[]).filter((field): field is string => typeof field === "string")
      : [];
    const labels: Record<string, string> = {
      title: "page title",
      icon: "page icon",
      cover: "page cover",
      layout: "page layout",
      description: "page description",
    };
    const firstField = fields[0];
    if (fields.length === 1 && firstField && labels[firstField]) return `updated the ${labels[firstField]}`;
    return "updated the page";
  }
  const summaries: Record<string, string> = {
    "page.created": "created the page",
    "page.moved": "moved the page",
    "page.locked": "locked the page",
    "page.unlocked": "unlocked the page",
    "page.trashed": "moved the page to trash",
    "page.restored": "restored the page from trash",
    "page.duplicated": "duplicated the page",
    "page.version_restored": "restored a page version",
    "page.ai_markdown_applied": "applied AI-generated content",
    "page.access_updated": "updated page access",
    "page.access_revoked": "revoked page access",
  };
  return summaries[action] ?? action.replace(/^page\./, "").replace(/_/g, " ");
}

function blockJson(block: BlockRow | BlockNode): Record<string, unknown> {
  return {
    id: block.id,
    pageId: block.page_id,
    parentId: block.parent_id,
    type: block.type,
    content: block.content,
    richText: block.rich_text,
    position: block.position,
    version: block.version,
    syncedFromBlockId: block.synced_from_block_id,
    createdAt: block.created_at,
    updatedAt: block.updated_at,
    ...("children" in block && Array.isArray(block.children)
      ? { children: block.children.map((child) => blockJson(child)) }
      : {}),
  };
}

function requestBaseUrl(request: FastifyRequest): string {
  const forwardedProto = request.headers["x-forwarded-proto"];
  const forwardedHost = request.headers["x-forwarded-host"];
  const protocol =
    typeof forwardedProto === "string" && forwardedProto.trim()
      ? forwardedProto.split(",")[0]!.trim()
      : request.protocol;
  const host =
    typeof forwardedHost === "string" && forwardedHost.trim()
      ? forwardedHost.split(",")[0]!.trim()
      : typeof request.headers.host === "string"
        ? request.headers.host
        : "localhost";
  return `${protocol}://${host}`;
}

/** Re-signs stored file URLs on public page blocks so shared media keeps working after signed URLs expire. */
async function attachFreshPublicFileUrls(
  db: DbClient,
  signingSecret: string,
  request: FastifyRequest,
  blocks: Array<Record<string, unknown>>,
  workspaceId: string,
): Promise<Array<Record<string, unknown>>> {
  const fileIds = new Set<string>();
  const visit = (items: Array<Record<string, unknown>>) => {
    for (const block of items) {
      const content = block.content as Record<string, unknown> | undefined;
      if (content && typeof content.fileId === "string" && content.fileId) fileIds.add(content.fileId);
      if (Array.isArray(block.children)) visit(block.children as Array<Record<string, unknown>>);
    }
  };
  visit(blocks);
  if (fileIds.size === 0) return blocks;
  const rows = await db.query<{ id: string }>(
    "SELECT id FROM files WHERE id = ANY($1::text[]) AND workspace_id = $2 AND status = 'uploaded' AND deleted_at IS NULL",
    [[...fileIds], workspaceId],
  );
  if (rows.rows.length === 0) return blocks;
  const fresh = new Map<string, string>();
  const baseUrl = requestBaseUrl(request);
  for (const row of rows.rows) {
    const expiresAt = Date.now() + UPLOAD_LIMITS.signedUrlTtlMs;
    const signature = signFileAccess(signingSecret, row.id, expiresAt);
    fresh.set(
      row.id,
      `${baseUrl}/api/files/${encodeURIComponent(row.id)}/content?expires=${expiresAt}&signature=${signature}`,
    );
  }
  const rewrite = (items: Array<Record<string, unknown>>): Array<Record<string, unknown>> =>
    items.map((block) => {
      const content = block.content as Record<string, unknown> | undefined;
      const fileId = content && typeof content.fileId === "string" ? content.fileId : "";
      const nextContent = fileId && fresh.has(fileId) ? { ...content, url: fresh.get(fileId) } : content;
      const nextChildren = Array.isArray(block.children)
        ? rewrite(block.children as Array<Record<string, unknown>>)
        : undefined;
      return {
        ...block,
        ...(nextContent ? { content: nextContent } : {}),
        ...(nextChildren ? { children: nextChildren } : {}),
      };
    });
  return rewrite(blocks);
}

function isAllowedCoverUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("/api/covers/file/")) return true;
  try {
    const parsed = new URL(trimmed);
    return ["http:", "https:"].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export async function getBreadcrumbs(
  db: AppContext["db"],
  page: PageRow,
): Promise<Array<{ id: string; title: string; type: string }>> {
  const trail: Array<{ id: string; title: string; type: string }> = [];
  let cursor: PageRow | undefined = page;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor.id) && trail.length < 20) {
    seen.add(cursor.id);
    trail.unshift({
      id: cursor.id,
      title: cursor.title || "Untitled",
      type: cursor.parent_type === "database" || cursor.parent_type === "data_source" ? "database" : "page",
    });
    if (!cursor.parent_id) break;
    if (cursor.parent_type === "page") {
      const result: { rows: PageRow[] } = await db.query<PageRow>(
        "SELECT * FROM pages WHERE id = $1 AND workspace_id = $2",
        [cursor.parent_id, cursor.workspace_id],
      );
      cursor = result.rows[0];
    } else if (cursor.parent_type === "database") {
      const dbRow = await db.query<{ page_id: string | null }>(
        "SELECT page_id FROM databases WHERE id = $1 AND workspace_id = $2",
        [cursor.parent_id, cursor.workspace_id],
      );
      const pageId = dbRow.rows[0]?.page_id;
      if (!pageId) break;
      const result = await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [
        pageId,
        cursor.workspace_id,
      ]);
      cursor = result.rows[0];
    } else if (cursor.parent_type === "data_source") {
      const ds = await db.query<{ database_id: string }>(
        "SELECT database_id FROM data_sources WHERE id = $1 AND workspace_id = $2",
        [cursor.parent_id, cursor.workspace_id],
      );
      const dbId = ds.rows[0]?.database_id;
      if (!dbId) break;
      const dbRow = await db.query<{ page_id: string | null }>(
        "SELECT page_id FROM databases WHERE id = $1 AND workspace_id = $2",
        [dbId, cursor.workspace_id],
      );
      const pageId = dbRow.rows[0]?.page_id;
      if (!pageId) break;
      const result = await db.query<PageRow>("SELECT * FROM pages WHERE id = $1 AND workspace_id = $2", [
        pageId,
        cursor.workspace_id,
      ]);
      cursor = result.rows[0];
    } else {
      break;
    }
  }
  return trail;
}

async function getPublicBreadcrumbs(
  db: AppContext["db"],
  page: PageRow,
): Promise<Array<{ id: string; title: string; slug: string | null }>> {
  const trail = await getBreadcrumbs(db, page);
  const visible: Array<{ id: string; title: string; slug: string | null }> = [];
  for (const crumb of trail.slice(0, -1)) {
    try {
      await requirePageAccess(db, {
        workspaceId: page.workspace_id,
        auth: null,
        pageId: crumb.id,
        action: "view",
        publicRequest: true,
      });
      const row = await db.query<{ title: string; public_slug: string | null }>(
        "SELECT title, public_slug FROM pages WHERE id = $1 AND workspace_id = $2",
        [crumb.id, page.workspace_id],
      );
      const ancestor = row.rows[0];
      if (ancestor) {
        visible.push({
          id: crumb.id,
          title: ancestor.title || "Untitled",
          slug: ancestor.public_slug,
        });
      }
    } catch {
      // Ancestors that are not publicly accessible stay hidden.
    }
  }
  return visible;
}

type EditUnlockAction = "edit_content" | "trash" | "move" | "share" | "restore" | "delete_permanently";

async function requireEditUnlocked(
  db: AppContext["db"],
  request: FastifyRequest,
  pageId: string,
  action: EditUnlockAction = "edit_content",
): Promise<AccessResult> {
  const auth = requireAuth(request);
  if (auth.kind === "token" && !auth.workspaceId) throw errors.forbidden("Token must be linked to a workspace");
  const page = await getPageRow(db, pageId);
  const access = await requirePageAccess(db, {
    workspaceId: page.workspace_id,
    auth,
    pageId,
    action: action === "trash" ? "edit_content" : action,
  });
  // Locked pages are read-only for content edits; owners can still manage/share/trash/restore the page itself.
  const lifecycleAction =
    action === "trash" ||
    action === "move" ||
    action === "share" ||
    action === "restore" ||
    action === "delete_permanently";
  if (access.page.is_locked && !(lifecycleAction && access.level === "full")) {
    throw errors.forbidden("Page is locked for editing");
  }
  return access;
}

function _parseRichTextFromContent(body: Record<string, unknown>): RichTextSpan[] {
  if (typeof body.text === "string" && body.richText === undefined)
    return body.text === "" ? [] : [{ text: body.text }];
  return validateRichText(body.richText);
}

export function registerPageRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, realtime, config } = ctx;

  // -------------------------------------------------------------------------
  // Listing & creation
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/pages", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const query = z
      .object({
        trashed: z.coerce.boolean().optional(),
        archived: z.enum(["exclude", "only", "all"]).default("exclude"),
        parentId: z.string().optional(),
        type: z.string().optional(),
      })
      .parse(request.query);
    const favorites = await db.query<{ page_id: string }>("SELECT page_id FROM favorites WHERE user_id = $1", [
      auth.userId,
    ]);
    const favoriteSet = new Set(favorites.rows.map((row) => row.page_id));
    const pages = [];
    for (const page of map.pages) {
      const level = map.levels.get(page.id) ?? "none";
      if (level === "none") continue;
      if (query.trashed === true ? !page.in_trash : page.in_trash) continue;
      if (query.archived === "exclude" && page.is_archived) continue;
      if (query.archived === "only" && !page.is_archived) continue;
      if (query.parentId && page.parent_id !== query.parentId) continue;
      if (query.type && page.parent_type !== query.type) continue;
      pages.push({ ...pageJson(page), accessLevel: level, isFavorite: favoriteSet.has(page.id) });
    }
    return { pages };
  });

  app.get("/api/workspaces/:wid/trash", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const pages = map.pages
      .filter((page) => page.in_trash && (map.levels.get(page.id) ?? "none") !== "none")
      .map((page) => ({ ...pageJson(page), accessLevel: map.levels.get(page.id) }));
    return { pages };
  });

  app.post("/api/workspaces/:wid/pages", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z
      .object({
        title: z.string().max(300).default(""),
        parentType: z.enum(["workspace", "page", "database", "data_source"]).default("workspace"),
        parentId: z.string().nullable().optional(),
        icon: z.string().max(2048).nullable().optional(),
        cover: z.string().nullable().optional(),
        teamspaceId: z.string().nullable().optional(),
        layout: z.record(z.string(), z.unknown()).optional(),
        content: z
          .array(
            z.object({
              type: z.string(),
              content: z.record(z.string(), z.unknown()).optional(),
              richText: z.array(z.unknown()).optional(),
            }),
          )
          .optional(),
        text: z.string().optional(),
      })
      .parse(request.body);

    let teamspaceId = input.teamspaceId ?? null;
    if (input.parentType === "page" && input.parentId) {
      const parentAccess = await requirePageAccess(db, {
        workspaceId: wid,
        auth,
        pageId: input.parentId,
        action: "edit_content",
      });
      if (parentAccess.page.is_locked) throw errors.forbidden("Parent page is locked");
      teamspaceId = teamspaceId ?? parentAccess.page.teamspace_id;
    } else if (input.parentType === "workspace") {
      const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
      if (!map.membership) throw errors.notFound("Workspace not found");
      if (map.role === "guest" || map.role === "restricted")
        throw errors.forbidden("Your role does not allow creating pages at the workspace root");
      if (map.workspace.settings.allowPrivatePages === false && !map.workspace.created_by) throw errors.forbidden();
    } else {
      throw errors.validation("Use the databases API to create records in data sources");
    }
    if (teamspaceId) {
      const team = await db.query("SELECT id FROM teams WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL", [
        teamspaceId,
        wid,
      ]);
      if (!team.rows[0]) throw errors.validation("Invalid teamspace");
    }

    let blocks = input.content?.map((block) => ({
      type: block.type,
      content: block.content ?? {},
      richText: validateRichText(block.richText),
    }));
    if (!blocks && input.text) blocks = [{ type: "paragraph", content: {}, richText: [{ text: input.text }] }];
    validatePageLayout(input.layout);

    const page = await db.transaction(async (tx) => {
      const created = await (await import("../services/pageService")).createPage(tx, {
        workspaceId: wid,
        parentType: input.parentType,
        parentId: input.parentId ?? null,
        title: input.title,
        icon: input.icon ?? null,
        cover: input.cover ?? null,
        layout: input.layout ?? {},
        teamspaceId,
        createdBy: auth.userId,
        ...(blocks ? { blocks } : {}),
      });
      await snapshotPage(tx, created, auth.userId, "created");
      return created;
    });
    await rebuildPageDerivedData(db, page);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "page.created",
      resourceType: "page",
      resourceId: page.id,
      metadata: { title: page.title, parentId: page.parent_id },
    });
    await publishEvent(db, {
      workspaceId: wid,
      type: "page.created",
      aggregateType: "page",
      aggregateId: page.id,
      payload: { id: page.id, title: page.title, parentId: page.parent_id },
    });
    realtime.broadcastWorkspace(wid, { type: "page.created", pageId: page.id });
    reply.code(201);
    return { page: { ...pageJson(page), accessLevel: "full" } };
  });

  // -------------------------------------------------------------------------
  // Single page read/update/delete/restore/move/duplicate
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const rows = await listBlocksFlat(db, pageId, false);
    // Resolve synced instances to their source content for display.
    const flat = await Promise.all(
      rows.map(async (row) => {
        if (row.synced_from_block_id) {
          const source = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [row.synced_from_block_id]);
          if (source.rows[0]) return { ...row, content: source.rows[0].content, rich_text: source.rows[0].rich_text };
        }
        return row;
      }),
    );
    const breadcrumbs = await getBreadcrumbs(db, page);
    let favorite = false;
    let following = false;
    let followMode: "all" | "mentions" | null = null;
    if (auth.userId) {
      const fav = await db.query("SELECT 1 FROM favorites WHERE user_id = $1 AND page_id = $2", [auth.userId, pageId]);
      favorite = Boolean(fav.rows[0]);
      const follow = await db.query<{ mode: string }>("SELECT mode FROM follows WHERE user_id = $1 AND page_id = $2", [
        auth.userId,
        pageId,
      ]);
      following = Boolean(follow.rows[0]);
      if (follow.rows[0]) followMode = follow.rows[0].mode === "mentions" ? "mentions" : "all";
      await db.query(
        `INSERT INTO recent_items (user_id, workspace_id, page_id, accessed_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (user_id, workspace_id, page_id) DO UPDATE SET accessed_at = now()`,
        [auth.userId, page.workspace_id, pageId],
      );
      if (access.workspace.settings.collectPageViews !== false) {
        const recentView = await db.query(
          "SELECT 1 FROM page_views WHERE page_id = $1 AND user_id = $2 AND viewed_at > now() - interval '30 minutes' LIMIT 1",
          [pageId, auth.userId],
        );
        if (!recentView.rows[0]) {
          await db.query("INSERT INTO page_views (id, workspace_id, page_id, user_id) VALUES ($1, $2, $3, $4)", [
            newId("pvw"),
            page.workspace_id,
            pageId,
            auth.userId,
          ]);
        }
      }
    }
    const backlinks = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM page_links WHERE target_page_id = $1",
      [pageId],
    );
    const children = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pages WHERE parent_id = $1 AND parent_type = 'page' AND deleted_at IS NULL AND in_trash = false",
      [pageId],
    );
    const archivedByRow = page.archived_by
      ? await db.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [page.archived_by])
      : { rows: [] as Array<{ name: string }> };
    return {
      page: {
        ...pageJson(page),
        archivedByName: archivedByRow.rows[0]?.name ?? null,
        accessLevel: access.level,
        isFavorite: favorite,
        following,
        followMode,
        breadcrumbs,
        verification: await pageVerificationJson(db, pageId),
      },
      blocks: buildBlockTree(flat).map((node) => blockJson(node)),
      backlinksCount: Number(backlinks.rows[0]?.count ?? 0),
      childrenCount: Number(children.rows[0]?.count ?? 0),
      capabilities: {
        canEdit: canPerform(access.level, "edit_content") && !page.is_locked,
        canComment: canPerform(access.level, "comment"),
        canShare: canPerform(access.level, "share"),
        canRestore: canPerform(access.level, "restore"),
      },
    };
  });

  app.get("/api/pages/:pageId/insights", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const insightsAccess = await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const collectViews = insightsAccess.workspace.settings.collectPageViews !== false;

    const auditRows = await db.query<{
      id: string;
      action: string;
      metadata: Record<string, unknown>;
      created_at: string;
      actor_name: string | null;
    }>(
      `SELECT a.id, a.action, a.metadata, a.created_at, u.name AS actor_name
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.workspace_id = $1 AND a.resource_type = 'page' AND a.resource_id = $2
       ORDER BY a.created_at DESC LIMIT 40`,
      [page.workspace_id, pageId],
    );
    const versionRows = await db.query<{
      id: string;
      version: number;
      label: string | null;
      created_at: string;
      created_by_name: string | null;
    }>(
      `SELECT v.id, v.version, v.label, v.created_at, u.name AS created_by_name
       FROM page_versions v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.page_id = $1 ORDER BY v.created_at DESC LIMIT 30`,
      [pageId],
    );
    const hasCreatedAudit = auditRows.rows.some((row) => row.action === "page.created");
    const updates: Array<{
      id: string;
      action: string;
      actorName: string | null;
      summary: string;
      createdAt: string;
    }> = auditRows.rows.map((row) => ({
      id: `audit:${row.id}`,
      action: row.action,
      actorName: row.actor_name,
      summary: insightUpdateSummary(row.action, row.metadata ?? {}),
      createdAt: row.created_at,
    }));
    for (const version of versionRows.rows) {
      const label = version.label ?? "";
      if (label === "created") {
        if (hasCreatedAudit) continue;
        updates.push({
          id: `version:${version.id}`,
          action: "page.created",
          actorName: version.created_by_name,
          summary: "created the page",
          createdAt: version.created_at,
        });
      } else if (label === "autosave" || label === "") {
        updates.push({
          id: `version:${version.id}`,
          action: "page.edited",
          actorName: version.created_by_name,
          summary: "edited the page",
          createdAt: version.created_at,
        });
      } else if (label !== "pre-update" && !label.startsWith("before-restore")) {
        updates.push({
          id: `version:${version.id}`,
          action: "page.version_saved",
          actorName: version.created_by_name,
          summary: `saved version ${version.version}${label ? `: ${label}` : ""}`,
          createdAt: version.created_at,
        });
      }
    }
    updates.sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
    const dedupedUpdates: typeof updates = [];
    for (const update of updates) {
      const duplicate = dedupedUpdates.some(
        (item) =>
          item.summary === update.summary &&
          item.actorName === update.actorName &&
          Math.abs(new Date(item.createdAt).getTime() - new Date(update.createdAt).getTime()) < 5000,
      );
      if (!duplicate) dedupedUpdates.push(update);
      if (dedupedUpdates.length >= 25) break;
    }

    const totalViewsRow = collectViews
      ? await db.query<{ count: string }>("SELECT count(*)::text AS count FROM page_views WHERE page_id = $1", [pageId])
      : { rows: [{ count: "0" }] };
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - 27);
    const dailyRows = collectViews
      ? await db.query<{ day: string; count: string }>(
          `SELECT to_char(viewed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*)::text AS count
           FROM page_views WHERE page_id = $1 AND viewed_at >= $2::timestamptz
           GROUP BY day`,
          [pageId, start.toISOString()],
        )
      : { rows: [] };
    const dailyCounts = new Map(dailyRows.rows.map((row) => [row.day, Number(row.count)]));
    const days = Array.from({ length: 28 }, (_, index) => {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      return { date: key, count: dailyCounts.get(key) ?? 0 };
    });
    const viewerRows = collectViews
      ? await db.query<{
          user_id: string;
          name: string | null;
          avatar_icon: string | null;
          views: string;
          last_viewed_at: string;
        }>(
          `SELECT pv.user_id, u.name, u.avatar_icon, count(*)::text AS views, max(pv.viewed_at) AS last_viewed_at
           FROM page_views pv
           LEFT JOIN users u ON u.id = pv.user_id
           LEFT JOIN page_view_preferences pref ON pref.user_id = pv.user_id AND pref.page_id = pv.page_id
           WHERE pv.page_id = $1 AND pv.user_id IS NOT NULL
             AND (COALESCE(pref.share_history, true) = true OR pv.user_id = $2)
           GROUP BY pv.user_id, u.name, u.avatar_icon
           ORDER BY max(pv.viewed_at) DESC LIMIT 20`,
          [pageId, auth.userId],
        )
      : { rows: [] };
    const pageMeta = (
      await db.query<{
        created_by_name: string | null;
        updated_by_name: string | null;
        created_at: string;
        updated_at: string;
      }>(
        `SELECT cu.name AS created_by_name, uu.name AS updated_by_name, p.created_at, p.updated_at
         FROM pages p LEFT JOIN users cu ON cu.id = p.created_by LEFT JOIN users uu ON uu.id = p.updated_by
         WHERE p.id = $1`,
        [pageId],
      )
    ).rows[0];
    const preference = await db.query<{ share_history: boolean }>(
      "SELECT share_history FROM page_view_preferences WHERE user_id = $1 AND page_id = $2",
      [auth.userId, pageId],
    );
    const editorRows = await db.query<{
      user_id: string;
      name: string | null;
      email: string | null;
      avatar_color: string | null;
      avatar_icon: string | null;
      edit_count: number;
      first_edited_at: string;
      last_edited_at: string;
    }>(
      `SELECT pe.user_id, u.name, u.email, u.avatar_color, u.avatar_icon,
              pe.edit_count, pe.first_edited_at, pe.last_edited_at
       FROM page_editors pe LEFT JOIN users u ON u.id = pe.user_id
       WHERE pe.page_id = $1
       ORDER BY pe.last_edited_at DESC, u.name ASC
       LIMIT 50`,
      [pageId],
    );
    return {
      updates: dedupedUpdates,
      metrics: {
        totalViews: Number(totalViewsRow.rows[0]?.count ?? 0),
        days,
        viewers: viewerRows.rows.map((row) => ({
          userId: row.user_id,
          name: row.name ?? "Unknown user",
          avatarIcon: row.avatar_icon,
          views: Number(row.views),
          lastViewedAt: row.last_viewed_at,
          isSelf: row.user_id === auth.userId,
        })),
        createdBy: { name: pageMeta?.created_by_name ?? null, at: pageMeta?.created_at ?? page.created_at },
        lastEditedBy: { name: pageMeta?.updated_by_name ?? null, at: pageMeta?.updated_at ?? page.updated_at },
        editors: editorRows.rows.map((row) => ({
          userId: row.user_id,
          name: row.name ?? "Unknown user",
          email: row.email ?? "",
          avatarColor: row.avatar_color ?? "#6b7280",
          avatarIcon: row.avatar_icon ?? null,
          editCount: Number(row.edit_count),
          firstEditedAt: row.first_edited_at,
          lastEditedAt: row.last_edited_at,
          isSelf: row.user_id === auth.userId,
        })),
        myShareHistory: preference.rows[0]?.share_history ?? true,
      },
    };
  });

  app.patch("/api/pages/:pageId/insights/preferences", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const input = z.object({ shareHistory: z.boolean() }).parse(request.body ?? {});
    await db.query(
      `INSERT INTO page_view_preferences (user_id, page_id, workspace_id, share_history)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, page_id) DO UPDATE SET share_history = EXCLUDED.share_history, updated_at = now()`,
      [auth.userId, pageId, page.workspace_id, input.shareHistory],
    );
    return { shareHistory: input.shareHistory };
  });

  app.patch("/api/pages/:pageId", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId);
    const input = z
      .object({
        title: z.string().max(300).optional(),
        icon: z.string().max(2048).nullable().optional(),
        cover: z.string().nullable().optional(),
        layout: z.record(z.string(), z.unknown()).optional(),
        isArchived: z.boolean().optional(),
      })
      .parse(request.body);
    if (input.icon && /^https?:/.test(input.icon)) {
      // icons may be emoji or short text; remote URLs are not accepted here.
      throw errors.validation("Icon must be an emoji or short text");
    }
    if (input.cover !== undefined && input.cover !== null && !isAllowedCoverUrl(input.cover)) {
      throw errors.validation("Cover must be an http(s) image link or an uploaded cover file");
    }
    validatePageLayout(input.layout);
    const before = await snapshotPage(db, access.page, access.userId, "pre-update");
    const updated = await db.query<PageRow>(
      `UPDATE pages SET title = COALESCE($2, title), icon = CASE WHEN $3::boolean THEN $4 ELSE icon END,
         cover = CASE WHEN $5::boolean THEN $6 ELSE cover END, layout = COALESCE($7::jsonb, layout),
         is_archived = COALESCE($8, is_archived), archived_at = CASE WHEN $8 = true THEN now() WHEN $8 = false THEN NULL ELSE archived_at END,
         updated_by = $9, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        pageId,
        input.title !== undefined ? input.title.slice(0, 300) : null,
        input.icon !== undefined,
        input.icon ?? null,
        input.cover !== undefined,
        input.cover ?? null,
        input.layout !== undefined ? JSON.stringify(input.layout) : null,
        input.isArchived ?? null,
        access.userId,
      ],
    );
    const page = updated.rows[0]!;
    await recordPageEditor(db, pageId, page.workspace_id, access.userId);
    if (input.title !== undefined) {
      const linkedRecords = await db.query<{
        id: string;
        data_source_id: string;
        properties: Record<string, unknown>;
      }>("SELECT id, data_source_id, properties FROM records WHERE page_id = $1 AND deleted_at IS NULL", [pageId]);
      for (const record of linkedRecords.rows) {
        const titleProperty = await db.query<{ name: string }>(
          "SELECT name FROM database_properties WHERE data_source_id = $1 AND type = 'title' LIMIT 1",
          [record.data_source_id],
        );
        const titleName = titleProperty.rows[0]?.name;
        if (!titleName) continue;
        const nextProperties = { ...(record.properties ?? {}), [titleName]: input.title.slice(0, 300) };
        await db.query("UPDATE records SET properties = $2::jsonb, updated_at = now() WHERE id = $1", [
          record.id,
          JSON.stringify(nextProperties),
        ]);
      }
    }
    await rebuildPageDerivedData(db, page);
    if (input.title !== undefined) {
      const pageAccess = await requirePageAccess(db, {
        workspaceId: page.workspace_id,
        auth: request.auth!,
        pageId,
        action: "view",
      });
      if (!canPerform(pageAccess.level, "edit_content") && pageAccess.level !== "full") {
        // no-op guard already enforced above
      }
    }
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: access.userId,
      action: "page.updated",
      resourceType: "page",
      resourceId: pageId,
      metadata: { fields: Object.keys(input), snapshot: before },
    });
    await publishEvent(db, {
      workspaceId: page.workspace_id,
      type: "page.updated",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId, title: page.title },
    });
    realtime.broadcastPage(pageId, {
      type: "page.updated",
      pageId,
      title: page.title,
      icon: page.icon,
      cover: page.cover,
      updatedAt: page.updated_at,
    });
    return { page: { ...pageJson(page), accessLevel: access.level } };
  });

  app.post("/api/pages/:pageId/archive", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "trash");
    if (access.page.in_trash || access.page.deleted_at) {
      throw errors.validation("Restore the page before archiving");
    }
    const subtree = await db.query<{ id: string }>(
      `WITH RECURSIVE descendants AS (
         SELECT id FROM pages WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
         UNION ALL
         SELECT p.id FROM pages p
         JOIN descendants d ON p.parent_id = d.id
         WHERE p.parent_type = 'page' AND p.workspace_id = $2 AND p.deleted_at IS NULL AND p.in_trash = false
       )
       SELECT id FROM descendants`,
      [pageId, access.workspace.id],
    );
    const ids = [...new Set([pageId, ...subtree.rows.map((row) => row.id)])];
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE pages
         SET is_archived = true, archived_at = COALESCE(archived_at, now()),
             archived_by = COALESCE(archived_by, $2), updated_by = $2, updated_at = now()
         WHERE workspace_id = $1 AND id = ANY($3::text[]) AND deleted_at IS NULL`,
        [access.workspace.id, access.userId, ids],
      );
      await tx.query(
        `UPDATE records SET archived_at = COALESCE(archived_at, now()), updated_at = now()
         WHERE workspace_id = $1 AND page_id = ANY($2::text[]) AND deleted_at IS NULL`,
        [access.workspace.id, ids],
      );
    });
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.archived",
      resourceType: "page",
      resourceId: pageId,
      metadata: { pages: ids.length },
    });
    realtime.broadcastWorkspace(access.workspace.id, { type: "page.archived", pageId, ids });
    return { archived: true, pages: ids.length, ids };
  });

  app.post("/api/pages/:pageId/unarchive", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "trash");
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE pages SET is_archived = false, archived_at = NULL, archived_by = NULL,
           updated_by = $2, updated_at = now()
         WHERE id = $1 AND workspace_id = $3`,
        [pageId, access.userId, access.workspace.id],
      );
      await tx.query(
        `UPDATE records SET archived_at = NULL, updated_at = now()
         WHERE workspace_id = $1 AND page_id = $2 AND deleted_at IS NULL`,
        [access.workspace.id, pageId],
      );
    });
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.unarchived",
      resourceType: "page",
      resourceId: pageId,
    });
    realtime.broadcastWorkspace(access.workspace.id, { type: "page.unarchived", pageId });
    return { archived: false };
  });

  app.delete("/api/pages/:pageId", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "trash");
    await db.query(
      "UPDATE pages SET in_trash = true, trashed_at = now(), updated_by = $2, updated_at = now() WHERE id = $1",
      [pageId, access.userId],
    );
    await removeSearchDocument(db, access.workspace.id, "page", pageId);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.trashed",
      resourceType: "page",
      resourceId: pageId,
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.deleted",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId },
    });
    realtime.broadcastWorkspace(access.workspace.id, { type: "page.trashed", pageId });
    return { ok: true };
  });

  app.delete("/api/pages/:pageId/permanent", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "delete_permanently");
    const hold = await db.query<{ id: string }>(
      "SELECT id FROM legal_holds WHERE workspace_id = $1 AND status = 'active' AND (resource_id IS NULL OR resource_id = $2 OR resource_type = 'workspace') LIMIT 1",
      [access.workspace.id, pageId],
    );
    if (hold.rows[0]) throw errors.forbidden("Page under active legal hold cannot be permanently deleted");
    await db.query("DELETE FROM pages WHERE id = $1 AND workspace_id = $2", [pageId, access.workspace.id]);
    await removeSearchDocument(db, access.workspace.id, "page", pageId);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.deleted_permanently",
      resourceType: "page",
      resourceId: pageId,
    });
    return { ok: true };
  });

  app.post("/api/pages/:pageId/restore", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "restore");
    let parentId = access.page.parent_id;
    let parentType = access.page.parent_type;
    if (parentType === "page" && parentId) {
      const parent = await db.query<{ in_trash: boolean; deleted_at: string | null }>(
        "SELECT in_trash, deleted_at FROM pages WHERE id = $1 AND workspace_id = $2",
        [parentId, access.workspace.id],
      );
      if (!parent.rows[0] || parent.rows[0].in_trash || parent.rows[0].deleted_at) {
        parentType = "workspace";
        parentId = null;
      }
    }
    if (parentType === "workspace") {
      const map = await buildWorkspaceAccessMap(db, {
        workspaceId: access.workspace.id,
        auth: request.auth!,
      });
      if (map.role === "guest" || map.role === "restricted") {
        parentType = access.page.parent_type;
        parentId = access.page.parent_id;
      }
    }
    const updated = await db.query<PageRow>(
      "UPDATE pages SET in_trash = false, trashed_at = NULL, parent_type = $2, parent_id = $3, updated_by = $4, updated_at = now() WHERE id = $1 RETURNING *",
      [pageId, parentType, parentId, access.userId],
    );
    await rebuildPageDerivedData(db, updated.rows[0]!);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.restored",
      resourceType: "page",
      resourceId: pageId,
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.restored",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId },
    });
    realtime.broadcastWorkspace(access.workspace.id, { type: "page.created", pageId });
    return { page: { ...pageJson(updated.rows[0]!), accessLevel: access.level } };
  });

  app.post("/api/pages/:pageId/duplicate", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requirePageView(db, {
      workspaceId: (await getPageRow(db, pageId)).workspace_id,
      auth: request.auth!,
      pageId,
    });
    if (!canPerform(access.level, "edit_content")) throw errors.forbidden("Insufficient permission to duplicate");
    const input = z
      .object({
        includeChildren: z.boolean().default(false),
        destinationParentId: z.string().nullable().optional(),
      })
      .parse(request.body ?? {});
    let destinationParentType: "workspace" | "page" = "page";
    let destinationParentId: string | null = access.page.parent_id;
    if (input.destinationParentId !== undefined) {
      if (input.destinationParentId === null) {
        destinationParentType = "workspace";
        destinationParentId = null;
      } else {
        const destination = input.destinationParentId;
        if (!destination) throw errors.validation("Invalid destination");
        const destAccess = await requirePageAccess(db, {
          workspaceId: access.workspace.id,
          auth: request.auth!,
          pageId: destination,
          action: "edit_content",
        });
        if (destAccess.page.is_locked) throw errors.forbidden("Destination is locked");
        destinationParentId = destination;
      }
    } else if (access.page.parent_type !== "page" || !access.page.parent_id) {
      destinationParentType = "workspace";
      destinationParentId = null;
    }
    if (!access.userId) throw errors.unauthorized();
    const copy = await duplicatePageTree(db, access.page, access.userId, {
      includeChildren: input.includeChildren,
      destinationParentType,
      destinationParentId,
      teamspaceId: access.page.teamspace_id,
    });
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.duplicated",
      resourceType: "page",
      resourceId: copy.id,
      metadata: { sourceId: pageId, includeChildren: input.includeChildren },
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.created",
      aggregateType: "page",
      aggregateId: copy.id,
      payload: { id: copy.id, duplicatedFrom: pageId },
    });
    realtime.broadcastWorkspace(access.workspace.id, { type: "page.created", pageId: copy.id });
    reply.code(201);
    return { page: { ...pageJson(copy), accessLevel: "full" } };
  });

  app.post("/api/pages/:pageId/move", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "move");
    const input = z
      .object({
        parentType: z.enum(["workspace", "page"]),
        parentId: z.string().nullable().optional(),
      })
      .parse(request.body);
    let teamspaceId = access.page.teamspace_id;
    if (input.parentType === "page" && input.parentId) {
      const dest = await requirePageAccess(db, {
        workspaceId: access.workspace.id,
        auth: request.auth!,
        pageId: input.parentId,
        action: "edit_content",
      });
      teamspaceId = dest.page.teamspace_id;
      // Prevent cycles: walk destination ancestry.
      let cursor: PageRow | undefined = dest.page;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor.id)) {
        if (cursor.id === pageId) throw errors.validation("Cannot move a page inside itself");
        seen.add(cursor.id);
        if (cursor.parent_type !== "page" || !cursor.parent_id) break;
        const parent: { rows: PageRow[] } = await db.query<PageRow>(
          "SELECT * FROM pages WHERE id = $1 AND workspace_id = $2",
          [cursor.parent_id, access.workspace.id],
        );
        cursor = parent.rows[0];
      }
    }
    const position =
      input.parentType === "page" && input.parentId
        ? await nextPositionInSet(db, "pages", "workspace_id = $1 AND parent_type = 'page' AND parent_id = $2", [
            access.workspace.id,
            input.parentId,
          ])
        : await nextPositionInSet(
            db,
            "pages",
            "workspace_id = $1 AND parent_id IS NULL AND parent_type = 'workspace'",
            [access.workspace.id],
          );
    const updated = await db.query<PageRow>(
      "UPDATE pages SET parent_type = $2, parent_id = $3, position = $4, teamspace_id = $5, unlinked_from_parent = false, updated_by = $6, updated_at = now() WHERE id = $1 RETURNING *",
      [
        pageId,
        input.parentType,
        input.parentType === "page" ? (input.parentId ?? null) : null,
        position,
        teamspaceId,
        access.userId,
      ],
    );
    await rebuildPageDerivedData(db, updated.rows[0]!);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.moved",
      resourceType: "page",
      resourceId: pageId,
      metadata: { parentType: input.parentType, parentId: input.parentId },
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.moved",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId, parentId: input.parentId, parentType: input.parentType },
    });
    realtime.broadcastWorkspace(access.workspace.id, { type: "page.moved", pageId });
    return { page: { ...pageJson(updated.rows[0]!), accessLevel: access.level } };
  });

  app.post("/api/pages/:pageId/lock", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requirePageAccess(db, {
      workspaceId: (await getPageRow(db, pageId)).workspace_id,
      auth: request.auth!,
      pageId,
      action: "share",
    });
    await db.query("UPDATE pages SET is_locked = true, updated_by = $2, updated_at = now() WHERE id = $1", [
      pageId,
      access.userId,
    ]);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.locked",
      resourceType: "page",
      resourceId: pageId,
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.locked",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId },
    });
    realtime.broadcastPage(pageId, { type: "page.locked", isLocked: true });
    return { ok: true, isLocked: true };
  });

  app.post("/api/pages/:pageId/unlock", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requirePageAccess(db, {
      workspaceId: (await getPageRow(db, pageId)).workspace_id,
      auth: request.auth!,
      pageId,
      action: "share",
    });
    await db.query("UPDATE pages SET is_locked = false, updated_by = $2, updated_at = now() WHERE id = $1", [
      pageId,
      access.userId,
    ]);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.unlocked",
      resourceType: "page",
      resourceId: pageId,
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.unlocked",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId },
    });
    realtime.broadcastPage(pageId, { type: "page.locked", isLocked: false });
    return { ok: true, isLocked: false };
  });

  // -------------------------------------------------------------------------
  // Backlinks, favorites, follows, recent
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId/backlinks", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const links = await db.query<{ source_page_id: string }>(
      "SELECT DISTINCT source_page_id FROM page_links WHERE target_page_id = $1 AND workspace_id = $2",
      [pageId, page.workspace_id],
    );
    const backlinks = [];
    for (const link of links.rows) {
      try {
        const access = await requirePageView(db, {
          workspaceId: page.workspace_id,
          auth,
          pageId: link.source_page_id,
        });
        const blocks = await listBlocksFlat(db, link.source_page_id);
        const snippet =
          blocks
            .map((block) => (block.rich_text ?? []).map((span) => span.text).join(""))
            .find((text) => text.includes(page.title) || text.length > 0)
            ?.slice(0, 160) ?? "";
        backlinks.push({
          pageId: access.page.id,
          title: access.page.title,
          icon: access.page.icon,
          snippet,
        });
      } catch {
        // Inaccessible sources must not leak.
      }
    }
    return { backlinks };
  });

  app.post("/api/pages/:pageId/favorite", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    await db.query("INSERT INTO favorites (user_id, page_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      auth.userId,
      pageId,
    ]);
    return { ok: true, isFavorite: true };
  });

  app.delete("/api/pages/:pageId/favorite", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    await db.query("DELETE FROM favorites WHERE user_id = $1 AND page_id = $2", [auth.userId, pageId]);
    return { ok: true, isFavorite: false };
  });

  app.post("/api/pages/:pageId/follow", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const input = z.object({ mode: z.enum(["all", "mentions"]).default("all") }).parse(request.body ?? {});
    await db.query(
      `INSERT INTO follows (user_id, page_id, mode) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, page_id) DO UPDATE SET mode = EXCLUDED.mode`,
      [auth.userId, pageId, input.mode],
    );
    return { ok: true, following: true, followMode: input.mode };
  });

  app.delete("/api/pages/:pageId/follow", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    await db.query("DELETE FROM follows WHERE user_id = $1 AND page_id = $2", [auth.userId, pageId]);
    return { ok: true, following: false, followMode: null };
  });

  app.get("/api/workspaces/:wid/recent", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const rows = await db.query<{ page_id: string; accessed_at: string }>(
      "SELECT page_id, accessed_at FROM recent_items WHERE user_id = $1 AND workspace_id = $2 ORDER BY accessed_at DESC LIMIT 30",
      [auth.userId, wid],
    );
    const pageById = new Map(map.pages.map((page) => [page.id, page]));
    return {
      recent: rows.rows
        .filter((row) => (map.levels.get(row.page_id) ?? "none") !== "none" && pageById.has(row.page_id))
        .map((row) => ({
          ...pageJson(pageById.get(row.page_id)!),
          accessedAt: row.accessed_at,
          accessLevel: map.levels.get(row.page_id),
        })),
    };
  });

  app.get("/api/workspaces/:wid/favorites", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const rows = await db.query<{ page_id: string }>("SELECT page_id FROM favorites WHERE user_id = $1", [auth.userId]);
    const pageById = new Map(map.pages.map((page) => [page.id, page]));
    return {
      favorites: rows.rows
        .filter((row) => (map.levels.get(row.page_id) ?? "none") !== "none" && pageById.has(row.page_id))
        .map((row) => ({
          ...pageJson(pageById.get(row.page_id)!),
          accessLevel: map.levels.get(row.page_id),
        })),
    };
  });

  // -------------------------------------------------------------------------
  // Versions & restore (FUN-032)
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId/versions", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const rows = await db.query<{
      id: string;
      version: number;
      title: string;
      label: string | null;
      created_by: string | null;
      created_at: string;
      created_by_name: string | null;
    }>(
      `SELECT v.id, v.version, v.title, v.label, v.created_by, v.created_at, u.name AS created_by_name
       FROM page_versions v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.page_id = $1 ORDER BY v.version DESC LIMIT 100`,
      [pageId],
    );
    return {
      versions: rows.rows.map((row) => ({
        id: row.id,
        version: row.version,
        title: row.title,
        label: row.label,
        createdBy: row.created_by,
        createdByName: row.created_by_name,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/pages/:pageId/versions", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId);
    const input = z.object({ label: z.string().max(120).optional() }).parse(request.body ?? {});
    const version = await snapshotPage(db, access.page, access.userId, input.label);
    reply.code(201);
    return { version };
  });

  app.get("/api/pages/:pageId/versions/:versionId", async (request) => {
    const { pageId, versionId } = z.object({ pageId: z.string(), versionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const versionRow = await db.query<{
      id: string;
      version: number;
      title: string;
      label: string | null;
      blocks: BlockRow[];
      created_by: string | null;
      created_at: string;
      created_by_name: string | null;
    }>(
      `SELECT v.id, v.version, v.title, v.label, v.blocks, v.created_by, v.created_at, u.name AS created_by_name
       FROM page_versions v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.id = $1 AND v.page_id = $2`,
      [versionId, pageId],
    );
    const version = versionRow.rows[0];
    if (!version) throw errors.notFound("Version not found");
    const snapshotBlocks = (version.blocks ?? []).filter((block) => !block.archived);
    return {
      version: {
        id: version.id,
        version: version.version,
        title: version.title,
        label: version.label,
        createdBy: version.created_by,
        createdByName: version.created_by_name,
        createdAt: version.created_at,
      },
      blocks: buildBlockTree(snapshotBlocks).map((node) => blockJson(node)),
    };
  });

  app.get("/api/pages/:pageId/versions/:versionId/diff", async (request) => {
    const { pageId, versionId } = z.object({ pageId: z.string(), versionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const versionRow = await db.query<{ title: string; blocks: BlockRow[]; version: number }>(
      "SELECT title, blocks, version FROM page_versions WHERE id = $1 AND page_id = $2",
      [versionId, pageId],
    );
    const version = versionRow.rows[0];
    if (!version) throw errors.notFound("Version not found");
    const currentBlocks = await listBlocksFlat(db, pageId);
    const versionBlocks = (version.blocks ?? []).filter((block) => !block.archived);
    const diff = diffBlocks(versionBlocks, currentBlocks);
    return {
      version: version.version,
      versionTitle: version.title,
      currentTitle: page.title,
      diff,
    };
  });

  app.post("/api/pages/:pageId/versions/:versionId/restore", async (request) => {
    const { pageId, versionId } = z.object({ pageId: z.string(), versionId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId);
    const versionRow = await db.query<{
      id: string;
      title: string;
      blocks: BlockRow[];
      layout: Record<string, unknown>;
      version: number;
    }>("SELECT id, title, blocks, layout, version FROM page_versions WHERE id = $1 AND page_id = $2", [
      versionId,
      pageId,
    ]);
    const version = versionRow.rows[0];
    if (!version) throw errors.notFound("Version not found");
    await snapshotPage(db, access.page, access.userId, `before-restore-v${version.version}`);
    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM blocks WHERE page_id = $1", [pageId]);
      const blocks = version.blocks ?? [];
      // Insert parents before children: sort by depth using iterative passes.
      const pending = [...blocks];
      const inserted = new Set<string>();
      let guard = 0;
      while (pending.length > 0 && guard < 100) {
        guard += 1;
        const next: BlockRow[] = [];
        for (const block of pending) {
          const snapshotIds = new Set(blocks.map((item) => item.id));
          const parentId = block.parent_id && snapshotIds.has(block.parent_id) ? block.parent_id : null;
          if (block.parent_id && parentId && !inserted.has(block.parent_id)) {
            next.push(block);
            continue;
          }
          const syncedFrom =
            block.synced_from_block_id &&
            snapshotIds.has(block.synced_from_block_id) &&
            inserted.has(block.synced_from_block_id)
              ? block.synced_from_block_id
              : null;
          await tx.query(
            `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, archived, version, synced_from_block_id, created_by, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10, $11, $12, COALESCE($13::timestamptz, now()), COALESCE($14::timestamptz, now()))`,
            [
              block.id,
              access.workspace.id,
              pageId,
              parentId,
              block.type,
              JSON.stringify(block.content ?? {}),
              JSON.stringify(block.rich_text ?? []),
              block.position,
              block.archived ?? false,
              block.version ?? 1,
              syncedFrom,
              block.created_by ?? access.userId,
              block.created_at ?? null,
              block.updated_at ?? null,
            ],
          );
          inserted.add(block.id);
        }
        pending.length = 0;
        pending.push(...next);
      }
      await tx.query(
        "UPDATE pages SET title = $2, layout = $3::jsonb, updated_by = $4, updated_at = now() WHERE id = $1",
        [pageId, version.title, JSON.stringify(version.layout ?? {}), access.userId],
      );
    });
    const restored = await getPageRow(db, pageId);
    await maybeSnapshotPage(db, restored, access.userId);
    await rebuildPageDerivedData(db, restored);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.version_restored",
      resourceType: "page",
      resourceId: pageId,
      metadata: { version: version.version },
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "page.content_updated",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { id: pageId, restoredVersion: version.version },
    });
    realtime.broadcastPage(pageId, { type: "page.restored_version", pageId });
    const blocks = await listBlocksFlat(db, pageId);
    return {
      ok: true,
      page: pageJson(restored),
      blocks: buildBlockTree(blocks).map((node) => blockJson(node)),
    };
  });

  // -------------------------------------------------------------------------
  // Sharing & ACL (FUN-075..FUN-081)
  // -------------------------------------------------------------------------
  app.get("/api/pages/:pageId/access", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
    const entries = await db.query<{
      id: string;
      principal_kind: string;
      principal_id: string;
      level: string;
      denied: boolean;
      name: string | null;
      email: string | null;
    }>(
      `SELECT a.id, a.principal_kind, a.principal_id, a.level, a.denied,
         CASE WHEN a.principal_kind = 'user' THEN u.name WHEN a.principal_kind = 'group' THEN g.name ELSE NULL END AS name,
         CASE WHEN a.principal_kind = 'user' THEN u.email ELSE NULL END AS email
       FROM acl a
       LEFT JOIN users u ON a.principal_kind = 'user' AND u.id = a.principal_id
       LEFT JOIN groups g ON a.principal_kind = 'group' AND g.id = a.principal_id
       WHERE a.workspace_id = $1 AND a.resource_type = 'page' AND a.resource_id = $2
       ORDER BY a.created_at ASC`,
      [page.workspace_id, pageId],
    );
    return {
      pageId,
      accessLevel: access.level,
      canShare: canPerform(access.level, "share"),
      generalAccess: {
        type: page.general_access,
        level: page.public_level,
        slug: page.public_slug,
        expiresAt: page.public_expires_at,
      },
      unlinkedFromParent: page.unlinked_from_parent,
      unlinkedFromTeamspace: page.unlinked_from_teamspace,
      entries: entries.rows.map((row) => ({
        id: row.id,
        principalKind: row.principal_kind,
        principalId: row.principal_id,
        level: row.level,
        denied: row.denied,
        name: row.name,
        email: row.email,
      })),
    };
  });

  app.put("/api/pages/:pageId/access", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "share");
    const input = z
      .object({
        generalAccess: z.enum(["private", "workspace", "public"]).optional(),
        publicLevel: z.enum(["view", "comment", "edit"]).optional(),
        publicExpiresAt: z.string().nullable().optional(),
        unlinkFromParent: z.boolean().optional(),
        unlinkFromTeamspace: z.boolean().optional(),
        inPrivateSection: z.boolean().optional(),
        entries: z
          .array(
            z.object({
              principalKind: z.enum(["user", "group", "workspace", "connection", "agent"]),
              principalId: z.string(),
              level: z.enum(["view", "comment", "edit", "full"]),
              denied: z.boolean().optional(),
            }),
          )
          .optional(),
      })
      .parse(request.body);
    if (input.generalAccess === "public") {
      if (access.workspace.settings.disablePublicLinks === true)
        throw errors.forbidden("Public links are disabled in this workspace");
      if (access.role === "guest") throw errors.forbidden("Guests cannot publish pages");
    }
    if (access.role === "guest" || access.role === "restricted") {
      if (!canPerform(access.level, "share")) throw errors.forbidden();
    }
    await db.transaction(async (tx) => {
      const updates: string[] = [];
      const params: unknown[] = [pageId];
      const push = (sql: string, value: unknown) => {
        params.push(value);
        updates.push(`${sql} = $${params.length}`);
      };
      if (input.generalAccess !== undefined) {
        push("general_access", input.generalAccess);
        if (input.generalAccess === "public") {
          push(
            "public_slug",
            access.page.public_slug ?? `${pageId.replace(/^pg_/, "").slice(0, 10)}-${newId("pub").slice(-6)}`,
          );
        }
        if (input.generalAccess !== "public") {
          params.push(null);
          updates.push(`public_expires_at = $${params.length}`);
        }
      }
      if (input.publicLevel !== undefined) push("public_level", input.publicLevel);
      if (input.publicExpiresAt !== undefined) push("public_expires_at", input.publicExpiresAt);
      if (input.unlinkFromParent !== undefined) push("unlinked_from_parent", input.unlinkFromParent);
      if (input.unlinkFromTeamspace !== undefined) push("unlinked_from_teamspace", input.unlinkFromTeamspace);
      if (input.inPrivateSection !== undefined) push("in_private_section", input.inPrivateSection);
      if (updates.length > 0)
        await tx.query(`UPDATE pages SET ${updates.join(", ")}, updated_at = now() WHERE id = $1`, params);
      if (input.entries) {
        for (const entry of input.entries) {
          if (entry.principalKind === "user") {
            const member = await tx.query(
              "SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
              [access.workspace.id, entry.principalId],
            );
            if (!member.rows[0]) throw errors.validation("User does not belong to the workspace");
          }
          if (entry.principalKind === "group") {
            const group = await tx.query("SELECT 1 FROM groups WHERE workspace_id = $1 AND id = $2", [
              access.workspace.id,
              entry.principalId,
            ]);
            if (!group.rows[0]) throw errors.validation("Group does not belong to the workspace");
          }
          await tx.query(
            `INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, denied, created_by)
             VALUES ($1, $2, 'page', $3, $4, $5, $6, $7, $8)
             ON CONFLICT (resource_type, resource_id, principal_kind, principal_id)
             DO UPDATE SET level = EXCLUDED.level, denied = EXCLUDED.denied`,
            [
              newId("acl"),
              access.workspace.id,
              pageId,
              entry.principalKind,
              entry.principalId,
              entry.level,
              entry.denied ?? false,
              access.userId,
            ],
          );
          if (entry.principalKind === "user" && !entry.denied) {
            const level = entry.level;
            const prefs = await tx.query<{ notification_preferences: unknown }>(
              "SELECT notification_preferences FROM users WHERE id = $1",
              [entry.principalId],
            );
            if (isNotificationEnabled(prefs.rows[0]?.notification_preferences, "share")) {
              await tx.query(
                `INSERT INTO notifications (id, workspace_id, user_id, type, title, body, page_id)
                 VALUES ($1, $2, $3, 'share', 'Page shared with you', $4, $5)`,
                [
                  newId("ntf"),
                  access.workspace.id,
                  entry.principalId,
                  `You were granted access (${level}) to the page "${access.page.title || "Untitled"}".`,
                  pageId,
                ],
              );
            }
          }
        }
      }
    });
    const updatedPage = await getPageRow(db, pageId);
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.access_updated",
      resourceType: "page",
      resourceId: pageId,
      metadata: { generalAccess: input.generalAccess, entries: input.entries?.length ?? 0 },
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "permission.granted",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { pageId, generalAccess: updatedPage.general_access },
    });
    return {
      ok: true,
      generalAccess: {
        type: updatedPage.general_access,
        level: updatedPage.public_level,
        slug: updatedPage.public_slug,
        expiresAt: updatedPage.public_expires_at,
      },
      publicUrl:
        updatedPage.public_slug && updatedPage.general_access === "public" ? `/p/${updatedPage.public_slug}` : null,
    };
  });

  app.delete("/api/pages/:pageId/access/entries/:entryId", async (request) => {
    const { pageId, entryId } = z.object({ pageId: z.string(), entryId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId, "share");
    const removed = await db.query<{ principal_kind: string; principal_id: string }>(
      "DELETE FROM acl WHERE id = $1 AND resource_id = $2 AND workspace_id = $3 RETURNING principal_kind, principal_id",
      [entryId, pageId, access.workspace.id],
    );
    if (!removed.rows[0]) throw errors.notFound("Access entry not found");
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.access_revoked",
      resourceType: "page",
      resourceId: pageId,
      metadata: { entryId },
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "permission.revoked",
      aggregateType: "page",
      aggregateId: pageId,
      payload: { pageId, entryId },
    });
    const removedEntry = removed.rows[0];
    if (removedEntry.principal_kind === "user") {
      realtime.kickPageUser(pageId, removedEntry.principal_id);
    } else {
      realtime.kickPage(pageId);
    }
    return { ok: true };
  });

  // Public page & published site rendering
  app.get("/api/public/pages/:slug", async (request) => {
    const { slug } = z.object({ slug: z.string() }).parse(request.params);
    const result = await db.query<PageRow>(
      `SELECT p.* FROM pages p WHERE p.public_slug = $1 AND p.general_access = 'public' AND p.deleted_at IS NULL AND p.in_trash = false
       UNION ALL
       SELECT p.* FROM sites s JOIN pages p ON p.id = s.page_id WHERE s.slug = $1 AND s.published = true AND p.deleted_at IS NULL AND p.in_trash = false
       LIMIT 1`,
      [slug],
    );
    const page = result.rows[0];
    if (!page) throw errors.notFound("Public page not found");
    const workspace = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM workspaces WHERE id = $1",
      [page.workspace_id],
    );
    if (workspace.rows[0]?.settings.disablePublicLinks === true) throw errors.notFound("Public page not found");
    const showPublicBadge = workspace.rows[0]?.settings.showPublicBadge !== false;
    if (
      page.public_expires_at &&
      new Date(page.public_expires_at).getTime() < Date.now() &&
      page.general_access === "public"
    ) {
      throw errors.notFound("Public link expired");
    }
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth: null,
      pageId: page.id,
      action: "view",
      publicRequest: true,
    });
    const rows = await listBlocksFlat(db, page.id);
    const children = await db.query<PageRow>(
      "SELECT * FROM pages WHERE parent_type = 'page' AND parent_id = $1 AND deleted_at IS NULL AND in_trash = false ORDER BY position",
      [page.id],
    );
    const childSummaries = [];
    for (const child of children.rows) {
      try {
        await requirePageAccess(db, {
          workspaceId: page.workspace_id,
          auth: null,
          pageId: child.id,
          action: "view",
          publicRequest: true,
        });
        childSummaries.push({
          id: child.id,
          title: child.title,
          icon: child.icon,
          slug: child.public_slug,
        });
      } catch {
        // Restricted subpage not published.
      }
    }
    const breadcrumbs = await getPublicBreadcrumbs(db, page);
    const tree = buildBlockTree(rows).map((node) => blockJson(node));
    const publicBlocks = await attachFreshPublicFileUrls(db, config.signingSecret, request, tree, page.workspace_id);
    return {
      page: {
        id: page.id,
        title: page.title,
        icon: page.icon,
        cover: page.cover,
        updatedAt: page.updated_at,
        publicSlug: page.public_slug,
        publicLevel: page.public_level,
        isLocked: page.is_locked,
        canEdit: page.general_access === "public" && page.public_level === "edit" && !page.is_locked,
        accessLevel: access.level,
        layout: page.layout,
      },
      blocks: publicBlocks,
      breadcrumbs,
      children: childSummaries,
      workspaceName:
        (await db.query<{ name: string }>("SELECT name FROM workspaces WHERE id = $1", [page.workspace_id])).rows[0]
          ?.name ?? "",
      showPublicBadge,
    };
  });

  app.patch("/api/public/pages/:slug/blocks/:blockId", async (request) => {
    const { slug, blockId } = z.object({ slug: z.string(), blockId: z.string() }).parse(request.params);
    const input = z.object({ text: z.string().max(50_000) }).parse(request.body);
    const target = await findEditablePublicPage(db, slug);
    if (!target) throw errors.notFound("Public page not found");
    if (target.page.is_locked) throw errors.forbidden("Page is locked");
    const blockResult = await db.query<BlockRow>(
      "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND workspace_id = $3 AND archived = false",
      [blockId, target.page.id, target.page.workspace_id],
    );
    const block = blockResult.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const updated = await updateBlockRow(db, block, { richText: input.text ? [{ text: input.text }] : [] }, null);
    await rebuildPageDerivedData(db, target.page);
    realtime.broadcastPage(target.page.id, {
      type: "block.updated",
      blockId,
      pageId: target.page.id,
      actorId: "public",
    });
    return { block: blockJson(updated) };
  });

  // -------------------------------------------------------------------------
  // Blocks (FUN-016..FUN-031)
  // -------------------------------------------------------------------------
  app.post("/api/pages/:pageId/ai/apply", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId);
    const input = z
      .object({
        markdown: z.string().min(1).max(100_000),
        mode: z.enum(["replace", "append"]).default("replace"),
      })
      .parse(request.body);
    const parsed = markdownToBlocks(input.markdown) as Array<{
      type: string;
      content?: Record<string, unknown>;
      richText?: RichTextSpan[];
    }>;
    if (parsed.length === 0) throw errors.validation("Markdown did not contain any blocks");
    for (const item of parsed) {
      validateBlockPayload({
        type: item.type,
        content: item.content ?? {},
        richText: item.richText ?? [],
      });
    }
    const existing = await db.query<{ position: string }>(
      "SELECT position FROM blocks WHERE page_id = $1 AND archived = false ORDER BY position",
      [pageId],
    );
    let previousPosition = input.mode === "append" ? (existing.rows[existing.rows.length - 1]?.position ?? null) : null;
    const created: BlockRow[] = [];
    await db.transaction(async (tx) => {
      if (input.mode === "replace") {
        await tx.query(
          "UPDATE blocks SET archived = true, updated_at = now() WHERE page_id = $1 AND archived = false",
          [pageId],
        );
      }
      for (const item of parsed) {
        const position = generateFractionalIndex(previousPosition, null);
        previousPosition = position;
        const inserted = await tx.query<BlockRow>(
          `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
           VALUES ($1, $2, $3, NULL, $4, $5::jsonb, $6::jsonb, $7, $8) RETURNING *`,
          [
            newId("blk"),
            access.workspace.id,
            pageId,
            item.type,
            JSON.stringify(item.content ?? {}),
            JSON.stringify(item.richText ?? []),
            position,
            access.userId,
          ],
        );
        created.push(inserted.rows[0]!);
      }
    });
    await maybeSnapshotPage(db, access.page, access.userId);
    await rebuildPageDerivedData(db, access.page);
    await db.query("UPDATE pages SET updated_at = now(), updated_by = $2 WHERE id = $1", [pageId, access.userId]);
    realtime.broadcastPage(pageId, { type: "blocks.invalidated", pageId, actorId: access.userId });
    await recordAudit(db, {
      workspaceId: access.workspace.id,
      actorId: access.userId,
      action: "page.ai_markdown_applied",
      resourceType: "page",
      resourceId: pageId,
      metadata: { mode: input.mode, blocks: created.length },
    });
    return { ok: true, mode: input.mode, blocks: created.length };
  });

  app.post("/api/pages/:pageId/blocks", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId);
    const input = z
      .object({
        type: z.string(),
        content: z.record(z.string(), z.unknown()).optional(),
        richText: z.array(z.unknown()).optional(),
        text: z.string().optional(),
        parentId: z.string().nullable().optional(),
        afterBlockId: z.string().nullable().optional(),
        syncedFromBlockId: z.string().nullable().optional(),
      })
      .parse(request.body);
    let richText =
      input.richText !== undefined
        ? validateRichText(input.richText)
        : input.text !== undefined
          ? input.text
            ? [{ text: input.text }]
            : []
          : [];
    let content = input.content ?? {};
    let type = input.type;
    let syncedFrom: string | null = null;
    if (input.syncedFromBlockId) {
      const source = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND workspace_id = $2 AND archived = false",
        [input.syncedFromBlockId, access.workspace.id],
      );
      if (!source.rows[0]) throw errors.notFound("Source synced block not found");
      if (source.rows[0].page_id) {
        const sourcePage = await getPageRow(db, source.rows[0].page_id);
        await requirePageView(db, {
          workspaceId: access.workspace.id,
          auth: request.auth!,
          pageId: sourcePage.id,
        });
      }
      type = source.rows[0].type;
      content = source.rows[0].content;
      richText = source.rows[0].rich_text;
      syncedFrom = source.rows[0].id;
    }
    const normalized = normalizeCodeAndEquationText(type, content, richText);
    content = normalized.content;
    richText = normalized.richText;
    validateBlockPayload({ type, content, richText });
    let position: string;
    if (input.afterBlockId) {
      const after = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [input.afterBlockId, pageId],
      );
      if (!after.rows[0]) throw errors.notFound("Reference block not found");
      const next = await db.query<{ position: string }>(
        "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position > $3 ORDER BY position ASC LIMIT 1",
        [pageId, input.parentId ?? null, after.rows[0].position],
      );
      position = generateFractionalIndex(after.rows[0].position, next.rows[0]?.position ?? null);
    } else if (input.parentId) {
      position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id = $2 AND archived = false", [
        pageId,
        input.parentId,
      ]);
    } else {
      position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id IS NULL AND archived = false", [
        pageId,
      ]);
    }
    const blockId = newId("blk");
    const inserted = await db.query<BlockRow>(
      `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, synced_from_block_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10) RETURNING *`,
      [
        blockId,
        access.workspace.id,
        pageId,
        input.parentId ?? null,
        type,
        JSON.stringify(content),
        JSON.stringify(richText),
        position,
        syncedFrom,
        access.userId,
      ],
    );
    await maybeSnapshotPage(db, access.page, access.userId);
    await rebuildPageDerivedData(db, access.page);
    await db.query("UPDATE pages SET updated_at = now(), updated_by = $2 WHERE id = $1", [pageId, access.userId]);
    realtime.broadcastPage(pageId, {
      type: "block.created",
      block: blockJson(inserted.rows[0]!),
      actorId: access.userId,
    });
    reply.code(201);
    return { block: blockJson(inserted.rows[0]!) };
  });

  app.patch("/api/blocks/:blockId", async (request) => {
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const blockResult = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [blockId]);
    const block = blockResult.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const access = await requireEditUnlocked(db, request, block.page_id);
    if (block.page_id !== access.page.id) throw errors.notFound("Block not found");
    const input = z
      .object({
        type: z.string().optional(),
        content: z.record(z.string(), z.unknown()).optional(),
        richText: z.array(z.unknown()).optional(),
        text: z.string().optional(),
        version: z.number().int().optional(),
        archived: z.boolean().optional(),
      })
      .parse(request.body);
    if (input.version !== undefined && input.version !== block.version) {
      throw errors.preconditionFailed(`Block modified (current version ${block.version}); reload and try again`);
    }
    const patch: {
      type?: string;
      content?: Record<string, unknown>;
      richText?: RichTextSpan[];
      archived?: boolean;
    } = {};
    if (input.type) patch.type = input.type;
    if (input.content) patch.content = input.content;
    if (input.richText !== undefined) patch.richText = validateRichText(input.richText);
    if (input.text !== undefined) patch.richText = input.text ? [{ text: input.text }] : [];
    if (input.archived !== undefined) patch.archived = input.archived;
    const updated = await updateBlockRow(db, block, patch, auth.userId);
    await maybeSnapshotPage(db, access.page, auth.userId);
    await rebuildPageDerivedData(db, access.page);
    await db.query("UPDATE pages SET updated_at = now(), updated_by = $2 WHERE id = $1", [block.page_id, auth.userId]);
    realtime.broadcastPage(block.page_id, {
      type: "block.updated",
      block: blockJson(updated),
      actorId: auth.userId,
    });
    await publishEvent(db, {
      workspaceId: access.workspace.id,
      type: "block.updated",
      aggregateType: "block",
      aggregateId: blockId,
      payload: { id: blockId, pageId: block.page_id },
    }).catch(() => undefined);
    return { block: blockJson(updated) };
  });

  app.delete("/api/blocks/:blockId", async (request) => {
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const blockResult = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [blockId]);
    const block = blockResult.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const access = await requireEditUnlocked(db, request, block.page_id);
    // Synced instances can be removed from a page without affecting the source block.
    // Archive descendants recursively using a recursive CTE.
    await db.query(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM blocks WHERE id = $1
         UNION ALL
         SELECT b.id FROM blocks b JOIN subtree s ON b.parent_id = s.id
       )
       UPDATE blocks SET archived = true, updated_at = now(), version = version + 1 WHERE id IN (SELECT id FROM subtree)`,
      [blockId],
    );
    await maybeSnapshotPage(db, access.page, auth.userId);
    await rebuildPageDerivedData(db, access.page);
    realtime.broadcastPage(block.page_id, { type: "block.deleted", blockId, actorId: auth.userId });
    return { ok: true };
  });

  app.post("/api/blocks/:blockId/duplicate", async (request, reply) => {
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const result = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [blockId]);
    const block = result.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const access = await requireEditUnlocked(db, request, block.page_id);
    const after = await db.query<{ position: string }>(
      "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position > $3 ORDER BY position ASC LIMIT 1",
      [block.page_id, block.parent_id, block.position],
    );
    const position = generateFractionalIndex(block.position, after.rows[0]?.position ?? null);
    const newBlockId = newId("blk");
    const copyType = block.type === "synced_block" ? "paragraph" : block.type;
    const copyContent = block.type === "synced_block" ? {} : block.content;
    const inserted = await db.query<BlockRow>(
      `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9) RETURNING *`,
      [
        newBlockId,
        access.workspace.id,
        block.page_id,
        block.parent_id,
        copyType,
        JSON.stringify(copyContent),
        JSON.stringify(block.rich_text),
        position,
        auth.userId,
      ],
    );
    await rebuildPageDerivedData(db, access.page);
    realtime.broadcastPage(block.page_id, {
      type: "block.created",
      block: blockJson(inserted.rows[0]!),
      actorId: auth.userId,
    });
    reply.code(201);
    return { block: blockJson(inserted.rows[0]!) };
  });

  app.post("/api/blocks/:blockId/move", async (request) => {
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const result = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [blockId]);
    const block = result.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const access = await requireEditUnlocked(db, request, block.page_id);
    const input = z
      .object({
        parentId: z.string().nullable().optional(),
        afterBlockId: z.string().nullable().optional(),
        beforeBlockId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (input.parentId === blockId) throw errors.validation("Block cannot be its own parent");
    if (input.parentId) {
      const parent = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [input.parentId, block.page_id],
      );
      if (!parent.rows[0]) throw errors.notFound("Parent block not found");
    }
    let position: string;
    if (input.afterBlockId) {
      const after = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [input.afterBlockId, block.page_id],
      );
      if (!after.rows[0]) throw errors.notFound("Reference block not found");
      const next = await db.query<{ position: string }>(
        "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position > $3 ORDER BY position ASC LIMIT 1",
        [block.page_id, input.parentId ?? null, after.rows[0].position],
      );
      position = generateFractionalIndex(after.rows[0].position, next.rows[0]?.position ?? null);
    } else if (input.beforeBlockId) {
      const before = await db.query<BlockRow>(
        "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
        [input.beforeBlockId, block.page_id],
      );
      if (!before.rows[0]) throw errors.notFound("Reference block not found");
      const prev = await db.query<{ position: string }>(
        "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2 AND position < $3 ORDER BY position DESC LIMIT 1",
        [block.page_id, input.parentId ?? null, before.rows[0].position],
      );
      position = generateFractionalIndex(prev.rows[0]?.position ?? null, before.rows[0].position);
    } else if (input.parentId) {
      position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id = $2 AND archived = false", [
        block.page_id,
        input.parentId,
      ]);
    } else {
      position = await nextPositionInSet(db, "blocks", "page_id = $1 AND parent_id IS NULL AND archived = false", [
        block.page_id,
      ]);
    }
    const updated = await db.query<BlockRow>(
      "UPDATE blocks SET parent_id = COALESCE($2, NULL), position = $3, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *",
      [blockId, input.parentId ?? null, position],
    );
    await rebuildPageDerivedData(db, access.page);
    realtime.broadcastPage(block.page_id, {
      type: "block.updated",
      block: blockJson(updated.rows[0]!),
      actorId: auth.userId,
    });
    return { block: blockJson(updated.rows[0]!) };
  });

  app.post("/api/blocks/:blockId/turn-into", async (request) => {
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const result = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [blockId]);
    const block = result.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const access = await requireEditUnlocked(db, request, block.page_id);
    const input = z.object({ type: z.string() }).parse(request.body);
    if (block.synced_from_block_id) throw errors.forbidden("Synced instances cannot change type");
    const updated = await updateBlockRow(db, block, { type: input.type, content: {} }, auth.userId);
    await rebuildPageDerivedData(db, access.page);
    realtime.broadcastPage(block.page_id, {
      type: "block.updated",
      block: blockJson(updated),
      actorId: auth.userId,
    });
    return { block: blockJson(updated) };
  });

  app.post("/api/blocks/:blockId/unsync", async (request) => {
    const { blockId } = z.object({ blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const result = await db.query<BlockRow>("SELECT * FROM blocks WHERE id = $1", [blockId]);
    const block = result.rows[0];
    if (!block) throw errors.notFound("Block not found");
    const access = await requireEditUnlocked(db, request, block.page_id);
    if (!block.synced_from_block_id) throw errors.validation("Block is not a synced copy");
    const nextType = block.type === "synced_block" ? "paragraph" : block.type;
    const nextContent = block.type === "synced_block" ? {} : block.content;
    validateBlockPayload({ type: nextType, content: nextContent, richText: block.rich_text });
    const updated = await db.query<BlockRow>(
      `UPDATE blocks
       SET type = $2, content = $3::jsonb, synced_from_block_id = NULL, version = version + 1, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [blockId, nextType, JSON.stringify(nextContent)],
    );
    const row = updated.rows[0]!;
    await maybeSnapshotPage(db, access.page, auth.userId);
    await rebuildPageDerivedData(db, access.page);
    await db.query("UPDATE pages SET updated_at = now(), updated_by = $2 WHERE id = $1", [block.page_id, auth.userId]);
    realtime.broadcastPage(block.page_id, {
      type: "block.updated",
      block: blockJson(row),
      actorId: auth.userId,
    });
    return { block: blockJson(row) };
  });

  app.post("/api/pages/:pageId/blocks/reorder", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const access = await requireEditUnlocked(db, request, pageId);
    const input = z.object({ orderedIds: z.array(z.string()).min(1) }).parse(request.body);
    const positions = rebalancePositions(input.orderedIds.length);
    await db.transaction(async (tx) => {
      for (let index = 0; index < input.orderedIds.length; index += 1) {
        await tx.query(
          "UPDATE blocks SET position = $3, updated_at = now() WHERE id = $1 AND page_id = $2 AND archived = false",
          [input.orderedIds[index], pageId, positions[index]],
        );
      }
    });
    await rebuildPageDerivedData(db, access.page);
    realtime.broadcastPage(pageId, { type: "blocks.reordered", pageId });
    return { ok: true };
  });

  /**
   * Batch collaborative/offline endpoint (FUN-065, FUN-070, FUN-071, VFY-TC-137/140):
   * operations are idempotent by opId (`collab_ops`), serialized per page using a row lock,
   * and return the canonical block list so clients converge even after reconnection.
   */
  app.post("/api/pages/:pageId/blocks/batch", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "edit_content",
    });
    assertPageUnlocked(access);
    const input = z
      .object({
        clientId: z.string().max(80).optional(),
        lastKnownRevision: z.number().int().optional(),
        ops: z
          .array(
            z.object({
              opId: z.string().min(1).max(80),
              kind: z.enum(["insert", "update", "delete", "reorder"]),
              blockId: z.string().optional(),
              type: z.string().optional(),
              content: z.record(z.string(), z.unknown()).optional(),
              richText: z.array(z.unknown()).optional(),
              archived: z.boolean().optional(),
              parentId: z.string().nullable().optional(),
              afterBlockId: z.string().nullable().optional(),
              orderedIds: z.array(z.string()).optional(),
            }),
          )
          .max(500),
      })
      .parse(request.body);
    const applied: string[] = [];
    const results: Array<{
      opId: string;
      status: "applied" | "duplicate" | "rejected";
      error?: string;
    }> = [];
    await db.transaction(async (tx) => {
      // Serialize concurrent writers on the same page.
      await tx.query("SELECT id FROM pages WHERE id = $1 FOR UPDATE", [pageId]);
      for (const op of input.ops) {
        const duplicate = await tx.query("SELECT 1 FROM collab_ops WHERE page_id = $1 AND op_id = $2", [
          pageId,
          op.opId,
        ]);
        if (duplicate.rows[0]) {
          results.push({ opId: op.opId, status: "duplicate" });
          continue;
        }
        try {
          if (op.kind === "insert") {
            if (!op.type) throw errors.validation("insert requires type");
            const inputRichText = op.richText !== undefined ? validateRichText(op.richText) : [];
            const normalized = normalizeCodeAndEquationText(op.type, op.content ?? {}, inputRichText);
            const richText = normalized.richText;
            validateBlockPayload({ type: op.type, content: normalized.content, richText });
            let position: string;
            if (op.afterBlockId) {
              const after = await tx.query<BlockRow>(
                "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
                [op.afterBlockId, pageId],
              );
              if (!after.rows[0]) throw errors.notFound("Reference block not found");
              const next = await tx.query<{ position: string }>(
                "SELECT position FROM blocks WHERE page_id = $1 AND archived = false AND position > $2 ORDER BY position ASC LIMIT 1",
                [pageId, after.rows[0].position],
              );
              position = generateFractionalIndex(after.rows[0].position, next.rows[0]?.position ?? null);
            } else if (op.parentId) {
              position = await nextPositionInSet(tx, "blocks", "page_id = $1 AND parent_id = $2 AND archived = false", [
                pageId,
                op.parentId,
              ]);
            } else {
              position = await nextPositionInSet(
                tx,
                "blocks",
                "page_id = $1 AND parent_id IS NULL AND archived = false",
                [pageId],
              );
            }
            const blockId = op.blockId ?? newId("blk");
            await tx.query(
              `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
               VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
              [
                blockId,
                access.workspace.id,
                pageId,
                op.parentId ?? null,
                op.type,
                JSON.stringify(normalized.content),
                JSON.stringify(richText),
                position,
                auth.userId,
              ],
            );
            op.blockId = blockId;
          } else if (op.kind === "update") {
            if (!op.blockId) throw errors.validation("update requires blockId");
            const row = await tx.query<BlockRow>(
              "SELECT * FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
              [op.blockId, pageId],
            );
            if (!row.rows[0]) throw errors.notFound("Block not found");
            if (row.rows[0].synced_from_block_id) throw errors.forbidden("Synced block is read-only");
            const patch: {
              content?: Record<string, unknown>;
              richText?: RichTextSpan[];
              type?: string;
            } = {};
            if (op.content) patch.content = op.content;
            if (op.richText !== undefined) patch.richText = validateRichText(op.richText);
            if (op.type) patch.type = op.type;
            const nextType = patch.type ?? row.rows[0].type;
            const nextContentInput = patch.content ? { ...row.rows[0].content, ...patch.content } : row.rows[0].content;
            const normalized = normalizeCodeAndEquationText(
              nextType,
              nextContentInput,
              patch.richText ?? row.rows[0].rich_text,
              {
                richTextProvided: patch.richText !== undefined,
                ...(patch.content !== undefined ? { contentPatch: patch.content } : {}),
              },
            );
            const nextContent = normalized.content;
            const nextRichText = normalized.richText;
            validateBlockPayload({ type: nextType, content: nextContent, richText: nextRichText });
            await tx.query(
              "UPDATE blocks SET type = $2, content = $3::jsonb, rich_text = $4::jsonb, version = version + 1, updated_at = now() WHERE id = $1",
              [op.blockId, nextType, JSON.stringify(nextContent), JSON.stringify(nextRichText)],
            );
            await tx.query(
              "UPDATE blocks SET content = $2::jsonb, rich_text = $3::jsonb, version = version + 1, updated_at = now() WHERE synced_from_block_id = $1",
              [op.blockId, JSON.stringify(nextContent), JSON.stringify(nextRichText)],
            );
          } else if (op.kind === "delete") {
            if (!op.blockId) throw errors.validation("delete requires blockId");
            await tx.query(
              "UPDATE blocks SET archived = true, version = version + 1, updated_at = now() WHERE id = $1 AND page_id = $2",
              [op.blockId, pageId],
            );
          } else if (op.kind === "reorder") {
            if (!op.orderedIds) throw errors.validation("reorder requires orderedIds");
            const positions = rebalancePositions(op.orderedIds.length);
            for (let index = 0; index < op.orderedIds.length; index += 1) {
              await tx.query(
                "UPDATE blocks SET position = $3, updated_at = now() WHERE id = $1 AND page_id = $2 AND archived = false",
                [op.orderedIds[index], pageId, positions[index]],
              );
            }
          }
          await tx.query(
            "INSERT INTO collab_ops (id, workspace_id, page_id, user_id, op_id, block_id, payload) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)",
            [newId("op"), access.workspace.id, pageId, auth.userId, op.opId, op.blockId ?? null, JSON.stringify(op)],
          );
          applied.push(op.opId);
          results.push({ opId: op.opId, status: "applied" });
        } catch (error) {
          if (error instanceof Error && "code" in error && (error as { code?: string }).code === "23505") {
            results.push({ opId: op.opId, status: "duplicate" });
          } else {
            const message = error instanceof Error ? error.message : "Operation rejected";
            results.push({ opId: op.opId, status: "rejected", error: message });
          }
        }
      }
    });
    const flat = await listBlocksFlat(db, pageId, false);
    const revision = flat.reduce((max, block) => Math.max(max, block.version), 0);
    await maybeSnapshotPage(db, access.page, auth.userId);
    await rebuildPageDerivedData(db, access.page);
    const blocks = buildBlockTree(flat).map((node) => blockJson(node));
    if (applied.length > 0) {
      realtime.broadcastPage(pageId, {
        type: "page.blocks",
        pageId,
        revision,
        blocks,
        applied,
        actorId: auth.userId,
        clientId: input.clientId ?? null,
      });
    }
    return { revision, applied, results, blocks };
  });
}

function diffBlocks(before: readonly BlockRow[], after: readonly BlockRow[]) {
  const beforeMap = new Map(before.map((block) => [block.id, block]));
  const afterMap = new Map(after.map((block) => [block.id, block]));
  const added = after
    .filter((block) => !beforeMap.has(block.id))
    .map((block) => ({ id: block.id, type: block.type, text: plainBlock(block) }));
  const removed = before
    .filter((block) => !afterMap.has(block.id))
    .map((block) => ({ id: block.id, type: block.type, text: plainBlock(block) }));
  const changed = [];
  for (const block of after) {
    const previous = beforeMap.get(block.id);
    if (!previous) continue;
    if (
      block.type !== previous.type ||
      plainBlock(block) !== plainBlock(previous) ||
      JSON.stringify(block.content) !== JSON.stringify(previous.content)
    ) {
      changed.push({
        id: block.id,
        type: block.type,
        before: plainBlock(previous),
        after: plainBlock(block),
      });
    }
  }
  return { added, removed, changed };
}

function plainBlock(block: BlockRow): string {
  const content = block.content ?? {};
  return (
    (block.rich_text ?? []).map((span) => span.text).join("") ||
    String(content.code ?? content.expression ?? content.title ?? content.text ?? content.url ?? content.caption ?? "")
  );
}
