import { createHash } from "node:crypto";
import {
  blocksToHtml,
  blocksToMarkdown,
  escapeHtml,
  getPlanLimits,
  htmlToBlocks,
  markdownToBlocks,
  type ParsedBlock,
  type PortableExport,
  type PropertyDefinition,
  parseCsv,
  toCsv,
  validatePortableExport,
} from "@lume/core";
import type { FastifyInstance } from "fastify";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import type { AppContext } from "../context";
import type { DbClient } from "../db/client";
import {
  assertPageUnlocked,
  assertWorkspaceAction,
  buildWorkspaceAccessMap,
  requirePageAccess,
  requirePageView,
  requireWorkspaceMember,
} from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { publishEvent, recordAudit, upsertSearchDocument } from "../lib/events";
import { newId, slugify } from "../lib/ids";
import { createStoragePort, type StoragePort } from "../lib/storage";
import {
  calendarAccountsForUser,
  ensureDefaultCalendars,
  listCalendarsForUser,
  localCalendarId,
  visibleCalendarIds,
} from "../services/calendarService";
import {
  buildDataSourcesMap,
  listRecords,
  loadDatabaseBundle,
  loadDataSource,
  queryDataSource,
} from "../services/databaseService";
import { googleAccessTokenForUser } from "../services/googleOAuth";
import {
  parseDocxBlocks,
  parseEnexNotes,
  parseEpubBook,
  parsePdfBlocks,
  parseTrelloBoards,
  parseTxtBlocks,
  parseWorkflowyOutline,
  type TrelloBoardImport,
  type WorkflowyNode,
} from "../services/importParsers";
import {
  type BlockRow,
  buildBlockTree,
  createPage,
  getPageRow,
  listBlocksFlat,
  rebuildPageDerivedData,
  snapshotPage,
  validateBlockPayload,
} from "../services/pageService";
import { generatePdf, type PdfBlock, type PdfImageInput } from "../services/pdf";
import { createDatabaseInternal, createRecordInternal } from "./databases";

function blocksAsParsed(rows: readonly BlockRow[]): ParsedBlock[] {
  return rows.map((row) => ({
    type: row.type as ParsedBlock["type"],
    richText: row.rich_text,
    content: row.content ?? {},
  }));
}

function portablePage(
  page: {
    id: string;
    title: string;
    parent_id: string | null;
    icon: string | null;
    archived_at?: string | null;
    in_trash?: boolean;
    trashed_at?: string | null;
  },
  blocks: ParsedBlock[],
) {
  return {
    id: page.id,
    title: page.title,
    parentId: page.parent_id,
    icon: page.icon,
    archivedAt: page.in_trash ? (page.trashed_at ?? new Date().toISOString()) : null,
    blocks,
  };
}

export function registerProductivityRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const storage = createStoragePort(config, db);
  type PdfPageInfo = {
    id: string;
    title: string;
    parent_id: string | null;
    parent_type: string;
    archived_at?: string | null;
    in_trash?: boolean;
  };

  type PdfAssetCache = Map<string, PdfImageInput | null>;

  async function pdfImageForFile(
    db: DbClient,
    storage: StoragePort,
    workspaceId: string,
    fileId: string,
    cache: PdfAssetCache,
  ): Promise<PdfImageInput | null> {
    if (cache.has(fileId)) return cache.get(fileId) ?? null;
    const row = await db.query<{
      mime_type: string;
      storage_key: string;
      status: string;
      size_bytes: string | number;
    }>(
      "SELECT mime_type, storage_key, status, size_bytes FROM files WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [fileId, workspaceId],
    );
    const file = row.rows[0];
    const mime = file?.mime_type.toLowerCase() ?? "";
    if (
      !file ||
      file.status !== "uploaded" ||
      !["image/png", "image/jpeg", "image/jpg"].includes(mime) ||
      Number(file.size_bytes) > 8 * 1024 * 1024
    ) {
      cache.set(fileId, null);
      return null;
    }
    try {
      const data = await storage.get(file.storage_key);
      const input: PdfImageInput = { key: fileId, mimeType: mime, data };
      cache.set(fileId, input);
      return input;
    } catch {
      cache.set(fileId, null);
      return null;
    }
  }

  async function pdfBlocksForPage(
    db: DbClient,
    storage: StoragePort,
    workspaceId: string,
    page: { id: string; title: string },
    depth: number,
    cache: PdfAssetCache,
  ): Promise<PdfBlock[]> {
    const blocks: PdfBlock[] = [];
    blocks.push({
      type: "text",
      text: page.title || "Untitled",
      style: depth === 0 ? "title" : depth === 1 ? "heading" : "subheading",
    });
    if (depth > 0) blocks.push({ type: "spacer", height: 6 });
    const rows = await listBlocksFlat(db, page.id);
    for (const row of rows) {
      const content = row.content ?? {};
      if (row.type === "image") {
        const caption = typeof content.caption === "string" ? content.caption.trim() : "";
        const fileId = typeof content.fileId === "string" ? content.fileId : "";
        if (fileId) {
          const image = await pdfImageForFile(db, storage, workspaceId, fileId, cache);
          if (image) {
            blocks.push({ type: "image", image, ...(caption ? { caption } : {}) });
            continue;
          }
          blocks.push({
            type: "text",
            text: caption ? `[Image unavailable: ${caption}]` : "[Image unavailable]",
            style: "muted",
          });
          continue;
        }
        blocks.push({ type: "text", text: caption ? `[Image: ${caption}]` : "[Image]", style: "muted" });
        continue;
      }
      if (["file", "audio", "video", "pdf"].includes(row.type)) {
        const name =
          (typeof content.caption === "string" && content.caption.trim()) ||
          (typeof content.name === "string" && content.name.trim()) ||
          "";
        const label =
          row.type === "pdf" ? "PDF" : row.type === "audio" ? "Audio" : row.type === "video" ? "Video" : "File";
        blocks.push({ type: "text", text: name ? `[${label}: ${name}]` : `[${label}]`, style: "caption" });
        continue;
      }
      if (row.type === "divider") {
        blocks.push({ type: "text", text: "----------------------------------------", style: "muted" });
        continue;
      }
      let text =
        (row.rich_text ?? []).map((span) => span.text).join("") || String(content.code ?? content.expression ?? "");
      if (!text.trim()) continue;
      if (row.type === "bulleted_list_item") text = `- ${text}`;
      else if (row.type === "numbered_list_item") text = `1. ${text}`;
      else if (row.type === "to_do") text = `${content.checked === true ? "[x]" : "[ ]"} ${text}`;
      else if (row.type === "quote") text = `"${text}"`;
      const style =
        row.type === "heading_1" || row.type === "heading_2" || row.type === "heading_3" ? "subheading" : "body";
      blocks.push({ type: "text", text, style });
    }
    return blocks;
  }

  async function pdfSubtreeBlocks(
    db: DbClient,
    storage: StoragePort,
    workspaceId: string,
    root: { id: string; title: string },
    pages: readonly PdfPageInfo[],
    cache: PdfAssetCache,
    includeSubpages: boolean,
  ): Promise<PdfBlock[]> {
    const blocks = await pdfBlocksForPage(db, storage, workspaceId, root, 0, cache);
    if (!includeSubpages) return blocks;
    const children = new Map<string, PdfPageInfo[]>();
    for (const page of pages) {
      if (page.parent_type !== "page" || !page.parent_id) continue;
      children.set(page.parent_id, [...(children.get(page.parent_id) ?? []), page]);
    }
    const visited = new Set<string>([root.id]);
    const walk = async (parentId: string, depth: number): Promise<void> => {
      for (const child of children.get(parentId) ?? []) {
        if (visited.has(child.id)) continue;
        visited.add(child.id);
        if (child.in_trash || child.archived_at) continue;
        blocks.push({ type: "spacer", height: 14 });
        blocks.push(...(await pdfBlocksForPage(db, storage, workspaceId, child, depth, cache)));
        await walk(child.id, depth + 1);
      }
    };
    await walk(root.id, 1);
    return blocks;
  }

  async function workspacePdfBlocks(
    db: DbClient,
    storage: StoragePort,
    workspaceId: string,
    pages: readonly PdfPageInfo[],
    cache: PdfAssetCache,
  ): Promise<PdfBlock[]> {
    const active = pages.filter((page) => !page.in_trash && !page.archived_at);
    const activeIds = new Set(active.map((page) => page.id));
    const children = new Map<string, PdfPageInfo[]>();
    const roots: PdfPageInfo[] = [];
    for (const page of active) {
      if (page.parent_type === "page" && page.parent_id && activeIds.has(page.parent_id)) {
        children.set(page.parent_id, [...(children.get(page.parent_id) ?? []), page]);
      } else {
        roots.push(page);
      }
    }
    const blocks: PdfBlock[] = [];
    const visited = new Set<string>();
    const walk = async (page: PdfPageInfo, depth: number): Promise<void> => {
      if (visited.has(page.id)) return;
      visited.add(page.id);
      if (blocks.length > 0) blocks.push({ type: "spacer", height: 16 });
      blocks.push(...(await pdfBlocksForPage(db, storage, workspaceId, page, depth, cache)));
      for (const child of children.get(page.id) ?? []) await walk(child, depth + 1);
    };
    for (const root of roots) await walk(root, 0);
    return blocks;
  }

  // -------------------------------------------------------------------------
  // Templates & Marketplace (FUN-098, FUN-042)
  // -------------------------------------------------------------------------
  app.get("/api/templates", async (request) => {
    const auth = requireAuth(request);
    const query = z
      .object({
        category: z.string().optional(),
        search: z.string().optional(),
        scope: z.enum(["all", "workspace", "public"]).default("all"),
      })
      .parse(request.query);
    const workspaceIds = (
      await db.query<{ workspace_id: string }>(
        "SELECT workspace_id FROM workspace_members WHERE user_id = $1 AND status = 'active'",
        [auth.userId],
      )
    ).rows.map((row) => row.workspace_id);
    const rows = await db.query<{
      id: string;
      workspace_id: string | null;
      title: string;
      description: string;
      category: string;
      icon: string;
      payload: Record<string, unknown>;
      is_public: boolean;
      is_paid: boolean;
      price_cents: number;
      author_id: string | null;
      installs: number;
      created_at: string;
      author_name: string | null;
    }>(
      `SELECT t.*, u.name AS author_name FROM templates t LEFT JOIN users u ON u.id = t.author_id
       WHERE (t.is_public = true OR t.workspace_id = ANY($1::text[]))
       ${query.category ? "AND t.category = $2" : ""}
       ORDER BY t.installs DESC, t.created_at DESC LIMIT 200`,
      query.category ? [workspaceIds, query.category] : [workspaceIds],
    );
    const search = query.search?.trim().toLowerCase();
    return {
      templates: rows.rows
        .filter((row) =>
          query.scope === "public" ? row.is_public : query.scope === "workspace" ? row.workspace_id !== null : true,
        )
        .filter(
          (row) =>
            !search ||
            row.title.toLowerCase().includes(search) ||
            row.description.toLowerCase().includes(search) ||
            row.category.toLowerCase().includes(search),
        )
        .map((row) => ({
          id: row.id,
          workspaceId: row.workspace_id,
          title: row.title,
          description: row.description,
          category: row.category,
          icon: row.icon,
          isPublic: row.is_public,
          isPaid: row.is_paid,
          priceCents: row.price_cents,
          authorId: row.author_id,
          authorName: row.author_name,
          installs: row.installs,
          createdAt: row.created_at,
          blockCount: Array.isArray(row.payload.blocks) ? row.payload.blocks.length : 0,
        })),
    };
  });

  app.get("/api/templates/:templateId", async (request) => {
    const { templateId } = z.object({ templateId: z.string() }).parse(request.params);
    requireAuth(request);
    const row = await db.query<{
      id: string;
      workspace_id: string | null;
      title: string;
      description: string;
      category: string;
      icon: string;
      payload: Record<string, unknown>;
      is_public: boolean;
      is_paid: boolean;
      price_cents: number;
      installs: number;
    }>("SELECT * FROM templates WHERE id = $1", [templateId]);
    if (!row.rows[0]) throw errors.notFound("Template not found");
    return {
      template: {
        id: row.rows[0].id,
        title: row.rows[0].title,
        description: row.rows[0].description,
        category: row.rows[0].category,
        icon: row.rows[0].icon,
        payload: row.rows[0].payload,
        isPublic: row.rows[0].is_public,
        isPaid: row.rows[0].is_paid,
        priceCents: row.rows[0].price_cents,
        installs: row.rows[0].installs,
      },
    };
  });

  app.post("/api/workspaces/:wid/templates", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        title: z.string().trim().min(1).max(140),
        description: z.string().max(1000).default(""),
        category: z.string().trim().min(1).max(60).default("general"),
        icon: z.string().max(2048).default("file-text"),
        payload: z
          .object({
            blocks: z.array(z.record(z.string(), z.unknown())).optional(),
            subpages: z.array(z.record(z.string(), z.unknown())).optional(),
            database: z.record(z.string(), z.unknown()).optional(),
          })
          .default({ blocks: [] }),
        isPublic: z.boolean().default(false),
        isPaid: z.boolean().default(false),
        priceCents: z.number().int().min(0).max(1_000_000).default(0),
      })
      .parse(request.body);
    // Open-source marketplace (ADR-0001): public templates are free.
    if (input.isPaid) throw errors.validation("Publish free templates only.");
    if (input.payload.blocks) {
      for (const block of input.payload.blocks) {
        const errorsList = validateBlockPayload({
          type: String(block.type ?? ""),
          content: (block.content as Record<string, unknown> | undefined) ?? {},
          richText: (block.richText as never) ?? [],
        });
        void errorsList;
      }
    }
    const id = newId("tpl");
    await db.query(
      `INSERT INTO templates (id, workspace_id, title, description, category, icon, payload, is_public, is_paid, price_cents, author_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)`,
      [
        id,
        input.isPublic ? null : wid,
        input.title,
        input.description,
        input.category,
        input.icon,
        JSON.stringify(input.payload),
        input.isPublic,
        input.isPaid,
        input.priceCents,
        auth.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "template.created",
      resourceType: "template",
      resourceId: id,
      metadata: { title: input.title, isPublic: input.isPublic },
    });
    reply.code(201);
    return { template: { id, ...input } };
  });

  app.post("/api/templates/:templateId/install", async (request, reply) => {
    const { templateId } = z.object({ templateId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z
      .object({ workspaceId: z.string(), parentPageId: z.string().nullable().optional() })
      .parse(request.body);
    const membership = await requireWorkspaceMember(db, input.workspaceId, auth.userId);
    if (membership.membership.role === "guest" || membership.membership.role === "restricted") throw errors.forbidden();
    const row = await db.query<{
      id: string;
      workspace_id: string | null;
      title: string;
      icon: string;
      payload: Record<string, unknown>;
      is_public: boolean;
      is_paid: boolean;
    }>("SELECT * FROM templates WHERE id = $1", [templateId]);
    const template = row.rows[0];
    if (!template) throw errors.notFound("Template not found");
    if (template.workspace_id && template.workspace_id !== input.workspaceId)
      throw errors.notFound("Template not found");
    if (!template.is_public && template.workspace_id !== input.workspaceId) throw errors.notFound("Template not found");
    if (input.parentPageId) {
      const parentAccess = await requirePageAccess(db, {
        workspaceId: input.workspaceId,
        auth,
        pageId: input.parentPageId,
        action: "edit_content",
      });
      assertPageUnlocked(parentAccess);
    }
    const payload = template.payload as {
      blocks?: Array<{ type: string; content?: Record<string, unknown>; richText?: unknown[] }>;
      subpages?: Array<{
        title: string;
        blocks?: Array<{ type: string; content?: Record<string, unknown>; richText?: unknown[] }>;
        children?: unknown[];
      }>;
      database?: {
        name: string;
        properties?: Array<{ name: string; type: string; config?: Record<string, unknown> }>;
        records?: Array<{ properties: Record<string, unknown> }>;
      };
    };

    const createdPages: string[] = [];
    const createFromTemplateBlocks = async (
      parentPageId: string | null,
      title: string,
      blocks?: Array<{ type: string; content?: Record<string, unknown>; richText?: unknown[] }>,
    ): Promise<string> => {
      const parsedBlocks = (blocks ?? []).map((block) => ({
        type: block.type,
        content: block.content ?? {},
        richText: (block.richText ?? []) as never,
      }));
      for (const block of parsedBlocks) validateBlockPayload(block);
      const page = await db.transaction(async (tx) => {
        const created = await createPage(tx, {
          workspaceId: input.workspaceId,
          parentType: parentPageId ? "page" : "workspace",
          parentId: parentPageId,
          title,
          icon: template.icon,
          createdBy: auth.userId,
          ...(parsedBlocks.length > 0 ? { blocks: parsedBlocks } : {}),
        });
        return created;
      });
      createdPages.push(page.id);
      return page.id;
    };
    if (payload.database) {
      const createdDb = await createDatabaseInternal(ctx, {
        workspaceId: input.workspaceId,
        name: payload.database.name ?? template.title,
        parentPageId: input.parentPageId ?? null,
        createdBy: auth.userId,
        ...(payload.database.properties ? { properties: payload.database.properties } : {}),
      });
      for (const record of payload.database.records ?? []) {
        const ds = createdDb.dataSources[0]!;
        await createRecordInternal(ctx, {
          workspaceId: input.workspaceId,
          dataSourceId: ds.id,
          properties: record.properties ?? {},
          createdBy: auth.userId,
          actorId: auth.userId,
        });
      }
      for (const pageId of createdPages) await rebuildPageDerivedData(db, await getPageRow(db, pageId));
      await db.query("UPDATE templates SET installs = installs + 1 WHERE id = $1", [templateId]);
      reply.code(201);
      return { ok: true, pageIds: createdPages, databaseId: createdDb.database.id };
    }
    const rootId = await createFromTemplateBlocks(input.parentPageId ?? null, template.title, payload.blocks);
    const createSubpages = async (
      parentId: string,
      subpages: Array<{
        title: string;
        blocks?: Array<{ type: string; content?: Record<string, unknown>; richText?: unknown[] }>;
        children?: unknown[];
      }>,
    ): Promise<void> => {
      for (const sub of subpages) {
        const childId = await createFromTemplateBlocks(parentId, sub.title, sub.blocks);
        const children = Array.isArray(sub.children)
          ? (sub.children as Array<{
              title: string;
              blocks?: Array<{
                type: string;
                content?: Record<string, unknown>;
                richText?: unknown[];
              }>;
            }>)
          : [];
        if (children.length > 0) await createSubpages(childId, children);
      }
    };
    if (payload.subpages) await createSubpages(rootId, payload.subpages);
    for (const pageId of createdPages) await rebuildPageDerivedData(db, await getPageRow(db, pageId));
    await db.query("UPDATE templates SET installs = installs + 1 WHERE id = $1", [templateId]);
    await recordAudit(db, {
      workspaceId: input.workspaceId,
      actorId: auth.userId,
      action: "template.installed",
      resourceType: "template",
      resourceId: templateId,
      metadata: { pages: createdPages.length },
    });
    reply.code(201);
    return { ok: true, pageIds: createdPages, pageId: rootId };
  });

  app.delete("/api/templates/:templateId", async (request) => {
    const { templateId } = z.object({ templateId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const row = await db.query<{ author_id: string | null; workspace_id: string | null }>(
      "SELECT author_id, workspace_id FROM templates WHERE id = $1",
      [templateId],
    );
    if (!row.rows[0]) throw errors.notFound("Template not found");
    const isAuthor = row.rows[0].author_id === auth.userId;
    let isOwner = false;
    if (row.rows[0].workspace_id) {
      const member = await db.query<{ role: string }>(
        "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
        [row.rows[0].workspace_id, auth.userId],
      );
      isOwner = member.rows[0]?.role === "owner";
    }
    if (!isAuthor && !isOwner) throw errors.forbidden();
    await db.query("DELETE FROM templates WHERE id = $1", [templateId]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Import (FUN-096)
  // -------------------------------------------------------------------------
  app.post("/api/workspaces/:wid/import", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        format: z.enum([
          "markdown",
          "html",
          "csv",
          "json",
          "zip",
          "txt",
          "pdf",
          "docx",
          "epub",
          "enex",
          "trello",
          "workflowy",
        ]),
        content: z
          .string()
          .max(20 * 1024 * 1024)
          .optional(),
        base64: z
          .string()
          .max(28 * 1024 * 1024)
          .optional(),
        filename: z.string().max(200).optional(),
        title: z.string().max(200).optional(),
        parentPageId: z.string().nullable().optional(),
        dataSourceId: z.string().optional(),
        idempotencyKey: z.string().max(120).optional(),
      })
      .parse(request.body);
    const rawBuffer = input.base64
      ? Buffer.from(input.base64, "base64")
      : input.content
        ? Buffer.from(input.content, "utf8")
        : undefined;
    const rawContent = input.content ?? (rawBuffer ? rawBuffer.toString("utf8") : undefined);
    if (!rawContent && !input.base64) throw errors.validation("Missing import content");
    const fingerprint = createHash("sha256")
      .update(`${input.format}:${input.content ?? input.base64 ?? ""}`)
      .digest("hex");
    if (input.idempotencyKey) {
      const previous = await db.query<{ id: string; result: Record<string, unknown> | null }>(
        "SELECT id, result FROM jobs WHERE workspace_id = $1 AND type = 'import' AND status = 'done' AND payload->>'idempotencyKey' = $2 LIMIT 1",
        [wid, input.idempotencyKey],
      );
      if (previous.rows[0])
        return {
          ...(previous.rows[0].result ?? {}),
          idempotentReplay: true,
          jobId: previous.rows[0].id,
        };
    }
    if (input.parentPageId) {
      const parentAccess = await requirePageAccess(db, {
        workspaceId: wid,
        auth,
        pageId: input.parentPageId,
        action: "edit_content",
      });
      assertPageUnlocked(parentAccess);
    }
    const jobId = newId("imp");
    const createdPageIds: string[] = [];
    const createdDatabaseIds: string[] = [];
    let createdDatabaseId: string | null = null;
    let importedRecords = 0;
    let importedBlocks = 0;

    const createPageFromParsed = async (
      parentId: string | null,
      title: string,
      parsed: Array<ParsedBlock & { id?: string; parentId?: string | null }>,
    ): Promise<string> => {
      for (const block of parsed)
        validateBlockPayload({
          type: block.type,
          content: block.content,
          richText: block.richText,
        });
      const page = await db.transaction(async (tx) =>
        createPage(tx, {
          workspaceId: wid,
          parentType: parentId ? "page" : "workspace",
          parentId,
          title,
          icon: "📥",
          createdBy: auth.userId,
          ...(parsed.length > 0
            ? {
                blocks: parsed.map((block) => ({
                  ...(block.id ? { id: block.id } : {}),
                  type: block.type,
                  content: block.content,
                  richText: block.richText ?? [],
                  ...(block.parentId !== undefined ? { parentId: block.parentId } : {}),
                })),
              }
            : {}),
        }),
      );
      createdPageIds.push(page.id);
      importedBlocks += parsed.length;
      return page.id;
    };

    const createTrelloDatabase = async (board: TrelloBoardImport): Promise<void> => {
      const listNames = [...new Set(board.lists.map((list) => list.name))];
      const labelNames = [...new Set(board.cards.flatMap((card) => card.labels))];
      const created = await createDatabaseInternal(ctx, {
        workspaceId: wid,
        name: board.name,
        parentPageId: input.parentPageId ?? null,
        createdBy: auth.userId,
        properties: [
          { name: "Name", type: "title" },
          ...(listNames.length > 0 ? [{ name: "List", type: "select", config: { options: listNames } }] : []),
          { name: "Description", type: "rich_text" },
          ...(labelNames.length > 0 ? [{ name: "Labels", type: "multi_select", config: { options: labelNames } }] : []),
          { name: "Due", type: "date" },
          { name: "Closed", type: "checkbox" },
        ],
      });
      createdDatabaseId = created.database.id;
      createdDatabaseIds.push(created.database.id);
      const ds = created.dataSources[0]!;
      const listById = new Map(board.lists.map((list) => [list.id, list.name]));
      for (const card of board.cards.slice(0, 5000)) {
        const props: Record<string, unknown> = {
          Name: card.name || "Untitled card",
          Description: card.description,
          Closed: card.closed,
        };
        const listName = card.listId ? listById.get(card.listId) : undefined;
        if (listName) props.List = listName;
        if (card.labels.length > 0) props.Labels = card.labels;
        if (card.due) props.Due = card.due;
        await createRecordInternal(ctx, {
          workspaceId: wid,
          dataSourceId: ds.id,
          properties: props,
          createdBy: auth.userId,
          actorId: auth.userId,
        });
        importedRecords += 1;
      }
    };

    if (input.format === "markdown" || input.format === "html" || input.format === "txt") {
      const parsed =
        input.format === "markdown"
          ? markdownToBlocks(rawContent!)
          : input.format === "html"
            ? htmlToBlocks(rawContent!)
            : parseTxtBlocks(rawContent!);
      const title = input.title ?? input.filename?.replace(/\.(md|markdown|html?|txt)$/i, "") ?? "Imported";
      await createPageFromParsed(input.parentPageId ?? null, title, parsed);
    } else if (input.format === "pdf" || input.format === "docx" || input.format === "epub") {
      if (!rawBuffer) throw errors.validation("Missing import file");
      const fallbackTitle = input.title ?? input.filename?.replace(/\.[^.]+$/, "") ?? "Imported";
      if (input.format === "epub") {
        const book = parseEpubBook(rawBuffer, fallbackTitle);
        await createPageFromParsed(input.parentPageId ?? null, input.title ?? book.title, book.blocks);
      } else {
        const blocks = input.format === "pdf" ? parsePdfBlocks(rawBuffer) : parseDocxBlocks(rawBuffer);
        await createPageFromParsed(input.parentPageId ?? null, fallbackTitle, blocks);
      }
    } else if (input.format === "enex") {
      const notes = parseEnexNotes(rawContent!);
      for (const note of notes) {
        await createPageFromParsed(input.parentPageId ?? null, note.title, note.blocks);
      }
    } else if (input.format === "trello") {
      const boards = parseTrelloBoards(rawContent!);
      for (const board of boards) await createTrelloDatabase(board);
    } else if (input.format === "workflowy") {
      const nodes = parseWorkflowyOutline(rawContent!);
      if (nodes.length === 0) throw errors.validation("The Workflowy export is empty");
      const blocks: Array<ParsedBlock & { id: string; parentId: string | null }> = [];
      const flatten = (items: WorkflowyNode[], parentId: string | null) => {
        for (const item of items) {
          const blockId = newId("blk");
          blocks.push({
            id: blockId,
            type: "bulleted_list_item",
            richText: [{ text: item.text }],
            content: {},
            parentId,
          });
          flatten(item.children, blockId);
        }
      };
      flatten(nodes, null);
      const title = input.title ?? input.filename?.replace(/\.[^.]+$/, "") ?? "Workflowy import";
      await createPageFromParsed(input.parentPageId ?? null, title, blocks);
    } else if (input.format === "json") {
      let payload: unknown;
      try {
        payload = JSON.parse(rawContent!);
      } catch {
        throw errors.validation("Invalid JSON");
      }
      const errorsList = validatePortableExport(payload);
      if (errorsList.length > 0) throw errors.validation("Invalid portable export", errorsList);
      const data = payload as PortableExport;
      const idMap = new Map<string, string>();
      const pending = [...data.pages];
      let guard = 0;
      while (pending.length > 0 && guard < 1000) {
        guard += 1;
        const next: typeof pending = [];
        for (const page of pending) {
          const parentExists = page.parentId ? idMap.get(page.parentId) : (input.parentPageId ?? null);
          if (page.parentId && !parentExists && data.pages.some((item) => item.id === page.parentId)) {
            next.push(page);
            continue;
          }
          const newIdPage = await createPageFromParsed(parentExists ?? null, page.title || "Untitled", page.blocks);
          idMap.set(page.id, newIdPage);
        }
        pending.length = 0;
        pending.push(...next);
      }
      for (const database of data.databases ?? []) {
        const created = await createDatabaseInternal(ctx, {
          workspaceId: wid,
          name: String((database as { name?: string }).name ?? "Imported database"),
          parentPageId: idMap.get((database as { pageId?: string }).pageId ?? "") ?? input.parentPageId ?? null,
          createdBy: auth.userId,
          ...(Array.isArray((database as { properties?: unknown[] }).properties)
            ? {
                properties: (
                  database as {
                    properties: Array<{
                      name: string;
                      type: string;
                      config?: Record<string, unknown>;
                    }>;
                  }
                ).properties,
              }
            : {}),
        });
        createdDatabaseId = created.database.id;
        createdDatabaseIds.push(created.database.id);
        for (const record of (database as { records?: Array<{ properties?: Record<string, unknown> }> }).records ??
          []) {
          const ds = created.dataSources[0]!;
          await createRecordInternal(ctx, {
            workspaceId: wid,
            dataSourceId: ds.id,
            properties: record.properties ?? {},
            createdBy: auth.userId,
            actorId: auth.userId,
          }).catch(() => null);
          importedRecords += 1;
        }
      }
    } else if (input.format === "csv") {
      const parsed = parseCsv(rawContent!);
      if (parsed.headers.length === 0) throw errors.validation("Empty CSV");
      if (input.dataSourceId) {
        const { dataSource, database, properties } = await loadDataSource(db, input.dataSourceId, wid);
        if (input.parentPageId) {
          const parentAccess = await requirePageAccess(db, {
            workspaceId: wid,
            auth,
            pageId: database.page_id ?? "",
            action: "edit_content",
          });
          assertPageUnlocked(parentAccess);
        }
        for (const row of parsed.rows.slice(0, 5000)) {
          const props: Record<string, unknown> = {};
          for (const property of properties) {
            const raw = row[property.name];
            if (raw === undefined) continue;
            if (property.type === "number") props[property.name] = raw === "" ? null : Number(raw);
            else if (property.type === "checkbox") props[property.name] = /^(true|1|yes)$/i.test(raw);
            else if (property.type === "multi_select")
              props[property.name] =
                raw === ""
                  ? []
                  : raw
                      .split(/[;|]/)
                      .map((item) => item.trim())
                      .filter(Boolean);
            else if (property.type === "relation")
              props[property.name] =
                raw === ""
                  ? []
                  : raw
                      .split(/[;|]/)
                      .map((item) => item.trim())
                      .filter(Boolean);
            else if (
              ["title", "rich_text", "select", "status", "date", "url", "email", "phone"].includes(property.type)
            )
              props[property.name] = raw;
          }
          await createRecordInternal(ctx, {
            workspaceId: wid,
            dataSourceId: dataSource.id,
            properties: props,
            createdBy: auth.userId,
            actorId: auth.userId,
          });
          importedRecords += 1;
        }
      } else {
        const sample = parsed.rows[0] ?? {};
        const properties = parsed.headers.map((header, index) => {
          const values = parsed.rows
            .slice(0, 50)
            .map((row) => row[header] ?? "")
            .filter((value) => value !== "");
          const allNumbers = values.length > 0 && values.every((value) => !Number.isNaN(Number(value)));
          const allBooleans = values.length > 0 && values.every((value) => /^(true|false|0|1)$/i.test(value));
          return {
            name: header,
            type: index === 0 ? "title" : allNumbers ? "number" : allBooleans ? "checkbox" : "rich_text",
          };
        });
        void sample;
        const created = await createDatabaseInternal(ctx, {
          workspaceId: wid,
          name: input.title ?? input.filename?.replace(/\.csv$/i, "") ?? "CSV import",
          parentPageId: input.parentPageId ?? null,
          createdBy: auth.userId,
          properties,
        });
        createdDatabaseId = created.database.id;
        createdDatabaseIds.push(created.database.id);
        const ds = created.dataSources[0]!;
        for (const row of parsed.rows.slice(0, 5000)) {
          const props: Record<string, unknown> = {};
          for (const property of properties) {
            const raw = row[property.name];
            if (raw === undefined) continue;
            if (property.type === "number") props[property.name] = raw === "" ? null : Number(raw);
            else if (property.type === "checkbox") props[property.name] = /^(true|1|yes)$/i.test(raw);
            else props[property.name] = raw;
          }
          await createRecordInternal(ctx, {
            workspaceId: wid,
            dataSourceId: ds.id,
            properties: props,
            createdBy: auth.userId,
            actorId: auth.userId,
          });
          importedRecords += 1;
        }
      }
    } else {
      // zip: archive with Markdown/HTML/CSV files.
      let files: Record<string, Uint8Array>;
      try {
        files = unzipSync(new Uint8Array(Buffer.from(input.base64 ?? "", "base64")));
      } catch {
        throw errors.validation("Invalid ZIP file");
      }
      const names = Object.keys(files);
      for (const name of names) {
        if (name.includes("..") || name.startsWith("/")) throw errors.validation("Invalid path in ZIP file");
      }
      for (const name of names.sort()) {
        if (name.endsWith("/")) continue;
        const data = files[name]!;
        if (data.length > 5 * 1024 * 1024) continue;
        const binaryEntry = /\.(pdf|docx|epub)$/i.test(name);
        const text = binaryEntry ? "" : strFromU8(data);
        if (/\.(md|markdown)$/i.test(name)) {
          const title = name
            .split("/")
            .pop()!
            .replace(/\.(md|markdown)$/i, "");
          const pageId = await createPageFromParsed(input.parentPageId ?? null, title, markdownToBlocks(text));
          void pageId;
        } else if (/\.html?$/i.test(name)) {
          const title = name
            .split("/")
            .pop()!
            .replace(/\.html?$/i, "");
          await createPageFromParsed(input.parentPageId ?? null, title, htmlToBlocks(text));
        } else if (/\.csv$/i.test(name)) {
          const parsed = parseCsv(text);
          if (parsed.headers.length === 0) continue;
          const title = name
            .split("/")
            .pop()!
            .replace(/\.csv$/i, "");
          const properties = parsed.headers.map((header, index) => ({
            name: header,
            type: index === 0 ? "title" : "rich_text",
          }));
          const created = await createDatabaseInternal(ctx, {
            workspaceId: wid,
            name: title,
            parentPageId: input.parentPageId ?? null,
            createdBy: auth.userId,
            properties,
          });
          createdDatabaseId = created.database.id;
          createdDatabaseIds.push(created.database.id);
          const ds = created.dataSources[0]!;
          for (const row of parsed.rows.slice(0, 5000)) {
            await createRecordInternal(ctx, {
              workspaceId: wid,
              dataSourceId: ds.id,
              properties: row,
              createdBy: auth.userId,
              actorId: auth.userId,
            }).catch(() => null);
            importedRecords += 1;
          }
        } else if (/\.txt$/i.test(name)) {
          try {
            const title = name
              .split("/")
              .pop()!
              .replace(/\.txt$/i, "");
            await createPageFromParsed(input.parentPageId ?? null, title, parseTxtBlocks(text));
          } catch {
            // Skip unreadable text files inside the archive.
          }
        } else if (binaryEntry) {
          try {
            const title = name
              .split("/")
              .pop()!
              .replace(/\.[^.]+$/, "");
            const bytes = Buffer.from(data);
            if (/\.pdf$/i.test(name)) {
              await createPageFromParsed(input.parentPageId ?? null, title, parsePdfBlocks(bytes));
            } else if (/\.docx$/i.test(name)) {
              await createPageFromParsed(input.parentPageId ?? null, title, parseDocxBlocks(bytes));
            } else if (/\.epub$/i.test(name)) {
              const book = parseEpubBook(bytes, title);
              await createPageFromParsed(input.parentPageId ?? null, book.title, book.blocks);
            }
          } catch {
            // Skip unreadable binary files inside the archive.
          }
        } else if (/\.enex$/i.test(name)) {
          try {
            for (const note of parseEnexNotes(text)) {
              await createPageFromParsed(input.parentPageId ?? null, note.title, note.blocks);
            }
          } catch {
            // Skip unreadable Evernote exports inside the archive.
          }
        } else if (/\.json$/i.test(name)) {
          try {
            for (const board of parseTrelloBoards(text)) await createTrelloDatabase(board);
          } catch {
            // Skip JSON files that are not Trello board exports.
          }
        }
      }
      if (createdPageIds.length === 0 && !createdDatabaseId)
        throw errors.validation(
          "ZIP contains no supported files (Markdown, HTML, CSV, TXT, PDF, DOCX, EPUB, ENEX or Trello JSON)",
        );
    }
    for (const pageId of createdPageIds) await rebuildPageDerivedData(db, await getPageRow(db, pageId));
    const result = {
      ok: true,
      jobId,
      fingerprint,
      pageIds: createdPageIds,
      databaseId: createdDatabaseId,
      databaseIds: createdDatabaseIds,
      recordsImported: importedRecords,
      blocksImported: importedBlocks,
    };
    await db.query(
      "INSERT INTO jobs (id, workspace_id, type, payload, status, result, updated_at) VALUES ($1, $2, 'import', $3::jsonb, 'done', $4::jsonb, now())",
      [
        jobId,
        wid,
        JSON.stringify({
          format: input.format,
          filename: input.filename,
          title: input.title ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          requestedBy: auth.userId,
        }),
        JSON.stringify(result),
      ],
    );
    await publishEvent(db, {
      workspaceId: wid,
      type: "import.completed",
      aggregateType: "job",
      aggregateId: jobId,
      payload: {
        jobId,
        format: input.format,
        pages: createdPageIds.length,
        records: importedRecords,
      },
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "import.completed",
      resourceType: "job",
      resourceId: jobId,
      metadata: {
        format: input.format,
        pages: createdPageIds.length,
        records: importedRecords,
        workspace: workspace.id,
        membership: membership.role,
      },
    });
    reply.code(201);
    return result;
  });

  app.get("/api/workspaces/:wid/imports", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      payload: Record<string, unknown> | null;
      result: Record<string, unknown> | null;
      updated_at: string;
    }>(
      "SELECT id, payload, result, updated_at FROM jobs WHERE workspace_id = $1 AND type = 'import' AND status = 'done' ORDER BY updated_at DESC LIMIT 50",
      [wid],
    );
    return {
      imports: rows.rows.map((row) => {
        const pageIds = Array.isArray(row.result?.pageIds) ? (row.result?.pageIds as unknown[]) : [];
        const databaseIds = Array.isArray(row.result?.databaseIds) ? (row.result?.databaseIds as unknown[]) : [];
        return {
          id: row.id,
          format: typeof row.payload?.format === "string" ? row.payload.format : "unknown",
          filename: typeof row.payload?.filename === "string" ? row.payload.filename : null,
          title: typeof row.payload?.title === "string" ? row.payload.title : null,
          pageCount: pageIds.length,
          databaseCount: databaseIds.length,
          recordCount: Number(row.result?.recordsImported ?? 0),
          blockCount: Number(row.result?.blocksImported ?? 0),
          createdAt: row.updated_at,
        };
      }),
    };
  });

  app.get("/api/workspaces/:wid/imports/google-drive", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const token = await googleAccessTokenForUser(db, config, wid, auth.userId);
    if (!token) throw errors.validation("Connect your Google account first.");
    const query = z.object({ q: z.string().trim().max(100).optional() }).parse(request.query);
    const base = config.googleDriveApiUrl.replace(/\/+$/, "");
    const url = new URL(`${base}/files`);
    url.searchParams.set("pageSize", "30");
    url.searchParams.set("fields", "files(id,name,mimeType,modifiedTime,webViewLink)");
    url.searchParams.set("orderBy", "modifiedTime desc");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    const escaped = query.q?.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    url.searchParams.set(
      "q",
      `${escaped ? `name contains '${escaped}' and ` : ""}mimeType = 'application/vnd.google-apps.document'`,
    );
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw errors.validation(`Google Drive returned HTTP ${response.status}`);
    const data = (await response.json()) as {
      files?: Array<{ id?: string; name?: string; modifiedTime?: string; webViewLink?: string }>;
    };
    return {
      files: (data.files ?? [])
        .filter((file) => typeof file.id === "string")
        .map((file) => ({
          id: file.id!,
          name: file.name ?? "Untitled document",
          modifiedTime: file.modifiedTime ?? null,
          webViewLink: file.webViewLink ?? null,
        })),
    };
  });

  app.post("/api/workspaces/:wid/imports/google-drive", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        fileId: z.string().trim().min(1).max(200),
        parentPageId: z.string().nullable().optional(),
        title: z.string().trim().max(200).optional(),
      })
      .parse(request.body);
    if (input.parentPageId) {
      const parentAccess = await requirePageAccess(db, {
        workspaceId: wid,
        auth,
        pageId: input.parentPageId,
        action: "edit_content",
      });
      assertPageUnlocked(parentAccess);
    }
    const token = await googleAccessTokenForUser(db, config, wid, auth.userId);
    if (!token) throw errors.validation("Connect your Google account first.");
    const base = config.googleDriveApiUrl.replace(/\/+$/, "");
    const headers = { authorization: `Bearer ${token}` };
    const metaUrl = new URL(`${base}/files/${encodeURIComponent(input.fileId)}`);
    metaUrl.searchParams.set("fields", "id,name,mimeType");
    metaUrl.searchParams.set("supportsAllDrives", "true");
    const metaResponse = await fetch(metaUrl, { headers, signal: AbortSignal.timeout(15_000) });
    if (!metaResponse.ok) throw errors.validation(`Google Drive returned HTTP ${metaResponse.status}`);
    const metadata = (await metaResponse.json()) as { id?: string; name?: string; mimeType?: string };
    if (metadata.mimeType !== "application/vnd.google-apps.document") {
      throw errors.validation("Only Google Docs documents can be imported");
    }
    const exportUrl = new URL(`${base}/files/${encodeURIComponent(input.fileId)}/export`);
    exportUrl.searchParams.set("mimeType", "text/html");
    const exportResponse = await fetch(exportUrl, { headers, signal: AbortSignal.timeout(20_000) });
    if (!exportResponse.ok) throw errors.validation(`Google Drive export returned HTTP ${exportResponse.status}`);
    const html = await exportResponse.text();
    const parsed = htmlToBlocks(html);
    if (parsed.length === 0) throw errors.validation("The Google Doc contains no readable content");
    for (const block of parsed) {
      validateBlockPayload({
        type: block.type,
        content: block.content,
        richText: block.richText,
      });
    }
    const title = input.title || metadata.name || "Imported Google Doc";
    const page = await db.transaction(async (tx) =>
      createPage(tx, {
        workspaceId: wid,
        parentType: input.parentPageId ? "page" : "workspace",
        parentId: input.parentPageId ?? null,
        title,
        icon: "📥",
        createdBy: auth.userId,
        blocks: parsed.map((block) => ({
          type: block.type,
          content: block.content,
          richText: block.richText ?? [],
        })),
      }),
    );
    await rebuildPageDerivedData(db, await getPageRow(db, page.id));
    const jobId = newId("imp");
    const result = {
      ok: true,
      jobId,
      pageIds: [page.id],
      databaseId: null,
      databaseIds: [],
      recordsImported: 0,
      blocksImported: parsed.length,
    };
    await db.query(
      "INSERT INTO jobs (id, workspace_id, type, payload, status, result, updated_at) VALUES ($1, $2, 'import', $3::jsonb, 'done', $4::jsonb, now())",
      [
        jobId,
        wid,
        JSON.stringify({
          format: "google_doc",
          filename: metadata.name ?? title,
          title: input.title ?? null,
          requestedBy: auth.userId,
        }),
        JSON.stringify(result),
      ],
    );
    await publishEvent(db, {
      workspaceId: wid,
      type: "import.completed",
      aggregateType: "job",
      aggregateId: jobId,
      payload: { jobId, format: "google_doc", pages: 1, records: 0 },
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "import.completed",
      resourceType: "job",
      resourceId: jobId,
      metadata: { format: "google_doc", pages: 1, records: 0, source: "google_drive" },
    });
    reply.code(201);
    return result;
  });

  // -------------------------------------------------------------------------
  // Export (FUN-097)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/export", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const query = z
      .object({
        format: z.enum(["html", "markdown", "csv", "pdf", "json", "zip"]).default("json"),
        pageId: z.string().optional(),
        databaseId: z.string().optional(),
        dataSourceId: z.string().optional(),
        includeSubpages: z
          .preprocess(
            (value) => (typeof value === "string" ? !["false", "0", "no"].includes(value.toLowerCase()) : value),
            z.boolean(),
          )
          .optional(),
      })
      .parse(request.query);

    if (query.databaseId || query.dataSourceId) {
      const dsId = query.dataSourceId ?? (await loadDatabaseBundle(db, query.databaseId!, wid)).dataSources[0]?.id;
      if (!dsId) throw errors.notFound("Database not found");
      const { database, properties } = await loadDataSource(db, dsId, wid);
      if (!database.page_id) throw errors.notFound("Database has no page");
      await requirePageView(db, { workspaceId: wid, auth, pageId: database.page_id });
      const result = await queryDataSource(db, {
        workspaceId: wid,
        dataSourceId: dsId,
        limit: 100,
      });
      const rows = result.records.map((record) => record.properties);
      if (query.format === "csv") {
        reply.header("content-type", "text/csv; charset=utf-8");
        reply.header("content-disposition", `attachment; filename="${slugify(database.name)}.csv"`);
        return reply.send(
          toCsv(
            rows,
            properties.map((property) => property.name),
          ),
        );
      }
      if (query.format === "json") {
        reply.header("content-disposition", `attachment; filename="${slugify(database.name)}.json"`);
        return {
          database: { id: database.id, name: database.name },
          properties,
          records: result.records,
        };
      }
      throw errors.validation("Unsupported format for database; use csv or json");
    }

    const pageId = query.pageId;
    if (pageId) {
      const page = await getPageRow(db, pageId, wid);
      await requirePageView(db, { workspaceId: wid, auth, pageId });
      const rows = await listBlocksFlat(db, pageId);
      const blocks = blocksAsParsed(rows);
      if (query.format === "markdown") {
        reply.header("content-type", "text/markdown; charset=utf-8");
        reply.header("content-disposition", `attachment; filename="${slugify(page.title || "page")}.md"`);
        return reply.send(`# ${page.title}\n\n${blocksToMarkdown(blocks)}`);
      }
      if (query.format === "html") {
        reply.header("content-type", "text/html; charset=utf-8");
        return reply.send(renderHtmlDocument(page.title, blocksToHtml(blocks)));
      }
      if (query.format === "pdf") {
        const accessMap = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
        const cache: PdfAssetCache = new Map();
        const pdfBlocks = await pdfSubtreeBlocks(
          db,
          storage,
          wid,
          { id: page.id, title: page.title || "Untitled" },
          accessMap.pages,
          cache,
          query.includeSubpages !== false,
        );
        const pdf = generatePdf({ title: page.title || "Untitled", blocks: pdfBlocks });
        reply.header("content-type", "application/pdf");
        reply.header("content-disposition", `attachment; filename="${slugify(page.title || "page")}.pdf"`);
        return reply.send(pdf);
      }
      if (query.format === "json") {
        const exportData: PortableExport = {
          format: "lume-portable-export",
          version: 1,
          exportedAt: new Date().toISOString(),
          workspace: { id: wid, name: workspace.name },
          pages: [portablePage(page, blocks)],
        };
        reply.header("content-disposition", `attachment; filename="${slugify(page.title || "page")}.json"`);
        return exportData;
      }
      if (query.format === "zip") {
        const zip = zipSync({
          [`${slugify(page.title || "page")}.md`]: strToU8(`# ${page.title}\n\n${blocksToMarkdown(blocks)}`),
        });
        reply.header("content-type", "application/zip");
        reply.header("content-disposition", `attachment; filename="${slugify(page.title || "page")}-export.zip"`);
        return reply.send(Buffer.from(zip));
      }
    }

    // Workspace export requires owner (blueprint FUN-097 / permission matrix).
    assertWorkspaceAction(membership.role, "export_workspace");
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    const pages = map.pages.filter((page) => !page.in_trash);
    const portablePages: PortableExport["pages"] = [];
    const files: Record<string, Uint8Array> = {};
    const manifestPages: Array<{
      id: string;
      title: string;
      parentId: string | null;
      file: string;
    }> = [];
    for (const page of pages) {
      const rows = await listBlocksFlat(db, page.id);
      const blocks = blocksAsParsed(rows);
      portablePages.push(portablePage(page, blocks));
      const markdown = `# ${page.title}\n\n${blocksToMarkdown(blocks)}`;
      const filename = `${slugify(page.title || "untitled")}-${page.id.slice(-6)}.md`;
      files[`pages/${filename}`] = strToU8(markdown);
      manifestPages.push({
        id: page.id,
        title: page.title,
        parentId: page.parent_id,
        file: `pages/${filename}`,
      });
    }
    const databases = await db.query<{ id: string; name: string; page_id: string | null }>(
      "SELECT id, name, page_id FROM databases WHERE workspace_id = $1 AND archived_at IS NULL",
      [wid],
    );
    const portableDatabases = [];
    for (const database of databases.rows) {
      const bundle = await loadDatabaseBundle(db, database.id, wid);
      const ds = bundle.dataSources[0];
      if (!ds) continue;
      const records = await listRecords(db, ds.id);
      const props = ds.properties as unknown as PropertyDefinition[];
      const csv = toCsv(
        records.map((record) => record.properties),
        props.map((property) => property.name),
      );
      files[`databases/${slugify(database.name)}.csv`] = strToU8(csv);
      portableDatabases.push({
        id: database.id,
        name: database.name,
        properties: ds.properties,
        records: records.map((record) => ({ id: record.id, properties: record.properties })),
      });
    }
    const exportData: PortableExport = {
      format: "lume-portable-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      workspace: { id: wid, name: workspace.name },
      pages: portablePages,
      ...(portableDatabases.length > 0 ? { databases: portableDatabases } : {}),
    };
    const jobId = newId("exp");
    const result = {
      format: query.format,
      pages: portablePages.length,
      databases: portableDatabases.length,
    };
    await db.query(
      "INSERT INTO jobs (id, workspace_id, type, payload, status, result, updated_at) VALUES ($1, $2, 'export', $3::jsonb, 'done', $4::jsonb, now())",
      [jobId, wid, JSON.stringify({ format: query.format, requestedBy: auth.userId }), JSON.stringify(result)],
    );
    await publishEvent(db, {
      workspaceId: wid,
      type: "export.completed",
      aggregateType: "job",
      aggregateId: jobId,
      payload: { jobId, ...result },
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "export.completed",
      resourceType: "workspace",
      resourceId: wid,
      metadata: result,
    });
    if (query.format === "json") {
      reply.header("content-disposition", `attachment; filename="${slugify(workspace.name)}-export.json"`);
      return exportData;
    }
    if (query.format === "zip") {
      files["manifest.json"] = strToU8(
        JSON.stringify(
          {
            workspace: workspace.name,
            exportedAt: exportData.exportedAt,
            pages: manifestPages,
            databases: portableDatabases.map((database) => ({
              id: database.id,
              name: database.name,
              file: `databases/${slugify(database.name)}.csv`,
            })),
          },
          null,
          2,
        ),
      );
      const zip = zipSync(files);
      reply.header("content-type", "application/zip");
      reply.header("content-disposition", `attachment; filename="${slugify(workspace.name)}-export.zip"`);
      return reply.send(Buffer.from(zip));
    }
    if (query.format === "html") {
      const sections = portablePages
        .map((page) => `<section><h1>${escapeHtml(page.title)}</h1>${blocksToHtml(page.blocks)}</section>`)
        .join("\n");
      reply.header("content-type", "text/html; charset=utf-8");
      return reply.send(renderHtmlDocument(workspace.name, sections));
    }
    if (query.format === "markdown") {
      const markdown = portablePages
        .map((page) => `# ${page.title}\n\n${blocksToMarkdown(page.blocks)}`)
        .join("\n\n---\n\n");
      reply.header("content-type", "text/markdown; charset=utf-8");
      return reply.send(markdown);
    }
    if (query.format === "pdf") {
      const cache: PdfAssetCache = new Map();
      const pdfPages = map.pages.filter(
        (page) => !page.in_trash && !page.archived_at && (map.levels.get(page.id) ?? "none") !== "none",
      );
      const pdfBlocks = await workspacePdfBlocks(db, storage, wid, pdfPages, cache);
      const pdf = generatePdf({ title: workspace.name, blocks: pdfBlocks });
      reply.header("content-type", "application/pdf");
      reply.header("content-disposition", `attachment; filename="${slugify(workspace.name)}-export.pdf"`);
      return reply.send(pdf);
    }
    throw errors.validation("Invalid export format for the requested scope");
  });

  // -------------------------------------------------------------------------
  // Calendar (FUN-094, FUN-126)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/calendar", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const query = z.object({ from: z.string().optional(), to: z.string().optional() }).parse(request.query);
    const from = query.from ? new Date(query.from) : new Date(Date.now() - 30 * 86_400_000);
    const to = query.to ? new Date(query.to) : new Date(Date.now() + 60 * 86_400_000);
    const calendars = await listCalendarsForUser(db, wid, auth.userId);
    const visibleIds = new Set(calendars.filter((calendar) => calendar.visible).map((calendar) => calendar.id));
    const accounts = await calendarAccountsForUser(db, wid, auth.userId);
    const events = await db.query<{
      id: string;
      title: string;
      description: string;
      start_at: string;
      end_at: string;
      all_day: boolean;
      timezone: string;
      location: string | null;
      page_id: string | null;
      provider: string;
      calendar_id: string | null;
    }>(
      `SELECT id, title, description, start_at, end_at, all_day, timezone, location, page_id, provider, calendar_id
       FROM calendar_events WHERE workspace_id = $1 AND start_at < $3 AND end_at > $2 ORDER BY start_at ASC`,
      [wid, from.toISOString(), to.toISOString()],
    );
    const items: Array<{
      id: string;
      source: string;
      title: string;
      startAt: string;
      endAt: string;
      pageId: string | null;
      databaseId: string;
      recordId: string;
    }> = [];
    const databases = await db.query<{ id: string; page_id: string | null }>(
      "SELECT id, page_id FROM databases WHERE workspace_id = $1 AND archived_at IS NULL",
      [wid],
    );
    for (const database of databases.rows) {
      if (!database.page_id || (map.levels.get(database.page_id) ?? "none") === "none") continue;
      const bundle = await loadDatabaseBundle(db, database.id, wid);
      for (const ds of bundle.dataSources) {
        const dateProps = ds.properties.filter((property) => property.type === "date");
        if (dateProps.length === 0) continue;
        const result = await queryDataSource(db, {
          workspaceId: wid,
          dataSourceId: ds.id,
          limit: 100,
        });
        for (const record of result.records) {
          for (const property of dateProps) {
            const raw = record.properties[property.name];
            if (!raw) continue;
            const start =
              typeof raw === "string"
                ? raw
                : typeof raw === "object" && raw !== null && "start" in raw
                  ? String((raw as { start: unknown }).start)
                  : null;
            const end =
              typeof raw === "object" && raw !== null && "end" in raw && (raw as { end?: unknown }).end
                ? String((raw as { end: unknown }).end)
                : start;
            if (!start || Number.isNaN(Date.parse(start))) continue;
            const startDate = new Date(start);
            const endDate = new Date(end ?? start);
            if (startDate < from || startDate > to) continue;
            const titleProp = ds.properties.find((prop) => prop.type === "title")?.name;
            items.push({
              id: `${record.id}:${property.id}`,
              source: `database:${database.id}`,
              title: String(titleProp ? (record.properties[titleProp] ?? "Record") : "Record"),
              startAt: startDate.toISOString(),
              endAt: endDate.toISOString(),
              pageId: record.pageId,
              databaseId: database.id,
              recordId: record.id,
            });
          }
        }
      }
    }
    const integrationConnections = await db.query<{ provider: string; status: string; name: string }>(
      "SELECT provider, status, name FROM integration_connections WHERE workspace_id = $1 AND provider IN ('google_calendar')",
      [wid],
    );
    const googleConnections = await db.query<{ account_email: string; status: string }>(
      "SELECT account_email, status FROM oauth_connections WHERE workspace_id = $1 AND provider = 'google' AND status = 'connected'",
      [wid],
    );
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      events: events.rows
        .filter((event) => !event.calendar_id || visibleIds.has(event.calendar_id))
        .map((event) => ({
          id: event.id,
          title: event.title,
          description: event.description,
          startAt: event.start_at,
          endAt: event.end_at,
          allDay: event.all_day,
          timezone: event.timezone,
          location: event.location,
          pageId: event.page_id,
          provider: event.provider,
          calendarId: event.calendar_id,
        })),
      calendars,
      accounts,
      items,
      connections: [
        ...integrationConnections.rows,
        ...googleConnections.rows.map((row) => ({
          provider: "google_calendar",
          status: row.status,
          name: `Google Calendar (${row.account_email || "connected"})`,
        })),
      ],
    };
  });

  app.get("/api/workspaces/:wid/calendars", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    void membership;
    return {
      calendars: await listCalendarsForUser(db, wid, auth.userId),
      accounts: await calendarAccountsForUser(db, wid, auth.userId),
    };
  });

  app.post("/api/workspaces/:wid/calendars", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .default("#2352D8"),
      })
      .parse(request.body);
    await ensureDefaultCalendars(db, wid, auth.userId);
    const calendarId = newId("cal");
    const externalId = `local:${calendarId}`;
    await db.query(
      `INSERT INTO calendar_calendars (id, workspace_id, provider, external_id, name, color, is_primary, created_by)
       VALUES ($1, $2, 'local', $3, $4, $5, false, $6)`,
      [calendarId, wid, externalId, input.name, input.color, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "calendar.created",
      resourceType: "calendar",
      resourceId: calendarId,
      metadata: { name: input.name, color: input.color },
    });
    reply.code(201);
    return {
      calendar: {
        id: calendarId,
        provider: "local",
        externalId,
        name: input.name,
        color: input.color,
        primary: false,
        visible: true,
      },
    };
  });

  app.patch("/api/workspaces/:wid/calendars/:calendarId", async (request) => {
    const { wid, calendarId } = z.object({ wid: z.string(), calendarId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const input = z
      .object({
        visible: z.boolean().optional(),
        name: z.string().trim().min(1).max(80).optional(),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
      })
      .parse(request.body);
    const existing = await db.query<{
      id: string;
      provider: string;
      created_by: string | null;
    }>("SELECT id, provider, created_by FROM calendar_calendars WHERE id = $1 AND workspace_id = $2", [
      calendarId,
      wid,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Calendar not found");
    if (input.visible !== undefined) {
      await db.query(
        `INSERT INTO calendar_visibility (workspace_id, user_id, calendar_id, visible, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (workspace_id, user_id, calendar_id)
         DO UPDATE SET visible = EXCLUDED.visible, updated_at = now()`,
        [wid, auth.userId, calendarId, input.visible],
      );
      await recordAudit(db, {
        workspaceId: wid,
        actorId: auth.userId,
        action: "calendar.visibility_updated",
        resourceType: "calendar",
        resourceId: calendarId,
        metadata: { visible: input.visible },
      });
    }
    if (input.name !== undefined || input.color !== undefined) {
      if (
        existing.rows[0].provider !== "local" ||
        (existing.rows[0].created_by !== auth.userId && !["owner", "admin"].includes(membership.role))
      ) {
        throw errors.forbidden("Only the creator or an owner/admin can rename local calendars");
      }
      await db.query(
        `UPDATE calendar_calendars SET name = COALESCE($2, name), color = COALESCE($3, color), updated_at = now()
         WHERE id = $1`,
        [calendarId, input.name ?? null, input.color ?? null],
      );
    }
    const calendars = await listCalendarsForUser(db, wid, auth.userId);
    return { calendar: calendars.find((calendar) => calendar.id === calendarId) ?? null };
  });

  app.delete("/api/workspaces/:wid/calendars/:calendarId", async (request) => {
    const { wid, calendarId } = z.object({ wid: z.string(), calendarId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    const existing = await db.query<{
      id: string;
      provider: string;
      is_primary: boolean;
      created_by: string | null;
    }>("SELECT id, provider, is_primary, created_by FROM calendar_calendars WHERE id = $1 AND workspace_id = $2", [
      calendarId,
      wid,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Calendar not found");
    if (existing.rows[0].is_primary || existing.rows[0].provider !== "local") {
      throw errors.validation("Only custom local calendars can be deleted");
    }
    if (existing.rows[0].created_by !== auth.userId && !["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only the creator or an owner/admin can delete this calendar");
    }
    await db.query("DELETE FROM calendar_events WHERE workspace_id = $1 AND calendar_id = $2", [wid, calendarId]);
    await db.query("DELETE FROM calendar_calendars WHERE id = $1 AND workspace_id = $2", [calendarId, wid]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "calendar.deleted",
      resourceType: "calendar",
      resourceId: calendarId,
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/calendar/events", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest") throw errors.forbidden();
    const input = z
      .object({
        title: z.string().trim().min(1).max(200),
        description: z.string().max(5000).default(""),
        startAt: z.string().datetime(),
        endAt: z.string().datetime(),
        allDay: z.boolean().default(false),
        timezone: z.string().default("UTC"),
        location: z.string().max(200).optional(),
        pageId: z.string().nullable().optional(),
        calendarId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (new Date(input.endAt).getTime() < new Date(input.startAt).getTime())
      throw errors.validation("endAt must be after startAt");
    await ensureDefaultCalendars(db, wid, auth.userId);
    let calendarId = input.calendarId ?? localCalendarId(wid);
    if (input.calendarId) {
      const calendar = await db.query<{ id: string; provider: string }>(
        "SELECT id, provider FROM calendar_calendars WHERE id = $1 AND workspace_id = $2",
        [input.calendarId, wid],
      );
      if (!calendar.rows[0]) throw errors.validation("Calendar not found");
      if (calendar.rows[0].provider !== "local") {
        throw errors.validation("Events can only be created in local calendars");
      }
      calendarId = calendar.rows[0].id;
    }
    const id = newId("cal");
    await db.query(
      "INSERT INTO calendar_events (id, workspace_id, title, description, start_at, end_at, all_day, timezone, location, page_id, calendar_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
      [
        id,
        wid,
        input.title,
        input.description,
        input.startAt,
        input.endAt,
        input.allDay,
        input.timezone,
        input.location ?? null,
        input.pageId ?? null,
        calendarId,
        auth.userId,
      ],
    );
    reply.code(201);
    return { event: { id, ...input, calendarId } };
  });

  app.patch("/api/calendar/events/:eventId", async (request) => {
    const { eventId } = z.object({ eventId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string; created_by: string | null }>(
      "SELECT workspace_id, created_by FROM calendar_events WHERE id = $1",
      [eventId],
    );
    if (!existing.rows[0]) throw errors.notFound("Event not found");
    const { membership } = await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    if (existing.rows[0].created_by !== auth.userId && !["owner", "admin"].includes(membership.role))
      throw errors.forbidden();
    const input = z
      .object({
        title: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(5000).optional(),
        startAt: z.string().datetime().optional(),
        endAt: z.string().datetime().optional(),
        location: z.string().max(200).nullable().optional(),
        calendarId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (input.calendarId) {
      const calendar = await db.query<{ id: string; provider: string }>(
        "SELECT id, provider FROM calendar_calendars WHERE id = $1 AND workspace_id = $2",
        [input.calendarId, existing.rows[0].workspace_id],
      );
      if (!calendar.rows[0] || calendar.rows[0].provider !== "local") {
        throw errors.validation("Calendar not found");
      }
    }
    await db.query(
      "UPDATE calendar_events SET title = COALESCE($2, title), description = COALESCE($3, description), start_at = COALESCE($4::timestamptz, start_at), end_at = COALESCE($5::timestamptz, end_at), location = CASE WHEN $6::boolean THEN $7 ELSE location END, calendar_id = COALESCE($8, calendar_id), updated_at = now() WHERE id = $1",
      [
        eventId,
        input.title ?? null,
        input.description ?? null,
        input.startAt ?? null,
        input.endAt ?? null,
        input.location !== undefined,
        input.location ?? null,
        input.calendarId ?? null,
      ],
    );
    return { ok: true };
  });

  app.delete("/api/calendar/events/:eventId", async (request) => {
    const { eventId } = z.object({ eventId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string; created_by: string | null }>(
      "SELECT workspace_id, created_by FROM calendar_events WHERE id = $1",
      [eventId],
    );
    if (!existing.rows[0]) throw errors.notFound("Event not found");
    const { membership } = await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    if (existing.rows[0].created_by !== auth.userId && !["owner", "admin"].includes(membership.role))
      throw errors.forbidden();
    await db.query("DELETE FROM calendar_events WHERE id = $1", [eventId]);
    return { ok: true };
  });

  app.get("/api/workspaces/:wid/calendar.ics", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const visibleIds = await visibleCalendarIds(db, wid, auth.userId);
    const events = await db.query<{
      id: string;
      title: string;
      description: string;
      start_at: string;
      end_at: string;
      calendar_id: string | null;
    }>(
      "SELECT id, title, description, start_at, end_at, calendar_id FROM calendar_events WHERE workspace_id = $1 ORDER BY start_at",
      [wid],
    );
    const formatIcs = (iso: string) =>
      new Date(iso)
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(/\.\d{3}Z$/, "Z");
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Lume Workspace//Calendar//PT-BR",
      ...events.rows
        .filter((event) => !event.calendar_id || visibleIds.has(event.calendar_id))
        .flatMap((event) => [
          "BEGIN:VEVENT",
          `UID:${event.id}@lume.local`,
          `DTSTAMP:${formatIcs(new Date().toISOString())}`,
          `DTSTART:${formatIcs(event.start_at)}`,
          `DTEND:${formatIcs(event.end_at)}`,
          `SUMMARY:${event.title.replace(/[\r\n,;]/g, " ")}`,
          `DESCRIPTION:${event.description.replace(/[\r\n]/g, " ").replace(/[,;]/g, " ")}`,
          "END:VEVENT",
        ]),
      "END:VCALENDAR",
    ].join("\r\n");
    reply.header("content-type", "text/calendar; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="lume-${wid}.ics"`);
    return reply.send(ics);
  });

  // -------------------------------------------------------------------------
  // Web Clipper endpoint (FUN-093)
  // -------------------------------------------------------------------------
  app.post("/api/workspaces/:wid/clipper/clip", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        url: z.string().url().max(2000),
        title: z.string().trim().min(1).max(300),
        content: z.string().max(500_000).optional(),
        html: z.string().max(500_000).optional(),
        selection: z.string().max(50_000).optional(),
        parentPageId: z.string().nullable().optional(),
      })
      .parse(request.body);
    if (!/^https?:\/\//i.test(input.url)) throw errors.validation("Clipper URL must use http(s)");
    if (input.parentPageId) {
      const parentAccess = await requirePageAccess(db, {
        workspaceId: wid,
        auth,
        pageId: input.parentPageId,
        action: "edit_content",
      });
      assertPageUnlocked(parentAccess);
    }
    const blocks: ParsedBlock[] = [
      { type: "bookmark", content: { url: input.url, title: input.title } },
      ...markdownToBlocks(input.selection ? `> ${input.selection.split("\n").join("\n> ")}` : (input.content ?? "")),
      ...(input.html ? htmlToBlocks(input.html) : []),
    ];
    for (const block of blocks)
      validateBlockPayload({ type: block.type, content: block.content, richText: block.richText });
    const page = await db.transaction(async (tx) =>
      createPage(tx, {
        workspaceId: wid,
        parentType: input.parentPageId ? "page" : "workspace",
        parentId: input.parentPageId ?? null,
        title: input.title,
        icon: "✂️",
        createdBy: auth.userId,
        blocks: blocks.map((block) => ({
          type: block.type,
          content: block.content,
          richText: block.richText ?? [],
        })),
      }),
    );
    await db.query(
      "INSERT INTO web_clips (id, workspace_id, url, title, page_id, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
      [newId("clp"), wid, input.url, input.title, page.id, auth.userId],
    );
    await rebuildPageDerivedData(db, page);
    reply.code(201);
    return { ok: true, pageId: page.id, url: input.url, blocks: blocks.length };
  });

  // -------------------------------------------------------------------------
  // Open-source entitlements (ADR-0001)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/entitlements", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    return {
      edition: "open-source",
      plan: "community",
      price: 0,
      allFeaturesEnabled: true,
      limits: {
        ...getPlanLimits("community"),
        aiCreditsPerMemberMonth: null,
        automationRunsPerMonth: null,
        blockLimit: null,
      },
      license: "MIT",
      message: "Open source project under the MIT license. External integrations and AI use user credentials.",
    };
  });

  void upsertSearchDocument;
  void snapshotPage;
  void buildDataSourcesMap;
  void buildBlockTree;
}

function renderHtmlDocument(title: string, body: string): string {
  return `<!doctype html>
<html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;max-width:860px;margin:32px auto;padding:0 24px;line-height:1.6;color:#191C21;background:#fff}h1,h2,h3{line-height:1.25}pre{background:#ECECE7;padding:12px;border-radius:8px;overflow:auto}blockquote{border-left:3px solid #CFD0CA;margin:0;padding-left:16px;color:#434B59}aside.callout{background:#E8F0FF;border:1px solid #9DBEEA;padding:12px 16px;border-radius:8px}code{background:#ECECE7;padding:1px 4px;border-radius:4px}img{max-width:100%}</style></head>
<body><article>${body}</article></body></html>`;
}
