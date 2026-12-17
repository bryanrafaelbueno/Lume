import {
  type AutomationDefinition,
  type ButtonAction,
  validateAutomation,
  validateButtonActions,
  validateReminder,
} from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requirePageAccess, requireWorkspaceMember } from "../lib/access";
import { requireAuth, requireUserId } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { runAutomationsForEvent } from "../services/automationRunner";
import { getPageRow, rebuildPageDerivedData, updateBlockRow } from "../services/pageService";
import { createRecordInternal } from "./databases";

const triggerSchema = z.object({
  type: z.enum([
    "record.created",
    "record.property_changed",
    "record.entered_date_window",
    "button.clicked",
    "schedule.daily",
    "form.submitted",
  ]),
  config: z.record(z.string(), z.unknown()).optional(),
});

const actionSchema = z.object({
  type: z.enum([
    "edit_property",
    "create_record",
    "send_notification",
    "send_webhook",
    "open_url",
    "add_comment",
    "run_ai",
    "create_page",
    "show_confirmation",
    "schedule_reminder",
  ]),
  config: z.record(z.string(), z.unknown()),
});

export function registerAutomationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, realtime } = ctx;

  app.get("/api/workspaces/:wid/automations", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      database_id: string | null;
      page_id: string | null;
      name: string;
      definition: Record<string, unknown>;
      enabled: boolean;
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, database_id, page_id, name, definition, enabled, created_at, updated_at FROM automations WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      automations: rows.rows.map((row) => ({
        id: row.id,
        databaseId: row.database_id,
        pageId: row.page_id,
        name: row.name,
        definition: row.definition,
        enabled: row.enabled,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/automations", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(120),
        databaseId: z.string().nullable().optional(),
        pageId: z.string().nullable().optional(),
        enabled: z.boolean().default(true),
        maxRunsPerDay: z.number().int().positive().optional(),
        trigger: triggerSchema,
        actions: z.array(actionSchema).min(1).max(20),
      })
      .parse(request.body);
    const definition: AutomationDefinition = {
      name: input.name,
      enabled: input.enabled,
      trigger: input.trigger,
      actions: input.actions,
      ...(input.maxRunsPerDay ? { maxRunsPerDay: input.maxRunsPerDay } : {}),
    };
    const validation = validateAutomation(definition);
    if (!validation.ok) throw errors.validation("Invalid automation", validation.errors);
    if (input.databaseId) {
      const dbo = await db.query("SELECT 1 FROM databases WHERE id = $1 AND workspace_id = $2", [
        input.databaseId,
        wid,
      ]);
      if (!dbo.rows[0]) throw errors.notFound("Database not found");
    }
    const id = newId("atm");
    await db.query(
      "INSERT INTO automations (id, workspace_id, database_id, page_id, name, definition, enabled, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)",
      [
        id,
        wid,
        input.databaseId ?? null,
        input.pageId ?? null,
        input.name,
        JSON.stringify(definition),
        input.enabled,
        auth.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "automation.created",
      resourceType: "automation",
      resourceId: id,
      metadata: { name: input.name, trigger: input.trigger.type },
    });
    reply.code(201);
    return {
      automation: {
        id,
        ...definition,
        databaseId: input.databaseId ?? null,
        pageId: input.pageId ?? null,
      },
    };
  });

  app.patch("/api/automations/:automationId", async (request) => {
    const { automationId } = z.object({ automationId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{
      workspace_id: string;
      database_id: string | null;
      page_id: string | null;
      name: string;
      definition: AutomationDefinition;
      enabled: boolean;
    }>("SELECT * FROM automations WHERE id = $1", [automationId]);
    const row = existing.rows[0];
    if (!row) throw errors.notFound("Automation not found");
    const { membership } = await requireWorkspaceMember(db, row.workspace_id, auth.userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        enabled: z.boolean().optional(),
        trigger: triggerSchema.optional(),
        actions: z.array(actionSchema).optional(),
        maxRunsPerDay: z.number().int().positive().nullable().optional(),
      })
      .parse(request.body);
    const nextDefinition: AutomationDefinition = {
      ...row.definition,
      name: input.name ?? row.name,
      enabled: input.enabled ?? row.enabled,
      trigger: input.trigger ?? row.definition.trigger,
      actions: input.actions ?? row.definition.actions,
      ...(input.maxRunsPerDay === null
        ? { maxRunsPerDay: undefined }
        : input.maxRunsPerDay !== undefined
          ? { maxRunsPerDay: input.maxRunsPerDay }
          : {}),
    };
    const validation = validateAutomation(nextDefinition);
    if (!validation.ok) throw errors.validation("Invalid automation", validation.errors);
    await db.query(
      "UPDATE automations SET name = $2, definition = $3::jsonb, enabled = $4, updated_at = now() WHERE id = $1",
      [automationId, nextDefinition.name, JSON.stringify(nextDefinition), nextDefinition.enabled ?? true],
    );
    return { ok: true };
  });

  app.delete("/api/automations/:automationId", async (request) => {
    const { automationId } = z.object({ automationId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM automations WHERE id = $1", [
      automationId,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Automation not found");
    const { membership } = await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    await db.query("DELETE FROM automations WHERE id = $1", [automationId]);
    return { ok: true };
  });

  app.get("/api/automations/:automationId/runs", async (request) => {
    const { automationId } = z.object({ automationId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM automations WHERE id = $1", [
      automationId,
    ]);
    if (!existing.rows[0]) throw errors.notFound("Automation not found");
    await requireWorkspaceMember(db, existing.rows[0].workspace_id, auth.userId);
    const runs = await db.query<{
      id: string;
      status: string;
      trigger_event: Record<string, unknown>;
      actions_log: unknown[];
      error: string | null;
      duration_ms: number | null;
      started_at: string;
    }>(
      "SELECT id, status, trigger_event, actions_log, error, duration_ms, started_at FROM automation_runs WHERE automation_id = $1 ORDER BY started_at DESC LIMIT 100",
      [automationId],
    );
    return {
      runs: runs.rows.map((run) => ({
        id: run.id,
        status: run.status,
        triggerEvent: run.trigger_event,
        actionsLog: run.actions_log,
        error: run.error,
        durationMs: run.duration_ms,
        startedAt: run.started_at,
      })),
    };
  });

  app.post("/api/automations/:automationId/run", async (request) => {
    const { automationId } = z.object({ automationId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const existing = await db.query<{
      workspace_id: string;
      database_id: string | null;
      page_id: string | null;
      name: string;
      definition: AutomationDefinition;
      enabled: boolean;
    }>("SELECT * FROM automations WHERE id = $1", [automationId]);
    const row = existing.rows[0];
    if (!row) throw errors.notFound("Automation not found");
    const { membership } = await requireWorkspaceMember(db, row.workspace_id, auth.userId);
    if (membership.role === "guest") throw errors.forbidden();
    const input = z
      .object({
        record: z.record(z.string(), z.unknown()).optional(),
        recordId: z.string().optional(),
        pageId: z.string().optional(),
      })
      .parse(request.body ?? {});
    const triggerType = row.definition.trigger.type;
    // Force trigger match for manual run by reusing the automation definition through the runner:
    // the runner checks triggerMatches, so temporarily use a matching event shape.
    let record = input.record;
    if (!record && input.recordId) {
      const recordRow = await db.query<{
        properties: Record<string, unknown>;
        page_id: string | null;
      }>("SELECT properties, page_id FROM records WHERE id = $1 AND workspace_id = $2", [
        input.recordId,
        row.workspace_id,
      ]);
      record = recordRow.rows[0]?.properties;
      input.pageId = input.pageId ?? recordRow.rows[0]?.page_id ?? undefined;
    }
    const eventTrigger =
      triggerType === "record.property_changed"
        ? {
            type: triggerType,
            record: record ?? {},
            changedProperty: String(row.definition.trigger.config?.property ?? Object.keys(record ?? {})[0] ?? ""),
          }
        : triggerType === "record.entered_date_window"
          ? { type: triggerType, record: record ?? {} }
          : { type: triggerType, record: record ?? {} };
    const runs = await runAutomationsForEvent(db, ctx.config, {
      workspaceId: row.workspace_id,
      triggerType: eventTrigger.type as never,
      databaseId: row.database_id,
      pageId: input.pageId ?? row.page_id,
      recordId: input.recordId ?? null,
      record: record ?? {},
      ...(eventTrigger.changedProperty ? { changedProperty: eventTrigger.changedProperty } : {}),
      actorId: auth.userId,
    });
    const ownRun = runs.find((run) => run.automationId === automationId);
    return { ok: true, run: ownRun ?? null, runs };
  });

  // -------------------------------------------------------------------------
  // Reminders (FUN-092)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/reminders", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireUserId(request);
    await requireWorkspaceMember(db, wid, auth);
    const rows = await db.query<{
      id: string;
      title: string;
      remind_at: string;
      timezone: string;
      channel: string;
      recurrence: string | null;
      page_id: string | null;
      record_id: string | null;
      sent_at: string | null;
    }>(
      "SELECT id, title, remind_at, timezone, channel, recurrence, page_id, record_id, sent_at FROM reminders WHERE workspace_id = $1 AND user_id = $2 ORDER BY remind_at ASC",
      [wid, auth],
    );
    return {
      reminders: rows.rows.map((row) => ({
        id: row.id,
        title: row.title,
        remindAt: row.remind_at,
        timezone: row.timezone,
        channel: row.channel,
        recurrence: row.recurrence,
        pageId: row.page_id,
        recordId: row.record_id,
        sentAt: row.sent_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/reminders", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    const input = z
      .object({
        title: z.string().trim().min(1).max(200),
        remindAt: z.string().datetime(),
        timezone: z.string().default("UTC"),
        channel: z.enum(["in_app", "email", "push", "desktop"]).default("in_app"),
        pageId: z.string().nullable().optional(),
        recordId: z.string().nullable().optional(),
        recurrence: z.enum(["daily", "weekly", "monthly"]).nullable().optional(),
      })
      .parse(request.body);
    const validation = validateReminder({
      title: input.title,
      remindAt: input.remindAt,
      timezone: input.timezone,
      channel: input.channel,
    });
    if (validation.length > 0) throw errors.validation("Invalid reminder", validation);
    const id = newId("rem");
    await db.query(
      "INSERT INTO reminders (id, workspace_id, page_id, record_id, user_id, title, remind_at, timezone, channel, recurrence) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
      [
        id,
        wid,
        input.pageId ?? null,
        input.recordId ?? null,
        userId,
        input.title,
        input.remindAt,
        input.timezone,
        input.channel,
        input.recurrence ?? null,
      ],
    );
    reply.code(201);
    return { reminder: { id, ...input } };
  });

  app.delete("/api/reminders/:reminderId", async (request) => {
    const { reminderId } = z.object({ reminderId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const result = await db.query("DELETE FROM reminders WHERE id = $1 AND user_id = $2", [reminderId, userId]);
    if (result.rowCount === 0) throw errors.notFound("Reminder not found");
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Button block execution (FUN-091)
  // -------------------------------------------------------------------------
  app.post("/api/pages/:pageId/buttons/:blockId/execute", async (request) => {
    const { pageId, blockId } = z.object({ pageId: z.string(), blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "edit_content",
    });
    const input = z.object({ recordId: z.string().nullable().optional() }).parse(request.body ?? {});
    const blockRow = await db.query<{
      id: string;
      type: string;
      content: Record<string, unknown>;
      page_id: string;
    }>("SELECT id, type, content, page_id FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false", [
      blockId,
      pageId,
    ]);
    const block = blockRow.rows[0];
    if (block?.type !== "button") throw errors.notFound("Button not found");
    const actions = (Array.isArray(block.content.actions) ? block.content.actions : []) as ButtonAction[];
    const validation = validateButtonActions(actions);
    if (validation.length > 0) throw errors.validation("Invalid button", validation);
    const results: Array<{ type: string; result?: unknown }> = [];
    let notice: string | null = null;
    for (const action of actions) {
      const config = action.config ?? {};
      switch (action.type) {
        case "insert_blocks": {
          const template = String(config.text ?? "Content inserted by the button");
          const newBlockId = newId("blk");
          await db.query(
            "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position, created_by) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, $4::jsonb, $5, $6)",
            [
              newBlockId,
              page.workspace_id,
              pageId,
              JSON.stringify([{ text: template }]),
              `z${Date.now()}${Math.random().toString(36).slice(2, 5)}`,
              auth.userId,
            ],
          );
          results.push({ type: action.type, result: { blockId: newBlockId } });
          break;
        }
        case "open_page":
          results.push({
            type: action.type,
            result: { navigateTo: `/app/page/${String(config.pageId ?? pageId)}` },
          });
          break;
        case "open_url":
          results.push({ type: action.type, result: { openUrl: String(config.url ?? "") } });
          break;
        case "edit_properties": {
          const recordId = input.recordId ?? (typeof config.recordId === "string" ? config.recordId : null);
          if (!recordId) throw errors.validation("edit_properties requires recordId");
          const record = await db.query<{ properties: Record<string, unknown> }>(
            "SELECT properties FROM records WHERE id = $1 AND workspace_id = $2",
            [recordId, page.workspace_id],
          );
          if (!record.rows[0]) throw errors.notFound("Record not found");
          const updates =
            typeof config.properties === "object" && config.properties !== null
              ? (config.properties as Record<string, unknown>)
              : {};
          await db.query("UPDATE records SET properties = properties || $2::jsonb, updated_at = now() WHERE id = $1", [
            recordId,
            JSON.stringify(updates),
          ]);
          results.push({ type: action.type, result: { recordId } });
          break;
        }
        case "add_page": {
          const title = String(config.title ?? "New page");
          const newPageId = newId("pg");
          await db.query(
            "INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, created_by, updated_by, teamspace_id) VALUES ($1, $2, 'page', $3, $4, $5, $5, $6)",
            [newPageId, page.workspace_id, pageId, title, auth.userId, page.teamspace_id],
          );
          await db.query(
            "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, '[]'::jsonb, 'V')",
            [newId("blk"), page.workspace_id, newPageId],
          );
          results.push({ type: action.type, result: { pageId: newPageId } });
          break;
        }
        case "show_confirmation":
          notice = String(config.message ?? "Action completed");
          results.push({ type: action.type, result: { message: notice } });
          break;
        case "run_automation": {
          const automation = await db.query<{ id: string }>(
            "SELECT id FROM automations WHERE id = $1 AND workspace_id = $2 AND enabled = true",
            [String(config.automationId ?? ""), page.workspace_id],
          );
          if (!automation.rows[0]) throw errors.notFound("Automation not found");
          const runs = await runAutomationsForEvent(db, ctx.config, {
            workspaceId: page.workspace_id,
            triggerType: "button.clicked",
            pageId,
            recordId: input.recordId ?? null,
            actorId: auth.userId,
          });
          results.push({ type: action.type, result: runs });
          break;
        }
        case "add_record": {
          const databaseId = String(config.databaseId ?? "").trim();
          if (!databaseId) throw errors.validation("add_record requires a database");
          const databaseRow = await db.query<{ id: string }>(
            "SELECT id FROM databases WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
            [databaseId, page.workspace_id],
          );
          if (!databaseRow.rows[0]) throw errors.notFound("Database not found");
          const sourceRow = await db.query<{ id: string }>(
            "SELECT id FROM data_sources WHERE database_id = $1 AND workspace_id = $2 ORDER BY position LIMIT 1",
            [databaseId, page.workspace_id],
          );
          const sourceId = sourceRow.rows[0]?.id;
          if (!sourceId) throw errors.notFound("Database data source not found");
          const titleColumn = await db.query<{ name: string }>(
            `SELECT dp.name FROM database_properties dp
             WHERE dp.data_source_id = $1 AND dp.type = 'title' LIMIT 1`,
            [sourceId],
          );
          const titleName = titleColumn.rows[0]?.name ?? "Name";
          const title = String(config.title ?? "New record");
          const created = await createRecordInternal(ctx, {
            workspaceId: page.workspace_id,
            dataSourceId: sourceId,
            properties: { [titleName]: title },
            createdBy: auth.userId,
            actorId: auth.userId,
          });
          results.push({ type: action.type, result: { recordId: created.record.id, pageId: created.page.id } });
          break;
        }
        case "duplicate_page": {
          const copyId = newId("pg");
          await db.query(
            "INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, icon, cover, layout, created_by, updated_by, teamspace_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $9, $10)",
            [
              copyId,
              page.workspace_id,
              page.parent_type,
              page.parent_id,
              `${page.title} (copy)`,
              page.icon,
              page.cover,
              JSON.stringify(page.layout ?? {}),
              auth.userId,
              page.teamspace_id,
            ],
          );
          const sourceBlocks = await db.query<{
            type: string;
            content: Record<string, unknown>;
            rich_text: unknown[];
            position: string;
          }>(
            "SELECT type, content, rich_text, position FROM blocks WHERE page_id = $1 AND archived = false ORDER BY position",
            [pageId],
          );
          for (const source of sourceBlocks.rows) {
            await db.query(
              "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)",
              [
                newId("blk"),
                page.workspace_id,
                copyId,
                source.type,
                JSON.stringify(source.content),
                JSON.stringify(source.rich_text),
                source.position,
              ],
            );
          }
          results.push({ type: action.type, result: { pageId: copyId } });
          break;
        }
        case "archive_page":
          await db.query("UPDATE pages SET is_archived = true, archived_at = now() WHERE id = $1", [pageId]);
          results.push({ type: action.type });
          break;
        case "delete_page":
          await db.query("UPDATE pages SET in_trash = true, trashed_at = now() WHERE id = $1", [pageId]);
          results.push({ type: action.type });
          break;
        default:
          results.push({ type: action.type, result: { skipped: true } });
      }
    }
    await rebuildPageDerivedData(db, await getPageRow(db, pageId));
    realtime.broadcastPage(pageId, { type: "blocks.invalidated", pageId });
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: auth.userId,
      action: "button.executed",
      resourceType: "block",
      resourceId: blockId,
      metadata: { results },
    });
    return { ok: true, results, notice };
  });

  void updateBlockRow;
}
