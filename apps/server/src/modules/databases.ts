import {
  canPerform,
  defaultViewConfig,
  type FilterNode,
  generateFractionalIndex,
  type PropertyDefinition,
  parseCsv,
  type SortSpec,
  sanitizeFormLogic,
  type ViewConfig,
  validateViewConfig,
  visibleFormFieldNames,
} from "@lume/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import type { DbClient } from "../db/client";
import {
  assertPageUnlocked,
  buildWorkspaceAccessMap,
  type PageRow,
  requirePageAccess,
  requirePageView,
} from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { publishEvent, recordAudit, upsertSearchDocument } from "../lib/events";
import { newId } from "../lib/ids";
import { runAutomationsForEvent } from "../services/automationRunner";
import {
  computeSourceRows,
  type DatabaseBundle,
  type DataSourceRow,
  isValidPropertyType,
  loadDatabase,
  loadDatabaseBundle,
  loadDataSource,
  type PropertyDefinitionRow,
  type PropertyRow,
  queryDataSource,
  queryView,
  type RecordRow,
  syncRelationProperties,
  type ViewRow,
  validateRecordInput,
  validateViewOrThrow,
} from "../services/databaseService";
import {
  buildBlockTree,
  type CreatePageInput,
  createPage,
  getPageRow,
  listBlocksFlat,
  rebuildPageDerivedData,
} from "../services/pageService";

function serializableBundle(bundle: DatabaseBundle) {
  return {
    database: {
      id: bundle.database.id,
      workspaceId: bundle.database.workspace_id,
      pageId: bundle.database.page_id,
      name: bundle.database.name,
      description: bundle.database.description,
      createdBy: bundle.database.created_by,
      createdAt: bundle.database.created_at,
      updatedAt: bundle.database.updated_at,
      archivedAt: bundle.database.archived_at,
      taskConfig: bundle.database.task_config ?? null,
      sprintConfig: bundle.database.sprint_config ?? null,
    },
    dataSources: bundle.dataSources.map((ds) => ({
      id: ds.id,
      databaseId: ds.database_id,
      name: ds.name,
      position: ds.position,
      properties: ds.properties.map((property) => ({
        id: property.id,
        name: property.name,
        type: property.type,
        config: property.config ?? {},
        position: property.position,
      })),
    })),
    views: bundle.views.map(viewJson),
  };
}

function validateFormulaDisplayConfig(config: Record<string, unknown>): void {
  if (
    config.display !== undefined &&
    config.display !== null &&
    !["number", "progress"].includes(String(config.display))
  ) {
    throw errors.validation("Invalid formula display");
  }
  if (
    config.numberFormat !== undefined &&
    config.numberFormat !== null &&
    !["number", "percent"].includes(String(config.numberFormat))
  ) {
    throw errors.validation("Invalid formula number format");
  }
  if (config.precision !== undefined && config.precision !== null) {
    const precision = Number(config.precision);
    if (!Number.isInteger(precision) || precision < 0 || precision > 12) {
      throw errors.validation("Formula precision must be an integer from 0 to 12");
    }
  }
  if (config.maxValue !== undefined && config.maxValue !== null) {
    const maxValue = Number(config.maxValue);
    if (!Number.isFinite(maxValue) || maxValue <= 0) {
      throw errors.validation("Formula maximum value must be a positive number");
    }
  }
  if (config.showValue !== undefined && config.showValue !== null && typeof config.showValue !== "boolean") {
    throw errors.validation("Formula showValue must be a boolean");
  }
  if (
    config.color !== undefined &&
    config.color !== null &&
    !["green", "blue", "yellow", "red", "purple", "pink", "gray"].includes(String(config.color))
  ) {
    throw errors.validation("Invalid formula progress color");
  }
}

function viewJson(view: ViewRow) {
  return {
    id: view.id,
    databaseId: view.database_id,
    dataSourceId: view.data_source_id,
    name: view.name,
    type: view.type,
    config: view.config ?? {},
    position: view.position,
    isDefault: view.is_default,
    createdBy: view.created_by,
    createdAt: view.created_at,
    updatedAt: view.updated_at,
  };
}

async function requireDatabasePageAccess(
  ctx: AppContext,
  request: FastifyRequest,
  databaseId: string,
  action: "view" | "edit_content" | "edit_structure" | "share",
) {
  const database = await loadDatabase(ctx.db, databaseId);
  if (!database.page_id) throw errors.notFound("Database has no associated page");
  const auth = requireAuth(request);
  const access = await requirePageAccess(ctx.db, {
    workspaceId: database.workspace_id,
    auth,
    pageId: database.page_id,
    action,
  });
  if (action === "edit_content" || action === "edit_structure") assertPageUnlocked(access);
  return { database, access };
}

async function requireDataSourcePageAccess(
  ctx: AppContext,
  request: FastifyRequest,
  dataSourceId: string,
  action: "view" | "edit_content" | "edit_structure" | "share",
) {
  const bundle = await loadDataSource(ctx.db, dataSourceId);
  if (!bundle.database.page_id) throw errors.notFound("Database has no associated page");
  const auth = requireAuth(request);
  const access = await requirePageAccess(ctx.db, {
    workspaceId: bundle.database.workspace_id,
    auth,
    pageId: bundle.database.page_id,
    action,
  });
  if (action === "edit_content" || action === "edit_structure") assertPageUnlocked(access);
  return { ...bundle, access };
}

async function requireRecordPageAccess(
  ctx: AppContext,
  request: FastifyRequest,
  recordId: string,
  action: "view" | "edit_content" | "share",
) {
  const result = await ctx.db.query<RecordRow>("SELECT * FROM records WHERE id = $1 AND deleted_at IS NULL", [
    recordId,
  ]);
  const record = result.rows[0];
  if (!record) throw errors.notFound("Record not found");
  if (!record.page_id) throw errors.notFound("Record has no associated page");
  const auth = requireAuth(request);
  const access = await requirePageAccess(ctx.db, {
    workspaceId: record.workspace_id,
    auth,
    pageId: record.page_id,
    action,
  });
  if (action === "edit_content") assertPageUnlocked(access);
  return { record, access };
}

export async function createDatabaseInternal(
  ctx: AppContext,
  input: {
    workspaceId: string;
    name: string;
    parentPageId?: string | null;
    teamspaceId?: string | null;
    createdBy: string;
    properties?: Array<{ name: string; type: string; config?: Record<string, unknown> }>;
    dataSourceName?: string;
  },
): Promise<DatabaseBundle> {
  const { db } = ctx;
  let parentType: "workspace" | "page" = "workspace";
  let parentId: string | null = null;
  let teamspaceId = input.teamspaceId ?? null;
  if (input.parentPageId) {
    const parent = await getPageRow(db, input.parentPageId, input.workspaceId);
    if (parent.in_trash || parent.deleted_at) throw errors.validation("Invalid parent page");
    parentType = "page";
    parentId = parent.id;
    teamspaceId = parent.teamspace_id;
  }
  return db.transaction(async (tx) => {
    const page = await createPage(tx, {
      workspaceId: input.workspaceId,
      parentType,
      parentId,
      title: input.name,
      icon: "▦",
      layout: { type: "database" },
      teamspaceId,
      createdBy: input.createdBy,
      blocks: [{ type: "paragraph", content: {}, richText: [] }],
    });
    const databaseId = newId("db");
    await tx.query("UPDATE pages SET layout = $2::jsonb WHERE id = $1", [
      page.id,
      JSON.stringify({ type: "database", databaseId }),
    ]);
    await tx.query(
      "INSERT INTO databases (id, workspace_id, page_id, name, description, created_by) VALUES ($1, $2, $3, $4, '', $5)",
      [databaseId, input.workspaceId, page.id, input.name, input.createdBy],
    );
    const dataSourceId = newId("ds");
    await tx.query(
      "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, $4, 0, $5)",
      [dataSourceId, input.workspaceId, databaseId, input.dataSourceName ?? "Principal", input.createdBy],
    );
    const propertySpecs =
      input.properties && input.properties.length > 0 ? input.properties : [{ name: "Name", type: "title" }];
    let titleCount = 0;
    let position = 0;
    for (const spec of propertySpecs) {
      if (!isValidPropertyType(spec.type)) throw errors.validation(`Invalid property type: ${spec.type}`);
      if (spec.type === "title") titleCount += 1;
      await tx.query(
        "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
        [
          newId("prp"),
          input.workspaceId,
          dataSourceId,
          spec.name,
          spec.type,
          JSON.stringify(spec.config ?? {}),
          position,
        ],
      );
      position += 1;
    }
    if (titleCount !== 1) throw errors.validation("Database requires exactly one title property");
    const propsRows = await tx.query<PropertyRow>(
      "SELECT * FROM database_properties WHERE data_source_id = $1 ORDER BY position",
      [dataSourceId],
    );
    const tableConfig = defaultViewConfig("table", propsRows.rows as unknown as PropertyDefinition[]);
    await tx.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, is_default, created_by) VALUES ($1, $2, $3, $4, 'Table', 'table', $5::jsonb, 'V', true, $6)",
      [newId("viw"), input.workspaceId, databaseId, dataSourceId, JSON.stringify(tableConfig), input.createdBy],
    );
    const bundle = await loadDatabaseBundle(tx, databaseId, input.workspaceId);
    return { ...bundle, database: { ...bundle.database, page_id: page.id } };
  });
}

interface TemplateBlockContext {
  title: string;
  today: string;
  now: string;
  time: string;
}

function templateBlockContext(title: string, when = new Date()): TemplateBlockContext {
  const iso = when.toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 16);
  return {
    title,
    today: date,
    now: `${date} ${time} UTC`,
    time: `${time} UTC`,
  };
}

function renderTemplateString(value: string, context: TemplateBlockContext): string {
  return value.replace(/\{\{\s*(today|date|now|time|title)\s*\}\}/gi, (_match, key: string) => {
    switch (key.toLowerCase()) {
      case "today":
      case "date":
        return context.today;
      case "now":
        return context.now;
      case "time":
        return context.time;
      case "title":
        return context.title;
      default:
        return _match;
    }
  });
}

function renderTemplateValue(value: unknown, context: TemplateBlockContext): unknown {
  if (typeof value === "string") return renderTemplateString(value, context);
  if (Array.isArray(value)) return value.map((item) => renderTemplateValue(item, context));
  if (value && typeof value === "object") {
    const rendered: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      rendered[key] = renderTemplateValue(entry, context);
    }
    return rendered;
  }
  return value;
}

/**
 * Copies visible blocks from a source page into a target page. Used for database
 * template snapshots, applying templates to new records, and duplicating records.
 */
async function copyBlocksBetweenPages(
  db: DbClient,
  input: {
    workspaceId: string;
    sourcePageId: string;
    targetPageId: string;
    actorId: string | null;
    templateContext?: TemplateBlockContext;
  },
): Promise<number> {
  const rows = await listBlocksFlat(db, input.sourcePageId, false);
  if (rows.length === 0) return 0;
  await db.query("DELETE FROM blocks WHERE page_id = $1", [input.targetPageId]);
  const tree = buildBlockTree(rows);
  let copied = 0;
  const insertNode = async (node: ReturnType<typeof buildBlockTree>[number], parentId: string | null) => {
    const blockId = newId("blk");
    const content = input.templateContext
      ? renderTemplateValue(node.content ?? {}, input.templateContext)
      : (node.content ?? {});
    const richText = input.templateContext
      ? renderTemplateValue(node.rich_text ?? [], input.templateContext)
      : (node.rich_text ?? []);
    await db.query(
      `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
      [
        blockId,
        input.workspaceId,
        input.targetPageId,
        parentId,
        node.type,
        JSON.stringify(content),
        JSON.stringify(richText),
        node.position,
        input.actorId,
      ],
    );
    copied += 1;
    for (const child of node.children) await insertNode(child, blockId);
  };
  for (const root of tree) await insertNode(root, null);
  return copied;
}

export async function createRecordInternal(
  ctx: AppContext,
  input: {
    workspaceId: string;
    dataSourceId: string;
    properties: Record<string, unknown>;
    createdBy: string | null;
    templateId?: string | null;
    pageId?: string | null;
    isTemplate?: boolean;
    templateName?: string;
    parentRecordId?: string | null;
    skipAutomation?: boolean;
    actorId?: string | null;
    useDefaultTemplate?: boolean;
    copyBlocksFromPageId?: string | null;
    blocks?: CreatePageInput["blocks"];
  },
): Promise<{ record: RecordRow; page: PageRow }> {
  const { db } = ctx;
  const { database, properties } = await loadDataSource(db, input.dataSourceId, input.workspaceId);
  let propertiesInput = { ...input.properties };
  let template: RecordRow | null = null;
  if (input.templateId) {
    const result = await db.query<RecordRow>(
      "SELECT * FROM records WHERE id = $1 AND data_source_id = $2 AND is_template = true AND deleted_at IS NULL",
      [input.templateId, input.dataSourceId],
    );
    if (!result.rows[0]) throw errors.notFound("Database template not found");
    template = result.rows[0];
  } else if (!input.templateId && input.useDefaultTemplate && !input.isTemplate) {
    const result = await db.query<RecordRow>(
      "SELECT * FROM records WHERE data_source_id = $1 AND is_template = true AND is_default_template = true AND deleted_at IS NULL LIMIT 1",
      [input.dataSourceId],
    );
    template = result.rows[0] ?? null;
  }
  if (template) {
    propertiesInput = { ...template.properties, ...propertiesInput };
  }
  if (input.parentRecordId) {
    const parentRecord = await db.query(
      "SELECT 1 FROM records WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL",
      [input.parentRecordId, input.dataSourceId],
    );
    if (!parentRecord.rows[0]) throw errors.validation("Invalid parent record");
  }
  for (const property of properties) {
    if (
      (property.type === "status" || property.type === "select") &&
      (propertiesInput[property.name] === undefined || propertiesInput[property.name] === null)
    ) {
      const defaultOption = property.config?.defaultOption;
      if (typeof defaultOption === "string" && defaultOption.trim()) {
        propertiesInput[property.name] = defaultOption.trim();
      }
    }
  }
  const validated = await validateRecordInput(db, input.workspaceId, properties, propertiesInput);
  // Ensure title property exists (default "Untitled").
  const titleProperty = properties.find((property) => property.type === "title");
  if (titleProperty && (validated[titleProperty.name] === undefined || validated[titleProperty.name] === null))
    validated[titleProperty.name] = "Untitled";
  const title =
    titleProperty && typeof validated[titleProperty.name] === "string"
      ? (validated[titleProperty.name] as string)
      : "Untitled";
  let wikiDatabase = false;
  if (database.page_id) {
    const parentPage = await db.query<{ layout: Record<string, unknown> }>("SELECT layout FROM pages WHERE id = $1", [
      database.page_id,
    ]);
    const wiki = parentPage.rows[0]?.layout?.wiki as { databaseId?: unknown } | undefined;
    wikiDatabase = wiki?.databaseId === database.id;
  }

  const result = await db.transaction(async (tx) => {
    const parentType = "page";
    const parentId = database.page_id ?? null;
    const page = await createPage(tx, {
      workspaceId: input.workspaceId,
      parentType: parentId ? parentType : "database",
      parentId: parentId ?? database.id,
      title,
      icon: "▤",
      createdBy: input.createdBy,
      blocks:
        input.blocks && input.blocks.length > 0 ? input.blocks : [{ type: "paragraph", content: {}, richText: [] }],
    });
    if (template?.page_id) {
      await copyBlocksBetweenPages(tx, {
        workspaceId: input.workspaceId,
        sourcePageId: template.page_id,
        targetPageId: page.id,
        actorId: input.createdBy,
        templateContext: templateBlockContext(title),
      });
    } else if (input.copyBlocksFromPageId) {
      await copyBlocksBetweenPages(tx, {
        workspaceId: input.workspaceId,
        sourcePageId: input.copyBlocksFromPageId,
        targetPageId: page.id,
        actorId: input.createdBy,
      });
    }
    const recordId = newId("rec");
    const inserted = await tx.query<RecordRow>(
      `INSERT INTO records (id, workspace_id, data_source_id, page_id, properties, created_by, updated_by, is_template, template_name, parent_record_id)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6, $7, $8, $9) RETURNING *`,
      [
        recordId,
        input.workspaceId,
        input.dataSourceId,
        page.id,
        JSON.stringify(validated),
        input.createdBy,
        input.isTemplate ?? false,
        input.templateName ?? null,
        input.parentRecordId ?? null,
      ],
    );
    // Database record pages redirect to their database; wiki pages stay editable pages.
    if (!wikiDatabase) {
      await tx.query("UPDATE pages SET layout = layout || $2::jsonb WHERE id = $1", [
        page.id,
        JSON.stringify({ databaseId: database.id, dataSourceId: input.dataSourceId, recordId }),
      ]);
    }
    return { record: inserted.rows[0]!, page };
  });

  await syncRelationProperties(db, {
    workspaceId: input.workspaceId,
    sourceDataSourceId: input.dataSourceId,
    sourceRecordId: result.record.id,
    changedProperties: validated,
    previousProperties: {},
  });
  await rebuildPageDerivedData(db, result.page);
  await recordAudit(db, {
    workspaceId: input.workspaceId,
    actorId: input.actorId ?? input.createdBy,
    action: "record.created",
    resourceType: "record",
    resourceId: result.record.id,
    metadata: { dataSourceId: input.dataSourceId },
  });
  await publishEvent(db, {
    workspaceId: input.workspaceId,
    type: "page.created",
    aggregateType: "record",
    aggregateId: result.record.id,
    payload: { id: result.record.id, pageId: result.page.id, dataSourceId: input.dataSourceId },
  });
  if (!input.skipAutomation && !input.isTemplate) {
    await runAutomationsForEvent(db, ctx.config, {
      workspaceId: input.workspaceId,
      triggerType: "record.created",
      databaseId: database.id,
      pageId: result.page.id,
      recordId: result.record.id,
      record: validated,
      actorId: input.actorId ?? input.createdBy,
    });
  }
  return result;
}

export function registerDatabaseRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, realtime } = ctx;

  // -------------------------------------------------------------------------
  // Databases
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/databases", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const rows = await db.query<{
      id: string;
      page_id: string | null;
      name: string;
      description: string;
      created_at: string;
      updated_at: string;
      archived_at: string | null;
    }>(
      "SELECT id, page_id, name, description, created_at, updated_at, archived_at FROM databases WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at ASC",
      [wid],
    );
    const sources = await db.query<{ id: string; database_id: string; name: string }>(
      `SELECT ds.id, ds.database_id, ds.name
       FROM data_sources ds JOIN databases d ON d.id = ds.database_id
       WHERE d.workspace_id = $1 ORDER BY ds.position ASC, ds.created_at ASC`,
      [wid],
    );
    const sourcesByDatabase = new Map<string, Array<{ id: string; name: string }>>();
    for (const source of sources.rows) {
      sourcesByDatabase.set(source.database_id, [
        ...(sourcesByDatabase.get(source.database_id) ?? []),
        { id: source.id, name: source.name },
      ]);
    }
    const databases = rows.rows
      .filter((row) => row.page_id && (map.levels.get(row.page_id) ?? "none") !== "none")
      .map((row) => ({
        id: row.id,
        pageId: row.page_id,
        name: row.name,
        description: row.description,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        accessLevel: row.page_id ? map.levels.get(row.page_id) : "none",
        dataSources: sourcesByDatabase.get(row.id) ?? [],
      }));
    return { databases };
  });

  app.post("/api/workspaces/:wid/databases", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z
      .object({
        name: z.string().trim().min(1).max(140),
        parentPageId: z.string().nullable().optional(),
        properties: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(80),
              type: z.string(),
              config: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .optional(),
        views: z
          .array(
            z.object({
              name: z.string().optional(),
              type: z.enum([
                "table",
                "board",
                "gallery",
                "list",
                "calendar",
                "timeline",
                "chart",
                "feed",
                "map",
                "dashboard",
                "form",
              ]),
              config: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .optional(),
      })
      .parse(request.body);
    if (input.parentPageId) {
      const parentAccess = await requirePageAccess(db, {
        workspaceId: wid,
        auth,
        pageId: input.parentPageId,
        action: "edit_content",
      });
      if (parentAccess.page.is_locked) throw errors.forbidden("Parent page is locked");
    } else {
      const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
      if (!map.membership) throw errors.notFound("Workspace not found");
      if (map.role === "guest" || map.role === "restricted")
        throw errors.forbidden("Your role does not allow creating databases at the root");
    }
    const bundle = await createDatabaseInternal(ctx, {
      workspaceId: wid,
      name: input.name,
      parentPageId: input.parentPageId ?? null,
      createdBy: auth.userId,
      ...(input.properties ? { properties: input.properties } : {}),
    });
    // Optional extra views requested at creation.
    if (input.views) {
      const firstDs = bundle.dataSources[0]!;
      for (const view of input.views) {
        const config = view.config ?? {};
        const fullConfig = {
          ...defaultViewConfig(view.type, firstDs.properties as unknown as PropertyDefinition[]),
          ...config,
          type: view.type,
        };
        const validation = validateViewConfig(fullConfig, firstDs.properties as unknown as PropertyDefinition[]);
        if (validation.length > 0) throw errors.validation("Invalid view configuration", validation);
        await db.query(
          "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)",
          [
            newId("viw"),
            wid,
            bundle.database.id,
            firstDs.id,
            view.name ?? view.type,
            view.type,
            JSON.stringify(fullConfig),
            generateFractionalIndex(bundle.views[bundle.views.length - 1]?.position ?? null, null),
            auth.userId,
          ],
        );
      }
    }
    const finalBundle = await loadDatabaseBundle(db, bundle.database.id, wid);
    if (finalBundle.database.page_id)
      await rebuildPageDerivedData(db, await getPageRow(db, finalBundle.database.page_id));
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "database.created",
      resourceType: "database",
      resourceId: finalBundle.database.id,
      metadata: { name: input.name },
    });
    reply.code(201);
    return {
      database: { ...serializableBundle(finalBundle), pageId: finalBundle.database.page_id },
      accessLevel: "full",
    };
  });

  app.get("/api/databases/:databaseId", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { access, database } = await requireDatabasePageAccess(ctx, request, databaseId, "view");
    const bundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    const stats = [];
    for (const ds of bundle.dataSources) {
      const count = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM records WHERE data_source_id = $1 AND deleted_at IS NULL AND archived_at IS NULL AND is_template = false",
        [ds.id],
      );
      stats.push({ dataSourceId: ds.id, recordCount: Number(count.rows[0]?.count ?? 0) });
    }
    const follow = await db.query<{ mode: string }>("SELECT mode FROM follows WHERE page_id = $1 AND user_id = $2", [
      access.page.id,
      access.userId,
    ]);
    const followMode = follow.rows[0] ? (follow.rows[0].mode === "mentions" ? "mentions" : "all") : null;
    return {
      database: serializableBundle(bundle),
      accessLevel: access.level,
      capabilities: {
        canEditContent: canPerform(access.level, "edit_content") && !access.page.is_locked,
        canEditStructure: canPerform(access.level, "edit_structure") && !access.page.is_locked,
        canShare: canPerform(access.level, "share"),
      },
      stats,
      page: {
        id: access.page.id,
        title: access.page.title,
        icon: access.page.icon,
        isLocked: access.page.is_locked,
        teamspaceId: access.page.teamspace_id,
        parentId: access.page.parent_id,
        layout: access.page.layout ?? {},
        following: Boolean(follow.rows[0]),
        followMode,
      },
    };
  });

  app.post("/api/databases/:databaseId/duplicate", async (request, reply) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, access } = await requireDatabasePageAccess(ctx, request, databaseId, "view");
    if (!canPerform(access.level, "edit_content")) throw errors.forbidden("Insufficient permission to duplicate");
    const input = z
      .object({
        name: z.string().trim().min(1).max(140).optional(),
        withContent: z.boolean().default(true),
      })
      .parse(request.body ?? {});
    const sourcePage = await getPageRow(db, access.page.id, database.workspace_id);
    const sourceBundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    const newName = (input.name ?? `${database.name} (copy)`).slice(0, 140);

    const dataSourceMap = new Map<string, string>();
    const propertyMap = new Map<string, string>();
    const viewMap = new Map<string, string>();
    const recordMap = new Map<string, string>();
    for (const dataSource of sourceBundle.dataSources) {
      dataSourceMap.set(dataSource.id, newId("ds"));
      for (const property of dataSource.properties) propertyMap.set(property.id, newId("prp"));
    }
    for (const view of sourceBundle.views) viewMap.set(view.id, newId("viw"));

    const sourceDatabaseRecordIds = new Set<string>();
    const recordsByDataSource = new Map<string, RecordRow[]>();
    for (const dataSource of sourceBundle.dataSources) {
      const allRecords = await db.query<RecordRow>(
        `SELECT * FROM records WHERE data_source_id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND archived_at IS NULL
         ORDER BY position ASC, created_at ASC`,
        [dataSource.id, database.workspace_id],
      );
      for (const record of allRecords.rows) sourceDatabaseRecordIds.add(record.id);
      const copiedRecords = input.withContent
        ? allRecords.rows
        : allRecords.rows.filter((record) => record.is_template);
      recordsByDataSource.set(dataSource.id, copiedRecords);
      for (const record of copiedRecords) recordMap.set(record.id, newId("rec"));
    }

    const newDatabaseId = newId("db");
    const oldWiki =
      sourcePage.layout?.wiki && typeof sourcePage.layout.wiki === "object"
        ? (sourcePage.layout.wiki as Record<string, unknown>)
        : null;
    const isWikiDatabase = Boolean(oldWiki && oldWiki.databaseId === databaseId);
    const newLayout: Record<string, unknown> = {
      ...(sourcePage.layout ?? {}),
      type: "database",
      databaseId: newDatabaseId,
    };
    if (isWikiDatabase && oldWiki) {
      newLayout.wiki = {
        ...oldWiki,
        databaseId: newDatabaseId,
        dataSourceId:
          typeof oldWiki.dataSourceId === "string"
            ? (dataSourceMap.get(oldWiki.dataSourceId) ?? oldWiki.dataSourceId)
            : oldWiki.dataSourceId,
        allPagesViewId:
          typeof oldWiki.allPagesViewId === "string"
            ? (viewMap.get(oldWiki.allPagesViewId) ?? oldWiki.allPagesViewId)
            : oldWiki.allPagesViewId,
        ownedByViewId:
          typeof oldWiki.ownedByViewId === "string"
            ? (viewMap.get(oldWiki.ownedByViewId) ?? oldWiki.ownedByViewId)
            : oldWiki.ownedByViewId,
      };
    } else {
      delete newLayout.wiki;
    }

    const remapPropertyConfig = (config: Record<string, unknown>): Record<string, unknown> => {
      const next = { ...config };
      if (typeof next.dataSourceId === "string" && dataSourceMap.has(next.dataSourceId)) {
        next.dataSourceId = dataSourceMap.get(next.dataSourceId);
      }
      if (typeof next.syncedPropertyId === "string" && propertyMap.has(next.syncedPropertyId)) {
        next.syncedPropertyId = propertyMap.get(next.syncedPropertyId);
      }
      if (typeof next.relationPropertyId === "string" && propertyMap.has(next.relationPropertyId)) {
        next.relationPropertyId = propertyMap.get(next.relationPropertyId);
      }
      if (typeof next.targetPropertyId === "string" && propertyMap.has(next.targetPropertyId)) {
        next.targetPropertyId = propertyMap.get(next.targetPropertyId);
      }
      return next;
    };

    const remapRecordProperties = (
      properties: Record<string, unknown>,
      dataSourceProperties: Array<{ name: string; type: string }>,
    ): Record<string, unknown> => {
      const result: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(properties)) {
        const property = dataSourceProperties.find((item) => item.name === name);
        if (property?.type === "relation" && Array.isArray(value)) {
          const remapped: string[] = [];
          for (const item of value) {
            if (typeof item !== "string") continue;
            if (recordMap.has(item)) remapped.push(recordMap.get(item)!);
            else if (!sourceDatabaseRecordIds.has(item)) remapped.push(item);
          }
          result[name] = remapped;
        } else {
          result[name] = value;
        }
      }
      return result;
    };

    const parentType: "workspace" | "page" =
      sourcePage.parent_type === "page" && sourcePage.parent_id ? "page" : "workspace";
    const parentId = parentType === "page" ? sourcePage.parent_id : null;

    const created = await db.transaction(async (tx) => {
      const newPage = await createPage(tx, {
        workspaceId: database.workspace_id,
        parentType,
        parentId,
        title: newName,
        icon: sourcePage.icon ?? "▦",
        cover: sourcePage.cover,
        layout: newLayout,
        teamspaceId: sourcePage.teamspace_id,
        createdBy: access.userId,
      });
      await copyBlocksBetweenPages(tx, {
        workspaceId: database.workspace_id,
        sourcePageId: sourcePage.id,
        targetPageId: newPage.id,
        actorId: access.userId,
      });
      await tx.query(
        "INSERT INTO databases (id, workspace_id, page_id, name, description, created_by, task_config) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)",
        [
          newDatabaseId,
          database.workspace_id,
          newPage.id,
          newName,
          database.description ?? "",
          access.userId,
          database.task_config ? JSON.stringify(database.task_config) : null,
        ],
      );

      for (const dataSource of sourceBundle.dataSources) {
        const newDataSourceId = dataSourceMap.get(dataSource.id)!;
        await tx.query(
          "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
          [newDataSourceId, database.workspace_id, newDatabaseId, dataSource.name, dataSource.position, access.userId],
        );
        for (const property of dataSource.properties) {
          await tx.query(
            "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
            [
              propertyMap.get(property.id)!,
              database.workspace_id,
              newDataSourceId,
              property.name,
              property.type,
              JSON.stringify(remapPropertyConfig(property.config ?? {})),
              property.position,
            ],
          );
        }
        const rules = await tx.query<{ property_id: string; level: string; created_by: string | null }>(
          "SELECT property_id, level, created_by FROM page_access_rules WHERE data_source_id = $1 AND workspace_id = $2",
          [dataSource.id, database.workspace_id],
        );
        for (const rule of rules.rows) {
          const newPropertyId = propertyMap.get(rule.property_id);
          if (!newPropertyId) continue;
          await tx.query(
            "INSERT INTO page_access_rules (id, workspace_id, data_source_id, property_id, level, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
            [newId("par"), database.workspace_id, newDataSourceId, newPropertyId, rule.level, rule.created_by],
          );
        }
      }

      for (const view of sourceBundle.views) {
        const newDataSourceId = view.data_source_id
          ? (dataSourceMap.get(view.data_source_id) ?? view.data_source_id)
          : null;
        await tx.query(
          "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, is_default, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)",
          [
            viewMap.get(view.id)!,
            database.workspace_id,
            newDatabaseId,
            newDataSourceId,
            view.name,
            view.type,
            JSON.stringify(view.config ?? {}),
            view.position,
            view.is_default ?? false,
            access.userId,
          ],
        );
      }

      const newRecordPages: PageRow[] = [];
      const copiedRecordProperties = new Map<string, Record<string, unknown>>();
      for (const dataSource of sourceBundle.dataSources) {
        const newDataSourceId = dataSourceMap.get(dataSource.id)!;
        const titleProperty = dataSource.properties.find((property) => property.type === "title");
        for (const record of recordsByDataSource.get(dataSource.id) ?? []) {
          const newRecordId = recordMap.get(record.id)!;
          const sourceRecordPage = record.page_id
            ? await getPageRow(tx, record.page_id, database.workspace_id).catch(() => null)
            : null;
          const rawTitle = titleProperty ? record.properties[titleProperty.name] : null;
          const title =
            typeof rawTitle === "string" && rawTitle.trim()
              ? rawTitle.slice(0, 300)
              : sourceRecordPage?.title || "Untitled";
          const newRecordPage = await createPage(tx, {
            workspaceId: database.workspace_id,
            parentType: "page",
            parentId: newPage.id,
            title,
            icon: sourceRecordPage?.icon ?? "▤",
            cover: sourceRecordPage?.cover ?? null,
            layout: isWikiDatabase
              ? {}
              : { databaseId: newDatabaseId, dataSourceId: newDataSourceId, recordId: newRecordId },
            teamspaceId: sourcePage.teamspace_id,
            createdBy: access.userId,
            isTemplate: record.is_template,
          });
          if (sourceRecordPage) {
            await copyBlocksBetweenPages(tx, {
              workspaceId: database.workspace_id,
              sourcePageId: sourceRecordPage.id,
              targetPageId: newRecordPage.id,
              actorId: access.userId,
            });
          }
          const properties = remapRecordProperties(record.properties ?? {}, dataSource.properties);
          copiedRecordProperties.set(newRecordId, properties);
          const newParentRecordId = record.parent_record_id ? (recordMap.get(record.parent_record_id) ?? null) : null;
          await tx.query(
            `INSERT INTO records (id, workspace_id, data_source_id, page_id, properties, position, created_by, updated_by, is_template, template_name, is_default_template, parent_record_id)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7, $8, $9, $10, $11)`,
            [
              newRecordId,
              database.workspace_id,
              newDataSourceId,
              newRecordPage.id,
              JSON.stringify(properties),
              record.position,
              access.userId,
              record.is_template,
              record.template_name ?? null,
              record.is_default_template ?? false,
              newParentRecordId,
            ],
          );
          newRecordPages.push(newRecordPage);
        }
      }

      const copiedSourceRecordIds = [...recordMap.keys()];
      if (copiedSourceRecordIds.length > 0) {
        const dependencies = await tx.query<{
          record_id: string;
          depends_on_record_id: string;
          relation_type: string;
        }>(
          "SELECT record_id, depends_on_record_id, relation_type FROM record_dependencies WHERE record_id = ANY($1::text[])",
          [copiedSourceRecordIds],
        );
        for (const dependency of dependencies.rows) {
          const newRecordId = recordMap.get(dependency.record_id);
          const newDependsOnId = recordMap.get(dependency.depends_on_record_id);
          if (!newRecordId || !newDependsOnId) continue;
          await tx.query(
            "INSERT INTO record_dependencies (record_id, depends_on_record_id, relation_type) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
            [newRecordId, newDependsOnId, dependency.relation_type],
          );
        }
      }

      for (const dataSource of sourceBundle.dataSources) {
        const newDataSourceId = dataSourceMap.get(dataSource.id)!;
        for (const record of recordsByDataSource.get(dataSource.id) ?? []) {
          const newRecordId = recordMap.get(record.id)!;
          await syncRelationProperties(tx, {
            workspaceId: database.workspace_id,
            sourceDataSourceId: newDataSourceId,
            sourceRecordId: newRecordId,
            changedProperties: copiedRecordProperties.get(newRecordId) ?? {},
            previousProperties: {},
          });
        }
      }

      return { newPage, newRecordPages };
    });

    await rebuildPageDerivedData(db, created.newPage);
    for (const recordPage of created.newRecordPages) {
      await rebuildPageDerivedData(db, recordPage);
    }
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "database.duplicated",
      resourceType: "database",
      resourceId: newDatabaseId,
      metadata: { sourceId: databaseId, withContent: input.withContent, name: newName },
    });
    await publishEvent(db, {
      workspaceId: database.workspace_id,
      type: "page.created",
      aggregateType: "page",
      aggregateId: created.newPage.id,
      payload: { id: created.newPage.id, duplicatedFrom: sourcePage.id, databaseId: newDatabaseId },
    });
    const newBundle = await loadDatabaseBundle(db, newDatabaseId, database.workspace_id);
    reply.code(201);
    return {
      database: { ...serializableBundle(newBundle), pageId: created.newPage.id },
      accessLevel: "full",
    };
  });

  app.patch("/api/databases/:databaseId", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, access } = await requireDatabasePageAccess(ctx, request, databaseId, "edit_content");
    const input = z
      .object({
        name: z.string().trim().min(1).max(140).optional(),
        description: z.string().max(2000).optional(),
      })
      .parse(request.body);
    if (input.name !== undefined && !canPerform(access.level, "edit_structure")) {
      // Renaming the database is a structural change.
      throw errors.forbidden("Insufficient permission to rename the database");
    }
    const updated = await db.query(
      "UPDATE databases SET name = COALESCE($2, name), description = COALESCE($3, description), updated_at = now() WHERE id = $1 RETURNING *",
      [databaseId, input.name ?? null, input.description ?? null],
    );
    if (input.name && access.page) {
      await db.query("UPDATE pages SET title = $2, updated_at = now() WHERE id = $1", [access.page.id, input.name]);
      await rebuildPageDerivedData(db, { ...access.page, title: input.name });
    }
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "database.updated",
      resourceType: "database",
      resourceId: databaseId,
    });
    return { database: updated.rows[0] };
  });

  app.delete("/api/databases/:databaseId", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, access } = await requireDatabasePageAccess(ctx, request, databaseId, "edit_structure");
    await db.query("UPDATE databases SET archived_at = now(), updated_at = now() WHERE id = $1", [databaseId]);
    if (database.page_id) {
      await db.query("UPDATE pages SET in_trash = true, trashed_at = now(), updated_at = now() WHERE id = $1", [
        database.page_id,
      ]);
    }
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "database.deleted",
      resourceType: "database",
      resourceId: databaseId,
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Data sources
  // -------------------------------------------------------------------------
  app.post("/api/databases/:databaseId/data-sources", async (request, reply) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, access } = await requireDatabasePageAccess(ctx, request, databaseId, "edit_structure");
    const input = z
      .object({
        name: z.string().trim().min(1).max(140),
        properties: z
          .array(
            z.object({
              name: z.string().trim().min(1).max(80),
              type: z.string(),
              config: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .default([{ name: "Name", type: "title" }]),
      })
      .parse(request.body);
    const existing = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM data_sources WHERE database_id = $1",
      [databaseId],
    );
    const dsId = newId("ds");
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO data_sources (id, workspace_id, database_id, name, position, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
        [dsId, database.workspace_id, databaseId, input.name, Number(existing.rows[0]?.count ?? 0), access.userId],
      );
      let titleCount = 0;
      let position = 0;
      for (const spec of input.properties) {
        if (!isValidPropertyType(spec.type)) throw errors.validation(`Invalid type: ${spec.type}`);
        if (spec.type === "title") titleCount += 1;
        await tx.query(
          "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
          [
            newId("prp"),
            database.workspace_id,
            dsId,
            spec.name,
            spec.type,
            JSON.stringify(spec.config ?? {}),
            position,
          ],
        );
        position += 1;
      }
      if (titleCount !== 1) throw errors.validation("Data source requires exactly one title property");
    });
    const props = await db.query<PropertyRow>(
      "SELECT * FROM database_properties WHERE data_source_id = $1 ORDER BY position",
      [dsId],
    );
    const tableConfig = defaultViewConfig("table", props.rows as unknown as PropertyDefinition[]);
    await db.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, $5, 'table', $6::jsonb, $7, $8)",
      [
        newId("viw"),
        database.workspace_id,
        databaseId,
        dsId,
        input.name,
        JSON.stringify(tableConfig),
        `z${Date.now()}`,
        access.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "data_source.created",
      resourceType: "data_source",
      resourceId: dsId,
    });
    reply.code(201);
    return { dataSource: { id: dsId, databaseId, name: input.name, properties: props.rows } };
  });

  app.patch("/api/data-sources/:dataSourceId", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "edit_structure");
    const input = z.object({ name: z.string().trim().min(1).max(140) }).parse(request.body);
    await db.query("UPDATE data_sources SET name = $2, updated_at = now() WHERE id = $1", [dataSourceId, input.name]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "data_source.updated",
      resourceType: "data_source",
      resourceId: dataSourceId,
    });
    return { ok: true };
  });

  app.delete("/api/data-sources/:dataSourceId", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "edit_structure");
    const count = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM data_sources WHERE database_id = $1",
      [database.id],
    );
    if (Number(count.rows[0]?.count ?? 0) <= 1) throw errors.validation("Database needs at least one data source");
    await db.query("DELETE FROM data_sources WHERE id = $1", [dataSourceId]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "data_source.deleted",
      resourceType: "data_source",
      resourceId: dataSourceId,
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Properties
  // -------------------------------------------------------------------------
  app.post("/api/data-sources/:dataSourceId/properties", async (request, reply) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { dataSource, database, properties, access } = await requireDataSourcePageAccess(
      ctx,
      request,
      dataSourceId,
      "edit_structure",
    );
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        type: z.string(),
        config: z.record(z.string(), z.unknown()).default({}),
      })
      .parse(request.body);
    if (!isValidPropertyType(input.type)) throw errors.validation(`Invalid property type: ${input.type}`);
    if (input.type === "title" && properties.some((property) => property.type === "title"))
      throw errors.validation("A title property already exists");
    if (properties.some((property) => property.name.toLowerCase() === input.name.toLowerCase()))
      throw errors.conflict("A property with this name already exists");
    if (input.type === "formula") {
      if (typeof input.config.expression !== "string" || input.config.expression.trim() === "")
        throw errors.validation("Formula requires expression");
      const parsed = await import("@lume/core").then((core) => core.tryParseFormula(String(input.config.expression)));
      if (!parsed.ok) throw errors.validation(`Invalid expression: ${parsed.error.message}`);
      validateFormulaDisplayConfig(input.config);
    }
    if (input.type === "rollup") {
      const relation = properties.find(
        (property) =>
          property.name === input.config.relationPropertyId || property.id === input.config.relationPropertyId,
      );
      if (relation?.type !== "relation") throw errors.validation("Rollup requires a valid relationPropertyId");
      if (typeof input.config.targetPropertyId !== "string" || typeof input.config.function !== "string")
        throw errors.validation("Rollup requires targetPropertyId and function");
    }
    if (input.type === "relation") {
      if (typeof input.config.dataSourceId !== "string") throw errors.validation("Relation requires dataSourceId");
      const target = await db.query<DataSourceRow>("SELECT * FROM data_sources WHERE id = $1 AND workspace_id = $2", [
        input.config.dataSourceId,
        database.workspace_id,
      ]);
      if (!target.rows[0]) throw errors.validation("Relation target data source not found");
    }
    const propertyId = newId("prp");
    const maxOrder = await db.query<{ max: number | null }>(
      "SELECT max(position) AS max FROM database_properties WHERE data_source_id = $1",
      [dataSourceId],
    );
    let config = { ...input.config };
    await db.transaction(async (tx) => {
      let reversePropertyId: string | null = null;
      if (
        input.type === "relation" &&
        config.type === "dual_property" &&
        typeof config.dataSourceId === "string" &&
        config.dataSourceId !== dataSourceId
      ) {
        const targetDs = await tx.query<DataSourceRow>("SELECT * FROM data_sources WHERE id = $1", [
          config.dataSourceId,
        ]);
        if (targetDs.rows[0]) {
          if (typeof config.syncedPropertyId === "string") {
            const existing = await tx.query<PropertyRow>(
              "SELECT * FROM database_properties WHERE data_source_id = $1 AND (id = $2 OR name = $2)",
              [config.dataSourceId, config.syncedPropertyId],
            );
            if (existing.rows[0]) reversePropertyId = existing.rows[0].id;
          } else {
            reversePropertyId = newId("prp");
            const reverseNameBase =
              typeof config.relationName === "string" && config.relationName.trim() !== ""
                ? config.relationName.trim()
                : dataSource.name;
            let reverseName = reverseNameBase;
            let suffix = 2;
            while (
              (
                await tx.query(
                  "SELECT 1 FROM database_properties WHERE data_source_id = $1 AND lower(name) = lower($2)",
                  [config.dataSourceId, reverseName],
                )
              ).rows[0]
            ) {
              reverseName = `${reverseNameBase} ${suffix}`;
              suffix += 1;
            }
            const reverseMax = await tx.query<{ max: number | null }>(
              "SELECT max(position) AS max FROM database_properties WHERE data_source_id = $1",
              [config.dataSourceId],
            );
            await tx.query(
              "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, 'relation', $5::jsonb, $6)",
              [
                reversePropertyId,
                database.workspace_id,
                config.dataSourceId,
                reverseName,
                JSON.stringify({
                  dataSourceId,
                  type: "dual_property",
                  syncedPropertyId: propertyId,
                }),
                (reverseMax.rows[0]?.max ?? 0) + 1,
              ],
            );
            config = { ...config, syncedPropertyId: reversePropertyId };
          }
        }
      }
      if (reversePropertyId && typeof config.syncedPropertyId !== "string") config.syncedPropertyId = reversePropertyId;
      await tx.query(
        "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
        [
          propertyId,
          database.workspace_id,
          dataSourceId,
          input.name,
          input.type,
          JSON.stringify(config),
          (maxOrder.rows[0]?.max ?? -1) + 1,
        ],
      );
      const views = await tx.query<{ id: string; config: Record<string, unknown> }>(
        "SELECT id, config FROM views WHERE data_source_id = $1",
        [dataSourceId],
      );
      for (const view of views.rows) {
        const viewConfig = { ...(view.config ?? {}) };
        const visible = Array.isArray(viewConfig.visibleProperties)
          ? (viewConfig.visibleProperties as unknown[]).map(String)
          : [];
        if (!visible.includes(input.name)) visible.push(input.name);
        viewConfig.visibleProperties = visible;
        if (viewConfig.form && typeof viewConfig.form === "object") {
          const form = { ...(viewConfig.form as Record<string, unknown>) };
          const fields = Array.isArray(form.fields) ? (form.fields as unknown[]).map(String) : [];
          if (!fields.includes(input.name)) fields.push(input.name);
          form.fields = fields;
          viewConfig.form = form;
        }
        await tx.query("UPDATE views SET config = $2::jsonb WHERE id = $1", [view.id, JSON.stringify(viewConfig)]);
      }
    });
    if (access.page)
      await publishEvent(db, {
        workspaceId: database.workspace_id,
        type: "data_source.updated",
        aggregateType: "data_source",
        aggregateId: dataSourceId,
        payload: { id: dataSourceId, propertyAdded: input.name },
      });
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "property.created",
      resourceType: "property",
      resourceId: propertyId,
      metadata: { name: input.name, type: input.type },
    });
    reply.code(201);
    return {
      property: { id: propertyId, dataSourceId, name: input.name, type: input.type, config },
    };
  });

  app.post("/api/data-sources/:dataSourceId/properties/reorder", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "edit_structure");
    const input = z.object({ order: z.array(z.string().min(1)).min(1) }).parse(request.body);
    const rows = await db.query<{ id: string; name: string }>(
      "SELECT id, name FROM database_properties WHERE data_source_id = $1 ORDER BY position ASC, created_at ASC",
      [dataSourceId],
    );
    const existing = new Set(rows.rows.map((row) => row.id));
    const unique = new Set(input.order);
    if (unique.size !== input.order.length || rows.rows.length !== input.order.length) {
      throw errors.validation("Order must include every property exactly once");
    }
    for (const id of input.order) {
      if (!existing.has(id)) throw errors.validation("Order references an unknown property");
    }
    const nameById = new Map(rows.rows.map((row) => [row.id, row.name]));
    const orderedNames = input.order.map((id) => nameById.get(id)!);
    await db.transaction(async (tx) => {
      for (let index = 0; index < input.order.length; index += 1) {
        await tx.query(
          "UPDATE database_properties SET position = $2, updated_at = now() WHERE id = $1 AND data_source_id = $3",
          [input.order[index], index, dataSourceId],
        );
      }
      const views = await tx.query<{ id: string; config: Record<string, unknown> }>(
        "SELECT id, config FROM views WHERE data_source_id = $1",
        [dataSourceId],
      );
      for (const view of views.rows) {
        const viewConfig = { ...(view.config ?? {}) };
        if (Array.isArray(viewConfig.visibleProperties)) {
          const visible = new Set((viewConfig.visibleProperties as unknown[]).map(String));
          viewConfig.visibleProperties = orderedNames.filter((name) => visible.has(name));
          await tx.query("UPDATE views SET config = $2::jsonb WHERE id = $1", [view.id, JSON.stringify(viewConfig)]);
        }
      }
    });
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "property.reordered",
      resourceType: "data_source",
      resourceId: dataSourceId,
      metadata: { order: orderedNames },
    });
    return { ok: true, order: orderedNames };
  });

  app.patch("/api/database-properties/:propertyId", async (request) => {
    const { propertyId } = z.object({ propertyId: z.string() }).parse(request.params);
    const prop = await db.query<PropertyRow>("SELECT * FROM database_properties WHERE id = $1", [propertyId]);
    if (!prop.rows[0]) throw errors.notFound("Property not found");
    const { dataSource, database, properties, access } = await requireDataSourcePageAccess(
      ctx,
      request,
      prop.rows[0].data_source_id,
      "edit_structure",
    );
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const current = prop.rows[0];
    if (input.name && input.name !== current.name) {
      const duplicate = properties.some(
        (property) => property.id !== propertyId && property.name.toLowerCase() === input.name!.toLowerCase(),
      );
      if (duplicate) throw errors.conflict("A property with this name already exists");
    }
    const nextConfig = input.config ? { ...current.config, ...input.config } : current.config;
    if (current.type === "formula" && typeof nextConfig.expression === "string") {
      const core = await import("@lume/core");
      const parsed = core.tryParseFormula(nextConfig.expression);
      if (!parsed.ok) throw errors.validation(`Invalid expression: ${parsed.error.message}`);
    }
    if (current.type === "formula") validateFormulaDisplayConfig(nextConfig);
    if (current.type === "relation" && typeof nextConfig.maxItems === "number" && nextConfig.maxItems < 0)
      throw errors.validation("Invalid maxItems");
    await db.transaction(async (tx) => {
      const nextName = input.name ?? current.name;
      await tx.query("UPDATE database_properties SET name = $2, config = $3::jsonb, updated_at = now() WHERE id = $1", [
        propertyId,
        nextName,
        JSON.stringify(nextConfig),
      ]);
      if (nextName !== current.name) {
        // Rewrite formulas in the same data source so prop("old") keeps working (FUN-061 rename safety).
        const formulas = await tx.query<PropertyRow>(
          "SELECT * FROM database_properties WHERE data_source_id = $1 AND type = 'formula'",
          [dataSource.id],
        );
        for (const formula of formulas.rows) {
          const expression = String(formula.config.expression ?? "");
          const escapedOld = current.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const rewritten = expression.replace(
            new RegExp(`prop\\(\\s*"${escapedOld}"\\s*\\)`, "g"),
            `prop("${nextName}")`,
          );
          if (rewritten !== expression) {
            await tx.query(
              "UPDATE database_properties SET config = jsonb_set(config, '{expression}', to_jsonb($2::text)) WHERE id = $1",
              [formula.id, rewritten],
            );
          }
        }
      }
    });
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "property.updated",
      resourceType: "property",
      resourceId: propertyId,
    });
    return {
      ok: true,
      property: {
        id: propertyId,
        dataSourceId: current.data_source_id,
        name: input.name ?? current.name,
        type: current.type,
        config: nextConfig,
      },
    };
  });

  app.delete("/api/database-properties/:propertyId", async (request) => {
    const { propertyId } = z.object({ propertyId: z.string() }).parse(request.params);
    const prop = await db.query<PropertyRow>("SELECT * FROM database_properties WHERE id = $1", [propertyId]);
    if (!prop.rows[0]) throw errors.notFound("Property not found");
    const { database, properties, access } = await requireDataSourcePageAccess(
      ctx,
      request,
      prop.rows[0].data_source_id,
      "edit_structure",
    );
    if (prop.rows[0].type === "title") throw errors.validation("The title property cannot be removed");
    const dependents = properties.filter(
      (property) =>
        property.type === "formula" && String(property.config.expression ?? "").includes(`"${prop.rows[0]!.name}"`),
    );
    if (dependents.length > 0) {
      throw errors.validation(
        "Property referenced by a formula; update the formulas before removing it",
        dependents.map((property) => property.name),
      );
    }
    await db.query("DELETE FROM database_properties WHERE id = $1", [propertyId]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "property.deleted",
      resourceType: "property",
      resourceId: propertyId,
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Records
  // -------------------------------------------------------------------------
  app.get("/api/data-sources/:dataSourceId/records", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access, dataSource, properties } = await requireDataSourcePageAccess(
      ctx,
      request,
      dataSourceId,
      "view",
    );
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).optional(),
        cursor: z.string().optional(),
        filter: z.string().optional(),
        sorts: z.string().optional(),
        templates: z
          .preprocess(
            (value) => (typeof value === "string" ? ["true", "1"].includes(value.toLowerCase()) : value),
            z.boolean(),
          )
          .optional(),
      })
      .parse(request.query);
    if (query.templates) {
      const templates = await db.query<RecordRow>(
        "SELECT * FROM records WHERE data_source_id = $1 AND is_template = true AND deleted_at IS NULL ORDER BY created_at",
        [dataSourceId],
      );
      return {
        dataSourceId,
        schema: { id: dataSource.id, name: dataSource.name, properties },
        templates: templates.rows.map((row) => ({
          id: row.id,
          name: row.template_name ?? "Template",
          properties: row.properties,
          pageId: row.page_id,
          isDefault: row.is_default_template === true,
        })),
      };
    }
    let filter: FilterNode | null = null;
    if (query.filter) {
      try {
        filter = JSON.parse(query.filter) as FilterNode;
      } catch {
        throw errors.validation("Invalid filter JSON");
      }
    }
    let sorts: SortSpec[] | undefined;
    if (query.sorts) {
      try {
        sorts = JSON.parse(query.sorts) as SortSpec[];
      } catch {
        throw errors.validation("Invalid sorts JSON");
      }
    }
    const result = await queryDataSource(db, {
      workspaceId: database.workspace_id,
      dataSourceId,
      filter,
      ...(sorts ? { sorts } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
    });
    return {
      dataSourceId,
      accessLevel: access.level,
      schema: { id: dataSource.id, name: dataSource.name, properties },
      ...result,
    };
  });

  app.post("/api/data-sources/:dataSourceId/records", async (request, reply) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "edit_content");
    if (access.page.is_locked) throw errors.forbidden("Database is locked");
    const input = z
      .object({
        properties: z.record(z.string(), z.unknown()).default({}),
        templateId: z.string().nullable().optional(),
        parentRecordId: z.string().nullable().optional(),
      })
      .parse(request.body);
    const created = await createRecordInternal(ctx, {
      workspaceId: database.workspace_id,
      dataSourceId,
      properties: input.properties,
      createdBy: access.userId,
      templateId: input.templateId,
      useDefaultTemplate: input.templateId === undefined,
      parentRecordId: input.parentRecordId ?? null,
      actorId: access.userId,
    });
    reply.code(201);
    return {
      record: recordJson(created.record, created.page),
      page: { id: created.page.id, title: created.page.title },
    };
  });

  app.post("/api/data-sources/:dataSourceId/merge-csv", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const mergeColumnSchema = z.object({
      column: z.string().min(1).max(200),
      action: z.enum(["existing", "create", "skip"]),
      propertyName: z.string().trim().min(1).max(80).optional(),
      type: z.enum(["rich_text", "number", "checkbox", "date", "url", "email", "phone"]).optional(),
    });
    const input = z
      .object({
        csv: z.string().min(1).max(1_500_000),
        columns: z.array(mergeColumnSchema).min(1).max(200),
      })
      .parse(request.body);
    const needsStructure = input.columns.some((column) => column.action === "create");
    const { database, properties, access } = await requireDataSourcePageAccess(
      ctx,
      request,
      dataSourceId,
      needsStructure ? "edit_structure" : "edit_content",
    );
    if (access.page.is_locked) throw errors.forbidden("Database is locked");
    let parsed: ReturnType<typeof parseCsv>;
    try {
      parsed = parseCsv(input.csv);
    } catch (caught) {
      throw errors.validation(caught instanceof Error ? caught.message : "Invalid CSV");
    }
    if (parsed.headers.length === 0) throw errors.validation("CSV is empty");
    if (parsed.rows.length === 0) throw errors.validation("CSV has no data rows");
    if (parsed.rows.length > 5000) throw errors.validation("CSV can include up to 5,000 rows");

    const headerSet = new Set(parsed.headers);
    const mappingByColumn = new Map<string, z.infer<typeof mergeColumnSchema>>();
    for (const column of input.columns) {
      if (!headerSet.has(column.column)) throw errors.validation(`Unknown CSV column: ${column.column}`);
      if (mappingByColumn.has(column.column))
        throw errors.validation(`Duplicate mapping for CSV column: ${column.column}`);
      mappingByColumn.set(column.column, column);
    }
    for (const header of parsed.headers) {
      if (!mappingByColumn.has(header)) mappingByColumn.set(header, { column: header, action: "skip" });
    }

    const writableTypes = new Set([
      "title",
      "rich_text",
      "number",
      "checkbox",
      "date",
      "url",
      "email",
      "phone",
      "select",
      "status",
      "multi_select",
      "relation",
    ]);
    const newPropertyTypes = ["rich_text", "number", "checkbox", "date", "url", "email", "phone"] as const;
    const titleProperty = properties.find((property) => property.type === "title");
    if (!titleProperty) throw errors.validation("Data source has no title property");
    const targets = new Map<string, { property: PropertyDefinitionRow; isNew: boolean }>();
    const newProperties: PropertyDefinitionRow[] = [];
    const usedExisting = new Set<string>();
    const usedNewNames = new Set<string>();
    let maxOrder = properties.reduce((max, property) => Math.max(max, property.position), -1);
    let titleMapped = false;
    for (const header of parsed.headers) {
      const mapping = mappingByColumn.get(header)!;
      if (mapping.action === "skip") continue;
      const propertyName = (mapping.propertyName ?? (mapping.action === "create" ? header : "")).trim();
      if (!propertyName) throw errors.validation(`Choose a property for CSV column "${header}"`);
      if (mapping.action === "existing") {
        const property = properties.find((item) => item.name === propertyName);
        if (!property) throw errors.validation(`Property not found: ${propertyName}`);
        if (!writableTypes.has(property.type)) {
          throw errors.validation(`Property "${property.name}" (${property.type}) cannot receive CSV values`);
        }
        if (usedExisting.has(property.name)) {
          throw errors.validation(`Property "${property.name}" is mapped more than once`);
        }
        usedExisting.add(property.name);
        if (property.type === "title") titleMapped = true;
        targets.set(header, { property, isNew: false });
      } else {
        const type = mapping.type ?? "rich_text";
        if (!newPropertyTypes.includes(type)) throw errors.validation(`Invalid property type: ${type}`);
        if (
          properties.some((property) => property.name.toLowerCase() === propertyName.toLowerCase()) ||
          usedNewNames.has(propertyName.toLowerCase())
        ) {
          throw errors.conflict(`A property named "${propertyName}" already exists`);
        }
        usedNewNames.add(propertyName.toLowerCase());
        const property: PropertyDefinitionRow = {
          id: newId("prp"),
          name: propertyName,
          type,
          config: {},
          position: ++maxOrder,
        };
        newProperties.push(property);
        targets.set(header, { property, isNew: true });
      }
    }
    if (!titleMapped) throw errors.validation(`Map a CSV column to the title property "${titleProperty.name}"`);

    const convertValue = (property: PropertyDefinitionRow, raw: string): unknown => {
      switch (property.type) {
        case "number": {
          const trimmed = raw.trim();
          if (trimmed === "") return null;
          const parsedNumber = Number(trimmed);
          if (!Number.isFinite(parsedNumber)) throw new Error("number must be a finite number");
          return parsedNumber;
        }
        case "checkbox": {
          const trimmed = raw.trim().toLowerCase();
          if (trimmed === "") return false;
          if (["true", "1", "yes", "y"].includes(trimmed)) return true;
          if (["false", "0", "no", "n"].includes(trimmed)) return false;
          throw new Error("checkbox must be true or false");
        }
        case "date": {
          const trimmed = raw.trim();
          if (trimmed === "") return null;
          const usDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
          if (usDate) return `${usDate[3]}-${usDate[1]!.padStart(2, "0")}-${usDate[2]!.padStart(2, "0")}`;
          return trimmed;
        }
        case "multi_select":
        case "relation":
          return raw.trim() === ""
            ? []
            : raw
                .split(/[;|]/)
                .map((item) => item.trim())
                .filter(Boolean);
        case "url":
        case "email":
        case "phone":
          return raw.trim();
        default:
          return raw;
      }
    };

    const allProperties = [...properties, ...newProperties];
    const prepared: Array<Record<string, unknown>> = [];
    for (const [index, row] of parsed.rows.entries()) {
      const props: Record<string, unknown> = {};
      for (const header of parsed.headers) {
        const target = targets.get(header);
        if (!target) continue;
        try {
          props[target.property.name] = convertValue(target.property, row[header] ?? "");
        } catch (caught) {
          throw errors.validation(
            `Row ${index + 2}, column "${header}": ${caught instanceof Error ? caught.message : "Invalid value"}`,
          );
        }
      }
      try {
        prepared.push(await validateRecordInput(db, database.workspace_id, allProperties, props));
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : "Invalid row";
        const details =
          caught && typeof caught === "object" && "details" in caught
            ? (caught as { details?: unknown }).details
            : undefined;
        throw errors.validation(`Row ${index + 2}: ${message}`, details);
      }
    }

    if (newProperties.length > 0) {
      await db.transaction(async (tx) => {
        for (const property of newProperties) {
          await tx.query(
            "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)",
            [
              property.id,
              database.workspace_id,
              dataSourceId,
              property.name,
              property.type,
              JSON.stringify(property.config ?? {}),
              property.position,
            ],
          );
        }
        const views = await tx.query<{ id: string; config: Record<string, unknown> }>(
          "SELECT id, config FROM views WHERE data_source_id = $1",
          [dataSourceId],
        );
        for (const view of views.rows) {
          const viewConfig = { ...(view.config ?? {}) };
          const visible = Array.isArray(viewConfig.visibleProperties)
            ? (viewConfig.visibleProperties as unknown[]).map(String)
            : [];
          for (const property of newProperties) if (!visible.includes(property.name)) visible.push(property.name);
          viewConfig.visibleProperties = visible;
          if (viewConfig.form && typeof viewConfig.form === "object") {
            const form = { ...(viewConfig.form as Record<string, unknown>) };
            const fields = Array.isArray(form.fields) ? (form.fields as unknown[]).map(String) : [];
            for (const property of newProperties) if (!fields.includes(property.name)) fields.push(property.name);
            form.fields = fields;
            viewConfig.form = form;
          }
          await tx.query("UPDATE views SET config = $2::jsonb WHERE id = $1", [view.id, JSON.stringify(viewConfig)]);
        }
      });
      for (const property of newProperties) {
        await recordAudit(db, {
          workspaceId: database.workspace_id,
          actorId: access.userId,
          action: "property.created",
          resourceType: "property",
          resourceId: property.id,
          metadata: { name: property.name, type: property.type, source: "csv_merge" },
        });
      }
      if (access.page) {
        await publishEvent(db, {
          workspaceId: database.workspace_id,
          type: "data_source.updated",
          aggregateType: "data_source",
          aggregateId: dataSourceId,
          payload: { id: dataSourceId, propertiesAdded: newProperties.map((property) => property.name) },
        });
      }
    }

    for (const propertiesInput of prepared) {
      await createRecordInternal(ctx, {
        workspaceId: database.workspace_id,
        dataSourceId,
        properties: propertiesInput,
        createdBy: access.userId,
        actorId: access.userId,
      });
    }
    const createdProperties = newProperties.map((property) => property.name);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "database.csv_merged",
      resourceType: "database",
      resourceId: database.id,
      metadata: { dataSourceId, merged: prepared.length, createdProperties },
    });
    return {
      merged: prepared.length,
      createdProperties,
      skippedColumns: parsed.headers.filter((header) => !targets.has(header)),
    };
  });

  app.get("/api/records/:recordId", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const { record, access } = await requireRecordPageAccess(ctx, request, recordId, "view");
    const sourceInfo = await loadDataSource(db, record.data_source_id, record.workspace_id);
    const bundle = await loadDatabaseBundle(db, sourceInfo.database.id);
    const source = bundle.dataSources.find((ds) => ds.id === record.data_source_id);
    const computed = await computeSourceRows(db, record.workspace_id, record.data_source_id);
    const blocks = record.page_id ? await listBlocksFlat(db, record.page_id) : [];
    const page = record.page_id ? await getPageRow(db, record.page_id) : null;
    const titleProperty = computed.properties.find((property) => property.type === "title");
    const titleOfRecord = (recordId: string): string => {
      const rendered = computed.rendered.get(recordId) ?? {};
      const own = computed.records.find((item) => item.id === recordId);
      const value = titleProperty
        ? rendered[titleProperty.name]
        : titleProperty === undefined
          ? own?.properties[Object.keys(own.properties)[0] ?? ""]
          : "";
      const text = value == null ? "" : String(Array.isArray(value) ? value.join(", ") : value).trim();
      return text || "Untitled";
    };
    const subitems = computed.records
      .filter((item) => item.parent_record_id === record.id)
      .map((item) => ({ id: item.id, title: titleOfRecord(item.id) }));
    const parentRecord = record.parent_record_id
      ? computed.records.find((item) => item.id === record.parent_record_id)
      : null;
    return {
      record: recordJson(record, page),
      properties: computed.rendered.get(record.id) ?? record.properties,
      errors: computed.errors.get(record.id) ?? [],
      parent: parentRecord ? { id: parentRecord.id, title: titleOfRecord(parentRecord.id) } : null,
      subitems,
      schema: source
        ? {
            dataSource: { id: source.id, name: source.name, databaseId: source.database_id },
            properties: source.properties,
          }
        : null,
      page: page ? { id: page.id, title: page.title, icon: page.icon, layout: page.layout } : null,
      blocks,
      accessLevel: access.level,
    };
  });

  app.patch("/api/records/:recordId", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const { record, access } = await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    if (access.page.is_locked) throw errors.forbidden("Record is locked");
    const ifMatch = request.headers["if-match"];
    if (ifMatch && typeof ifMatch === "string") {
      const expected = ifMatch.replace(/^W\//, "").replace(/^"|"$/g, "");
      if (
        expected !== record.updated_at &&
        !Number.isNaN(Date.parse(expected)) &&
        new Date(expected).getTime() !== new Date(record.updated_at).getTime()
      ) {
        throw errors.preconditionFailed("Record modified by another user (divergent ETag)");
      }
    }
    const input = z
      .object({
        properties: z.record(z.string(), z.unknown()).default({}),
        parentRecordId: z.string().nullable().optional(),
      })
      .parse(request.body);
    const { database, properties } = await loadDataSource(db, record.data_source_id);
    const validated = await validateRecordInput(db, record.workspace_id, properties, input.properties);
    const changedProperties = Object.keys(validated);
    // Detect attempted writes to read-only properties (mass assignment protection).
    for (const key of Object.keys(input.properties)) {
      const property = properties.find((item) => item.name === key || item.id === key);
      if (
        property &&
        ["formula", "rollup", "created_time", "created_by", "last_edited_time", "last_edited_by", "unique_id"].includes(
          property.type,
        )
      ) {
        throw errors.validation(`Property "${property.name}" is read-only`);
      }
    }
    const nextProperties = { ...record.properties, ...validated };
    let parentRecordId = record.parent_record_id;
    if (input.parentRecordId !== undefined) {
      if (input.parentRecordId === recordId) throw errors.validation("Record cannot be its own parent");
      if (input.parentRecordId) {
        const parent = await db.query(
          "SELECT 1 FROM records WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL",
          [input.parentRecordId, record.data_source_id],
        );
        if (!parent.rows[0]) throw errors.validation("Invalid parent record");
      }
      parentRecordId = input.parentRecordId;
    }
    const updated = await db.query<RecordRow>(
      `UPDATE records SET properties = $2::jsonb, parent_record_id = $3, updated_by = $4, updated_at = now() WHERE id = $1 RETURNING *`,
      [recordId, JSON.stringify(nextProperties), parentRecordId, access.userId],
    );
    await syncRelationProperties(db, {
      workspaceId: record.workspace_id,
      sourceDataSourceId: record.data_source_id,
      sourceRecordId: recordId,
      changedProperties: nextProperties,
      previousProperties: record.properties,
    });
    // Keep the linked page title in sync with the title property.
    const titleProperty = properties.find((property) => property.type === "title");
    if (record.page_id && titleProperty && typeof validated[titleProperty.name] === "string") {
      await db.query("UPDATE pages SET title = $2, updated_at = now() WHERE id = $1", [
        record.page_id,
        validated[titleProperty.name],
      ]);
    }
    if (record.page_id) {
      const page = await getPageRow(db, record.page_id);
      await rebuildPageDerivedData(db, page);
    }
    // Automation triggers: one run per changed property.
    for (const key of changedProperties) {
      if (Object.is(record.properties[key], nextProperties[key])) continue;
      await runAutomationsForEvent(db, ctx.config, {
        workspaceId: record.workspace_id,
        triggerType: "record.property_changed",
        databaseId: database.id,
        pageId: record.page_id,
        recordId,
        record: nextProperties,
        previous: record.properties,
        changedProperty: key,
        actorId: access.userId,
      });
    }
    await publishEvent(db, {
      workspaceId: record.workspace_id,
      type: "page.content_updated",
      aggregateType: "record",
      aggregateId: recordId,
      payload: { id: recordId, dataSourceId: record.data_source_id, changed: changedProperties },
    });
    if (record.page_id) {
      realtime.broadcastPage(record.page_id, {
        type: "record.updated",
        recordId,
        properties: updated.rows[0]!.properties,
      });
      realtime.broadcastWorkspace(record.workspace_id, {
        type: "database.records_changed",
        databaseId: database.id,
        dataSourceId: record.data_source_id,
        recordId,
      });
    }
    const computed = await computeSourceRows(db, record.workspace_id, record.data_source_id);
    const page = record.page_id ? await getPageRow(db, record.page_id) : null;
    return {
      record: recordJson(updated.rows[0]!, page),
      properties: computed.rendered.get(recordId) ?? updated.rows[0]!.properties,
      etag: updated.rows[0]!.updated_at,
    };
  });

  app.post("/api/records/:recordId/buttons/:propertyId", async (request) => {
    const { recordId, propertyId } = z.object({ recordId: z.string(), propertyId: z.string() }).parse(request.params);
    const { record, access } = await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    if (access.page.is_locked) throw errors.forbidden("Record is locked");
    const { database, properties } = await loadDataSource(db, record.data_source_id);
    const button = properties.find((property) => property.id === propertyId || property.name === propertyId);
    if (!button || button.type !== "button") throw errors.notFound("Button property not found");
    const cfg = button.config ?? {};
    const action = String(cfg.action ?? "increment");
    const targetName = String(cfg.targetProperty ?? cfg.targetPropertyId ?? "");
    const target = properties.find((property) => property.name === targetName || property.id === targetName);
    if (!target) throw errors.validation("Button target property not found");
    const current = record.properties[target.name];
    let nextRaw: unknown;
    if (action === "increment" || action === "decrement") {
      if (target.type !== "number") {
        throw errors.validation("Increment and decrement buttons require a number property");
      }
      const step = Number(cfg.step ?? 1);
      if (!Number.isFinite(step) || step <= 0) throw errors.validation("Button step must be a positive number");
      const base = typeof current === "number" ? current : Number(current ?? 0) || 0;
      let next = base + (action === "increment" ? step : -step);
      if (typeof cfg.min === "number") next = Math.max(cfg.min, next);
      if (typeof cfg.max === "number") next = Math.min(cfg.max, next);
      nextRaw = next;
    } else if (action === "reset") {
      if (target.type === "number") nextRaw = Number(cfg.resetTo ?? 0);
      else if (target.type === "checkbox") nextRaw = false;
      else nextRaw = null;
    } else if (action === "set_value") {
      nextRaw = cfg.value;
      if (target.type === "number") {
        const numeric = typeof nextRaw === "string" ? Number(nextRaw) : Number(nextRaw);
        if (!Number.isFinite(numeric)) throw errors.validation("Button value must be a number");
        nextRaw = numeric;
      } else if (target.type === "checkbox") {
        nextRaw = nextRaw === true || nextRaw === "true";
      } else {
        nextRaw = nextRaw === undefined || nextRaw === null ? "" : String(nextRaw);
      }
    } else if (action === "toggle") {
      if (target.type !== "checkbox") throw errors.validation("Toggle buttons require a checkbox property");
      nextRaw = !current;
    } else {
      throw errors.validation(`Unsupported button action: ${action}`);
    }
    if (target.type === "button") throw errors.validation("Buttons cannot target another button property");
    const validated = await validateRecordInput(db, record.workspace_id, properties, { [target.name]: nextRaw });
    const nextProperties = { ...record.properties, ...validated };
    const updated = await db.query<RecordRow>(
      "UPDATE records SET properties = $2::jsonb, updated_by = $3, updated_at = now() WHERE id = $1 RETURNING *",
      [recordId, JSON.stringify(nextProperties), access.userId],
    );
    const changedProperties = Object.keys(validated);
    await syncRelationProperties(db, {
      workspaceId: record.workspace_id,
      sourceDataSourceId: record.data_source_id,
      sourceRecordId: recordId,
      changedProperties: nextProperties,
      previousProperties: record.properties,
    });
    if (record.page_id) {
      const page = await getPageRow(db, record.page_id);
      await rebuildPageDerivedData(db, page);
    }
    for (const key of changedProperties) {
      if (Object.is(record.properties[key], nextProperties[key])) continue;
      await runAutomationsForEvent(db, ctx.config, {
        workspaceId: record.workspace_id,
        triggerType: "record.property_changed",
        databaseId: database.id,
        pageId: record.page_id,
        recordId,
        record: nextProperties,
        previous: record.properties,
        changedProperty: key,
        actorId: access.userId,
      });
    }
    await publishEvent(db, {
      workspaceId: record.workspace_id,
      type: "page.content_updated",
      aggregateType: "record",
      aggregateId: recordId,
      payload: { id: recordId, dataSourceId: record.data_source_id, changed: changedProperties },
    });
    if (record.page_id) {
      realtime.broadcastPage(record.page_id, {
        type: "record.updated",
        recordId,
        properties: updated.rows[0]!.properties,
      });
      realtime.broadcastWorkspace(record.workspace_id, {
        type: "database.records_changed",
        databaseId: database.id,
        dataSourceId: record.data_source_id,
        recordId,
      });
    }
    const computed = await computeSourceRows(db, record.workspace_id, record.data_source_id);
    const page = record.page_id ? await getPageRow(db, record.page_id) : null;
    return {
      record: recordJson(updated.rows[0]!, page),
      properties: computed.rendered.get(recordId) ?? updated.rows[0]!.properties,
      etag: updated.rows[0]!.updated_at,
    };
  });

  app.delete("/api/records/:recordId", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const { record } = await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    const hold = await db.query(
      "SELECT 1 FROM legal_holds WHERE workspace_id = $1 AND status = 'active' AND (resource_id IS NULL OR resource_id = $2 OR resource_type = 'workspace')",
      [record.workspace_id, record.page_id],
    );
    if (hold.rows[0]) throw errors.forbidden("Record under legal hold cannot be deleted");
    await db.transaction(async (tx) => {
      await tx.query("UPDATE records SET deleted_at = now(), archived_at = now(), updated_at = now() WHERE id = $1", [
        recordId,
      ]);
      if (record.page_id)
        await tx.query("UPDATE pages SET in_trash = true, trashed_at = now(), updated_at = now() WHERE id = $1", [
          record.page_id,
        ]);
    });
    await publishEvent(db, {
      workspaceId: record.workspace_id,
      type: "page.deleted",
      aggregateType: "record",
      aggregateId: recordId,
      payload: { id: recordId },
    });
    return { ok: true };
  });

  app.post("/api/records/:recordId/duplicate", async (request, reply) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const { record, access } = await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    const titleProp = await db.query<{ name: string }>(
      "SELECT name FROM database_properties WHERE data_source_id = $1 AND type = 'title' LIMIT 1",
      [record.data_source_id],
    );
    const props = { ...record.properties };
    if (titleProp.rows[0] && typeof props[titleProp.rows[0].name] === "string")
      props[titleProp.rows[0].name] = `${props[titleProp.rows[0].name]} (copy)`;
    const created = await createRecordInternal(ctx, {
      workspaceId: record.workspace_id,
      dataSourceId: record.data_source_id,
      properties: props,
      createdBy: access.userId,
      templateId: null,
      copyBlocksFromPageId: record.page_id,
      actorId: access.userId,
    });
    reply.code(201);
    return { record: recordJson(created.record, created.page) };
  });

  // Record dependencies (FUN-044)
  app.get("/api/records/:recordId/dependencies", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    await requireRecordPageAccess(ctx, request, recordId, "view");
    type DependencyRow = {
      id: string;
      title: string;
      properties: Record<string, unknown>;
      data_source_id: string;
      page_id: string | null;
    };
    const toDependency = (row: DependencyRow) => ({
      id: row.id,
      title: row.title,
      properties: row.properties,
      dataSourceId: row.data_source_id,
      pageId: row.page_id,
    });
    const blockedBy = await db.query<DependencyRow>(
      `SELECT r.id, COALESCE(p.title, 'Untitled') AS title, r.properties, r.data_source_id, r.page_id FROM record_dependencies rd
       JOIN records r ON r.id = rd.depends_on_record_id LEFT JOIN pages p ON p.id = r.page_id
       WHERE rd.record_id = $1 AND r.deleted_at IS NULL`,
      [recordId],
    );
    const blocking = await db.query<DependencyRow>(
      `SELECT r.id, COALESCE(p.title, 'Untitled') AS title, r.properties, r.data_source_id, r.page_id FROM record_dependencies rd
       JOIN records r ON r.id = rd.record_id LEFT JOIN pages p ON p.id = r.page_id
       WHERE rd.depends_on_record_id = $1 AND r.deleted_at IS NULL`,
      [recordId],
    );
    return {
      recordId,
      blockedBy: blockedBy.rows.map(toDependency),
      blocking: blocking.rows.map(toDependency),
    };
  });

  app.post("/api/records/:recordId/dependencies", async (request, reply) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const { record, access } = await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    const input = z
      .object({
        dependsOnRecordId: z.string(),
        relationType: z.enum(["blocked_by", "blocks"]).default("blocked_by"),
      })
      .parse(request.body);
    const target = await db.query<RecordRow>(
      "SELECT * FROM records WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL",
      [input.dependsOnRecordId, record.workspace_id],
    );
    if (!target.rows[0]) throw errors.validation("Dependent record not found");
    if (input.dependsOnRecordId === recordId) throw errors.validation("Record cannot depend on itself");
    await db.query(
      "INSERT INTO record_dependencies (record_id, depends_on_record_id, relation_type) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [recordId, input.dependsOnRecordId, input.relationType],
    );
    // Cycle detection.
    const cycle = await db.query(
      `WITH RECURSIVE chain AS (
         SELECT depends_on_record_id FROM record_dependencies WHERE record_id = $1
         UNION
         SELECT rd.depends_on_record_id FROM record_dependencies rd JOIN chain c ON rd.record_id = c.depends_on_record_id
       ) SELECT 1 FROM chain WHERE depends_on_record_id = $1 LIMIT 1`,
      [input.dependsOnRecordId],
    );
    if (cycle.rows[0]) {
      await db.query("DELETE FROM record_dependencies WHERE record_id = $1 AND depends_on_record_id = $2", [
        recordId,
        input.dependsOnRecordId,
      ]);
      throw errors.validation("Dependency would create a cycle");
    }
    void access;
    reply.code(201);
    return { ok: true };
  });

  app.delete("/api/records/:recordId/dependencies/:dependsOnId", async (request) => {
    const { recordId, dependsOnId } = z.object({ recordId: z.string(), dependsOnId: z.string() }).parse(request.params);
    await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    await db.query("DELETE FROM record_dependencies WHERE record_id = $1 AND depends_on_record_id = $2", [
      recordId,
      dependsOnId,
    ]);
    return { ok: true };
  });

  // Templates (FUN-042)
  app.get("/api/data-sources/:dataSourceId/templates", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    await requireDataSourcePageAccess(ctx, request, dataSourceId, "view");
    const result = await db.query<RecordRow>(
      "SELECT * FROM records WHERE data_source_id = $1 AND is_template = true AND deleted_at IS NULL ORDER BY created_at",
      [dataSourceId],
    );
    return {
      templates: result.rows.map((row) => ({
        id: row.id,
        name: row.template_name ?? "Template",
        properties: row.properties,
        pageId: row.page_id,
        isDefault: row.is_default_template === true,
      })),
    };
  });

  app.post("/api/data-sources/:dataSourceId/templates", async (request, reply) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "edit_content");
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        properties: z.record(z.string(), z.unknown()).default({}),
        isDefault: z.boolean().optional(),
        sourceRecordId: z.string().optional(),
        blocks: z
          .array(
            z.object({
              type: z.string(),
              content: z.record(z.string(), z.unknown()).optional(),
              richText: z.array(z.unknown()).optional(),
            }),
          )
          .optional(),
      })
      .parse(request.body);
    let sourcePageId: string | null = null;
    if (input.sourceRecordId) {
      const sourceRecord = await db.query<{ page_id: string | null }>(
        "SELECT page_id FROM records WHERE id = $1 AND data_source_id = $2 AND is_template = false AND deleted_at IS NULL",
        [input.sourceRecordId, dataSourceId],
      );
      if (!sourceRecord.rows[0]) throw errors.notFound("Source record not found");
      sourcePageId = sourceRecord.rows[0].page_id;
    }
    const created = await createRecordInternal(ctx, {
      workspaceId: database.workspace_id,
      dataSourceId,
      properties: input.properties,
      createdBy: access.userId,
      isTemplate: true,
      templateName: input.name,
      actorId: access.userId,
    });
    if (sourcePageId) {
      await copyBlocksBetweenPages(db, {
        workspaceId: database.workspace_id,
        sourcePageId,
        targetPageId: created.page.id,
        actorId: access.userId,
      });
    } else if (input.blocks && input.blocks.length > 0) {
      const core = await import("@lume/core");
      await db.query("DELETE FROM blocks WHERE page_id = $1", [created.page.id]);
      for (const block of input.blocks) {
        const validation = core.validateBlock({
          type: block.type,
          content: block.content ?? {},
          richText: (block.richText ?? []) as never,
        });
        if (validation.length > 0) throw errors.validation("Template with invalid block", validation);
        await db.query(
          "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)",
          [
            newId("blk"),
            database.workspace_id,
            created.page.id,
            block.type,
            JSON.stringify(block.content ?? {}),
            JSON.stringify(block.richText ?? []),
            `t${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
          ],
        );
      }
    }
    let isDefault = false;
    if (input.isDefault) {
      await db.transaction(async (tx) => {
        await tx.query(
          "UPDATE records SET is_default_template = false WHERE data_source_id = $1 AND is_default_template = true AND id <> $2",
          [dataSourceId, created.record.id],
        );
        await tx.query("UPDATE records SET is_default_template = true WHERE id = $1", [created.record.id]);
      });
      isDefault = true;
    }
    reply.code(201);
    return {
      template: { id: created.record.id, name: input.name, pageId: created.page.id, isDefault },
    };
  });

  app.patch("/api/records/:recordId/template", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const { record } = await requireRecordPageAccess(ctx, request, recordId, "edit_content");
    if (!record.is_template) throw errors.notFound("Template not found");
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(request.body);
    if (input.isDefault === true) {
      await db.transaction(async (tx) => {
        await tx.query(
          "UPDATE records SET is_default_template = false WHERE data_source_id = $1 AND is_default_template = true AND id <> $2",
          [record.data_source_id, recordId],
        );
        await tx.query("UPDATE records SET is_default_template = true WHERE id = $1", [recordId]);
      });
    } else if (input.isDefault === false) {
      await db.query("UPDATE records SET is_default_template = false WHERE id = $1", [recordId]);
    }
    if (input.name !== undefined) {
      await db.query("UPDATE records SET template_name = $2 WHERE id = $1", [recordId, input.name]);
    }
    const updated = await db.query<RecordRow>("SELECT * FROM records WHERE id = $1", [recordId]);
    const row = updated.rows[0]!;
    return {
      template: {
        id: row.id,
        name: row.template_name ?? "Template",
        pageId: row.page_id,
        isDefault: row.is_default_template === true,
      },
    };
  });

  app.delete("/api/records/:recordId/template", async (request) => {
    const { recordId } = z.object({ recordId: z.string() }).parse(request.params);
    const result = await db.query<RecordRow>("SELECT * FROM records WHERE id = $1 AND is_template = true", [recordId]);
    if (!result.rows[0]) throw errors.notFound("Template not found");
    const { database, access } = await requireDataSourcePageAccess(
      ctx,
      request,
      result.rows[0].data_source_id,
      "edit_content",
    );
    await db.query("DELETE FROM records WHERE id = $1", [recordId]);
    if (result.rows[0].page_id) await db.query("DELETE FROM pages WHERE id = $1", [result.rows[0].page_id]);
    void database;
    void access;
    return { ok: true };
  });

  // Page-level access rules (FUN-PERM-114 base)
  app.get("/api/data-sources/:dataSourceId/access-rules", async (request) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, access } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "view");
    const rows = await db.query<{ id: string; property_id: string; level: string }>(
      "SELECT id, property_id, level FROM page_access_rules WHERE data_source_id = $1 AND workspace_id = $2",
      [dataSourceId, database.workspace_id],
    );
    return {
      rules: rows.rows.map((row) => ({
        id: row.id,
        propertyId: row.property_id,
        level: row.level,
      })),
      canManage: canPerform(access.level, "share"),
    };
  });

  app.post("/api/data-sources/:dataSourceId/access-rules", async (request, reply) => {
    const { dataSourceId } = z.object({ dataSourceId: z.string() }).parse(request.params);
    const { database, properties, access } = await requireDataSourcePageAccess(
      ctx,
      request,
      dataSourceId,
      "edit_structure",
    );
    const input = z
      .object({ propertyId: z.string(), level: z.enum(["view", "comment", "edit", "full"]) })
      .parse(request.body);
    const prop = properties.find((item) => item.id === input.propertyId || item.name === input.propertyId);
    if (!prop || !["people", "created_by"].includes(prop.type))
      throw errors.validation("Rule requires a people or created_by property");
    const id = newId("par");
    await db.query(
      "INSERT INTO page_access_rules (id, workspace_id, data_source_id, property_id, level, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
      [id, database.workspace_id, dataSourceId, prop.name, input.level, access.userId],
    );
    reply.code(201);
    return { rule: { id, propertyId: prop.name, level: input.level } };
  });

  app.delete("/api/data-sources/:dataSourceId/access-rules/:ruleId", async (request) => {
    const { dataSourceId, ruleId } = z.object({ dataSourceId: z.string(), ruleId: z.string() }).parse(request.params);
    const { database } = await requireDataSourcePageAccess(ctx, request, dataSourceId, "edit_structure");
    const result = await db.query(
      "DELETE FROM page_access_rules WHERE id = $1 AND data_source_id = $2 AND workspace_id = $3",
      [ruleId, dataSourceId, database.workspace_id],
    );
    if (result.rowCount === 0) throw errors.notFound("Rule not found");
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Views (FUN-048..FUN-057, FUN-119 base)
  // -------------------------------------------------------------------------
  app.get("/api/databases/:databaseId/views", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database } = await requireDatabasePageAccess(ctx, request, databaseId, "view");
    const bundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    return { views: bundle.views.map(viewJson) };
  });

  app.post("/api/databases/:databaseId/views", async (request, reply) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, access } = await requireDatabasePageAccess(ctx, request, databaseId, "edit_structure");
    const input = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        type: z.enum([
          "table",
          "board",
          "gallery",
          "list",
          "calendar",
          "timeline",
          "chart",
          "feed",
          "map",
          "dashboard",
          "form",
        ]),
        dataSourceId: z.string().optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const bundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    const ds = input.dataSourceId
      ? bundle.dataSources.find((item) => item.id === input.dataSourceId)
      : bundle.dataSources[0];
    if (!ds) throw errors.validation("Invalid data source");
    const base = defaultViewConfig(input.type, ds.properties as unknown as PropertyDefinition[]);
    const config = validateViewOrThrow({ ...base, ...(input.config ?? {}), type: input.type }, ds.properties);
    const id = newId("viw");
    const lastPosition = bundle.views[bundle.views.length - 1]?.position ?? null;
    const requestedName = input.name?.trim();
    let viewName = requestedName || String(config.name ?? input.type);
    if (!requestedName) {
      const existingNames = new Set(bundle.views.map((view) => view.name));
      const baseName = viewName;
      let suffix = 2;
      while (existingNames.has(viewName)) viewName = `${baseName} ${suffix++}`;
    }
    await db.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)",
      [
        id,
        database.workspace_id,
        databaseId,
        ds.id,
        viewName,
        input.type,
        JSON.stringify(config),
        generateFractionalIndex(lastPosition, null),
        access.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: access.userId,
      action: "view.created",
      resourceType: "view",
      resourceId: id,
      metadata: { type: input.type },
    });
    reply.code(201);
    return {
      view: {
        id,
        databaseId,
        dataSourceId: ds.id,
        name: viewName,
        type: input.type,
        config,
      },
    };
  });

  app.patch("/api/views/:viewId", async (request) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1", [viewId]);
    if (!viewRow.rows[0]) throw errors.notFound("View not found");
    const view = viewRow.rows[0];
    const { database, access } = await requireDatabasePageAccess(ctx, request, view.database_id, "edit_content");
    const input = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const bundle = await loadDatabaseBundle(db, view.database_id, database.workspace_id);
    const ds = bundle.dataSources.find((item) => item.id === view.data_source_id) ?? bundle.dataSources[0];
    if (!ds) throw errors.validation("Invalid data source");
    let nextConfig: ViewConfig = view.config;
    if (input.config) {
      const merged = {
        ...view.config,
        ...input.config,
        type: (input.config.type as ViewConfig["type"] | undefined) ?? view.type,
      };
      // Changing chart config/board grouping requires structure edit; layout-only changes are content edits.
      const touchesStructure = [
        "type",
        "boardGroupProperty",
        "groupBy",
        "dateProperty",
        "startDateProperty",
        "endDateProperty",
        "placeProperty",
        "chartType",
        "xAxis",
        "yAxis",
        "widgets",
        "form",
      ].some((key) => key in input.config!);
      if (touchesStructure && !canPerform(access.level, "edit_structure"))
        throw errors.forbidden("Insufficient permission to change the view structure");
      nextConfig = validateViewOrThrow(merged as Partial<ViewConfig>, ds.properties);
    }
    const nextType = (input.config?.type as ViewConfig["type"] | undefined) ?? view.type;
    await db.query(
      "UPDATE views SET name = COALESCE($2, name), type = $4, config = $3::jsonb, updated_at = now() WHERE id = $1",
      [viewId, input.name ?? null, JSON.stringify(nextConfig), nextType],
    );
    await publishEvent(db, {
      workspaceId: database.workspace_id,
      type: "view.updated",
      aggregateType: "view",
      aggregateId: viewId,
      payload: { id: viewId },
    });
    return { view: viewJson({ ...view, name: input.name ?? view.name, type: nextType, config: nextConfig }) };
  });

  app.post("/api/views/:viewId/duplicate", async (request, reply) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1", [viewId]);
    if (!viewRow.rows[0]) throw errors.notFound("View not found");
    const view = viewRow.rows[0];
    const { database, access } = await requireDatabasePageAccess(ctx, request, view.database_id, "edit_content");
    const id = newId("viw");
    const last = await db.query<{ position: string }>(
      "SELECT position FROM views WHERE database_id = $1 ORDER BY position DESC LIMIT 1",
      [view.database_id],
    );
    await db.query(
      "INSERT INTO views (id, workspace_id, database_id, data_source_id, name, type, config, position, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)",
      [
        id,
        database.workspace_id,
        view.database_id,
        view.data_source_id,
        `${view.name} (copy)`,
        view.type,
        JSON.stringify(view.config),
        generateFractionalIndex(last.rows[0]?.position ?? null, null),
        access.userId,
      ],
    );
    reply.code(201);
    return { view: { ...viewJson(view), id, name: `${view.name} (copy)` } };
  });

  app.delete("/api/views/:viewId", async (request) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1", [viewId]);
    if (!viewRow.rows[0]) throw errors.notFound("View not found");
    const view = viewRow.rows[0];
    const { database } = await requireDatabasePageAccess(ctx, request, view.database_id, "edit_structure");
    const count = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM views WHERE database_id = $1",
      [view.database_id],
    );
    if (Number(count.rows[0]?.count ?? 0) <= 1) throw errors.validation("Database needs at least one view");
    await db.query("DELETE FROM views WHERE id = $1", [viewId]);
    await publishEvent(db, {
      workspaceId: database.workspace_id,
      type: "view.deleted",
      aggregateType: "view",
      aggregateId: viewId,
      payload: { id: viewId },
    });
    return { ok: true };
  });

  app.get("/api/views/:viewId/query", async (request) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1", [viewId]);
    if (!viewRow.rows[0]) throw errors.notFound("View not found");
    const view = viewRow.rows[0];
    const database = await loadDatabase(db, view.database_id);
    if (!database.page_id) throw errors.notFound("Database has no page");
    const auth = requireAuth(request);
    const access = await requirePageView(db, {
      workspaceId: database.workspace_id,
      auth,
      pageId: database.page_id,
    });
    const query = z
      .object({
        limit: z.coerce.number().int().min(1).max(100).optional(),
        cursor: z.string().optional(),
        archived: z.enum(["exclude", "only", "all"]).default("exclude"),
      })
      .parse(request.query);
    const dataSourceId = view.data_source_id ?? (await loadDatabaseBundle(db, database.id)).dataSources[0]?.id;
    if (!dataSourceId) throw errors.notFound("View has no data source");
    if (view.type === "dashboard") {
      const widgets = Array.isArray(view.config.widgets) ? view.config.widgets : [];
      const results = [];
      for (const widget of widgets) {
        const widgetType = widget.type as string;
        const baseConfig = defaultViewConfig(widgetType as never, []);
        const result = await queryDataSource(db, {
          workspaceId: database.workspace_id,
          dataSourceId,
          view: {
            ...view,
            type: widgetType as never,
            config: {
              ...baseConfig,
              ...view.config,
              type: widgetType,
              groupBy: widget.property ?? null,
              calculations: widget.aggregate ? { [widget.property ?? "__title__"]: widget.aggregate } : {},
            } as ViewConfig,
          } as ViewRow,
          limit: 20,
          archivedMode: query.archived,
        });
        results.push({ widget, result });
      }
      return { view: viewJson(view), dataSourceId, accessLevel: access.level, dashboard: results };
    }
    const ownerFilter =
      view.config?.ownedByViewer === true
        ? {
            property: typeof view.config.ownerProperty === "string" ? view.config.ownerProperty : "Owner",
            contains: auth.userId,
          }
        : null;
    const result = await queryView(db, {
      workspaceId: database.workspace_id,
      viewId,
      archivedMode: query.archived,
      ...(ownerFilter ? { filter: ownerFilter } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
    });
    return {
      view: viewJson(result.view),
      dataSourceId,
      accessLevel: access.level,
      ...result.result,
    };
  });

  // Public form submission (FUN-057)
  app.get("/api/public/forms/:viewId", async (request) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1 AND type = 'form'", [viewId]);
    const view = viewRow.rows[0];
    if (!view) throw errors.notFound("Form not found");
    const config = view.config ?? ({} as ViewConfig);
    if (config.form?.public === false) throw errors.forbidden("Form is not public");
    const database = await loadDatabase(db, view.database_id);
    const workspace = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM workspaces WHERE id = $1",
      [database.workspace_id],
    );
    if (workspace.rows[0]?.settings.disablePublicLinks === true) throw errors.notFound("Form not found");
    const ds = await loadDataSource(db, view.data_source_id ?? "");
    const fields = config.form?.fields ?? ds.properties.map((property) => property.name);
    return {
      form: {
        id: view.id,
        title: view.name,
        description: (config.form as { description?: string } | undefined)?.description ?? "",
        submitLabel: config.form?.submitLabel ?? "Submit",
        successMessage: config.form?.successMessage ?? "Response recorded.",
        logic: sanitizeFormLogic(config.form?.logic),
        fields: ds.properties
          .filter(
            (property) =>
              fields.includes(property.name) &&
              ![
                "formula",
                "rollup",
                "created_time",
                "created_by",
                "last_edited_time",
                "last_edited_by",
                "unique_id",
              ].includes(property.type),
          )
          .map((property) => ({
            name: property.name,
            type: property.type,
            required: property.type === "title",
            config: property.config ?? {},
          })),
      },
    };
  });

  app.post("/api/public/forms/:viewId/submit", async (request, reply) => {
    const { viewId } = z.object({ viewId: z.string() }).parse(request.params);
    const viewRow = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1 AND type = 'form'", [viewId]);
    const view = viewRow.rows[0];
    if (!view) throw errors.notFound("Form not found");
    const config = view.config ?? ({} as ViewConfig);
    if (config.form?.public === false) throw errors.forbidden("Form is not public");
    const database = await loadDatabase(db, view.database_id);
    const workspace = await db.query<{ settings: Record<string, unknown>; created_by: string }>(
      "SELECT settings, created_by FROM workspaces WHERE id = $1",
      [database.workspace_id],
    );
    if (workspace.rows[0]?.settings.disablePublicLinks === true) throw errors.notFound("Form not found");
    if (database.page_id) {
      const pageLock = await db.query<{ is_locked: boolean }>(
        "SELECT is_locked FROM pages WHERE id = $1 AND deleted_at IS NULL",
        [database.page_id],
      );
      if (!pageLock.rows[0]) throw errors.notFound("Form not found");
      if (pageLock.rows[0].is_locked) throw errors.forbidden("Page is locked");
    }
    const input = z
      .object({ data: z.record(z.string(), z.unknown()), email: z.string().email().optional() })
      .parse(request.body);
    const dataSourceId = view.data_source_id ?? (await loadDatabaseBundle(db, database.id)).dataSources[0]?.id;
    if (!dataSourceId) throw errors.notFound("Form has no data source");
    const { properties } = await loadDataSource(db, dataSourceId);
    const allowedFields = config.form?.fields ?? properties.map((property) => property.name);
    const formFields = properties
      .filter((property) => allowedFields.includes(property.name))
      .map((property) => ({ name: property.name, type: property.type }));
    const currentValues: Record<string, unknown> = {};
    for (const property of properties) {
      if (input.data[property.name] !== undefined) currentValues[property.name] = input.data[property.name];
    }
    const visibleFields = new Set(visibleFormFieldNames(formFields, config.form?.logic, currentValues));
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input.data)) {
      if (allowedFields.includes(key) && visibleFields.has(key)) filtered[key] = value;
    }
    const created = await createRecordInternal(ctx, {
      workspaceId: database.workspace_id,
      dataSourceId,
      properties: filtered,
      createdBy: database.created_by ?? workspace.rows[0]?.created_by ?? null,
      actorId: null,
    });
    await db.query(
      "INSERT INTO form_submissions (id, workspace_id, view_id, data, submitter_email) VALUES ($1, $2, $3, $4::jsonb, $5)",
      [newId("frm"), database.workspace_id, viewId, JSON.stringify(filtered), input.email ?? null],
    );
    await runAutomationsForEvent(db, ctx.config, {
      workspaceId: database.workspace_id,
      triggerType: "form.submitted",
      databaseId: database.id,
      pageId: created.page.id,
      recordId: created.record.id,
      record: created.record.properties,
      formViewId: viewId,
    });
    reply.code(201);
    return {
      ok: true,
      message: config.form?.successMessage ?? "Response recorded.",
      recordId: created.record.id,
    };
  });

  void upsertSearchDocument;
  void serializableBundle;
}

function recordJson(record: RecordRow, page: PageRow | null) {
  return {
    id: record.id,
    workspaceId: record.workspace_id,
    dataSourceId: record.data_source_id,
    pageId: record.page_id,
    properties: record.properties,
    position: record.position,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    createdBy: record.created_by,
    updatedBy: record.updated_by,
    parentRecordId: record.parent_record_id,
    isTemplate: record.is_template,
    templateName: record.template_name,
    pageTitle: page?.title ?? null,
  };
}
