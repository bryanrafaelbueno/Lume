import { defaultViewConfig, generateFractionalIndex, type PropertyDefinition } from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertPageUnlocked, type PageRow, requirePageAccess } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { getPageRow } from "../services/pageService";
import { createRecordInternal } from "./databases";

export interface WikiInfo {
  databaseId: string;
  dataSourceId: string;
  allPagesViewId: string;
  ownedByViewId: string;
}

const WIKI_PROPERTY_SPECS: Array<{ name: string; type: string; config: Record<string, unknown> }> = [
  { name: "Name", type: "title", config: {} },
  { name: "Owner", type: "people", config: {} },
  { name: "Verification", type: "verification", config: {} },
  { name: "Last edited time", type: "last_edited_time", config: {} },
  { name: "Created time", type: "created_time", config: {} },
];

function wikiInfoFromLayout(layout: Record<string, unknown> | null | undefined): WikiInfo | null {
  const raw = layout?.wiki;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.databaseId === "string" &&
    typeof record.dataSourceId === "string" &&
    typeof record.allPagesViewId === "string" &&
    typeof record.ownedByViewId === "string"
  ) {
    return {
      databaseId: record.databaseId,
      dataSourceId: record.dataSourceId,
      allPagesViewId: record.allPagesViewId,
      ownedByViewId: record.ownedByViewId,
    };
  }
  return null;
}

async function findActiveWikiDatabase(ctx: AppContext, pageId: string) {
  const result = await ctx.db.query<{ id: string; data_source_id: string | null }>(
    `SELECT d.id, (SELECT ds.id FROM data_sources ds WHERE ds.database_id = d.id ORDER BY ds.position ASC LIMIT 1) AS data_source_id
     FROM databases d WHERE d.page_id = $1 AND d.archived_at IS NULL ORDER BY d.created_at DESC LIMIT 1`,
    [pageId],
  );
  return result.rows[0] ?? null;
}

function assertCanManageWiki(page: PageRow, level: string): void {
  if (page.layout?.databaseId) throw errors.validation("Only standalone pages can be turned into a wiki");
  if (page.is_template) throw errors.validation("Templates cannot be turned into a wiki");
  if (page.in_trash || page.deleted_at || page.is_archived) {
    throw errors.validation("Restore the page before turning it into a wiki");
  }
  if (!["workspace", "page"].includes(page.parent_type)) {
    throw errors.validation("Only standalone pages can be turned into a wiki");
  }
  if (level !== "full") throw errors.forbidden("You need full access to turn this page into a wiki");
}

export function registerWikiRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.post("/api/pages/:pageId/wiki", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "share",
    });
    assertCanManageWiki(page, access.level);
    const existing = await findActiveWikiDatabase(ctx, pageId);
    if (existing) throw errors.conflict("Page is already a wiki");
    const now = new Date();
    const databaseId = newId("db");
    const dataSourceId = newId("ds");
    const allPagesViewId = newId("viw");
    const ownedByViewId = newId("viw");
    const imported = await db.query<PageRow>(
      `SELECT * FROM pages
       WHERE workspace_id = $1 AND parent_type = 'page' AND parent_id = $2
         AND deleted_at IS NULL AND in_trash = false AND is_archived = false
       ORDER BY position ASC, created_at ASC`,
      [page.workspace_id, pageId],
    );
    const children = imported.rows;
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO databases (id, workspace_id, page_id, name, description, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
        [databaseId, page.workspace_id, pageId, page.title || "Wiki", "Wiki home", auth.userId],
      );
      await tx.query(
        "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, $4, 0, $5)",
        [dataSourceId, page.workspace_id, databaseId, "Wiki pages", auth.userId],
      );
      const properties: Array<{
        id: string;
        name: string;
        type: string;
        config: Record<string, unknown>;
        position: number;
      }> = [];
      for (let index = 0; index < WIKI_PROPERTY_SPECS.length; index += 1) {
        const spec = WIKI_PROPERTY_SPECS[index]!;
        const propertyId = newId("prp");
        await tx.query(
          "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
          [propertyId, page.workspace_id, dataSourceId, spec.name, spec.type, JSON.stringify(spec.config), index],
        );
        properties.push({ id: propertyId, name: spec.name, type: spec.type, config: spec.config, position: index });
      }
      const propertyDefinitions = properties as unknown as PropertyDefinition[];
      const allPagesConfig = {
        ...defaultViewConfig("table", propertyDefinitions),
        visibleProperties: ["Name", "Owner", "Verification", "Last edited time", "Created time"],
        sorts: [{ property: "Last edited time", direction: "descending" }],
      };
      const ownedConfig = {
        ...defaultViewConfig("table", propertyDefinitions),
        visibleProperties: ["Name", "Owner", "Verification", "Last edited time", "Created time"],
        sorts: [{ property: "Last edited time", direction: "descending" }],
        ownedByViewer: true,
        ownerProperty: "Owner",
      };
      await tx.query(
        `INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by)
         VALUES ($1, $2, $3, $4, 'All pages', 'table', $5::jsonb, 'V', $6)`,
        [allPagesViewId, page.workspace_id, databaseId, dataSourceId, JSON.stringify(allPagesConfig), auth.userId],
      );
      await tx.query(
        `INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by)
         VALUES ($1, $2, $3, $4, 'Pages I own', 'table', $5::jsonb, 'W', $6)`,
        [ownedByViewId, page.workspace_id, databaseId, dataSourceId, JSON.stringify(ownedConfig), auth.userId],
      );
      let previousPosition: string | null = null;
      for (const child of children) {
        previousPosition = generateFractionalIndex(previousPosition, null);
        const ownerId = child.created_by ?? auth.userId;
        await tx.query(
          `INSERT INTO records (id, workspace_id, data_source_id, page_id, properties, position, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7)`,
          [
            newId("rec"),
            page.workspace_id,
            dataSourceId,
            child.id,
            JSON.stringify({
              Name: child.title || "Untitled",
              Owner: [ownerId],
              Verification: { state: "unverified" },
            }),
            previousPosition,
            ownerId,
          ],
        );
      }
      const wiki: WikiInfo = { databaseId, dataSourceId, allPagesViewId, ownedByViewId };
      await tx.query("UPDATE pages SET layout = (layout || $2::jsonb), updated_at = $3 WHERE id = $1", [
        pageId,
        JSON.stringify({ wiki }),
        now.toISOString(),
      ]);
    });
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: auth.userId,
      action: "page.wiki_enabled",
      resourceType: "page",
      resourceId: pageId,
      metadata: { databaseId, importedPages: children.length },
    });
    const wiki: WikiInfo = { databaseId, dataSourceId, allPagesViewId, ownedByViewId };
    reply.code(201);
    return { wiki, importedPages: children.length };
  });

  app.delete("/api/pages/:pageId/wiki", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "share",
    });
    if (access.level !== "full") throw errors.forbidden("You need full access to undo a wiki");
    const wiki = wikiInfoFromLayout(page.layout);
    if (!wiki) throw errors.notFound("Page is not a wiki");
    const nextLayout = { ...(page.layout ?? {}) };
    delete nextLayout.wiki;
    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM databases WHERE id = $1 AND page_id = $2", [wiki.databaseId, pageId]);
      await tx.query("UPDATE pages SET layout = $2::jsonb, updated_at = now(), updated_by = $3 WHERE id = $1", [
        pageId,
        JSON.stringify(nextLayout),
        auth.userId,
      ]);
    });
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: auth.userId,
      action: "page.wiki_disabled",
      resourceType: "page",
      resourceId: pageId,
      metadata: { databaseId: wiki.databaseId },
    });
    return { ok: true };
  });

  app.post("/api/pages/:pageId/wiki/pages", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z
      .object({
        title: z.string().trim().max(300).optional(),
      })
      .parse(request.body ?? {});
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "edit_content",
    });
    assertPageUnlocked(access);
    const wiki = wikiInfoFromLayout(page.layout);
    if (!wiki) throw errors.notFound("Page is not a wiki");
    const title = input.title?.trim() || "Untitled";
    const created = await createRecordInternal(ctx, {
      workspaceId: page.workspace_id,
      dataSourceId: wiki.dataSourceId,
      properties: {
        Name: title,
        Owner: [auth.userId],
        Verification: { state: "unverified" },
      },
      createdBy: auth.userId,
      actorId: auth.userId,
      skipAutomation: true,
    });
    await db.query("UPDATE pages SET icon = NULL WHERE id = $1", [created.page.id]);
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: auth.userId,
      action: "page.created",
      resourceType: "page",
      resourceId: created.page.id,
      metadata: { title, parentId: pageId, wiki: true },
    });
    const childPage = await getPageRow(db, created.page.id);
    reply.code(201);
    return {
      record: { id: created.record.id },
      page: {
        id: childPage.id,
        title: childPage.title,
        icon: childPage.icon,
        parentType: childPage.parent_type,
        parentId: childPage.parent_id,
      },
    };
  });
}
