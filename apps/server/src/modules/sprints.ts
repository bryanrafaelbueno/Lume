import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap, requirePageAccess } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { loadDatabase, loadDatabaseBundle, queryDataSource } from "../services/databaseService";
import { createDatabaseInternal, createRecordInternal } from "./databases";
import { parseTaskConfig, type TaskConfig, taskDueDateOf, taskStatusIsDone, taskTextValue } from "./tasks";

export interface SprintConfig {
  durationWeeks: number;
  startWeekday: number;
  incompleteAction: "next_sprint" | "backlog" | "keep";
  sprintDatabaseId: string;
  sprintDataSourceId: string;
  relationProperty: string;
}

interface SprintSummary {
  recordId: string;
  name: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
}

interface SprintBoardTask {
  id: string;
  recordId: string;
  title: string;
  status: unknown;
  dueDate: string | null;
  due: unknown;
  done: boolean;
  sprintIds: string[];
  pageId: string | null;
  pageIcon: string | null;
  updatedAt: string;
  createdAt: string;
}

interface SprintState {
  databaseId: string;
  databaseName: string;
  config: SprintConfig;
  relationProperty: string;
  taskConfig: TaskConfig;
  taskDataSourceId: string;
  statusOptions: unknown;
  sprints: SprintSummary[];
  currentSprint: SprintSummary | null;
  nextSprint: SprintSummary | null;
  tasks: SprintBoardTask[];
}

const SPRINT_STATUS_OPTIONS = [
  { value: "Current", color: "blue", group: "in_progress" },
  { value: "Next", color: "yellow", group: "todo" },
  { value: "Upcoming", color: "gray", group: "todo" },
  { value: "Completed", color: "green", group: "complete" },
];

function parseSprintConfig(raw: unknown): SprintConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.sprintDatabaseId !== "string" ||
    typeof record.sprintDataSourceId !== "string" ||
    typeof record.relationProperty !== "string"
  ) {
    return null;
  }
  const durationWeeks = Number(record.durationWeeks ?? 2);
  const startWeekday = Number(record.startWeekday ?? 1);
  const incompleteAction =
    record.incompleteAction === "backlog" || record.incompleteAction === "keep"
      ? record.incompleteAction
      : "next_sprint";
  return {
    durationWeeks: Number.isInteger(durationWeeks) && durationWeeks >= 1 && durationWeeks <= 8 ? durationWeeks : 2,
    startWeekday: Number.isInteger(startWeekday) && startWeekday >= 0 && startWeekday <= 6 ? startWeekday : 1,
    incompleteAction,
    sprintDatabaseId: record.sprintDatabaseId,
    sprintDataSourceId: record.sprintDataSourceId,
    relationProperty: record.relationProperty,
  };
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDate(date);
}

function sprintRange(startWeekday: number, durationWeeks: number, today = isoDate(new Date())) {
  const todayDate = new Date(`${today}T00:00:00.000Z`);
  const delta = (todayDate.getUTCDay() - startWeekday + 7) % 7;
  const currentStart = addDays(today, -delta);
  const currentEnd = addDays(currentStart, durationWeeks * 7 - 1);
  const nextStart = addDays(currentEnd, 1);
  const nextEnd = addDays(nextStart, durationWeeks * 7 - 1);
  return { currentStart, currentEnd, nextStart, nextEnd };
}

function sprintRecordValues(record: { rawProperties: Record<string, unknown> }, relationProperty: string): string[] {
  const raw = record.rawProperties[relationProperty];
  if (Array.isArray(raw)) return raw.filter((item): item is string => typeof item === "string");
  if (typeof raw === "string" && raw) return [raw];
  return [];
}

function nextSprintName(sprints: SprintSummary[]): string {
  let maximum = 0;
  for (const sprint of sprints) {
    const match = /(\d+)\s*$/.exec(sprint.name);
    if (match) maximum = Math.max(maximum, Number(match[1]));
  }
  return `Sprint ${Math.max(maximum, sprints.length) + 1}`;
}

async function requireSprintAccess(
  ctx: AppContext,
  request: FastifyRequest,
  databaseId: string,
  action: "view" | "edit_structure" | "edit_content",
) {
  const auth = requireAuth(request);
  const database = await loadDatabase(ctx.db, databaseId);
  if (!database.page_id) throw errors.notFound("Database has no associated page");
  const access = await requirePageAccess(ctx.db, {
    workspaceId: database.workspace_id,
    auth,
    pageId: database.page_id,
    action,
  });
  if (action !== "view" && access.page.is_locked) throw errors.forbidden("Database is locked");
  return { database, access, userId: auth.userId };
}

export async function loadSprintState(ctx: AppContext, databaseId: string): Promise<SprintState | null> {
  const { db } = ctx;
  const database = await loadDatabase(db, databaseId);
  const taskConfig = parseTaskConfig(database.task_config);
  const config = parseSprintConfig(database.sprint_config);
  if (!taskConfig || !config) return null;
  const taskBundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
  const taskSource = taskBundle.dataSources[0];
  if (!taskSource) return null;
  const taskProperties = taskSource.properties as Array<{
    name: string;
    type: string;
    config?: Record<string, unknown>;
  }>;
  const statusProperty = taskProperties.find(
    (property) => property.name === taskConfig.statusProperty && ["status", "select"].includes(property.type),
  );
  const dueProperty = taskProperties.find(
    (property) => property.name === taskConfig.dueProperty && property.type === "date",
  );
  const titleProperty = taskProperties.find((property) => property.type === "title");
  const taskResult = await queryDataSource(db, {
    workspaceId: database.workspace_id,
    dataSourceId: taskSource.id,
    limit: 1000,
  });
  const tasks: SprintBoardTask[] = taskResult.records.map((record) => {
    const statusValue = statusProperty ? record.properties[taskConfig.statusProperty] : null;
    const dueValue = dueProperty ? record.properties[taskConfig.dueProperty] : null;
    const statusOptions = statusProperty?.config?.options ?? [];
    return {
      id: record.id,
      recordId: record.id,
      title: (titleProperty ? taskTextValue(record.properties[titleProperty.name]) : "").trim() || "Untitled",
      status: statusValue ?? null,
      dueDate: taskDueDateOf(dueValue),
      due: dueValue ?? null,
      done: taskStatusIsDone(statusValue, statusOptions),
      sprintIds: sprintRecordValues(record, config.relationProperty),
      pageId: record.pageId,
      pageIcon: record.pageIcon ?? null,
      updatedAt: record.updatedAt,
      createdAt: record.createdAt,
    };
  });
  const sprintBundle = await loadDatabaseBundle(db, config.sprintDatabaseId, database.workspace_id);
  const sprintSource =
    sprintBundle.dataSources.find((source) => source.id === config.sprintDataSourceId) ?? sprintBundle.dataSources[0];
  if (!sprintSource) return null;
  const sprintProperties = sprintSource.properties as Array<{
    name: string;
    type: string;
    config?: Record<string, unknown>;
  }>;
  const sprintTitleProperty = sprintProperties.find((property) => property.type === "title");
  const sprintStatusProperty =
    sprintProperties.find((property) => property.type === "status") ??
    sprintProperties.find((property) => property.type === "select");
  const startProperty = sprintProperties.find((property) => property.type === "date" && /start/i.test(property.name));
  const endProperty = sprintProperties.find((property) => property.type === "date" && /end/i.test(property.name));
  const sprintResult = await queryDataSource(db, {
    workspaceId: database.workspace_id,
    dataSourceId: sprintSource.id,
    limit: 500,
  });
  const sprints: SprintSummary[] = sprintResult.records
    .map((record) => ({
      recordId: record.id,
      name: (sprintTitleProperty ? taskTextValue(record.properties[sprintTitleProperty.name]) : "").trim() || "Sprint",
      status: sprintStatusProperty ? taskTextValue(record.properties[sprintStatusProperty.name]) : "",
      startDate: startProperty ? taskDueDateOf(record.properties[startProperty.name]) : null,
      endDate: endProperty ? taskDueDateOf(record.properties[endProperty.name]) : null,
    }))
    .sort((left, right) => (left.startDate ?? "").localeCompare(right.startDate ?? ""));
  const currentSprint = sprints.find((sprint) => sprint.status === "Current") ?? null;
  const nextSprint = sprints.find((sprint) => sprint.status === "Next") ?? null;
  return {
    databaseId: database.id,
    databaseName: database.name,
    config,
    relationProperty: config.relationProperty,
    taskConfig,
    taskDataSourceId: taskSource.id,
    statusOptions: statusProperty?.config?.options ?? [],
    sprints,
    currentSprint,
    nextSprint,
    tasks,
  };
}

async function updateRecordProperties(
  ctx: AppContext,
  recordId: string,
  properties: Record<string, unknown>,
): Promise<void> {
  await ctx.db.query("UPDATE records SET properties = $2::jsonb, updated_at = now() WHERE id = $1", [
    recordId,
    JSON.stringify(properties),
  ]);
}

export function registerSprintRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/sprints", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const map = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    if (!map.membership) throw errors.notFound("Workspace not found");
    const rows = await db.query<{ id: string; page_id: string | null; name: string }>(
      `SELECT id, page_id, name FROM databases
       WHERE workspace_id = $1 AND archived_at IS NULL AND sprint_config IS NOT NULL ORDER BY name ASC`,
      [wid],
    );
    const boards = [];
    for (const row of rows.rows) {
      if (!row.page_id || (map.levels.get(row.page_id) ?? "none") === "none") continue;
      const state = await loadSprintState(ctx, row.id);
      if (!state) continue;
      const currentId = state.currentSprint?.recordId ?? null;
      const nextId = state.nextSprint?.recordId ?? null;
      boards.push({
        databaseId: row.id,
        name: row.name,
        durationWeeks: state.config.durationWeeks,
        startWeekday: state.config.startWeekday,
        incompleteAction: state.config.incompleteAction,
        currentSprint: state.currentSprint,
        nextSprint: state.nextSprint,
        counts: {
          total: state.tasks.length,
          current: state.tasks.filter((task) => currentId && task.sprintIds.includes(currentId)).length,
          next: state.tasks.filter((task) => nextId && task.sprintIds.includes(nextId)).length,
          backlog: state.tasks.filter((task) => task.sprintIds.length === 0).length,
          completed: state.tasks.filter((task) => task.done).length,
        },
      });
    }
    return { boards };
  });

  app.get("/api/databases/:databaseId/sprints", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database } = await requireSprintAccess(ctx, request, databaseId, "view");
    const state = await loadSprintState(ctx, databaseId);
    if (!state) {
      return {
        enabled: false,
        database: { id: database.id, name: database.name },
        config: null,
        relationProperty: null,
        statusOptions: [],
        sprints: [],
        currentSprint: null,
        nextSprint: null,
        tasks: [],
      };
    }
    return {
      enabled: true,
      database: { id: state.databaseId, name: state.databaseName },
      config: state.config,
      relationProperty: state.relationProperty,
      statusOptions: state.statusOptions,
      sprints: state.sprints,
      currentSprint: state.currentSprint,
      nextSprint: state.nextSprint,
      tasks: state.tasks,
    };
  });

  app.post("/api/databases/:databaseId/sprints/enable", async (request, reply) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, userId } = await requireSprintAccess(ctx, request, databaseId, "edit_structure");
    const taskConfig = parseTaskConfig(database.task_config);
    if (!taskConfig) throw errors.validation("Turn this database into a task database before enabling sprints");
    if (parseSprintConfig(database.sprint_config))
      throw errors.conflict("Sprints are already enabled for this database");
    const input = z
      .object({
        durationWeeks: z.number().int().min(1).max(8).default(2),
        startWeekday: z.number().int().min(0).max(6).default(1),
        incompleteAction: z.enum(["next_sprint", "backlog", "keep"]).default("next_sprint"),
      })
      .parse(request.body ?? {});
    const taskBundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    const taskSource = taskBundle.dataSources[0];
    if (!taskSource) throw errors.notFound("Database has no data source");
    const existingProps = taskSource.properties as Array<{ name: string }>;
    let relationProperty = "Sprint";
    let suffix = 2;
    while (existingProps.some((property) => property.name.toLowerCase() === relationProperty.toLowerCase())) {
      relationProperty = `Sprint ${suffix++}`;
    }
    const sprintDatabase = await createDatabaseInternal(ctx, {
      workspaceId: database.workspace_id,
      name: `${database.name} Sprints`,
      createdBy: userId,
      dataSourceName: "Sprints",
      properties: [
        { name: "Name", type: "title" },
        { name: "Status", type: "status", config: { options: SPRINT_STATUS_OPTIONS, defaultOption: "Next" } },
        { name: "Start", type: "date" },
        { name: "End", type: "date" },
      ],
    });
    const sprintDataSourceId = sprintDatabase.dataSources[0]!.id;
    const maxPosition = await db.query<{ max: number | null }>(
      "SELECT max(position) AS max FROM database_properties WHERE data_source_id = $1",
      [taskSource.id],
    );
    await db.query(
      "INSERT INTO database_properties (id, workspace_id, data_source_id, name, type, config, position) VALUES ($1, $2, $3, $4, 'relation', $5::jsonb, $6)",
      [
        newId("prp"),
        database.workspace_id,
        taskSource.id,
        relationProperty,
        JSON.stringify({ dataSourceId: sprintDataSourceId, relationName: "Tasks" }),
        Number(maxPosition.rows[0]?.max ?? 0) + 1,
      ],
    );
    const range = sprintRange(input.startWeekday, input.durationWeeks);
    const current = await createRecordInternal(ctx, {
      workspaceId: database.workspace_id,
      dataSourceId: sprintDataSourceId,
      properties: { Name: "Sprint 1", Status: "Current", Start: range.currentStart, End: range.currentEnd },
      createdBy: userId,
      actorId: userId,
      skipAutomation: true,
    });
    const next = await createRecordInternal(ctx, {
      workspaceId: database.workspace_id,
      dataSourceId: sprintDataSourceId,
      properties: { Name: "Sprint 2", Status: "Next", Start: range.nextStart, End: range.nextEnd },
      createdBy: userId,
      actorId: userId,
      skipAutomation: true,
    });
    const config: SprintConfig = {
      durationWeeks: input.durationWeeks,
      startWeekday: input.startWeekday,
      incompleteAction: input.incompleteAction,
      sprintDatabaseId: sprintDatabase.database.id,
      sprintDataSourceId,
      relationProperty,
    };
    await db.query("UPDATE databases SET sprint_config = $2::jsonb, updated_at = now() WHERE id = $1", [
      databaseId,
      JSON.stringify(config),
    ]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: userId,
      action: "database.sprints_enabled",
      resourceType: "database",
      resourceId: databaseId,
      metadata: {
        sprintDatabaseId: sprintDatabase.database.id,
        durationWeeks: input.durationWeeks,
        startWeekday: input.startWeekday,
        incompleteAction: input.incompleteAction,
      },
    });
    reply.code(201);
    return {
      sprintConfig: config,
      currentSprint: {
        recordId: current.record.id,
        name: "Sprint 1",
        status: "Current",
        startDate: range.currentStart,
        endDate: range.currentEnd,
      },
      nextSprint: {
        recordId: next.record.id,
        name: "Sprint 2",
        status: "Next",
        startDate: range.nextStart,
        endDate: range.nextEnd,
      },
    };
  });

  app.patch("/api/databases/:databaseId/sprints/settings", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, userId } = await requireSprintAccess(ctx, request, databaseId, "edit_structure");
    const config = parseSprintConfig(database.sprint_config);
    if (!config) throw errors.notFound("Sprints are not enabled for this database");
    const input = z
      .object({
        durationWeeks: z.number().int().min(1).max(8).optional(),
        startWeekday: z.number().int().min(0).max(6).optional(),
        incompleteAction: z.enum(["next_sprint", "backlog", "keep"]).optional(),
      })
      .parse(request.body ?? {});
    const nextConfig: SprintConfig = {
      ...config,
      durationWeeks: input.durationWeeks ?? config.durationWeeks,
      startWeekday: input.startWeekday ?? config.startWeekday,
      incompleteAction: input.incompleteAction ?? config.incompleteAction,
    };
    await db.query("UPDATE databases SET sprint_config = $2::jsonb, updated_at = now() WHERE id = $1", [
      databaseId,
      JSON.stringify(nextConfig),
    ]);
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: userId,
      action: "database.sprint_settings_updated",
      resourceType: "database",
      resourceId: databaseId,
      metadata: { ...input },
    });
    return { sprintConfig: nextConfig };
  });

  app.post("/api/databases/:databaseId/sprints/complete", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, userId } = await requireSprintAccess(ctx, request, databaseId, "edit_content");
    const state = await loadSprintState(ctx, databaseId);
    if (!state) throw errors.notFound("Sprints are not enabled for this database");
    if (!state.currentSprint) throw errors.validation("There is no current sprint to complete");
    const sprintBundle = await loadDatabaseBundle(db, state.config.sprintDatabaseId, database.workspace_id);
    const sprintSource =
      sprintBundle.dataSources.find((source) => source.id === state.config.sprintDataSourceId) ??
      sprintBundle.dataSources[0];
    if (!sprintSource) throw errors.notFound("Sprint data source not found");
    const sprintProperties = sprintSource.properties as Array<{ name: string; type: string }>;
    const titleProperty = sprintProperties.find((property) => property.type === "title");
    const statusProperty =
      sprintProperties.find((property) => property.type === "status") ??
      sprintProperties.find((property) => property.type === "select");
    const startProperty = sprintProperties.find((property) => property.type === "date" && /start/i.test(property.name));
    const endProperty = sprintProperties.find((property) => property.type === "date" && /end/i.test(property.name));
    const sprintRecords = await db.query<{ id: string; properties: Record<string, unknown> }>(
      "SELECT id, properties FROM records WHERE data_source_id = $1 AND deleted_at IS NULL AND archived_at IS NULL",
      [sprintSource.id],
    );
    const recordById = new Map(sprintRecords.rows.map((record) => [record.id, record]));
    const currentRecord = recordById.get(state.currentSprint.recordId);
    if (!currentRecord) throw errors.notFound("Current sprint record not found");
    let nextSprintId = state.nextSprint?.recordId ?? null;
    if (!nextSprintId || !recordById.has(nextSprintId)) {
      const rangeStart = addDays(state.currentSprint.endDate ?? isoDate(new Date()), 1);
      const rangeEnd = addDays(rangeStart, state.config.durationWeeks * 7 - 1);
      const created = await createRecordInternal(ctx, {
        workspaceId: database.workspace_id,
        dataSourceId: sprintSource.id,
        properties: {
          Name: nextSprintName(state.sprints),
          Status: "Next",
          Start: rangeStart,
          End: rangeEnd,
        },
        createdBy: userId,
        actorId: userId,
        skipAutomation: true,
      });
      nextSprintId = created.record.id;
      recordById.set(created.record.id, { id: created.record.id, properties: created.record.properties });
    }
    const nextRecord = recordById.get(nextSprintId)!;
    const nextEndValue = endProperty ? nextRecord.properties[endProperty.name] : null;
    const nextEnd = taskDueDateOf(nextEndValue);
    const baseEnd = nextEnd ?? state.nextSprint?.endDate ?? state.currentSprint.endDate ?? isoDate(new Date());
    const newStart = addDays(baseEnd, 1);
    const newEnd = addDays(newStart, state.config.durationWeeks * 7 - 1);
    const newNextName = nextSprintName(state.sprints);
    const createdNext = await createRecordInternal(ctx, {
      workspaceId: database.workspace_id,
      dataSourceId: sprintSource.id,
      properties: { Name: newNextName, Status: "Next", Start: newStart, End: newEnd },
      createdBy: userId,
      actorId: userId,
      skipAutomation: true,
    });
    if (statusProperty) {
      await updateRecordProperties(ctx, currentRecord.id, {
        ...currentRecord.properties,
        [statusProperty.name]: "Completed",
      });
      await updateRecordProperties(ctx, nextSprintId, {
        ...nextRecord.properties,
        [statusProperty.name]: "Current",
      });
    }
    const taskSource = await loadDataSourceById(ctx, state.taskDataSourceId);
    let movedToNext = 0;
    let movedToBacklog = 0;
    let keptInSprint = 0;
    if (taskSource) {
      const taskProperties = taskSource.properties as Array<{
        name: string;
        type: string;
        config?: Record<string, unknown>;
      }>;
      const taskStatusProperty = taskProperties.find(
        (property) => property.name === state.taskConfig.statusProperty && ["status", "select"].includes(property.type),
      );
      const statusOptions = taskStatusProperty?.config?.options ?? [];
      const taskRecords = await db.query<{ id: string; properties: Record<string, unknown> }>(
        "SELECT id, properties FROM records WHERE data_source_id = $1 AND deleted_at IS NULL AND archived_at IS NULL AND is_template = false",
        [state.taskDataSourceId],
      );
      for (const record of taskRecords.rows) {
        const linked = sprintRecordValues({ rawProperties: record.properties }, state.relationProperty);
        if (!linked.includes(state.currentSprint.recordId)) continue;
        const statusValue = taskStatusProperty ? record.properties[taskStatusProperty.name] : null;
        if (taskStatusIsDone(statusValue, statusOptions)) continue;
        if (state.config.incompleteAction === "keep") {
          keptInSprint += 1;
          continue;
        }
        const nextIds = state.config.incompleteAction === "backlog" ? [] : [nextSprintId];
        await updateRecordProperties(ctx, record.id, {
          ...record.properties,
          [state.relationProperty]: nextIds,
        });
        if (nextIds.length === 0) movedToBacklog += 1;
        else movedToNext += 1;
      }
    }
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: userId,
      action: "sprints.completed",
      resourceType: "database",
      resourceId: databaseId,
      metadata: {
        completedSprintId: state.currentSprint.recordId,
        currentSprintId: nextSprintId,
        nextSprintId: createdNext.record.id,
        movedToNext,
        movedToBacklog,
        keptInSprint,
      },
    });
    return {
      completedSprintId: state.currentSprint.recordId,
      currentSprintId: nextSprintId,
      nextSprintId: createdNext.record.id,
      movedToNext,
      movedToBacklog,
      keptInSprint,
    };
  });

  app.delete("/api/databases/:databaseId/sprints", async (request) => {
    const { databaseId } = z.object({ databaseId: z.string() }).parse(request.params);
    const { database, userId } = await requireSprintAccess(ctx, request, databaseId, "edit_structure");
    const config = parseSprintConfig(database.sprint_config);
    if (!config) throw errors.notFound("Sprints are not enabled for this database");
    const taskBundle = await loadDatabaseBundle(db, databaseId, database.workspace_id);
    const taskSource = taskBundle.dataSources[0];
    if (!taskSource) throw errors.notFound("Database has no data source");
    const sprintDatabase = await loadDatabase(db, config.sprintDatabaseId);
    const sprintPageIds: string[] = [];
    if (sprintDatabase.page_id) sprintPageIds.push(sprintDatabase.page_id);
    const recordPages = await db.query<{ page_id: string | null }>(
      `SELECT r.page_id FROM records r JOIN data_sources ds ON ds.id = r.data_source_id WHERE ds.database_id = $1`,
      [config.sprintDatabaseId],
    );
    for (const row of recordPages.rows) if (row.page_id) sprintPageIds.push(row.page_id);
    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM database_properties WHERE data_source_id = $1 AND name = $2", [
        taskSource.id,
        config.relationProperty,
      ]);
      if (sprintPageIds.length > 0) {
        await tx.query("DELETE FROM pages WHERE id = ANY($1::text[])", [sprintPageIds]);
      }
      await tx.query("DELETE FROM databases WHERE id = $1", [config.sprintDatabaseId]);
      await tx.query("UPDATE databases SET sprint_config = NULL, updated_at = now() WHERE id = $1", [databaseId]);
    });
    await recordAudit(db, {
      workspaceId: database.workspace_id,
      actorId: userId,
      action: "database.sprints_disabled",
      resourceType: "database",
      resourceId: databaseId,
      metadata: { sprintDatabaseId: config.sprintDatabaseId },
    });
    return { ok: true };
  });
}

async function loadDataSourceById(
  ctx: AppContext,
  dataSourceId: string,
): Promise<{ properties: Array<{ name: string; type: string; config?: Record<string, unknown> }> } | null> {
  const source = await ctx.db.query<{ id: string }>("SELECT id FROM data_sources WHERE id = $1", [dataSourceId]);
  if (!source.rows[0]) return null;
  const properties = await ctx.db.query<{ name: string; type: string; config?: Record<string, unknown> }>(
    "SELECT name, type, config FROM database_properties WHERE data_source_id = $1",
    [dataSourceId],
  );
  return { properties: properties.rows };
}
