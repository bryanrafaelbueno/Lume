import {
  type AutomationAction,
  type AutomationDefinition,
  decideAutomationExecution,
  interpolateTemplate,
  type TriggerType,
  validateAutomation,
} from "@lume/core";
import type { AppConfig } from "../config";
import type { DbClient } from "../db/client";
import { createNotification, publishEvent } from "../lib/events";
import { newId } from "../lib/ids";
import { AUTOMATION_SYSTEM_PROMPT, generateAiCompletion } from "./aiService";

export interface AutomationEvent {
  workspaceId: string;
  triggerType: TriggerType;
  databaseId?: string | null;
  pageId?: string | null;
  recordId?: string | null;
  record?: Record<string, unknown>;
  previous?: Record<string, unknown>;
  changedProperty?: string;
  actorId?: string | null;
  formViewId?: string | null;
}

export interface AutomationRunSummary {
  automationId: string;
  runId: string;
  status: "success" | "failed" | "skipped";
  actionsExecuted: number;
  error?: string;
}

async function recordAutomationMutation(
  db: DbClient,
  appConfig: AppConfig,
  event: AutomationEvent,
  action: AutomationAction,
  scope: { trigger?: Record<string, unknown>; variables?: Record<string, unknown> },
): Promise<unknown> {
  const config = action.config ?? {};
  const interpolate = (value: unknown): unknown =>
    typeof value === "string"
      ? interpolateTemplate(value, { ...(scope.trigger ? { trigger: scope.trigger } : {}) })
      : value;
  switch (action.type) {
    case "edit_property": {
      if (!event.recordId || typeof config.property !== "string") return { skipped: true };
      const current = await db.query<{ properties: Record<string, unknown> }>(
        "SELECT properties FROM records WHERE id = $1",
        [event.recordId],
      );
      if (!current.rows[0]) return { skipped: true };
      const nextValue =
        config.valueExpression !== undefined ? interpolate(config.valueExpression) : interpolate(config.value);
      const properties = { ...current.rows[0].properties, [config.property]: nextValue };
      await db.query("UPDATE records SET properties = $2::jsonb, updated_at = now() WHERE id = $1", [
        event.recordId,
        JSON.stringify(properties),
      ]);
      return { property: config.property, value: nextValue };
    }
    case "create_record": {
      const targetDataSourceId = typeof config.targetDataSourceId === "string" ? config.targetDataSourceId : null;
      if (!targetDataSourceId) return { skipped: true };
      const ds = await db.query<{ id: string; workspace_id: string; database_id: string }>(
        "SELECT id, workspace_id, database_id FROM data_sources WHERE id = $1 AND workspace_id = $2",
        [targetDataSourceId, event.workspaceId],
      );
      if (!ds.rows[0]) return { skipped: true };
      const dbRow = await db.query<{ page_id: string | null; created_by: string | null }>(
        "SELECT page_id, created_by FROM databases WHERE id = $1",
        [ds.rows[0].database_id],
      );
      const titleValue = interpolate(typeof config.title === "string" ? config.title : "Automatic record");
      const props =
        typeof config.properties === "object" && config.properties !== null
          ? (config.properties as Record<string, unknown>)
          : {};
      const titleProp = await db.query<{ name: string }>(
        "SELECT name FROM database_properties WHERE data_source_id = $1 AND type = 'title' LIMIT 1",
        [targetDataSourceId],
      );
      if (titleProp.rows[0]) props[titleProp.rows[0].name] = String(titleValue ?? "");
      const pageId = newId("pg");
      const recordId = newId("rec");
      await db.query(
        `INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, created_by, updated_by, layout) VALUES ($1, $2, $3, $4, $5, $6, $6, '{}'::jsonb)`,
        [
          pageId,
          event.workspaceId,
          dbRow.rows[0]?.page_id ? "page" : "database",
          dbRow.rows[0]?.page_id ?? ds.rows[0].database_id,
          String(titleValue ?? ""),
          event.actorId ?? dbRow.rows[0]?.created_by ?? null,
        ],
      );
      await db.query(
        "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, '[]'::jsonb, 'V')",
        [newId("blk"), event.workspaceId, pageId],
      );
      await db.query(
        `INSERT INTO records (id, workspace_id, data_source_id, page_id, properties, created_by, updated_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $6)`,
        [
          recordId,
          event.workspaceId,
          targetDataSourceId,
          pageId,
          JSON.stringify(props),
          event.actorId ?? dbRow.rows[0]?.created_by ?? null,
        ],
      );
      return { recordId, pageId };
    }
    case "create_page": {
      const titleValue = interpolate(typeof config.title === "string" ? config.title : "Automatic page");
      const body = typeof config.content === "string" ? interpolate(config.content) : "";
      const parentPageId = typeof config.parentPageId === "string" ? config.parentPageId : null;
      const pageId = newId("pg");
      await db.query(
        `INSERT INTO pages (id, workspace_id, parent_type, parent_id, title, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [
          pageId,
          event.workspaceId,
          parentPageId ? "page" : "workspace",
          parentPageId,
          String(titleValue ?? ""),
          event.actorId ?? null,
        ],
      );
      await db.query(
        "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, $4::jsonb, 'V')",
        [newId("blk"), event.workspaceId, pageId, JSON.stringify(body ? [{ text: String(body) }] : [])],
      );
      return { pageId };
    }
    case "send_notification": {
      const userId =
        typeof config.userId === "string"
          ? config.userId
          : typeof event.record?.created_by === "string"
            ? (event.record.created_by as string)
            : (event.actorId ?? null);
      if (!userId) return { skipped: true };
      const message = String(interpolate(typeof config.message === "string" ? config.message : "Automation executed"));
      await createNotification(db, {
        workspaceId: event.workspaceId,
        userId,
        type: "automation",
        title: typeof config.title === "string" ? String(interpolate(config.title)) : "Automation",
        body: message,
        pageId: event.pageId ?? null,
      });
      return { notified: userId, message };
    }
    case "send_webhook": {
      await publishEvent(db, {
        workspaceId: event.workspaceId,
        type: "automation.executed",
        aggregateType: "automation",
        aggregateId: typeof config.url === "string" ? config.url : "",
        payload: {
          url: interpolate(config.url),
          body: interpolate(config.body ?? {}),
          recordId: event.recordId ?? null,
        },
      });
      return { queued: true };
    }
    case "add_comment": {
      if (!event.pageId) return { skipped: true };
      const text = String(interpolate(typeof config.text === "string" ? config.text : "Automatic comment"));
      const id = newId("cmt");
      await db.query(
        "INSERT INTO comments (id, workspace_id, page_id, author_id, content) VALUES ($1, $2, $3, $4, $5)",
        [id, event.workspaceId, event.pageId, event.actorId ?? null, text.slice(0, 10_000)],
      );
      return { commentId: id };
    }
    case "run_ai": {
      const prompt = String(interpolate(typeof config.prompt === "string" ? config.prompt : ""));
      const result = await generateAiCompletion(db, appConfig, {
        workspaceId: event.workspaceId,
        userId: event.actorId ?? "system",
        action: "chat",
        prompt,
        system: AUTOMATION_SYSTEM_PROMPT,
        context: [],
      });
      if (event.pageId && typeof config.outputProperty !== "string") {
        const blockId = newId("blk");
        await db.query(
          "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position) VALUES ($1, $2, $3, 'paragraph', '{}'::jsonb, $4::jsonb, $5)",
          [blockId, event.workspaceId, event.pageId, JSON.stringify([{ text: result.text }]), `zz${Date.now()}`],
        );
      }
      return { text: result.text, creditsUsed: result.creditsUsed };
    }
    case "open_url":
    case "show_confirmation":
      return { uiAction: action.type, config };
    default:
      return { skipped: true };
  }
}

/**
 * Executes matching automations for a trigger event. Automations never recursively trigger
 * automations (blueprint FUN-BR loop prevention), and runs are logged per invocation.
 */
export async function runAutomationsForEvent(
  db: DbClient,
  config: AppConfig,
  event: AutomationEvent,
): Promise<AutomationRunSummary[]> {
  const automations = await db.query<{
    id: string;
    database_id: string | null;
    page_id: string | null;
    name: string;
    definition: AutomationDefinition;
    enabled: boolean;
  }>(
    `SELECT id, database_id, page_id, name, definition, enabled FROM automations
     WHERE workspace_id = $1 AND enabled = true ORDER BY created_at ASC`,
    [event.workspaceId],
  );
  const summaries: AutomationRunSummary[] = [];
  // Open-source edition has no commercial automation quota; only per-automation limits and loop guards apply.
  const planRunLimit = Number.MAX_SAFE_INTEGER;
  const usage = await db.query<{ count: string }>(
    "SELECT count(*)::text AS count FROM automation_runs WHERE workspace_id = $1 AND started_at > now() - interval '24 hours'",
    [event.workspaceId],
  );
  let runsInWindow = Number(usage.rows[0]?.count ?? 0);

  for (const automation of automations.rows) {
    const definition: AutomationDefinition = {
      ...automation.definition,
      id: automation.id,
      name: automation.name,
      enabled: automation.enabled,
    };
    if (automation.database_id && event.databaseId && automation.database_id !== event.databaseId) continue;
    if (automation.page_id && event.pageId && automation.page_id !== event.pageId) continue;
    if (!validateAutomation(definition).ok) continue;
    const dailyRuns = await db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM automation_runs WHERE automation_id = $1 AND started_at > now() - interval '24 hours'",
      [automation.id],
    );
    const maxRunsPerWindow = Math.min(definition.maxRunsPerDay ?? Number.MAX_SAFE_INTEGER, planRunLimit);
    const decision = decideAutomationExecution(
      definition,
      {
        type: event.triggerType,
        ...(event.record ? { record: event.record } : {}),
        ...(event.previous ? { previous: event.previous } : {}),
        ...(event.changedProperty ? { changedProperty: event.changedProperty } : {}),
      },
      {
        chainDepth: 0,
        runsInWindow: Math.max(runsInWindow, Number(dailyRuns.rows[0]?.count ?? 0)),
        maxRunsPerWindow,
      },
    );
    if (!decision.allowed) continue;
    const runId = newId("run");
    const startedAt = Date.now();
    const logs: Array<{ action: string; result: unknown }> = [];
    let status: "success" | "failed" = "success";
    let errorMessage: string | undefined;
    const scope = { trigger: event.record ?? {}, variables: { recordId: event.recordId } };
    try {
      for (const action of definition.actions) {
        const result = await recordAutomationMutation(db, config, event, action, scope);
        logs.push({ action: action.type, result });
      }
    } catch (error) {
      status = "failed";
      errorMessage = error instanceof Error ? error.message : "Unknown error";
    }
    runsInWindow += 1;
    await db.query(
      `INSERT INTO automation_runs (id, workspace_id, automation_id, status, trigger_event, actions_log, error, started_at, finished_at, duration_ms)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, now(), $9)`,
      [
        runId,
        event.workspaceId,
        automation.id,
        status,
        JSON.stringify({
          type: event.triggerType,
          recordId: event.recordId ?? null,
          changedProperty: event.changedProperty ?? null,
        }),
        JSON.stringify(logs),
        errorMessage ?? null,
        new Date(startedAt).toISOString(),
        Date.now() - startedAt,
      ],
    );
    summaries.push({
      automationId: automation.id,
      runId,
      status,
      actionsExecuted: logs.length,
      ...(errorMessage ? { error: errorMessage } : {}),
    });
  }
  return summaries;
}
