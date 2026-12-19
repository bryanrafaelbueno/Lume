import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap, requirePageAccess } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { loadDatabase, loadDatabaseBundle, queryDataSource } from "../services/databaseService";

export interface TaskConfig {
  statusProperty: string;
  assigneeProperty: string;
  dueProperty: string;
}

export function parseTaskConfig(raw: unknown): TaskConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.statusProperty === "string" &&
    typeof record.assigneeProperty === "string" &&
    typeof record.dueProperty === "string"
  ) {
    return {
      statusProperty: record.statusProperty,
      assigneeProperty: record.assigneeProperty,
      dueProperty: record.dueProperty,
    };
  }
  return null;
}

async function requireTaskDatabaseEditor(ctx: AppContext, request: FastifyRequest, databaseId: string) {
  const auth = requireAuth(request);
  const database = await loadDatabase(ctx.db, databaseId);
  if (!database.page_id) throw errors.notFound("Database has no associated page");
  const access = await requirePageAccess(ctx.db, {
    workspaceId: database.workspace_id,
    auth,
    pageId: database.page_id,
    action: "edit_structure",
  });
  if (access.page.is_locked) throw errors.forbidden("Database is locked");
  return { database, access, userId: auth.userId };
}

export function taskTextValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value))
    return value
      .map((item) => taskTextValue(item))
      .filter(Boolean)
      .join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string") return record.name;
    if (typeof record.title === "string") return record.title;
    if (typeof record.start === "string") return record.start;
  }
  return String(value);
}

export function taskDueDateOf(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 10);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const start = (value as Record<string, unknown>).start;
    if (typeof start === "string" && start.trim()) return start.trim().slice(0, 10);
  }
  return null;
}

export function taskStatusIsDone(value: unknown, options: unknown): boolean {
  const statusText = taskTextValue(value).trim();
  if (!statusText) return false;
  if (Array.isArray(options)) {
    for (const option of options) {
      if (!option || typeof option !== "object") continue;
      const record = option as Record<string, unknown>;
      const optionValue = String(record.value ?? record.name ?? record.label ?? "");
      if (optionValue === statusText && record.group === "complete") return true;
    }
  }
  return /^(done|complete|completed|conclu[ií]do|concluida|concluída|feito|finalizado|finalizada)$/i.test(statusText);
}

export function registerTaskRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.put("/api/databases/:databaseId/task-config", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, userId } = await requireTaskDatabaseEditor(ctx, request, databaseId);
    const input = z
      .object({
        statusProperty: z.string().trim().min(1).max(80),
        assigneeProperty: z.string().trim().min(1).max(80),
        dueProperty: z.string().trim().min(1).max(80),
      })
      .parse(request.body);
    const bundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    const source = bundle.dataSources[0];
    if (!source) throw errors.notFound("Database has no data source");
    const properties = source.properties as Array<{ name: string; type: string }>;
    const statusProperty = properties.find((property) => property.name === input.statusProperty);
    if (!statusProperty || !["status", "select"].includes(statusProperty.type)) {
      throw errors.validation("Status property must be an existing Status or Select property");
    }
    const assigneeProperty = properties.find((property) => property.name === input.assigneeProperty);
    if (!assigneeProperty || assigneeProperty.type !== "people") {
      throw errors.validation("Assignee property must be an existing People property");
    }
    const dueProperty = properties.find((property) => property.name === input.dueProperty);
    if (!dueProperty || dueProperty.type !== "date") {
      throw errors.validation("Due property must be an existing Date property");
    }
    const taskConfig: TaskConfig = {
      statusProperty: statusProperty.name,
      assigneeProperty: assigneeProperty.name,
      dueProperty: dueProperty.name,
    };
    await db.query("UPDATE databases SET task_config = $2::jsonb, updated_at = now() WHERE id = $1", [
      databaseId,
      JSON.stringify(taskConfig),
    ]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: userId,
      action: "database.task_config_updated",
      resourceType: "database",
      resourceId: databaseId,
      metadata: { taskConfig },
    });
    return { taskConfig };
  });

  app.delete("/api/databases/:databaseId/task-config", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, userId } = await requireTaskDatabaseEditor(ctx, request, databaseId);
    await db.query("UPDATE databases SET task_config = NULL, updated_at = now() WHERE id = $1", [databaseId]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: userId,
      action: "database.task_config_removed",
      resourceType: "database",
      resourceId: databaseId,
    });
    return { taskConfig: null };
  });

  app.get("/api/workspaces/:wid/my-tasks", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const databaseRows = await db.query<{
      id: string;
      page_id: string | null;
      name: string;
      task_config: unknown;
    }>(
      `SELECT id, page_id, name, task_config FROM databases
       WHERE workspace_id = $1 AND archived_at IS NULL AND task_config IS NOT NULL ORDER BY name ASC`,
      [wid],
    );
    const tasks: Array<{
      id: string;
      recordId: string;
      databaseId: string;
      databaseName: string;
      dataSourceId: string;
      pageId: string | null;
      pageIcon: string | null;
      title: string;
      status: unknown;
      due: unknown;
      dueDate: string | null;
      done: boolean;
      updatedAt: string;
      createdAt: string;
    }> = [];
    const databases: Array<{
      id: string;
      name: string;
      statusProperty: { name: string; options: unknown } | null;
      dueProperty: string | null;
    }> = [];
    for (const database of databaseRows.rows) {
      if (!database.page_id || (map.levels.get(database.page_id) ?? "none") === "none") continue;
      const config = parseTaskConfig(database.task_config);
      if (!config) continue;
      const bundle = await loadDatabaseBundle(db, database.id, wid);
      let databaseIncluded = false;
      let databaseStatusProperty: { name: string; options: unknown } | null = null;
      let databaseDueProperty: string | null = null;
      for (const source of bundle.dataSources) {
        const properties = source.properties as Array<{ name: string; type: string; config?: Record<string, unknown> }>;
        const statusProperty = properties.find(
          (property) => property.name === config.statusProperty && ["status", "select"].includes(property.type),
        );
        const assigneeProperty = properties.find(
          (property) => property.name === config.assigneeProperty && property.type === "people",
        );
        const dueProperty = properties.find(
          (property) => property.name === config.dueProperty && property.type === "date",
        );
        if (!assigneeProperty) continue;
        const titleProperty = properties.find((property) => property.type === "title");
        const computed = await queryDataSource(db, { workspaceId: wid, dataSourceId: source.id, limit: 1000 });
        for (const record of computed.records) {
          const rawAssignees = record.properties[config.assigneeProperty];
          const assignees = Array.isArray(rawAssignees)
            ? rawAssignees
                .map((item) =>
                  typeof item === "string"
                    ? item
                    : item && typeof item === "object" && "id" in item
                      ? String((item as { id: unknown }).id)
                      : "",
                )
                .filter(Boolean)
            : [];
          if (!assignees.includes(auth.userId)) continue;
          const statusOptions = statusProperty?.config?.options ?? [];
          const statusValue = statusProperty ? record.properties[config.statusProperty] : null;
          const dueValue = dueProperty ? record.properties[config.dueProperty] : null;
          const title =
            (titleProperty ? taskTextValue(record.properties[titleProperty.name]) : "").trim() || "Untitled";
          databaseIncluded = true;
          if (statusProperty && !databaseStatusProperty) {
            databaseStatusProperty = { name: statusProperty.name, options: statusOptions };
          }
          if (dueProperty && !databaseDueProperty) databaseDueProperty = dueProperty.name;
          tasks.push({
            id: record.id,
            recordId: record.id,
            databaseId: database.id,
            databaseName: database.name,
            dataSourceId: source.id,
            pageId: record.pageId,
            pageIcon: record.pageIcon ?? null,
            title,
            status: statusValue ?? null,
            due: dueValue ?? null,
            dueDate: taskDueDateOf(dueValue),
            done: taskStatusIsDone(statusValue, statusOptions),
            updatedAt: record.updatedAt,
            createdAt: record.createdAt,
          });
        }
      }
      if (databaseIncluded) {
        databases.push({
          id: database.id,
          name: database.name,
          statusProperty: databaseStatusProperty,
          dueProperty: databaseDueProperty,
        });
      }
    }
    return { tasks, databases };
  });
}
