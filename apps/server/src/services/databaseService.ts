import {
  applySorts,
  type CalculationType,
  calculateColumn,
  computeDataSourceRecords,
  type DatabaseSchema,
  type DataSourceData,
  DEFAULT_MAX_DATA_SOURCES,
  DEFAULT_MAX_RELATION_HOPS,
  type FilterNode,
  groupRecords,
  matchesFilter,
  type PropertyDefinition,
  type RecordData,
  type SortSpec,
  type ViewConfig,
  validatePropertyValue,
  validateRecordProperties,
  validateViewConfig,
} from "@lume/core";
import type { DbClient } from "../db/client";
import { errors } from "../lib/errors";
import { newId } from "../lib/ids";
import { visibleRecordIdsForDataSource } from "./databasePermissions";

export interface DatabaseRow {
  id: string;
  workspace_id: string;
  page_id: string | null;
  name: string;
  description: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  task_config?: Record<string, unknown> | null;
  sprint_config?: Record<string, unknown> | null;
}

export interface DataSourceRow {
  id: string;
  workspace_id: string;
  database_id: string;
  name: string;
  position: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PropertyRow {
  id: string;
  workspace_id: string;
  data_source_id: string;
  name: string;
  type: string;
  config: Record<string, unknown>;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface RecordRow {
  id: string;
  workspace_id: string;
  data_source_id: string;
  page_id: string | null;
  properties: Record<string, unknown>;
  position: string;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  deleted_at: string | null;
  is_template: boolean;
  template_name: string | null;
  is_default_template?: boolean;
  parent_record_id: string | null;
}

export interface ViewRow {
  id: string;
  workspace_id: string;
  database_id: string;
  data_source_id: string | null;
  name: string;
  type: string;
  config: ViewConfig;
  position: string;
  is_default: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PropertyDefinitionRow {
  id: string;
  name: string;
  type: PropertyDefinition["type"];
  config: Record<string, unknown>;
  position: number;
}

export interface DatabaseBundle {
  database: DatabaseRow;
  dataSources: Array<DataSourceRow & { properties: PropertyDefinitionRow[] }>;
  views: ViewRow[];
}

export async function loadDatabase(db: DbClient, databaseId: string, workspaceId?: string): Promise<DatabaseRow> {
  const result = workspaceId
    ? await db.query<DatabaseRow>("SELECT * FROM databases WHERE id = $1 AND workspace_id = $2", [
        databaseId,
        workspaceId,
      ])
    : await db.query<DatabaseRow>("SELECT * FROM databases WHERE id = $1", [databaseId]);
  const database = result.rows[0];
  if (!database) throw errors.notFound("Database not found");
  return database;
}

export async function loadDatabaseBundle(
  db: DbClient,
  databaseId: string,
  workspaceId?: string,
): Promise<DatabaseBundle> {
  const database = await loadDatabase(db, databaseId, workspaceId);
  const dsRows = await db.query<DataSourceRow>(
    "SELECT * FROM data_sources WHERE database_id = $1 ORDER BY position ASC, created_at ASC",
    [database.id],
  );
  const dataSources = [];
  for (const ds of dsRows.rows) {
    const props = await db.query<PropertyDefinitionRow>(
      "SELECT id, name, type, config, position FROM database_properties WHERE data_source_id = $1 ORDER BY position ASC, created_at ASC",
      [ds.id],
    );
    dataSources.push({ ...ds, properties: props.rows });
  }
  const views = await db.query<ViewRow>(
    "SELECT * FROM views WHERE database_id = $1 ORDER BY position ASC, created_at ASC",
    [database.id],
  );
  return { database, dataSources, views: views.rows };
}

export async function loadDataSource(
  db: DbClient,
  dataSourceId: string,
  workspaceId?: string,
): Promise<{
  dataSource: DataSourceRow;
  database: DatabaseRow;
  properties: PropertyDefinitionRow[];
}> {
  const result = workspaceId
    ? await db.query<DataSourceRow>("SELECT * FROM data_sources WHERE id = $1 AND workspace_id = $2", [
        dataSourceId,
        workspaceId,
      ])
    : await db.query<DataSourceRow>("SELECT * FROM data_sources WHERE id = $1", [dataSourceId]);
  const dataSource = result.rows[0];
  if (!dataSource) throw errors.notFound("Data source not found");
  const database = await loadDatabase(db, dataSource.database_id);
  const props = await db.query<PropertyDefinitionRow>(
    "SELECT id, name, type, config, position FROM database_properties WHERE data_source_id = $1 ORDER BY position ASC, created_at ASC",
    [dataSource.id],
  );
  return { dataSource, database, properties: props.rows };
}

export type ArchivedRecordsMode = "exclude" | "only" | "all";

export async function listRecords(
  db: DbClient,
  dataSourceId: string,
  includeTemplates = false,
  archivedMode: ArchivedRecordsMode = "exclude",
): Promise<RecordRow[]> {
  const archivedFilter =
    archivedMode === "only" ? "AND archived_at IS NOT NULL" : archivedMode === "all" ? "" : "AND archived_at IS NULL";
  const result = await db.query<RecordRow>(
    `SELECT * FROM records WHERE data_source_id = $1 AND deleted_at IS NULL ${archivedFilter}
     ${includeTemplates ? "" : "AND is_template = false"} ORDER BY position ASC, created_at ASC`,
    [dataSourceId],
  );
  return result.rows;
}

export async function buildDataSourcesMap(
  db: DbClient,
  workspaceId: string,
  databaseId: string,
  archivedMode: ArchivedRecordsMode = "exclude",
  rowUserId?: string | null,
): Promise<{
  bundle: DatabaseBundle;
  map: Map<string, DataSourceData>;
  recordsBySource: Map<string, RecordRow[]>;
}> {
  const bundle = await loadDatabaseBundle(db, databaseId, workspaceId);
  const map = new Map<string, DataSourceData>();
  const recordsBySource = new Map<string, RecordRow[]>();
  for (const ds of bundle.dataSources) {
    let records = await listRecords(db, ds.id, false, archivedMode);
    if (rowUserId) {
      const visible = await visibleRecordIdsForDataSource(db, ds.id, workspaceId, rowUserId);
      records = records.filter((record) => visible.has(record.id));
    }
    recordsBySource.set(ds.id, records);
    map.set(ds.id, {
      id: ds.id,
      databaseId: ds.database_id,
      name: ds.name,
      properties: ds.properties as PropertyDefinition[],
      records: records.map((record) => toRecordData(record)),
    });
  }
  return { bundle, map, recordsBySource };
}

export function toRecordData(record: RecordRow): RecordData {
  const schema = record as unknown as RecordData;
  return {
    id: record.id,
    properties: record.properties ?? {},
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    ...(record.created_by ? { createdBy: record.created_by } : {}),
    ...(record.updated_by ? { lastEditedBy: record.updated_by } : {}),
    archivedAt: record.archived_at,
    position: record.position,
    ...(schema.title ? { title: schema.title } : {}),
  };
}

export interface ComputedViewResult {
  records: Array<{
    id: string;
    pageId: string | null;
    pageIcon?: string | null;
    dataSourceId: string;
    properties: Record<string, unknown>;
    rawProperties: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
    createdBy: string | null;
    updatedBy: string | null;
    parentRecordId: string | null;
    isTemplate: boolean;
    position: string;
  }>;
  total: number;
  nextCursor: string | null;
  groups: Array<{ key: string; label: string; count: number }>;
  calculations: Record<string, number | string | null>;
  errors: Record<string, Array<{ property: string; code: string; message: string }>>;
}

export interface QueryOptions {
  filter?: FilterNode | null;
  sorts?: SortSpec[];
  groupBy?: string | null;
  limit?: number;
  cursor?: string | null;
  now?: Date;
}

export function encodeDbCursor(offset: number): string {
  return btoa(`offset:${offset}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeDbCursor(cursor: string): number {
  try {
    const padded = cursor
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(cursor.length / 4) * 4, "=");
    const decoded = atob(padded);
    const match = /^offset:(\d+)$/.exec(decoded);
    if (!match) throw new Error("invalid");
    return Number(match[1]);
  } catch {
    throw errors.validation("Invalid pagination cursor");
  }
}

export async function computeSourceRows(
  db: DbClient,
  workspaceId: string,
  dataSourceId: string,
  options: { now?: Date; timezone?: string; archivedMode?: ArchivedRecordsMode; rowUserId?: string | null } = {},
): Promise<{
  dataSource: DataSourceRow;
  database: DatabaseRow;
  properties: PropertyDefinitionRow[];
  records: RecordRow[];
  rendered: Map<string, Record<string, unknown>>;
  errors: Map<string, Array<{ property: string; code: string; message: string }>>;
}> {
  const { dataSource, database, properties } = await loadDataSource(db, dataSourceId, workspaceId);
  const built = await buildDataSourcesMap(
    db,
    workspaceId,
    database.id,
    options.archivedMode ?? "exclude",
    options.rowUserId ?? null,
  );
  // Relations can point to data sources in other databases of the same workspace.
  // Load those targets transitively so rollups and formulas can read their values.
  const queued = new Set<string>(built.map.keys());
  const queue: string[] = [];
  const enqueueRelationTargets = (items: readonly PropertyDefinitionRow[]): void => {
    for (const property of items) {
      if (property.type !== "relation") continue;
      const targetId = property.config?.dataSourceId;
      if (typeof targetId === "string" && targetId && !queued.has(targetId)) {
        queued.add(targetId);
        queue.push(targetId);
      }
    }
  };
  for (const source of built.map.values())
    enqueueRelationTargets(source.properties as unknown as PropertyDefinitionRow[]);
  while (queue.length > 0 && built.map.size < DEFAULT_MAX_DATA_SOURCES) {
    const targetId = queue.shift()!;
    const targetRow = await db.query<DataSourceRow>("SELECT * FROM data_sources WHERE id = $1 AND workspace_id = $2", [
      targetId,
      workspaceId,
    ]);
    const targetSource = targetRow.rows[0];
    if (!targetSource) continue;
    const targetProperties = await db.query<PropertyDefinitionRow>(
      "SELECT id, name, type, config, position FROM database_properties WHERE data_source_id = $1 ORDER BY position ASC, created_at ASC",
      [targetSource.id],
    );
    let targetRecords = await listRecords(db, targetSource.id, false, options.archivedMode ?? "exclude");
    if (options.rowUserId) {
      const visible = await visibleRecordIdsForDataSource(db, targetSource.id, workspaceId, options.rowUserId);
      targetRecords = targetRecords.filter((record) => visible.has(record.id));
    }
    built.recordsBySource.set(targetSource.id, targetRecords);
    built.map.set(targetSource.id, {
      id: targetSource.id,
      databaseId: targetSource.database_id,
      name: targetSource.name,
      properties: targetProperties.rows as unknown as PropertyDefinition[],
      records: targetRecords.map((record) => toRecordData(record)),
    });
    enqueueRelationTargets(targetProperties.rows);
  }
  const computed = computeDataSourceRecords(dataSourceId, built.map, {
    maxRelationHops: DEFAULT_MAX_RELATION_HOPS,
    maxDataSources: DEFAULT_MAX_DATA_SOURCES,
    ...(options.now ? { now: options.now } : {}),
    ...(options.timezone ? { timezone: options.timezone } : {}),
  });
  return {
    dataSource,
    database,
    properties,
    records: built.recordsBySource.get(dataSourceId) ?? [],
    rendered: computed.rendered,
    errors: computed.errors,
  };
}

export async function queryDataSource(
  db: DbClient,
  input: {
    workspaceId: string;
    dataSourceId: string;
    view?: ViewRow | null;
    filter?: FilterNode | null;
    sorts?: SortSpec[];
    groupBy?: string | null;
    limit?: number;
    cursor?: string | null;
    now?: Date;
    timezone?: string;
    archivedMode?: ArchivedRecordsMode;
    rowUserId?: string | null;
  },
): Promise<ComputedViewResult> {
  const source = await computeSourceRows(db, input.workspaceId, input.dataSourceId, {
    ...(input.now ? { now: input.now } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(input.archivedMode ? { archivedMode: input.archivedMode } : {}),
    ...(input.rowUserId ? { rowUserId: input.rowUserId } : {}),
  });
  const properties = source.properties as PropertyDefinition[];
  const viewConfig: ViewConfig = input.view?.config ?? ({ type: "table" } as ViewConfig);
  const viewFilter = viewConfig.filters ?? null;
  const overrideFilter = input.filter ?? null;
  let filter: FilterNode | null = null;
  if (viewFilter && overrideFilter) filter = { and: [viewFilter, overrideFilter] };
  else filter = overrideFilter ?? viewFilter ?? null;
  if (filter) {
    const nameSet = new Set(properties.flatMap((property) => [property.name, property.id]));
    const validateKeys = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const record = node as Record<string, unknown>;
      for (const key of ["and", "or"]) {
        if (Array.isArray(record[key])) (record[key] as unknown[]).forEach(validateKeys);
      }
      if (record.not) validateKeys(record.not);
      if (typeof record.property === "string" && !nameSet.has(record.property)) {
        throw errors.validation(`Filter references a nonexistent property: ${record.property}`);
      }
    };
    validateKeys(filter);
  }
  const sorts: SortSpec[] = input.sorts && input.sorts.length > 0 ? input.sorts : (viewConfig.sorts ?? []);
  const groupBy =
    input.groupBy !== undefined
      ? input.groupBy
      : ((viewConfig as { boardGroupProperty?: string }).boardGroupProperty ?? viewConfig.groupBy ?? null);
  const definitionProperties = properties as unknown as PropertyDefinition[];
  const recordById = new Map(source.records.map((record) => [record.id, record]));
  const dataById = new Map(source.records.map((record) => [record.id, toRecordData(record)]));
  const filtered = (
    filter
      ? source.records.filter((record) =>
          matchesFilter(filter, dataById.get(record.id)!, definitionProperties, source.rendered.get(record.id)),
        )
      : source.records
  ).map((record) => dataById.get(record.id)!);
  const subitemFilterScope = String(viewConfig.subitemFilterScope ?? "parents_and_subitems");
  const scoped =
    subitemFilterScope === "parents_only"
      ? filtered.filter((record) => !recordById.get(record.id)?.parent_record_id)
      : subitemFilterScope === "subitems_only"
        ? filtered.filter((record) => Boolean(recordById.get(record.id)?.parent_record_id))
        : filtered;
  const sortedData = applySorts(scoped, sorts, definitionProperties, source.rendered);
  const total = sortedData.length;
  const offset = input.cursor ? decodeDbCursor(input.cursor) : 0;
  if (offset < 0) throw errors.validation("Invalid cursor");
  if (offset >= 10_000) throw errors.validation("10,000 result limit reached; refine the filters");
  const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? 50)), 100);
  if (offset + limit > 10_000 && total > 10_000) throw errors.validation("10,000 result limit reached");
  const pageData = sortedData.slice(offset, offset + limit);
  const pageRecords = pageData.map((record) => recordById.get(record.id)!).filter(Boolean);
  const groups = groupRecords(pageData, groupBy ?? null, definitionProperties, source.rendered).map((group) => ({
    key: group.key,
    label: group.label,
    count: group.records.length,
  }));
  const calculations: Record<string, number | string | null> = {};
  if (viewConfig.calculations) {
    for (const [propertyName, calculation] of Object.entries(viewConfig.calculations)) {
      calculations[propertyName] = calculateColumn(
        pageData,
        propertyName === "__title__" ? null : propertyName,
        calculation as CalculationType,
        definitionProperties,
        source.rendered,
      );
    }
  }
  const errorsMap: Record<string, Array<{ property: string; code: string; message: string }>> = {};
  for (const [recordId, list] of source.errors) {
    if (pageRecords.some((record) => record.id === recordId)) errorsMap[recordId] = list;
  }
  const pageIds = [...new Set(pageRecords.map((record) => record.page_id).filter((id): id is string => Boolean(id)))];
  const pageIconById = new Map<string, string | null>();
  if (pageIds.length > 0) {
    const placeholders = pageIds.map((_, index) => `$${index + 1}`).join(",");
    const icons = await db.query<{ id: string; icon: string | null }>(
      `SELECT id, icon FROM pages WHERE id IN (${placeholders})`,
      pageIds,
    );
    for (const row of icons.rows) pageIconById.set(row.id, row.icon);
  }
  return {
    records: pageRecords.map((record) => ({
      id: record.id,
      pageId: record.page_id,
      pageIcon: record.page_id ? (pageIconById.get(record.page_id) ?? null) : null,
      dataSourceId: record.data_source_id,
      properties: source.rendered.get(record.id) ?? record.properties,
      rawProperties: record.properties,
      createdAt: record.created_at,
      updatedAt: record.updated_at,
      createdBy: record.created_by,
      updatedBy: record.updated_by,
      parentRecordId: record.parent_record_id,
      isTemplate: record.is_template,
      position: record.position,
    })),
    total,
    nextCursor: offset + limit < total ? encodeDbCursor(offset + limit) : null,
    groups,
    calculations,
    errors: errorsMap,
  };
}

export async function queryView(
  db: DbClient,
  input: {
    workspaceId: string;
    viewId: string;
    filter?: FilterNode | null;
    sorts?: SortSpec[];
    limit?: number;
    cursor?: string | null;
    now?: Date;
    timezone?: string;
    archivedMode?: ArchivedRecordsMode;
    rowUserId?: string | null;
  },
): Promise<{ view: ViewRow; dataSourceId: string; result: ComputedViewResult }> {
  const viewResult = await db.query<ViewRow>("SELECT * FROM views WHERE id = $1 AND workspace_id = $2", [
    input.viewId,
    input.workspaceId,
  ]);
  const view = viewResult.rows[0];
  if (!view) throw errors.notFound("View not found");
  const bundle = await loadDatabaseBundle(db, view.database_id, input.workspaceId);
  const dataSourceId = view.data_source_id ?? bundle.dataSources[0]?.id;
  if (!dataSourceId) throw errors.notFound("View without data source");
  const result = await queryDataSource(db, {
    workspaceId: input.workspaceId,
    dataSourceId,
    view,
    ...(input.filter !== undefined ? { filter: input.filter } : {}),
    ...(input.sorts ? { sorts: input.sorts } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    ...(input.now ? { now: input.now } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(input.archivedMode ? { archivedMode: input.archivedMode } : {}),
    ...(input.rowUserId ? { rowUserId: input.rowUserId } : {}),
  });
  return { view, dataSourceId, result };
}

function relationReverseProperty(
  allProperties: ReadonlyArray<Pick<PropertyRow, "id" | "name" | "config">>,
  property: Pick<PropertyRow, "config">,
): Pick<PropertyRow, "id" | "name" | "config"> | undefined {
  const config = property.config ?? {};
  if (config.type !== "dual_property" || typeof config.syncedPropertyId !== "string") return undefined;
  return allProperties.find(
    (candidate) => candidate.id === config.syncedPropertyId || candidate.name === config.syncedPropertyId,
  );
}

/** Applies dual relation synchronization when a record's relation property changes (FUN-039). */
export async function syncRelationProperties(
  db: DbClient,
  input: {
    workspaceId: string;
    sourceDataSourceId: string;
    sourceRecordId: string;
    changedProperties: Record<string, unknown>;
    previousProperties: Record<string, unknown>;
  },
): Promise<void> {
  const sourceProps = await db.query<PropertyRow>("SELECT * FROM database_properties WHERE data_source_id = $1", [
    input.sourceDataSourceId,
  ]);
  for (const property of sourceProps.rows) {
    if (property.type !== "relation") continue;
    const config = property.config ?? {};
    if (config.type !== "dual_property") continue;
    const targetDataSourceId = typeof config.dataSourceId === "string" ? config.dataSourceId : null;
    if (!targetDataSourceId || (targetDataSourceId === input.sourceDataSourceId && !config.syncedPropertyId)) continue;
    const nextIds = Array.isArray(input.changedProperties[property.name])
      ? [
          ...new Set(
            (input.changedProperties[property.name] as unknown[]).filter(
              (item): item is string => typeof item === "string",
            ),
          ),
        ]
      : null;
    if (!nextIds) continue;
    const previousIds = new Set(
      Array.isArray(input.previousProperties[property.name])
        ? (input.previousProperties[property.name] as unknown[]).filter(
            (item): item is string => typeof item === "string",
          )
        : [],
    );
    const added = nextIds.filter((id) => !previousIds.has(id) && id !== input.sourceRecordId);
    const removed = [...previousIds].filter((id) => !nextIds.includes(id) && id !== input.sourceRecordId);
    if (added.length === 0 && removed.length === 0) continue;
    const targetProps = await db.query<PropertyRow>("SELECT * FROM database_properties WHERE data_source_id = $1", [
      targetDataSourceId,
    ]);
    const reverse = relationReverseProperty(targetProps.rows, property);
    if (!reverse) continue;
    for (const targetId of added) {
      const target = await db.query<RecordRow>(
        "SELECT * FROM records WHERE id = $1 AND workspace_id = $2 AND data_source_id = $3 AND deleted_at IS NULL",
        [targetId, input.workspaceId, targetDataSourceId],
      );
      if (!target.rows[0]) continue;
      const current = Array.isArray(target.rows[0].properties[reverse.name])
        ? (target.rows[0].properties[reverse.name] as string[])
        : [];
      const maxItems = typeof reverse.config?.maxItems === "number" ? reverse.config.maxItems : null;
      if (current.includes(input.sourceRecordId)) continue;
      const next = [...current, input.sourceRecordId];
      if (maxItems !== null && next.length > maxItems)
        throw errors.validation(`Relation "${reverse.name}" exceeds the limit of ${maxItems} items`);
      await db.query(
        "UPDATE records SET properties = jsonb_set(properties, $2, $3::jsonb, true), updated_at = now() WHERE id = $1",
        [targetId, `{${reverse.name}}`, JSON.stringify(next)],
      );
    }
    for (const targetId of removed) {
      const target = await db.query<RecordRow>(
        "SELECT * FROM records WHERE id = $1 AND workspace_id = $2 AND data_source_id = $3",
        [targetId, input.workspaceId, targetDataSourceId],
      );
      if (!target.rows[0]) continue;
      const current = Array.isArray(target.rows[0].properties[reverse.name])
        ? (target.rows[0].properties[reverse.name] as string[])
        : [];
      const next = current.filter((id) => id !== input.sourceRecordId);
      await db.query(
        "UPDATE records SET properties = jsonb_set(properties, $2, $3::jsonb, true), updated_at = now() WHERE id = $1",
        [targetId, `{${reverse.name}}`, JSON.stringify(next)],
      );
    }
  }
}

export function validateRelationTargets(
  properties: readonly PropertyDefinitionRow[],
  values: Record<string, unknown>,
): void {
  for (const property of properties) {
    if (property.type !== "relation") continue;
    const ids = values[property.name];
    if (!Array.isArray(ids)) continue;
    const config = property.config ?? {};
    const maxItems = typeof config.maxItems === "number" ? config.maxItems : null;
    if (maxItems !== null && ids.length > maxItems) {
      throw errors.validation(`Relation "${property.name}" exceeds the limit of ${maxItems} items`);
    }
  }
}

export async function validateRecordInput(
  db: DbClient,
  workspaceId: string,
  properties: readonly PropertyDefinitionRow[],
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const definition = properties as unknown as PropertyDefinition[];
  const result = validateRecordProperties(definition, input);
  if (!result.ok) throw errors.validation("Invalid properties", result.errors);
  // Validate relation targets exist in workspace.
  for (const property of properties) {
    if (property.type !== "relation") continue;
    const ids = result.values[property.name];
    if (!Array.isArray(ids)) continue;
    const targetDataSourceId = String(property.config?.dataSourceId ?? "");
    if (!targetDataSourceId) throw errors.validation(`Relation "${property.name}" has no target data source`);
    for (const id of ids) {
      if (typeof id !== "string") continue;
      const exists = await db.query(
        "SELECT 1 FROM records WHERE id = $1 AND workspace_id = $2 AND data_source_id = $3 AND deleted_at IS NULL",
        [id, workspaceId, targetDataSourceId],
      );
      if (!exists.rows[0]) throw errors.validation(`Nonexistent related record in "${property.name}": ${id}`);
    }
  }
  for (const property of properties) {
    void property;
  }
  return result.values;
}

export function validateViewOrThrow(
  config: Partial<ViewConfig>,
  properties: readonly PropertyDefinitionRow[],
): ViewConfig {
  const errorsList = validateViewConfig(config, properties as unknown as PropertyDefinition[]);
  if (errorsList.length > 0) throw errors.validation("Invalid view configuration", errorsList);
  return { ...config, type: config.type! } as ViewConfig;
}

export function isValidPropertyType(type: string): boolean {
  return [
    "title",
    "rich_text",
    "number",
    "select",
    "multi_select",
    "status",
    "date",
    "people",
    "files",
    "checkbox",
    "url",
    "email",
    "phone",
    "formula",
    "relation",
    "rollup",
    "created_time",
    "created_by",
    "last_edited_time",
    "last_edited_by",
    "unique_id",
    "google_drive_file",
    "figma_file",
    "github_pull_request",
    "zendesk_ticket",
    "place",
    "button",
    "verification",
  ].includes(type);
}

export function validateSingleValueOrThrow(property: PropertyDefinitionRow, value: unknown): void {
  const result = validatePropertyValue(property as unknown as PropertyDefinition, value);
  if (!result.ok) throw errors.validation(`Invalid value for "${property.name}": ${result.error}`);
}

export function databaseSchema(bundle: DatabaseBundle, dataSourceId: string): DatabaseSchema {
  const ds = bundle.dataSources.find((item) => item.id === dataSourceId);
  return {
    id: bundle.database.id,
    name: bundle.database.name,
    properties: (ds?.properties ?? []) as unknown as PropertyDefinition[],
  };
}

export { newId };
