import type { AccessLevel } from "@lume/core";
import type { DbClient } from "../db/client";

export type PropertyRuleLevel = "inherit" | "edit_property" | "edit_values" | "view_values" | "view_property" | "none";
export type EffectivePropertyLevel = "edit_property" | "edit_values" | "view_values" | "view_property" | "none";

export const PROPERTY_RULE_LEVELS: readonly PropertyRuleLevel[] = [
  "inherit",
  "edit_property",
  "edit_values",
  "view_values",
  "view_property",
  "none",
];

export const PROPERTY_RULE_RANK: Record<PropertyRuleLevel, number> = {
  inherit: 0,
  none: 1,
  view_property: 2,
  view_values: 3,
  edit_values: 4,
  edit_property: 5,
};

const EFFECTIVE_RANK: Record<EffectivePropertyLevel, number> = {
  none: 0,
  view_property: 1,
  view_values: 2,
  edit_values: 3,
  edit_property: 4,
};

export interface EffectivePropertyAccess {
  ruleLevel: PropertyRuleLevel;
  level: EffectivePropertyLevel;
  editable: boolean;
  valueVisible: boolean;
}

export interface PropertyAccessRuleRow {
  id: string;
  property_id: string;
  principal_kind: "default" | "user" | "group";
  principal_id: string;
  level: PropertyRuleLevel;
}

const NON_RESTRICTABLE_TYPES = new Set([
  "title",
  "created_by",
  "created_time",
  "last_edited_by",
  "last_edited_time",
  "unique_id",
]);

export function isRestrictableProperty(type: string): boolean {
  return !NON_RESTRICTABLE_TYPES.has(type);
}

export function isPropertyRuleLevel(value: unknown): value is PropertyRuleLevel {
  return typeof value === "string" && (PROPERTY_RULE_LEVELS as readonly string[]).includes(value);
}

export async function groupIdsForUser(db: DbClient, workspaceId: string, userId: string): Promise<string[]> {
  const rows = await db.query<{ group_id: string }>(
    `SELECT gm.group_id FROM group_members gm JOIN groups g ON g.id = gm.group_id
     WHERE gm.user_id = $1 AND g.workspace_id = $2`,
    [userId, workspaceId],
  );
  return rows.rows.map((row) => row.group_id);
}

/**
 * Database-scoped "Can also create pages" grants. Explicit levels are merged into page ACL
 * synthesis in access.ts, so this helper only needs to report whether creation is allowed
 * beyond the effective page access level.
 */
export async function databaseCreateGrant(
  db: DbClient,
  workspaceId: string,
  databaseId: string,
  userId: string,
): Promise<boolean> {
  const rows = await db.query<{ level: AccessLevel; can_create_pages: boolean }>(
    `SELECT dp.level, dp.can_create_pages
     FROM database_permissions dp
     WHERE dp.workspace_id = $1 AND dp.database_id = $2 AND (
       (dp.principal_kind = 'user' AND dp.principal_id = $3) OR
       (dp.principal_kind = 'group' AND dp.principal_id IN (
         SELECT gm.group_id FROM group_members gm JOIN groups g ON g.id = gm.group_id
         WHERE gm.user_id = $3 AND g.workspace_id = $1
       ))
     )`,
    [workspaceId, databaseId, userId],
  );
  return rows.rows.some((row) => row.can_create_pages || row.level === "edit" || row.level === "full");
}

export interface RowRule {
  property_id: string;
  level: AccessLevel;
  property_type: string | null;
  property_name: string | null;
}

export async function dataSourceRowRules(db: DbClient, dataSourceId: string, workspaceId: string): Promise<RowRule[]> {
  const rows = await db.query<RowRule>(
    `SELECT r.property_id, r.level, p.type AS property_type, p.name AS property_name
     FROM page_access_rules r
     LEFT JOIN database_properties p
       ON p.data_source_id = r.data_source_id AND (p.name = r.property_id OR p.id = r.property_id)
     WHERE r.data_source_id = $1 AND r.workspace_id = $2`,
    [dataSourceId, workspaceId],
  );
  return rows.rows;
}

export function recordMatchesRowRule(
  record: { properties: Record<string, unknown>; created_by?: string | null },
  rule: RowRule,
  userId: string,
): boolean {
  if (rule.property_type === "created_by") return record.created_by === userId;
  const key = rule.property_name ?? rule.property_id;
  const raw = record.properties?.[key] ?? record.properties?.[rule.property_id];
  const ids = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  return ids.includes(userId);
}

export async function visibleRecordIdsForDataSource(
  db: DbClient,
  dataSourceId: string,
  workspaceId: string,
  userId: string,
): Promise<Set<string>> {
  const rules = await dataSourceRowRules(db, dataSourceId, workspaceId);
  if (rules.length === 0) return new Set();
  const records = await db.query<{
    id: string;
    properties: Record<string, unknown>;
    created_by: string | null;
  }>(
    `SELECT id, properties, created_by FROM records
     WHERE data_source_id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
    [dataSourceId, workspaceId],
  );
  const visible = new Set<string>();
  for (const record of records.rows) {
    if (rules.some((rule) => recordMatchesRowRule(record, rule, userId))) visible.add(record.id);
  }
  return visible;
}

async function loadPropertyRules(
  db: DbClient,
  dataSourceId: string,
  workspaceId: string,
): Promise<PropertyAccessRuleRow[]> {
  const rows = await db.query<PropertyAccessRuleRow>(
    `SELECT id, property_id, principal_kind, principal_id, level
     FROM property_access_rules
     WHERE data_source_id = $1 AND workspace_id = $2`,
    [dataSourceId, workspaceId],
  );
  return rows.rows;
}

function inheritedEffective(databaseLevel: AccessLevel): EffectivePropertyLevel {
  if (databaseLevel === "full" || databaseLevel === "edit") return "edit_values";
  if (databaseLevel === "comment" || databaseLevel === "view") return "view_values";
  return "none";
}

function effectiveForRule(ruleLevel: PropertyRuleLevel, databaseLevel: AccessLevel): EffectivePropertyLevel {
  switch (ruleLevel) {
    case "inherit":
      return inheritedEffective(databaseLevel);
    case "edit_property":
    case "edit_values":
      return databaseLevel === "none" ? "none" : "edit_values";
    case "view_values":
      return databaseLevel === "none" ? "none" : "view_values";
    case "view_property":
      return databaseLevel === "none" ? "none" : "view_property";
    case "none":
      return "none";
  }
}

function toEffective(ruleLevel: PropertyRuleLevel, databaseLevel: AccessLevel): EffectivePropertyAccess {
  if (databaseLevel === "full") {
    return { ruleLevel, level: "edit_property", editable: true, valueVisible: true };
  }
  const level = effectiveForRule(ruleLevel, databaseLevel);
  return {
    ruleLevel,
    level,
    editable: level === "edit_values" || level === "edit_property",
    valueVisible: level !== "none" && level !== "view_property",
  };
}

/**
 * Resolves Notion-style per-property access for a user. Full database access always
 * bypasses property rules; otherwise the least restrictive matching exception wins,
 * falling back to the property default, then to inheriting the database level.
 */
export async function resolvePropertyAccessForUser(
  db: DbClient,
  input: {
    workspaceId: string;
    dataSourceId: string;
    userId: string | null;
    databaseLevel: AccessLevel;
    properties?: ReadonlyArray<{ name: string; type: string }>;
  },
): Promise<Record<string, EffectivePropertyAccess>> {
  const props =
    input.properties ??
    (
      await db.query<{ name: string; type: string }>(
        "SELECT name, type FROM database_properties WHERE data_source_id = $1 AND workspace_id = $2",
        [input.dataSourceId, input.workspaceId],
      )
    ).rows;
  const rules = await loadPropertyRules(db, input.dataSourceId, input.workspaceId);
  const groups = input.userId ? await groupIdsForUser(db, input.workspaceId, input.userId) : [];
  const byProperty = new Map<string, PropertyAccessRuleRow[]>();
  for (const rule of rules) {
    byProperty.set(rule.property_id, [...(byProperty.get(rule.property_id) ?? []), rule]);
  }
  const result: Record<string, EffectivePropertyAccess> = {};
  for (const property of props) {
    const propertyRules = byProperty.get(property.name) ?? [];
    const defaultRule = propertyRules.find((rule) => rule.principal_kind === "default");
    const exceptions = propertyRules.filter((rule) => {
      if (rule.principal_kind === "user") return rule.principal_id === input.userId;
      if (rule.principal_kind === "group") return groups.includes(rule.principal_id);
      return false;
    });
    if (input.databaseLevel === "full") {
      result[property.name] = toEffective(defaultRule?.level ?? "inherit", input.databaseLevel);
      continue;
    }
    if (exceptions.length > 0) {
      let best = exceptions[0]!;
      let bestEffective = effectiveForRule(best.level, input.databaseLevel);
      for (const candidate of exceptions.slice(1)) {
        const candidateEffective = effectiveForRule(candidate.level, input.databaseLevel);
        const better =
          EFFECTIVE_RANK[candidateEffective] > EFFECTIVE_RANK[bestEffective] ||
          (EFFECTIVE_RANK[candidateEffective] === EFFECTIVE_RANK[bestEffective] &&
            PROPERTY_RULE_RANK[candidate.level] > PROPERTY_RULE_RANK[best.level]);
        if (better) {
          best = candidate;
          bestEffective = candidateEffective;
        }
      }
      result[property.name] = {
        ruleLevel: best.level,
        level: bestEffective,
        editable: bestEffective === "edit_values" || bestEffective === "edit_property",
        valueVisible: bestEffective !== "none" && bestEffective !== "view_property",
      };
    } else {
      result[property.name] = toEffective(defaultRule?.level ?? "inherit", input.databaseLevel);
    }
  }
  return result;
}

export function maskRecordProperties(
  properties: Record<string, unknown>,
  access: Record<string, EffectivePropertyAccess>,
): Record<string, unknown> {
  const masked: Record<string, unknown> = { ...properties };
  for (const [name, info] of Object.entries(access)) {
    if (info.level === "none") delete masked[name];
    else if (info.level === "view_property") masked[name] = null;
  }
  return masked;
}

export function propertyAccessToPayload(
  access: Record<string, EffectivePropertyAccess>,
): Record<
  string,
  { level: EffectivePropertyLevel; ruleLevel: PropertyRuleLevel; editable: boolean; valueVisible: boolean }
> {
  return access;
}
