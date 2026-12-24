import { type FormLogicRule, validateFormLogicRules } from "./forms";
/** Database, properties, filters, sorts, rollups, formulas and views (FUN-034..FUN-064). */

import { isSafeUrl } from "./blocks";
import { evaluateFormula } from "./formula/evaluator";
import { FormulaError, type FormulaValue, normalizeUnknownValue, type PageValue } from "./formula/types";

export const PROPERTY_TYPES = [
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
] as const;

export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const READ_ONLY_PROPERTY_TYPES: readonly PropertyType[] = [
  "formula",
  "rollup",
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "unique_id",
];

export type VerificationState = "verified" | "unverified";

export interface VerificationValue {
  state: VerificationState;
  date?: string;
  verifiedBy?: string;
}

/**
 * Reads a verification property value from Lume records or Notion-shaped
 * payloads ({ state, date?, verified_by? }) into a predictable shape.
 */
export function parseVerificationValue(raw: unknown): VerificationValue {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { state: "unverified" };
  }
  const record = raw as Record<string, unknown>;
  const state: VerificationState = record.state === "verified" ? "verified" : "unverified";
  let date: string | undefined;
  if (typeof record.date === "string" && record.date.trim()) {
    date = record.date.trim();
  } else if (typeof record.date === "object" && record.date !== null && !Array.isArray(record.date)) {
    const start = (record.date as Record<string, unknown>).start;
    if (typeof start === "string" && start.trim()) date = start.trim();
  }
  const verifier = record.verifiedBy ?? record.verified_by;
  const verifiedBy = typeof verifier === "string" && verifier.trim() ? verifier.trim() : undefined;
  return {
    state,
    ...(date ? { date } : {}),
    ...(verifiedBy ? { verifiedBy } : {}),
  };
}

export interface PropertyDefinition {
  id: string;
  name: string;
  type: PropertyType;
  config?: Record<string, unknown>;
}

export interface DatabaseSchema {
  id: string;
  name: string;
  properties: PropertyDefinition[];
}

export interface RecordData {
  id: string;
  properties: Record<string, unknown>;
  title?: string;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
  lastEditedBy?: string;
  archivedAt?: string | null;
  position?: string;
}

export interface DataSourceData {
  id: string;
  databaseId: string;
  name: string;
  properties: PropertyDefinition[];
  records: RecordData[];
}

export interface PropertyValidation {
  ok: boolean;
  value?: unknown;
  error?: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[+\d][\d\s().-]{4,30}$/;

/** Validates and normalizes a property value according to its type (VFY-TC-011). */
export function validatePropertyValue(property: PropertyDefinition, raw: unknown): PropertyValidation {
  if (RAW_READ_ONLY.has(property.type)) {
    if (raw === undefined) return { ok: true, value: undefined };
    return { ok: false, error: `Property ${property.type} is read-only` };
  }
  if (raw === undefined || raw === null || raw === "") {
    if (property.type === "checkbox") return { ok: true, value: false };
    if (
      property.type === "multi_select" ||
      property.type === "people" ||
      property.type === "files" ||
      property.type === "relation"
    ) {
      return { ok: true, value: [] };
    }
    return { ok: true, value: null };
  }
  switch (property.type) {
    case "title":
    case "rich_text":
      if (typeof raw !== "string") return { ok: false, error: `${property.type} must be a string` };
      if (raw.length > 2000) return { ok: false, error: `${property.type} exceeds 2000 characters` };
      return { ok: true, value: raw };
    case "number": {
      const value =
        typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
      if (!Number.isFinite(value)) return { ok: false, error: "number must be a finite number" };
      return { ok: true, value };
    }
    case "select":
    case "status": {
      const value = typeof raw === "object" && raw !== null && "name" in raw ? (raw as { name: unknown }).name : raw;
      if (typeof value !== "string") return { ok: false, error: `${property.type} must be a string` };
      return { ok: true, value };
    }
    case "multi_select": {
      const values = Array.isArray(raw) ? raw : null;
      if (!values) return { ok: false, error: "multi_select must be a list" };
      const names: string[] = [];
      for (const item of values) {
        const name =
          typeof item === "object" && item !== null && "name" in item ? (item as { name: unknown }).name : item;
        if (typeof name !== "string") return { ok: false, error: "multi_select contains an invalid item" };
        names.push(name);
      }
      return { ok: true, value: names };
    }
    case "date": {
      if (typeof raw === "string") {
        if (!DATE_PATTERN.test(raw) || Number.isNaN(Date.parse(raw)))
          return { ok: false, error: "invalid date (use ISO 8601)" };
        return { ok: true, value: raw };
      }
      if (typeof raw === "object" && raw !== null && "start" in raw) {
        const start = (raw as { start: unknown }).start;
        const end = (raw as { end?: unknown }).end;
        if (typeof start !== "string" || !DATE_PATTERN.test(start) || Number.isNaN(Date.parse(start))) {
          return { ok: false, error: "invalid date.start" };
        }
        if (end !== undefined && end !== null && (typeof end !== "string" || !DATE_PATTERN.test(end))) {
          return { ok: false, error: "invalid date.end" };
        }
        return { ok: true, value: end ? { start, end } : { start } };
      }
      return { ok: false, error: "date must be an ISO string or {start,end} object" };
    }
    case "checkbox":
      if (typeof raw !== "boolean") return { ok: false, error: "checkbox must be a boolean" };
      return { ok: true, value: raw };
    case "url":
      if (typeof raw !== "string" || !isSafeUrl(raw) || raw.startsWith("/") || raw.startsWith("#")) {
        return { ok: false, error: "Invalid or unsafe URL" };
      }
      return { ok: true, value: raw };
    case "google_drive_file":
    case "figma_file":
    case "github_pull_request":
    case "zendesk_ticket": {
      if (typeof raw === "string") {
        const url = raw.trim();
        if (!url || url.length > 2000 || !/^https?:\/\//i.test(url) || !isSafeUrl(url)) {
          return { ok: false, error: `${property.type} requires a valid HTTP(S) URL` };
        }
        return { ok: true, value: url };
      }
      if (typeof raw === "object" && raw !== null) {
        const record = raw as Record<string, unknown>;
        if (typeof record.url !== "string" || !/^https?:\/\//i.test(record.url) || !isSafeUrl(record.url)) {
          return { ok: false, error: `${property.type} requires a valid HTTP(S) URL` };
        }
        const title = typeof record.title === "string" ? record.title.trim().slice(0, 500) : "";
        const id = typeof record.id === "string" ? record.id.trim().slice(0, 200) : "";
        return {
          ok: true,
          value: { url: record.url, ...(title ? { title } : {}), ...(id ? { id } : {}) },
        };
      }
      return { ok: false, error: `${property.type} requires an external link or file reference` };
    }
    case "email":
      if (typeof raw !== "string" || !EMAIL_PATTERN.test(raw)) return { ok: false, error: "Invalid email" };
      return { ok: true, value: raw };
    case "phone":
      if (typeof raw !== "string" || !PHONE_PATTERN.test(raw.trim()))
        return { ok: false, error: "Invalid phone number" };
      return { ok: true, value: raw.trim() };
    case "people":
    case "relation": {
      if (!Array.isArray(raw)) return { ok: false, error: `${property.type} must be a list of IDs` };
      const ids: string[] = [];
      for (const item of raw) {
        const id =
          typeof item === "string"
            ? item
            : typeof item === "object" && item !== null && "id" in item
              ? (item as { id: unknown }).id
              : null;
        if (typeof id !== "string" || id.length === 0)
          return { ok: false, error: `${property.type} contains an invalid ID` };
        ids.push(id);
      }
      const maxItems = property.config?.maxItems;
      if (typeof maxItems === "number" && ids.length > maxItems) {
        return { ok: false, error: `relation exceeds the limit of ${maxItems} items` };
      }
      if (property.config?.type === "single_property" && ids.length > 1) {
        return { ok: false, error: "single relation accepts only 1 item" };
      }
      return { ok: true, value: [...new Set(ids)] };
    }
    case "files": {
      if (!Array.isArray(raw)) return { ok: false, error: "files must be a list" };
      const files: Array<{ name: string; url?: string; fileId?: string }> = [];
      for (const item of raw) {
        if (typeof item !== "object" || item === null) return { ok: false, error: "files contains an invalid item" };
        const record = item as Record<string, unknown>;
        if (typeof record.name !== "string") return { ok: false, error: "files requires name" };
        if (typeof record.url === "string" && !isSafeUrl(record.url))
          return { ok: false, error: "files contains an unsafe URL" };
        files.push({
          name: record.name,
          ...(typeof record.url === "string" ? { url: record.url } : {}),
          ...(typeof record.fileId === "string" ? { fileId: record.fileId } : {}),
        });
      }
      return { ok: true, value: files };
    }
    case "place": {
      if (typeof raw !== "object" || raw === null) return { ok: false, error: "place must be a {lat,lng} object" };
      const record = raw as Record<string, unknown>;
      const lat = Number(record.lat);
      const lng = Number(record.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        return { ok: false, error: "Invalid coordinates" };
      }
      return {
        ok: true,
        value: { lat, lng, ...(typeof record.name === "string" ? { name: record.name } : {}) },
      };
    }
    case "button": {
      if (typeof raw !== "object" || raw === null) return { ok: false, error: `${property.type} must be an object` };
      return { ok: true, value: raw };
    }
    case "verification": {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, error: "verification must be an object" };
      }
      const record = raw as Record<string, unknown>;
      if (record.state !== undefined && record.state !== "verified" && record.state !== "unverified") {
        return { ok: false, error: "verification state must be verified or unverified" };
      }
      if (record.date !== undefined && record.date !== null) {
        const validString = typeof record.date === "string" && record.date.trim().length > 0;
        const validRange =
          typeof record.date === "object" &&
          !Array.isArray(record.date) &&
          typeof (record.date as Record<string, unknown>).start === "string";
        if (!validString && !validRange) return { ok: false, error: "verification date is invalid" };
      }
      const verifier = record.verifiedBy ?? record.verified_by;
      if (verifier !== undefined && verifier !== null && typeof verifier !== "string") {
        return { ok: false, error: "verification verifier must be a string" };
      }
      return { ok: true, value: parseVerificationValue(record) };
    }
    default:
      return { ok: false, error: `Unsupported property type: ${String(property.type)}` };
  }
}

const RAW_READ_ONLY = new Set<string>(READ_ONLY_PROPERTY_TYPES);

/** Validates a full record's writable properties against a schema. */
export function validateRecordProperties(
  schema: readonly PropertyDefinition[],
  input: Record<string, unknown>,
): { ok: boolean; values: Record<string, unknown>; errors: Record<string, string> } {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const byName = new Map(schema.map((property) => [property.name, property]));
  for (const [key, raw] of Object.entries(input)) {
    const property = schema.find((item) => item.name === key || item.id === key) ?? byName.get(key);
    if (!property) {
      errors[key] = `Unknown property: ${key}`;
      continue;
    }
    const validation = validatePropertyValue(property, raw);
    if (!validation.ok) errors[property.name] = validation.error ?? "Invalid value";
    else if (validation.value !== undefined) values[property.name] = validation.value;
  }
  return { ok: Object.keys(errors).length === 0, values, errors };
}

// ---------------------------------------------------------------------------
// Filters / sorts / grouping / calculations (FUN-045..FUN-047, FUN-039/FUN-040)
// ---------------------------------------------------------------------------

export type FilterNode =
  | { and: FilterNode[] }
  | { or: FilterNode[] }
  | { not: FilterNode }
  | { property: string; [operator: string]: unknown };

export interface SortSpec {
  property: string;
  direction: "ascending" | "descending";
}

export interface GroupResult {
  key: string;
  label: string;
  records: RecordData[];
}

export interface RollupConfig {
  relationPropertyId: string;
  targetPropertyId: string;
  function: RollupFunction;
}

export type RollupFunction =
  | "count"
  | "count_values"
  | "empty"
  | "not_empty"
  | "unique"
  | "show_unique"
  | "percent_empty"
  | "percent_not_empty"
  | "sum"
  | "average"
  | "median"
  | "min"
  | "max"
  | "range"
  | "earliest_date"
  | "latest_date"
  | "date_range"
  | "checked"
  | "unchecked"
  | "percent_checked"
  | "percent_unchecked"
  | "show_original";

export const ROLLUP_FUNCTIONS: readonly RollupFunction[] = [
  "count",
  "count_values",
  "empty",
  "not_empty",
  "unique",
  "show_unique",
  "percent_empty",
  "percent_not_empty",
  "sum",
  "average",
  "median",
  "min",
  "max",
  "range",
  "earliest_date",
  "latest_date",
  "date_range",
  "checked",
  "unchecked",
  "percent_checked",
  "percent_unchecked",
  "show_original",
];

function propertyLookup(
  records: RecordData,
  schema: readonly PropertyDefinition[],
  rendered?: Record<string, unknown>,
): Map<string, unknown> {
  const values = new Map<string, unknown>();
  for (const property of schema) {
    const value = rendered && property.name in rendered ? rendered[property.name] : records.properties[property.name];
    values.set(property.name, value);
    values.set(property.id, value);
  }
  return values;
}

function toComparable(value: unknown): number | string | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.start === "string") return Date.parse(record.start);
    if (typeof record.name === "string") return record.name;
    if (record.kind === "page" && typeof record.properties === "object" && record.properties !== null) {
      const props = record.properties as Record<string, unknown>;
      for (const key of ["Name", "Title", "name", "title"]) {
        if (typeof props[key] === "string") return props[key];
      }
      return typeof record.id === "string" ? record.id : null;
    }
  }
  return null;
}

function listValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => {
      const comparable = toComparable(item);
      return comparable === null ? "" : String(comparable);
    });
  }
  if (value === null || value === undefined) return [];
  return [String(toComparable(value) ?? value)];
}

function isEmptyFilterValue(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object" && "start" in (value as Record<string, unknown>)) return false;
  return false;
}

/** Evaluates a filter AST against one record (VFY-TC-010). */
export function matchesFilter(
  filter: FilterNode | null | undefined,
  record: RecordData,
  schema: readonly PropertyDefinition[],
  rendered?: Record<string, unknown>,
): boolean {
  if (!filter) return true;
  const node = filter as Record<string, unknown>;
  if (Array.isArray(node.and))
    return (node.and as FilterNode[]).every((child) => matchesFilter(child, record, schema, rendered));
  if (Array.isArray(node.or))
    return (node.or as FilterNode[]).some((child) => matchesFilter(child, record, schema, rendered));
  if (node.not !== undefined) return !matchesFilter(node.not as FilterNode, record, schema, rendered);
  const propertyName = String(node.property ?? "");
  const values = propertyLookup(record, schema, rendered);
  const actual = values.get(propertyName);
  const propertyDef = schema.find((item) => item.name === propertyName || item.id === propertyName);
  const operators = Object.entries(node).filter(([key]) => key !== "property");
  if (operators.length === 0) return true;
  return operators.every(([operator, expected]) => evaluateOperator(operator, actual, expected, propertyDef));
}

function evaluateOperator(
  operator: string,
  actual: unknown,
  expected: unknown,
  definition?: PropertyDefinition,
): boolean {
  if (definition?.type === "verification") {
    const state = parseVerificationValue(actual).state;
    const expectedRaw = String(expected ?? "").toLowerCase();
    const expectedState = ["verified", "true", "1"].includes(expectedRaw) ? "verified" : "unverified";
    if (operator === "equals" || operator === "verification_is") return state === expectedState;
    if (operator === "does_not_equal" || operator === "verification_is_not") return state !== expectedState;
  }
  switch (operator) {
    case "equals":
      if (Array.isArray(actual)) return listValues(actual).includes(String(expected));
      if (typeof actual === "boolean") return actual === expected;
      if (typeof actual === "number") return actual === Number(expected);
      return comparableEqual(actual, expected);
    case "does_not_equal":
      return !evaluateOperator("equals", actual, expected, definition);
    case "contains":
      if (Array.isArray(actual))
        return listValues(actual).some((item) => item.toLowerCase().includes(String(expected).toLowerCase()));
      return String(comparableOf(actual) ?? "")
        .toLowerCase()
        .includes(String(expected).toLowerCase());
    case "does_not_contain":
      return !evaluateOperator("contains", actual, expected, definition);
    case "starts_with":
      return String(comparableOf(actual) ?? "")
        .toLowerCase()
        .startsWith(String(expected).toLowerCase());
    case "ends_with":
      return String(comparableOf(actual) ?? "")
        .toLowerCase()
        .endsWith(String(expected).toLowerCase());
    case "greater_than":
      return compareForFilter(actual, expected) > 0;
    case "greater_than_or_equal_to":
      return compareForFilter(actual, expected) >= 0;
    case "less_than":
      return compareForFilter(actual, expected) < 0;
    case "less_than_or_equal_to":
      return compareForFilter(actual, expected) <= 0;
    case "before":
      return compareForFilter(actual, expected) < 0;
    case "after":
      return compareForFilter(actual, expected) > 0;
    case "on_or_before":
      return compareForFilter(actual, expected) <= 0;
    case "on_or_after":
      return compareForFilter(actual, expected) >= 0;
    case "is_empty":
      return isEmptyFilterValue(actual);
    case "is_not_empty":
      return !isEmptyFilterValue(actual);
    default:
      void definition;
      return false;
  }
}

function comparableOf(value: unknown): string | number | boolean | null {
  return toComparable(value);
}

function comparableEqual(actual: unknown, expected: unknown): boolean {
  if (actual === null || actual === undefined) return expected === null || expected === undefined || expected === "";
  if (typeof actual === "string") return actual.toLowerCase() === String(expected ?? "").toLowerCase();
  return comparableOf(actual) === comparableOf(expected);
}

function compareForFilter(actual: unknown, expected: unknown): number {
  const left = actual instanceof Date ? actual.getTime() : comparableOf(actual);
  const rightRaw = expected instanceof Date ? expected.getTime() : comparableOf(expected);
  if (left === null || rightRaw === null) return left === rightRaw ? 0 : left === null ? -1 : 1;
  if (typeof left === "number" && typeof rightRaw === "number") return left - rightRaw;
  if (typeof left === "number" && typeof rightRaw === "string") {
    const rightTime = Date.parse(rightRaw);
    if (!Number.isNaN(rightTime) && definitionLooksLikeDate(actual)) return left - rightTime;
    return String(left).localeCompare(rightRaw);
  }
  return String(left).localeCompare(String(rightRaw));
}

function definitionLooksLikeDate(actual: unknown): boolean {
  return typeof actual === "number" || actual instanceof Date;
}

export function applyFilters(
  records: readonly RecordData[],
  filter: FilterNode | null | undefined,
  schema: readonly PropertyDefinition[],
  renderedById?: ReadonlyMap<string, Record<string, unknown>>,
): RecordData[] {
  return records.filter((record) => matchesFilter(filter, record, schema, renderedById?.get(record.id)));
}

export function applySorts(
  records: readonly RecordData[],
  sorts: readonly SortSpec[],
  schema: readonly PropertyDefinition[],
  renderedById?: ReadonlyMap<string, Record<string, unknown>>,
): RecordData[] {
  if (sorts.length === 0) return [...records];
  return [...records].sort((a, b) => {
    for (const sort of sorts) {
      const aValues = propertyLookup(a, schema, renderedById?.get(a.id));
      const bValues = propertyLookup(b, schema, renderedById?.get(b.id));
      const aValue = comparableOf(aValues.get(sort.property));
      const bValue = comparableOf(bValues.get(sort.property));
      if (aValue === null && bValue === null) continue;
      if (aValue === null) return 1;
      if (bValue === null) return -1;
      let comparison: number;
      if (typeof aValue === "number" && typeof bValue === "number") comparison = aValue - bValue;
      else
        comparison = String(aValue).localeCompare(String(bValue), "en-US", {
          numeric: true,
          sensitivity: "base",
        });
      if (comparison !== 0) return sort.direction === "descending" ? -comparison : comparison;
    }
    return 0;
  });
}

export function groupRecords(
  records: readonly RecordData[],
  groupByProperty: string | null | undefined,
  schema: readonly PropertyDefinition[],
  renderedById?: ReadonlyMap<string, Record<string, unknown>>,
): GroupResult[] {
  if (!groupByProperty) return [{ key: "all", label: "All", records: [...records] }];
  const groups = new Map<string, GroupResult>();
  for (const record of records) {
    const values = propertyLookup(record, schema, renderedById?.get(record.id));
    const raw = values.get(groupByProperty);
    const keys =
      Array.isArray(raw) && raw.length > 0
        ? listValues(raw)
        : raw === null || raw === undefined || raw === ""
          ? ["__empty__"]
          : [String(comparableOf(raw) ?? raw)];
    for (const key of keys) {
      let group = groups.get(key);
      if (!group) {
        group = { key, label: key === "__empty__" ? "No value" : key, records: [] };
        groups.set(key, group);
      }
      group.records.push(record);
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (a.key === "__empty__") return 1;
    if (b.key === "__empty__") return -1;
    return a.label.localeCompare(b.label, "en-US", { numeric: true, sensitivity: "base" });
  });
}

export type CalculationType =
  | "count"
  | "count_values"
  | "count_unique"
  | "empty"
  | "not_empty"
  | "percent_empty"
  | "percent_not_empty"
  | "sum"
  | "average"
  | "median"
  | "min"
  | "max"
  | "range"
  | "checked"
  | "unchecked"
  | "percent_checked"
  | "percent_unchecked"
  | "earliest_date"
  | "latest_date";

export function calculateColumn(
  records: readonly RecordData[],
  propertyName: string | null,
  calculation: CalculationType,
  schema: readonly PropertyDefinition[],
  renderedById?: ReadonlyMap<string, Record<string, unknown>>,
): number | string | null {
  const values = records.map((record) => {
    if (!propertyName)
      return record.title ?? propertyLookup(record, schema, renderedById?.get(record.id)).get("Name") ?? null;
    return propertyLookup(record, schema, renderedById?.get(record.id)).get(propertyName) ?? null;
  });
  const nonEmpty = values.filter((value) => !isEmptyFilterValue(value));
  const numbers = nonEmpty
    .map((value) =>
      typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN,
    )
    .filter((value) => Number.isFinite(value));
  const sum = (items: number[]): number => items.reduce((total, item) => total + item, 0);
  switch (calculation) {
    case "count":
      return records.length;
    case "count_values":
      return nonEmpty.length;
    case "count_unique":
      return new Set(nonEmpty.map((value) => JSON.stringify(value))).size;
    case "empty":
      return values.length - nonEmpty.length;
    case "not_empty":
      return nonEmpty.length;
    case "percent_empty":
      return values.length === 0 ? 0 : (values.length - nonEmpty.length) / values.length;
    case "percent_not_empty":
      return values.length === 0 ? 0 : nonEmpty.length / values.length;
    case "sum":
      return sum(numbers);
    case "average":
      return numbers.length === 0 ? null : sum(numbers) / numbers.length;
    case "median": {
      if (numbers.length === 0) return null;
      const sorted = [...numbers].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
    }
    case "min":
      return numbers.length === 0 ? null : Math.min(...numbers);
    case "max":
      return numbers.length === 0 ? null : Math.max(...numbers);
    case "range":
      return numbers.length === 0 ? null : Math.max(...numbers) - Math.min(...numbers);
    case "checked":
      return values.filter((value) => value === true).length;
    case "unchecked":
      return values.filter((value) => value !== true).length;
    case "percent_checked":
      return values.length === 0 ? 0 : values.filter((value) => value === true).length / values.length;
    case "percent_unchecked":
      return values.length === 0 ? 0 : values.filter((value) => value !== true).length / values.length;
    case "earliest_date":
    case "latest_date": {
      const dates = values.map((value) => dateStartOf(value)).filter((value): value is number => value !== null);
      if (dates.length === 0) return null;
      const selected = calculation === "earliest_date" ? Math.min(...dates) : Math.max(...dates);
      return new Date(selected).toISOString();
    }
    default:
      return null;
  }
}

function dateStartOf(value: unknown): number | null {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.start === "string") {
      const parsed = Date.parse(record.start);
      return Number.isNaN(parsed) ? null : parsed;
    }
  }
  return null;
}

/** Rollup aggregation used by rollup properties (FUN-040). */
export function computeRollup(fn: RollupFunction, rawValues: readonly unknown[]): unknown {
  const values = rawValues.filter((value) => !isEmptyFilterValue(value));
  const numbers = values
    .map((value) =>
      typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN,
    )
    .filter((value) => Number.isFinite(value));
  const dates = values.map((value) => dateStartOf(value)).filter((value): value is number => value !== null);
  const sum = numbers.reduce((total, value) => total + value, 0);
  switch (fn) {
    case "count":
      return rawValues.length;
    case "count_values":
      return values.length;
    case "empty":
      return rawValues.length - values.length;
    case "not_empty":
      return values.length;
    case "unique":
      return new Set(values.map((value) => JSON.stringify(value))).size;
    case "show_unique":
      return [...new Set(values.map((value) => String(comparableOf(value) ?? value)))];
    case "percent_empty":
      return rawValues.length === 0 ? 0 : (rawValues.length - values.length) / rawValues.length;
    case "percent_not_empty":
      return rawValues.length === 0 ? 0 : values.length / rawValues.length;
    case "sum":
      return sum;
    case "average":
      return numbers.length === 0 ? null : sum / numbers.length;
    case "median": {
      if (numbers.length === 0) return null;
      const sorted = [...numbers].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
    }
    case "min":
      return numbers.length === 0 ? null : Math.min(...numbers);
    case "max":
      return numbers.length === 0 ? null : Math.max(...numbers);
    case "range":
      return numbers.length === 0 ? null : Math.max(...numbers) - Math.min(...numbers);
    case "earliest_date":
      return dates.length === 0 ? null : new Date(Math.min(...dates)).toISOString();
    case "latest_date":
      return dates.length === 0 ? null : new Date(Math.max(...dates)).toISOString();
    case "date_range":
      return dates.length === 0
        ? null
        : {
            start: new Date(Math.min(...dates)).toISOString(),
            end: new Date(Math.max(...dates)).toISOString(),
          };
    case "checked":
      return rawValues.filter((value) => value === true).length;
    case "unchecked":
      return rawValues.filter((value) => value !== true).length;
    case "percent_checked":
      return rawValues.length === 0 ? 0 : rawValues.filter((value) => value === true).length / rawValues.length;
    case "percent_unchecked":
      return rawValues.length === 0 ? 0 : rawValues.filter((value) => value !== true).length / rawValues.length;
    case "show_original":
      return rawValues;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Computed records (relations, rollups, formulas) - FUN-039..FUN-041, FUN-064
// ---------------------------------------------------------------------------

export interface ComputeOptions {
  now?: Date;
  timezone?: string;
  maxRelationHops?: number;
  maxDataSources?: number;
  strictProps?: boolean;
}

export interface ComputeResult {
  rendered: Map<string, Record<string, unknown>>;
  errors: Map<string, Array<{ property: string; code: string; message: string }>>;
}

function recordTitle(dataSource: DataSourceData, record: RecordData): string {
  if (record.title) return record.title;
  const titleProp = dataSource.properties.find((property) => property.type === "title");
  if (titleProp) {
    const value = record.properties[titleProp.name];
    if (typeof value === "string") return value;
  }
  return record.id;
}

/**
 * Computes rendered properties (relations as PageValue lists, rollups and formulas)
 * for all records of a data source, enforcing hop/data-source limits and isolating
 * per-record formula errors.
 */
export function computeDataSourceRecords(
  dataSourceId: string,
  dataSources: ReadonlyMap<string, DataSourceData>,
  options: ComputeOptions = {},
): ComputeResult {
  const maxHops = options.maxRelationHops ?? 2;
  const maxSources = options.maxDataSources ?? 10;
  const memo = new Map<string, PageValue>();
  const computing = new Set<string>();
  const errors = new Map<string, Array<{ property: string; code: string; message: string }>>();

  const buildPage = (
    sourceId: string,
    recordId: string,
    depth: number,
    visitedSources: ReadonlySet<string>,
  ): PageValue | null => {
    const memoKey = `${sourceId}:${recordId}:${Math.min(depth, maxHops + 1)}:${[...visitedSources].sort().join(",")}`;
    const cached = memo.get(memoKey);
    if (cached) return cached;
    const source = dataSources.get(sourceId);
    if (!source) return null;
    const record = source.records.find((item) => item.id === recordId);
    if (!record) return null;
    const page: PageValue = {
      kind: "page",
      id: record.id,
      title: recordTitle(source, record),
      databaseId: source.id,
      properties: {},
    };
    if (computing.has(recordId) && depth >= maxHops) return page;
    memo.set(memoKey, page);
    computing.add(recordId);
    const nextVisited = new Set(visitedSources);
    nextVisited.add(source.id);
    if (nextVisited.size > maxSources && depth > 0) {
      throw new FormulaError("E_DEPTH", `Limit of ${maxSources} data sources exceeded`);
    }
    const propErrors: Array<{ property: string; code: string; message: string }> = [];
    const localProps = record.properties;
    // Pre-populate raw values and read-only metadata.
    for (const property of source.properties) {
      const raw = localProps[property.name];
      if (property.type === "created_time")
        page.properties[property.name] = record.createdAt ?? options.now?.toISOString() ?? new Date().toISOString();
      else if (property.type === "last_edited_time")
        page.properties[property.name] =
          record.updatedAt ?? record.createdAt ?? options.now?.toISOString() ?? new Date().toISOString();
      else if (property.type === "created_by")
        page.properties[property.name] = record.createdBy
          ? { kind: "person", id: record.createdBy, name: record.createdBy }
          : null;
      else if (property.type === "last_edited_by")
        page.properties[property.name] =
          record.lastEditedBy || record.createdBy
            ? {
                kind: "person",
                id: record.lastEditedBy ?? record.createdBy ?? "",
                name: record.lastEditedBy ?? record.createdBy ?? "",
              }
            : null;
      else if (property.type === "unique_id")
        page.properties[property.name] = typeof raw === "number" ? raw : (record.position ?? 0);
      else if (property.type === "formula" || property.type === "rollup" || property.type === "relation")
        page.properties[property.name] = null;
      else if (property.type === "verification") page.properties[property.name] = parseVerificationValue(raw);
      else if (property.type === "files") {
        page.properties[property.name] = Array.isArray(raw)
          ? raw
              .filter((item) => item && typeof item === "object" && !Array.isArray(item))
              .map((item) => {
                const file = item as Record<string, unknown>;
                return {
                  name: typeof file.name === "string" ? file.name : "",
                  ...(typeof file.url === "string" ? { url: file.url } : {}),
                  ...(typeof file.fileId === "string" ? { fileId: file.fileId } : {}),
                };
              })
              .filter((file) => file.name.length > 0)
          : [];
      } else if (property.type === "place") {
        if (raw && typeof raw === "object" && !Array.isArray(raw)) {
          const place = raw as Record<string, unknown>;
          const lat = Number(place.lat);
          const lng = Number(place.lng);
          page.properties[property.name] =
            Number.isFinite(lat) && Number.isFinite(lng)
              ? {
                  lat,
                  lng,
                  ...(typeof place.name === "string" && place.name.trim() ? { name: place.name.trim() } : {}),
                }
              : null;
        } else {
          page.properties[property.name] = null;
        }
      } else page.properties[property.name] = normalizeUnknownValue(raw);
    }
    // Relations first (they only need record IDs).
    if (depth < maxHops + 2) {
      for (const property of source.properties) {
        if (property.type !== "relation") continue;
        const ids = Array.isArray(localProps[property.name])
          ? (localProps[property.name] as unknown[]).filter((id): id is string => typeof id === "string")
          : [];
        const targetSourceId = String(property.config?.dataSourceId ?? source.id);
        const pages: FormulaValue[] = [];
        for (const targetId of ids) {
          const targetSource = dataSources.get(targetSourceId);
          if (!targetSource) continue;
          const exists = targetSource.records.some((item) => item.id === targetId);
          if (!exists) continue;
          try {
            const targetPage = buildPage(targetSourceId, targetId, depth + 1, nextVisited);
            if (targetPage) pages.push(targetPage);
          } catch (error) {
            if (error instanceof FormulaError)
              propErrors.push({
                property: property.name,
                code: error.code,
                message: error.message,
              });
          }
        }
        page.properties[property.name] = pages;
      }
      // Rollups read already-built relation PageValues.
      for (const property of source.properties) {
        if (property.type !== "rollup") continue;
        const config = property.config as Partial<RollupConfig> | undefined;
        if (!config?.relationPropertyId || !config.function) {
          page.properties[property.name] = null;
          continue;
        }
        const relationProperty = source.properties.find(
          (item) => item.name === config.relationPropertyId || item.id === config.relationPropertyId,
        );
        const relationValue = relationProperty ? page.properties[relationProperty.name] : undefined;
        const relatedPages = Array.isArray(relationValue) ? relationValue : [];
        const targetSourceId = String(relationProperty?.config?.dataSourceId ?? source.id);
        const targetSource = dataSources.get(targetSourceId);
        const targetProperty = targetSource?.properties.find(
          (item) => item.name === config.targetPropertyId || item.id === config.targetPropertyId,
        );
        const targetName = targetProperty?.name ?? config.targetPropertyId ?? "";
        const values = relatedPages.map((item) => {
          if (typeof item === "object" && item !== null && "properties" in item) {
            const props = (item as PageValue).properties;
            return props[targetName] ?? null;
          }
          return null;
        });
        if (!ROLLUP_FUNCTIONS.includes(config.function)) {
          propErrors.push({
            property: property.name,
            code: "E_TYPE",
            message: `Invalid rollup function: ${config.function}`,
          });
          page.properties[property.name] = null;
          continue;
        }
        page.properties[property.name] = normalizeUnknownValue(computeRollup(config.function, values));
      }
    }
    // Formulas may reference other formulas, so resolve lazily with cycle detection.
    const formulaProperties = source.properties.filter((property) => property.type === "formula");
    const resolving = new Set<string>();
    const resolvedFormulas = new Set<string>();
    const resolveProperty = (property: PropertyDefinition): void => {
      if (property.type !== "formula") return;
      if (resolving.has(property.name)) {
        propErrors.push({
          property: property.name,
          code: "E_CYCLE",
          message: "Cycle between formula properties",
        });
        page.properties[property.name] = {
          error: true,
          code: "E_CYCLE",
          message: "Cycle between formulas",
        };
        return;
      }
      resolving.add(property.name);
      const referencedNames = findReferencedProperties(String(property.config?.expression ?? ""));
      for (const name of referencedNames) {
        const dependency = source.properties.find((item) => item.name === name || item.id === name);
        if (dependency && dependency.type === "formula" && !resolvedFormulas.has(dependency.name)) {
          resolveProperty(dependency);
        }
      }
      const expression = String(property.config?.expression ?? "");
      if (expression.trim() === "") {
        page.properties[property.name] = null;
        resolving.delete(property.name);
        resolvedFormulas.add(property.name);
        return;
      }
      const result = evaluateFormula(expression, {
        props: page.properties,
        pageId: record.id,
        ...(options.now ? { now: options.now } : {}),
        ...(options.timezone ? { timezone: options.timezone } : {}),
        strictProps: options.strictProps ?? false,
        maxRelationHops: maxHops,
        maxDataSources: maxSources,
        depth: depth,
        maxDepth: 15,
      });
      if (result.ok) {
        page.properties[property.name] = result.value;
      } else {
        propErrors.push({
          property: property.name,
          code: result.error.code,
          message: result.error.message,
        });
        page.properties[property.name] = {
          error: true,
          code: result.error.code,
          message: result.error.message,
        };
      }
      resolving.delete(property.name);
      resolvedFormulas.add(property.name);
    };
    for (const property of formulaProperties) resolveProperty(property);
    if (propErrors.length > 0) {
      errors.set(recordId, [...(errors.get(recordId) ?? []), ...propErrors]);
    }
    computing.delete(recordId);
    return page;
  };

  const rendered = new Map<string, Record<string, unknown>>();
  const source = dataSources.get(dataSourceId);
  if (!source) return { rendered, errors };
  for (const record of source.records) {
    try {
      const page = buildPage(dataSourceId, record.id, 0, new Set());
      rendered.set(record.id, page ? page.properties : { ...record.properties });
    } catch (error) {
      if (error instanceof FormulaError) {
        errors.set(record.id, [
          ...(errors.get(record.id) ?? []),
          { property: "*", code: error.code, message: error.message },
        ]);
      }
      rendered.set(record.id, { ...record.properties });
    }
  }
  return { rendered, errors };
}

export function findReferencedProperties(expression: string): string[] {
  const names = new Set<string>();
  const regex = /prop\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(expression)) !== null) {
    names.add(match[1]!.replace(/\\"/g, '"').replace(/\\\\/g, "\\"));
  }
  // Also accept block property references {{notion:block_property:...}} as opaque names.
  const blockRegex = /\{\{notion:block_property:([^}]+)\}\}/g;
  while ((match = blockRegex.exec(expression)) !== null) {
    names.add(match[1]!);
  }
  return [...names];
}

// ---------------------------------------------------------------------------
// Views - FUN-048..FUN-057
// ---------------------------------------------------------------------------

export const VIEW_TYPES = [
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
] as const;

export type ViewType = (typeof VIEW_TYPES)[number];

export const FORM_BUTTON_COLORS = [
  "gray",
  "blue",
  "green",
  "yellow",
  "orange",
  "red",
  "purple",
  "pink",
  "brown",
] as const;

export type FormButtonColor = (typeof FORM_BUTTON_COLORS)[number];

export interface FormFieldSetting {
  description?: string;
  required?: boolean;
  display?: "list" | "dropdown";
}

export interface ViewConfig {
  type: ViewType;
  name?: string;
  filters?: FilterNode | null;
  sorts?: SortSpec[];
  groupBy?: string | null;
  visibleProperties?: string[];
  calculations?: Record<string, CalculationType>;
  coverProperty?: string;
  dateProperty?: string;
  startDateProperty?: string;
  endDateProperty?: string;
  placeProperty?: string;
  chartType?: "bar" | "line" | "pie" | "donut" | "number";
  xAxis?: string;
  yAxis?: string;
  aggregate?: CalculationType;
  widgets?: Array<{
    id: string;
    type: ViewType;
    title: string;
    property?: string;
    aggregate?: CalculationType;
  }>;
  form?: {
    fields?: string[];
    submitLabel?: string;
    successMessage?: string;
    confirmationTitle?: string;
    description?: string;
    buttonColor?: FormButtonColor;
    fieldSettings?: Record<string, FormFieldSetting>;
    public?: boolean;
    logic?: FormLogicRule[];
  };
  boardGroupProperty?: string;
  cardSize?: "small" | "medium" | "large";
  subitemFilterScope?: "parents_and_subitems" | "parents_only" | "subitems_only";
  subitemDisplayMode?: "nested" | "flattened";
  [key: string]: unknown;
}

export function defaultViewConfig(type: ViewType, properties: readonly PropertyDefinition[]): ViewConfig {
  const titleProperty = properties.find((property) => property.type === "title")?.name;
  const selectProperty = properties.find((property) => property.type === "select" || property.type === "status")?.name;
  const dateProperty = properties.find((property) => property.type === "date")?.name;
  const placeProperty = properties.find((property) => property.type === "place")?.name;
  const numberProperty = properties.find((property) => property.type === "number")?.name;
  const base: ViewConfig = {
    type,
    name: type.charAt(0).toUpperCase() + type.slice(1),
    filters: null,
    sorts: [],
    groupBy: null,
    visibleProperties: properties.map((property) => property.name),
    calculations: {},
  };
  if (type === "board" && selectProperty) base.boardGroupProperty = selectProperty;
  if (type === "calendar" && dateProperty) base.dateProperty = dateProperty;
  if (type === "timeline" && dateProperty) base.startDateProperty = dateProperty;
  if (type === "map" && placeProperty) base.placeProperty = placeProperty;
  if (type === "chart") {
    base.chartType = "bar";
    const xAxis = selectProperty ?? titleProperty ?? properties[0]?.name;
    if (xAxis) base.xAxis = xAxis;
    if (numberProperty) base.yAxis = numberProperty;
  }
  if (type === "dashboard") base.widgets = [];
  if (type === "form") {
    const writableTypes = new Set([
      "title",
      "rich_text",
      "number",
      "select",
      "status",
      "multi_select",
      "date",
      "people",
      "files",
      "checkbox",
      "url",
      "email",
      "phone",
      "relation",
    ]);
    const fields = properties.filter((property) => writableTypes.has(property.type)).map((property) => property.name);
    base.form = {
      fields: fields.length > 0 ? fields : properties.map((property) => property.name),
      submitLabel: "Submit",
      successMessage: "Response recorded.",
    };
  }
  return base;
}

/** Validates a view config against its type's requirements (VFY-TC-023). */
export function validateViewConfig(config: Partial<ViewConfig>, properties: readonly PropertyDefinition[]): string[] {
  const errors: string[] = [];
  if (!config.type || !VIEW_TYPES.includes(config.type)) {
    errors.push(`Invalid view type: ${String(config.type)}`);
    return errors;
  }
  if (
    config.subitemFilterScope !== undefined &&
    !["parents_and_subitems", "parents_only", "subitems_only"].includes(config.subitemFilterScope)
  ) {
    errors.push("Invalid subitemFilterScope");
  }
  if (config.subitemDisplayMode !== undefined && !["nested", "flattened"].includes(config.subitemDisplayMode)) {
    errors.push("Invalid subitemDisplayMode");
  }
  const propertyByName = new Map(properties.map((property) => [property.name, property]));
  const validateProperty = (name: string | null | undefined, allowedTypes: PropertyType[], label: string): void => {
    if (!name) return;
    const property = propertyByName.get(name);
    if (!property) {
      errors.push(`${label} references a nonexistent property: ${name}`);
      return;
    }
    if (!allowedTypes.includes(property.type)) {
      errors.push(`${label} requires a property of type ${allowedTypes.join("/")}, received ${property.type}`);
    }
  };
  switch (config.type) {
    case "board":
      validateProperty(
        config.boardGroupProperty ?? config.groupBy ?? undefined,
        ["select", "status"],
        "Board grouping",
      );
      break;
    case "calendar":
      validateProperty(config.dateProperty, ["date", "created_time", "last_edited_time"], "Date property");
      break;
    case "timeline":
      validateProperty(
        config.startDateProperty ?? config.dateProperty,
        ["date", "created_time", "last_edited_time"],
        "Start date",
      );
      validateProperty(config.endDateProperty, ["date"], "End date");
      break;
    case "map":
      validateProperty(config.placeProperty, ["place"], "Location property");
      break;
    case "chart":
      if (config.chartType && !["bar", "line", "pie", "donut", "number"].includes(config.chartType)) {
        errors.push("Invalid chartType");
      }
      if (config.xAxis && !propertyByName.has(config.xAxis))
        errors.push(`xAxis references a nonexistent property: ${config.xAxis}`);
      if (config.yAxis && !propertyByName.has(config.yAxis))
        errors.push(`yAxis references a nonexistent property: ${config.yAxis}`);
      break;
    case "dashboard":
      if (config.widgets !== undefined && !Array.isArray(config.widgets)) {
        errors.push("Dashboard widgets must be a list");
      }
      break;
    case "form": {
      if (config.form?.fields !== undefined) {
        if (!Array.isArray(config.form.fields) || config.form.fields.length === 0) {
          errors.push("Form requires at least one field");
        } else {
          for (const field of config.form.fields) {
            if (!propertyByName.has(field)) errors.push(`Nonexistent form field: ${field}`);
          }
        }
      }
      const displayedFields = new Set(
        Array.isArray(config.form?.fields) ? config.form.fields : [...propertyByName.keys()],
      );
      if (config.form?.description !== undefined) {
        if (typeof config.form.description !== "string" || config.form.description.length > 1000) {
          errors.push("Form description must be 1000 characters or fewer");
        }
      }
      if (config.form?.submitLabel !== undefined) {
        if (typeof config.form.submitLabel !== "string" || config.form.submitLabel.length > 100) {
          errors.push("Form button text must be 100 characters or fewer");
        }
      }
      if (config.form?.successMessage !== undefined) {
        if (typeof config.form.successMessage !== "string" || config.form.successMessage.length > 2000) {
          errors.push("Form confirmation message must be 2000 characters or fewer");
        }
      }
      if (config.form?.confirmationTitle !== undefined) {
        if (typeof config.form.confirmationTitle !== "string" || config.form.confirmationTitle.length > 120) {
          errors.push("Form confirmation title must be 120 characters or fewer");
        }
      }
      if (
        config.form?.buttonColor !== undefined &&
        !(FORM_BUTTON_COLORS as readonly string[]).includes(String(config.form.buttonColor))
      ) {
        errors.push("Invalid form button color");
      }
      if (config.form?.fieldSettings !== undefined) {
        if (
          !config.form.fieldSettings ||
          typeof config.form.fieldSettings !== "object" ||
          Array.isArray(config.form.fieldSettings)
        ) {
          errors.push("Form field settings must be an object");
        } else {
          for (const [name, rawSetting] of Object.entries(config.form.fieldSettings)) {
            const property = propertyByName.get(name);
            if (!property) {
              errors.push(`Form field settings reference a nonexistent field: ${name}`);
              continue;
            }
            if (!displayedFields.has(name)) {
              errors.push(`Form field settings reference a field not displayed on the form: ${name}`);
            }
            if (!rawSetting || typeof rawSetting !== "object" || Array.isArray(rawSetting)) {
              errors.push(`Invalid form field settings for ${name}`);
              continue;
            }
            const setting = rawSetting as Record<string, unknown>;
            if (setting.description !== undefined) {
              if (typeof setting.description !== "string" || setting.description.length > 500) {
                errors.push(`Form question description for ${name} must be 500 characters or fewer`);
              }
            }
            if (setting.required !== undefined && typeof setting.required !== "boolean") {
              errors.push(`Form required setting for ${name} must be true or false`);
            }
            if (setting.display !== undefined) {
              if (setting.display !== "list" && setting.display !== "dropdown") {
                errors.push(`Form options display for ${name} must be list or dropdown`);
              } else if (!["select", "status", "multi_select"].includes(property.type)) {
                errors.push(
                  `Form options display is only available for select, status or multi-select fields: ${name}`,
                );
              }
            }
          }
        }
      }
      const logicError = validateFormLogicRules(
        config.form?.logic,
        [...propertyByName.entries()].map(([name, property]) => ({ name, type: property.type })),
        displayedFields,
      );
      if (logicError) errors.push(logicError);
      break;
    }
    case "table":
    case "gallery":
    case "list":
    case "feed":
      break;
    default:
      break;
  }
  if (config.filters) {
    const filterError = validateFilterAst(config.filters, properties);
    if (filterError) errors.push(filterError);
  }
  if (config.sorts) {
    for (const sort of config.sorts) {
      if (!propertyByName.has(sort.property)) errors.push(`Sort references a nonexistent property: ${sort.property}`);
      if (sort.direction !== "ascending" && sort.direction !== "descending") errors.push("Invalid sort direction");
    }
  }
  if (config.groupBy && !propertyByName.has(config.groupBy))
    errors.push(`groupBy references a nonexistent property: ${config.groupBy}`);
  return errors;
}

export function validateFilterAst(
  filter: unknown,
  properties: readonly PropertyDefinition[],
  depth = 0,
): string | null {
  if (depth > 10) return "Filter exceeds maximum depth";
  if (typeof filter !== "object" || filter === null) return "Invalid filter";
  const node = filter as Record<string, unknown>;
  const names = new Set(properties.flatMap((property) => [property.name, property.id]));
  if ("and" in node) {
    if (!Array.isArray(node.and)) return "and must be a list";
    for (const child of node.and) {
      const error = validateFilterAst(child, properties, depth + 1);
      if (error) return error;
    }
    return null;
  }
  if ("or" in node) {
    if (!Array.isArray(node.or)) return "or must be a list";
    for (const child of node.or) {
      const error = validateFilterAst(child, properties, depth + 1);
      if (error) return error;
    }
    return null;
  }
  if ("not" in node) return validateFilterAst(node.not, properties, depth + 1);
  if (typeof node.property !== "string") return "Filter requires property";
  if (!names.has(node.property)) return `Filter references a nonexistent property: ${node.property}`;
  // Ensure no prototype-polluting keys.
  for (const key of Object.keys(node)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) return "Filter contains a forbidden key";
  }
  return null;
}
