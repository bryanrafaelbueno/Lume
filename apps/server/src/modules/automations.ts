import {
  type AutomationDefinition,
  type ButtonAction,
  evaluateFormula,
  generateFractionalIndex,
  markdownToBlocks,
  validateAutomation,
  validateButtonActions,
  validateReminder,
} from "@lume/core";
import { validateWebhookUrl } from "@lume/core/webhooks";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requirePageAccess, requireWorkspaceMember } from "../lib/access";
import { requireAuth, requireUserId } from "../lib/auth";
import { errors } from "../lib/errors";
import { createNotification, recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { runAutomationsForEvent } from "../services/automationRunner";
import { sendMailFromUserAccount } from "../services/mailSender";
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

function resolveTemplateString(value: string, variables: Record<string, string>): string {
  return value.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, key: string) =>
    key in variables ? (variables[key] ?? "") : match,
  );
}

function resolveTemplateValue(value: unknown, variables: Record<string, string>): unknown {
  if (typeof value === "string") return resolveTemplateString(value, variables);
  if (Array.isArray(value)) return value.map((item) => resolveTemplateValue(item, variables));
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = resolveTemplateValue(item, variables);
    }
    return output;
  }
  return value;
}

function formulaValueToText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) return value.map((item) => formulaValueToText(item)).join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.title === "string") return record.title;
    if (typeof record.name === "string") return record.name;
    if (typeof record.email === "string") return record.email;
    if (typeof record.id === "string") return record.id;
    if (record.start instanceof Date && record.end instanceof Date) {
      return `${record.start.toISOString().slice(0, 10)} - ${record.end.toISOString().slice(0, 10)}`;
    }
  }
  return "";
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(/[,\n;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

interface ButtonFilter {
  property: string;
  operator: string;
  value?: unknown;
}

function parseButtonFilters(config: Record<string, unknown>): ButtonFilter[] {
  const rawFilters = Array.isArray(config.filters)
    ? config.filters
    : config.filter && typeof config.filter === "object"
      ? [config.filter]
      : config.filterProperty
        ? [{ property: config.filterProperty, operator: config.filterOperator, value: config.filterValue }]
        : [];
  const filters: ButtonFilter[] = [];
  for (const item of rawFilters) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const property = String(record.property ?? "").trim();
    if (!property) continue;
    const operator = String(record.operator ?? "equals")
      .trim()
      .toLowerCase();
    filters.push({
      property,
      operator,
      ...(record.value !== undefined ? { value: record.value } : {}),
    });
  }
  return filters;
}

function filterString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map((item) => filterString(item)).join(",");
  return String(value);
}

function matchesButtonFilter(properties: Record<string, unknown>, filter: ButtonFilter): boolean {
  const actual = properties[filter.property];
  const expected = filter.value;
  const actualText = filterString(actual);
  const expectedText = filterString(expected);
  switch (filter.operator) {
    case "equals":
    case "is":
    case "is_equal":
      if (Array.isArray(actual)) return actual.some((item) => filterString(item) === expectedText);
      if (typeof actual === "boolean" || typeof expected === "boolean") {
        const actualBool = actual === true || actualText === "true";
        const expectedBool = expected === true || expectedText === "true";
        return actualBool === expectedBool;
      }
      return actualText === expectedText;
    case "not_equals":
    case "is_not":
    case "not_equal":
      return !matchesButtonFilter(properties, { ...filter, operator: "equals" });
    case "contains":
      if (Array.isArray(actual))
        return actual.some((item) => filterString(item).toLowerCase().includes(expectedText.toLowerCase()));
      return actualText.toLowerCase().includes(expectedText.toLowerCase());
    case "not_contains":
      return !matchesButtonFilter(properties, { ...filter, operator: "contains" });
    case "starts_with":
      return actualText.toLowerCase().startsWith(expectedText.toLowerCase());
    case "ends_with":
      return actualText.toLowerCase().endsWith(expectedText.toLowerCase());
    case "greater_than":
      return Number(actual) > Number(expected);
    case "greater_or_equal":
    case "greater_than_or_equal":
      return Number(actual) >= Number(expected);
    case "less_than":
      return Number(actual) < Number(expected);
    case "less_or_equal":
    case "less_than_or_equal":
      return Number(actual) <= Number(expected);
    case "is_empty":
      return actual === null || actual === undefined || actual === "" || (Array.isArray(actual) && actual.length === 0);
    case "is_not_empty":
      return !matchesButtonFilter(properties, { ...filter, operator: "is_empty" });
    case "is_checked":
      return actual === true || actualText === "true";
    case "is_not_checked":
      return !(actual === true || actualText === "true");
    default:
      return actualText === expectedText;
  }
}

function parseButtonProperties(
  config: Record<string, unknown>,
  propertyTypes: Map<string, string>,
): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  if (config.properties && typeof config.properties === "object" && !Array.isArray(config.properties)) {
    for (const [key, value] of Object.entries(config.properties as Record<string, unknown>)) {
      raw[key] = value;
    }
  } else if (typeof config.properties === "string" && config.properties.trim()) {
    try {
      const parsed = JSON.parse(config.properties) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) raw[key] = value;
      }
    } catch {
      throw errors.validation("Button properties must be valid JSON");
    }
  }
  if (Array.isArray(config.propertyEdits)) {
    for (const item of config.propertyEdits) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const name = String(entry.property ?? entry.name ?? "").trim();
      if (!name) continue;
      raw[name] = entry.value;
    }
  }
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(raw)) {
    const type = propertyTypes.get(name);
    if (type === "checkbox") {
      if (typeof value === "boolean") result[name] = value;
      else {
        const normalized = String(value ?? "")
          .trim()
          .toLowerCase();
        result[name] = ["true", "1", "yes", "on", "checked"].includes(normalized);
      }
    } else if (type === "number") {
      const numeric = typeof value === "number" ? value : Number(String(value ?? "").trim());
      if (!Number.isFinite(numeric)) throw errors.validation(`Property "${name}" requires a number`);
      result[name] = numeric;
    } else if (type === "multi_select") {
      result[name] = Array.isArray(value) ? value.map(String) : stringList(value);
    } else if (value === null || value === undefined) {
      result[name] = null;
    } else {
      result[name] = value;
    }
  }
  return result;
}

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
    const input = z
      .object({ recordId: z.string().nullable().optional(), confirmed: z.boolean().optional() })
      .parse(request.body ?? {});
    const blockRow = await db.query<{
      id: string;
      type: string;
      content: Record<string, unknown>;
      rich_text: unknown[];
      page_id: string;
      parent_id: string | null;
      position: string;
    }>(
      "SELECT id, type, content, rich_text, page_id, parent_id, position FROM blocks WHERE id = $1 AND page_id = $2 AND archived = false",
      [blockId, pageId],
    );
    const block = blockRow.rows[0];
    if (block?.type !== "button") throw errors.notFound("Button not found");
    const actions = (Array.isArray(block.content.actions) ? block.content.actions : []) as ButtonAction[];
    const validation = validateButtonActions(actions);
    if (validation.length > 0) throw errors.validation("Invalid button", validation);
    const buttonLabel =
      (Array.isArray(block.rich_text) ? block.rich_text : [])
        .map((span) => (span && typeof span === "object" ? String((span as { text?: unknown }).text ?? "") : ""))
        .join("")
        .trim() || "Button";
    const userRow = await db.query<{ name: string; email: string }>("SELECT name, email FROM users WHERE id = $1", [
      auth.userId,
    ]);
    const actor = userRow.rows[0];
    const now = new Date();
    const variableStrings: Record<string, string> = {
      "page.title": page.title ?? "",
      "page.id": page.id,
      "page.url": `${ctx.config.publicUrl.replace(/\/+$/, "")}/app/page/${pageId}`,
      "button.label": buttonLabel,
      "user.name": actor?.name ?? "",
      "user.email": actor?.email ?? "",
      clicked_by: actor?.name ?? "",
      clicked_by_name: actor?.name ?? "",
      clicked_by_email: actor?.email ?? "",
      today: now.toISOString().slice(0, 10),
      date: now.toISOString().slice(0, 10),
      now: now.toISOString(),
      time: now.toISOString().slice(11, 16),
    };
    const applyDefineVariables = (rawConfig: Record<string, unknown>): string[] => {
      const definitions = Array.isArray(rawConfig.variables) ? rawConfig.variables : [];
      const names: string[] = [];
      for (const definition of definitions) {
        if (!definition || typeof definition !== "object") continue;
        const entry = definition as Record<string, unknown>;
        const name = String(entry.name ?? "").trim();
        if (!name) continue;
        const rawValue = entry.value ?? "";
        const formulaSource =
          entry.formula === true || (typeof rawValue === "string" && rawValue.trim().startsWith("="));
        let resolved = "";
        if (formulaSource) {
          const expression = String(rawValue ?? "")
            .trim()
            .replace(/^=/, "");
          const evaluation = evaluateFormula(expression, {
            props: { ...variableStrings },
            pageId,
            variables: { ...variableStrings },
          });
          if (!evaluation.ok) {
            throw errors.validation(`Variable "${name}" formula error: ${evaluation.error.message}`);
          }
          resolved = formulaValueToText(evaluation.value);
        } else {
          resolved = resolveTemplateString(String(rawValue ?? ""), variableStrings);
        }
        variableStrings[name] = resolved;
        names.push(name);
      }
      return names;
    };
    const confirmationIndex = actions.findIndex((action) => action.type === "show_confirmation");
    if (confirmationIndex >= 0 && input.confirmed !== true) {
      for (const action of actions.slice(0, confirmationIndex)) {
        if (action.type === "define_variables") applyDefineVariables(action.config ?? {});
      }
      const pendingConfirmation = actions[confirmationIndex]!;
      return {
        ok: false,
        requiresConfirmation: true,
        confirmationMessage: resolveTemplateString(
          String(pendingConfirmation.config?.message ?? "Are you sure you want to continue?"),
          variableStrings,
        ),
        results: [],
      };
    }

    const propertyTypesFor = async (dataSourceId: string): Promise<Map<string, string>> => {
      const rows = await db.query<{ name: string; type: string }>(
        "SELECT name, type FROM database_properties WHERE data_source_id = $1 AND workspace_id = $2",
        [dataSourceId, page.workspace_id],
      );
      return new Map(rows.rows.map((row) => [row.name, row.type]));
    };

    const insertMarkdownBlocks = async (
      targetPageId: string,
      markdown: string,
      placement: string,
      parentId: string | null,
      buttonPosition: string,
    ): Promise<string[]> => {
      const parsedBlocks = markdownToBlocks(markdown).filter((item) => item && typeof item.type === "string");
      if (parsedBlocks.length === 0) return [];
      const topLevel = placement === "top" || placement === "bottom";
      const siblings = await db.query<{ id: string; position: string }>(
        `SELECT id, position FROM blocks
         WHERE page_id = $1 AND archived = false AND parent_id IS NOT DISTINCT FROM $2
         ORDER BY position ASC, created_at ASC`,
        [targetPageId, topLevel ? null : parentId],
      );
      let before: string | null = null;
      let after: string | null = null;
      if (placement === "top") {
        after = siblings.rows[0]?.position ?? null;
      } else if (placement === "bottom") {
        before = siblings.rows[siblings.rows.length - 1]?.position ?? null;
      } else {
        const index = siblings.rows.findIndex((row) => row.position === buttonPosition);
        if (index >= 0) {
          before = index > 0 ? (siblings.rows[index - 1]?.position ?? null) : null;
          after = placement === "above" ? buttonPosition : (siblings.rows[index + 1]?.position ?? null);
        } else {
          before = siblings.rows[siblings.rows.length - 1]?.position ?? null;
        }
      }
      const createdIds: string[] = [];
      for (const parsed of parsedBlocks) {
        const id = newId("blk");
        const position: string = generateFractionalIndex(before, after);
        await db.query(
          `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)`,
          [
            id,
            page.workspace_id,
            targetPageId,
            topLevel ? null : parentId,
            parsed.type,
            JSON.stringify(parsed.content ?? {}),
            JSON.stringify(parsed.richText ?? []),
            position,
            auth.userId,
          ],
        );
        before = position;
        createdIds.push(id);
      }
      return createdIds;
    };

    const replacePageContent = async (targetPageId: string, markdown: string): Promise<void> => {
      if (!markdown.trim()) return;
      await db.query("DELETE FROM blocks WHERE page_id = $1", [targetPageId]);
      const parsedBlocks = markdownToBlocks(markdown);
      let previous: string | null = null;
      for (const parsed of parsedBlocks) {
        const position: string = previous === null ? "V" : generateFractionalIndex(previous, null);
        await db.query(
          `INSERT INTO blocks (id, workspace_id, page_id, parent_id, type, content, rich_text, position, created_by)
           VALUES ($1, $2, $3, NULL, $4, $5::jsonb, $6::jsonb, $7, $8)`,
          [
            newId("blk"),
            page.workspace_id,
            targetPageId,
            parsed.type,
            JSON.stringify(parsed.content ?? {}),
            JSON.stringify(parsed.richText ?? []),
            position,
            auth.userId,
          ],
        );
        previous = position;
      }
    };

    const results: Array<{ type: string; result?: unknown }> = [];
    let notice: string | null = null;
    let createdPageId: string | null = null;
    for (const action of actions) {
      const rawConfig = action.config ?? {};
      if (action.type === "define_variables") {
        const names = applyDefineVariables(rawConfig);
        results.push({ type: action.type, result: { variables: names } });
        continue;
      }
      const config = resolveTemplateValue(rawConfig, variableStrings) as Record<string, unknown>;
      try {
        switch (action.type) {
          case "insert_blocks": {
            const template = String(config.template ?? config.text ?? "Content inserted by the button");
            const placement = String(config.placement ?? "below").toLowerCase();
            const blockIds = await insertMarkdownBlocks(pageId, template, placement, block.parent_id, block.position);
            results.push({ type: action.type, result: { blockIds, blockId: blockIds[0] ?? null, placement } });
            break;
          }
          case "open_page": {
            const targetPageId =
              config.useCreatedPage === true && createdPageId ? createdPageId : String(config.pageId ?? pageId);
            results.push({ type: action.type, result: { navigateTo: `/app/page/${targetPageId}` } });
            break;
          }
          case "open_url": {
            const url = String(config.url ?? "").trim();
            if (!url) throw errors.validation("Open URL requires a URL");
            if (!/^https?:\/\//i.test(url) && !url.startsWith("/")) {
              throw errors.validation("Open URL requires an http(s) URL or an app path");
            }
            results.push({ type: action.type, result: { openUrl: url } });
            break;
          }
          case "edit_properties": {
            const recordId = input.recordId ?? (typeof config.recordId === "string" ? config.recordId : null);
            if (!recordId) throw errors.validation("edit_properties requires a record");
            const record = await db.query<{ properties: Record<string, unknown>; data_source_id: string }>(
              "SELECT properties, data_source_id FROM records WHERE id = $1 AND workspace_id = $2",
              [recordId, page.workspace_id],
            );
            if (!record.rows[0]) throw errors.notFound("Record not found");
            const types = await propertyTypesFor(record.rows[0].data_source_id);
            const updates = parseButtonProperties(config, types);
            if (Object.keys(updates).length === 0) throw errors.validation("Choose at least one property to update");
            await db.query(
              "UPDATE records SET properties = properties || $2::jsonb, updated_by = $3, updated_at = now() WHERE id = $1",
              [recordId, JSON.stringify(updates), auth.userId],
            );
            results.push({ type: action.type, result: { recordId, properties: Object.keys(updates) } });
            break;
          }
          case "edit_pages": {
            const databaseId = String(config.databaseId ?? "").trim();
            if (!databaseId) throw errors.validation("Edit pages requires a database");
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
            const types = await propertyTypesFor(sourceId);
            const updates = parseButtonProperties(config, types);
            if (Object.keys(updates).length === 0) throw errors.validation("Choose at least one property to update");
            const filters = parseButtonFilters(config);
            const rows = await db.query<{ id: string; properties: Record<string, unknown> }>(
              `SELECT id, properties FROM records
               WHERE data_source_id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND archived_at IS NULL AND is_template = false`,
              [sourceId, page.workspace_id],
            );
            const updatedIds: string[] = [];
            for (const row of rows.rows) {
              if (!filters.every((filter) => matchesButtonFilter(row.properties ?? {}, filter))) continue;
              await db.query(
                "UPDATE records SET properties = properties || $2::jsonb, updated_by = $3, updated_at = now() WHERE id = $1",
                [row.id, JSON.stringify(updates), auth.userId],
              );
              updatedIds.push(row.id);
            }
            realtime.broadcastWorkspace(page.workspace_id, {
              type: "database.records_changed",
              databaseId,
              dataSourceId: sourceId,
            });
            results.push({
              type: action.type,
              result: { updated: updatedIds.length, recordIds: updatedIds, databaseId },
            });
            break;
          }
          case "add_page": {
            const databaseId = String(config.databaseId ?? "").trim();
            const title = String(config.title ?? "New page").trim() || "New page";
            const content = String(config.content ?? config.template ?? "");
            if (databaseId) {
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
              const types = await propertyTypesFor(sourceId);
              const properties = parseButtonProperties(config, types);
              const titleName = [...types.entries()].find(([, type]) => type === "title")?.[0] ?? "Name";
              if (types.has(titleName) && (properties[titleName] === undefined || properties[titleName] === "")) {
                properties[titleName] = title;
              }
              const created = await createRecordInternal(ctx, {
                workspaceId: page.workspace_id,
                dataSourceId: sourceId,
                properties,
                createdBy: auth.userId,
                actorId: auth.userId,
                ...(typeof config.templateId === "string" && config.templateId.trim()
                  ? { templateId: config.templateId.trim() }
                  : {}),
              });
              if (content.trim()) await replacePageContent(created.page.id, content);
              createdPageId = created.page.id;
              await rebuildPageDerivedData(db, await getPageRow(db, created.page.id));
              results.push({
                type: action.type,
                result: { pageId: created.page.id, recordId: created.record.id, databaseId },
              });
            } else {
              const newPageId = newId("pg");
              await db.query(
                "INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, created_by, updated_by, teamspace_id) VALUES ($1, $2, 'page', $3, $4, $5, $5, $6)",
                [newPageId, page.workspace_id, pageId, title, auth.userId, page.teamspace_id],
              );
              if (content.trim()) {
                await replacePageContent(newPageId, content);
              } else {
                await db.query(
                  "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, '[]'::jsonb, 'V')",
                  [newId("blk"), page.workspace_id, newPageId],
                );
              }
              createdPageId = newPageId;
              await rebuildPageDerivedData(db, await getPageRow(db, newPageId));
              results.push({ type: action.type, result: { pageId: newPageId } });
            }
            break;
          }
          case "show_confirmation": {
            notice = String(config.message ?? "Action completed");
            results.push({ type: action.type, result: { message: notice } });
            break;
          }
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
            const types = await propertyTypesFor(sourceId);
            const properties = parseButtonProperties(config, types);
            if (properties[titleName] === undefined || properties[titleName] === "") properties[titleName] = title;
            const created = await createRecordInternal(ctx, {
              workspaceId: page.workspace_id,
              dataSourceId: sourceId,
              properties,
              createdBy: auth.userId,
              actorId: auth.userId,
            });
            createdPageId = created.page.id;
            results.push({ type: action.type, result: { recordId: created.record.id, pageId: created.page.id } });
            break;
          }
          case "send_notification": {
            const message = String(config.message ?? "").trim();
            if (!message) throw errors.validation("Notification message is required");
            const members = await db.query<{ user_id: string; email: string }>(
              `SELECT wm.user_id, u.email FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = $1`,
              [page.workspace_id],
            );
            const requestedIds = new Set(stringList(config.recipientIds ?? config.recipients));
            const requestedEmails = new Set(stringList(config.recipientEmails).map((email) => email.toLowerCase()));
            const recipients = members.rows
              .filter((member) => requestedIds.has(member.user_id) || requestedEmails.has(member.email.toLowerCase()))
              .map((member) => member.user_id);
            if (recipients.length === 0) {
              throw errors.validation("Select at least one recipient for Send notification");
            }
            const uniqueRecipients = [...new Set(recipients)];
            if (uniqueRecipients.length > 20) throw errors.validation("Send notification supports up to 20 recipients");
            const title = config.title ? String(config.title) : `Button: ${buttonLabel}`;
            for (const userId of uniqueRecipients) {
              await createNotification(db, {
                workspaceId: page.workspace_id,
                userId,
                type: "button",
                title,
                body: message,
                pageId,
              });
            }
            results.push({ type: action.type, result: { recipients: uniqueRecipients.length } });
            break;
          }
          case "send_mail": {
            const to = stringList(config.to);
            const cc = stringList(config.cc);
            const bcc = stringList(config.bcc);
            const subject = String(config.subject ?? "").trim() || `Message from ${buttonLabel}`;
            const body = String(config.message ?? config.body ?? "");
            const sent = await sendMailFromUserAccount(db, ctx.config, {
              workspaceId: page.workspace_id,
              userId: auth.userId,
              accountId: typeof config.accountId === "string" ? config.accountId : null,
              to,
              cc,
              bcc,
              subject,
              body,
              displayName: config.displayName ? String(config.displayName) : null,
              replyTo: config.replyTo ? String(config.replyTo) : null,
            });
            results.push({ type: action.type, result: sent });
            break;
          }
          case "send_webhook": {
            const url = String(config.url ?? "").trim();
            if (!url) throw errors.validation("Send webhook requires a URL");
            const urlError = validateWebhookUrl(url);
            if (urlError && !ctx.config.allowPrivateWebhooks) throw errors.validation(urlError);
            let customPayload: unknown = {};
            if (typeof config.payload === "string" && config.payload.trim()) {
              try {
                customPayload = JSON.parse(config.payload) as unknown;
              } catch {
                throw errors.validation("Webhook payload must be valid JSON");
              }
            } else if (config.payload && typeof config.payload === "object") {
              customPayload = config.payload;
            }
            const response = await fetch(url, {
              method: "POST",
              headers: { "content-type": "application/json", "user-agent": "Lume-Workspace/1.0" },
              body: JSON.stringify({
                event: "button.clicked",
                page: { id: pageId, title: page.title ?? "" },
                button: { id: blockId, label: buttonLabel },
                user: { id: auth.userId, name: actor?.name ?? "", email: actor?.email ?? "" },
                variables: variableStrings,
                payload: customPayload,
                timestamp: now.toISOString(),
              }),
              signal: AbortSignal.timeout(15_000),
            });
            const responseText = (await response.text().catch(() => "")).slice(0, 500);
            if (!response.ok) {
              throw errors.validation(`Webhook returned HTTP ${response.status}`);
            }
            results.push({ type: action.type, result: { ok: true, status: response.status, body: responseText } });
            break;
          }
          case "send_slack": {
            const token = process.env.LUME_SLACK_BOT_TOKEN?.trim();
            if (!token) {
              throw errors.validation("Slack is not configured on the server (LUME_SLACK_BOT_TOKEN)");
            }
            const channel = String(config.channel ?? "").trim() || "#general";
            const text = String(config.message ?? "").trim();
            if (!text) throw errors.validation("Slack notification message is required");
            const response = await fetch("https://slack.com/api/chat.postMessage", {
              method: "POST",
              headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
              body: JSON.stringify({ channel, text }),
              signal: AbortSignal.timeout(15_000),
            });
            const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
            if (!response.ok || data.ok !== true) {
              throw errors.validation(`Slack returned an error: ${String(data.error ?? `HTTP ${response.status}`)}`);
            }
            results.push({ type: action.type, result: { ok: true, channel, ts: data.ts ?? null } });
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
            createdPageId = copyId;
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
      } catch (caught) {
        if (caught instanceof Error && caught.name === "AppError") throw caught;
        throw errors.validation(
          `Button action ${action.type} failed: ${caught instanceof Error ? caught.message : String(caught)}`,
        );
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
