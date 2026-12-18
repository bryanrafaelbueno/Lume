/** Shared value/error types for the Lume Formula Engine (FUN-058..FUN-064). */

export type FormulaErrorCode =
  | "E_SYNTAX"
  | "E_UNKNOWN_FUNCTION"
  | "E_UNKNOWN_PROPERTY"
  | "E_DEPTH"
  | "E_TYPE"
  | "E_EMPTY"
  | "E_PERMISSION"
  | "E_LIST_ARITY"
  | "E_MATH"
  | "E_RANGE"
  | "E_LAMBDA_SCOPE"
  | "E_ARITY"
  | "E_REGEX"
  | "E_LIMIT"
  | "E_CYCLE";

export interface PageValue {
  kind: "page";
  id: string;
  properties: Record<string, unknown>;
  title?: string;
  databaseId?: string;
}

export interface PersonValue {
  kind: "person";
  id: string;
  name?: string;
  email?: string;
}

export interface DateRangeValue {
  kind: "date_range";
  start: Date;
  end: Date;
}

export type FormulaValue =
  number | string | boolean | null | Date | PageValue | PersonValue | DateRangeValue | FormulaValue[];

export interface FormulaErrorInfo {
  code: FormulaErrorCode;
  message: string;
  position?: number;
}

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;
  readonly position?: number;

  constructor(code: FormulaErrorCode, message: string, position?: number) {
    super(message);
    this.name = "FormulaError";
    this.code = code;
    this.position = position;
  }

  toInfo(): FormulaErrorInfo {
    return this.position === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, position: this.position };
  }
}

export interface EvaluationContext {
  props: Record<string, unknown>;
  pageId?: string;
  now?: Date;
  timezone?: string;
  strictProps?: boolean;
  engineVersion?: "v1" | "v2";
  variables?: Record<string, FormulaValue>;
  current?: FormulaValue;
  index?: number;
  depth?: number;
  maxDepth?: number;
  relationHops?: number;
  maxRelationHops?: number;
  dataSourcesTouched?: number;
  maxDataSources?: number;
  lambdaDepth?: number;
}

export type EvaluateResult = { ok: true; value: FormulaValue } | { ok: false; error: FormulaErrorInfo };

export const MAX_FORMULA_LENGTH = 10_000;
export const DEFAULT_MAX_DEPTH = 15;
export const DEFAULT_MAX_RELATION_HOPS = 2;
export const DEFAULT_MAX_DATA_SOURCES = 10;

export function isPageValue(value: FormulaValue): value is PageValue {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    value.kind === "page"
  );
}

export function isPersonValue(value: FormulaValue): value is PersonValue {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    value.kind === "person"
  );
}

export function isDateRangeValue(value: FormulaValue): value is DateRangeValue {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date) &&
    value.kind === "date_range"
  );
}

export function normalizeUnknownValue(raw: unknown): FormulaValue {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string" || typeof raw === "boolean") return raw;
  if (raw instanceof Date) return raw;
  if (Array.isArray(raw)) return raw.map((item) => normalizeUnknownValue(item));
  if (typeof raw === "object") {
    const object = raw as Record<string, unknown>;
    if (object.kind === "page" || object.kind === "person" || object.kind === "date_range") {
      return raw as FormulaValue;
    }
    if (typeof object.id === "string" && typeof object.properties === "object" && object.properties !== null) {
      return {
        kind: "page",
        id: object.id,
        properties: object.properties as Record<string, unknown>,
        ...(typeof object.title === "string" ? { title: object.title } : {}),
        ...(typeof object.databaseId === "string" ? { databaseId: object.databaseId } : {}),
      };
    }
    if (typeof object.id === "string" && ("email" in object || "name" in object)) {
      return {
        kind: "person",
        id: object.id,
        ...(typeof object.name === "string" ? { name: object.name } : {}),
        ...(typeof object.email === "string" ? { email: object.email } : {}),
      };
    }
    if (object.start instanceof Date && object.end instanceof Date) {
      return { kind: "date_range", start: object.start, end: object.end };
    }
  }
  return null;
}
