import {
  type DateRangeValue,
  type EvaluationContext,
  FormulaError,
  type FormulaValue,
  isDateRangeValue,
  isPageValue,
  isPersonValue,
  type PageValue,
} from "./types";

export interface FunctionRuntime {
  context: EvaluationContext;
  timezone: string;
  now: Date;
  dataSources: Set<string>;
}

export type BuiltinFunction = (args: FormulaValue[], runtime: FunctionRuntime) => FormulaValue;

/** Official catalogue as listed in 02-functional/05-formula-engine.md §7.1-7.5. */
export const OFFICIAL_FUNCTION_NAMES = [
  "if",
  "ifs",
  "and",
  "or",
  "equal",
  "unequal",
  "let",
  "lets",
  "empty",
  "length",
  "substring",
  "contains",
  "test",
  "match",
  "replace",
  "replaceAll",
  "lower",
  "upper",
  "repeat",
  "link",
  "style",
  "unstyle",
  "format",
  "trim",
  "add",
  "subtract",
  "multiply",
  "divide",
  "mod",
  "pow",
  "min",
  "max",
  "sum",
  "median",
  "mean",
  "abs",
  "round",
  "ceil",
  "floor",
  "sqrt",
  "cbrt",
  "exp",
  "ln",
  "log10",
  "log2",
  "sign",
  "pi",
  "e",
  "toNumber",
  "formatNumber",
  "now",
  "today",
  "minute",
  "hour",
  "day",
  "date",
  "week",
  "month",
  "year",
  "dateAdd",
  "dateSubtract",
  "dateBetween",
  "dateRange",
  "dateStart",
  "dateEnd",
  "timestamp",
  "fromTimestamp",
  "formatDate",
  "parseDate",
  "name",
  "email",
  "id",
  "at",
  "first",
  "last",
  "slice",
  "concat",
  "sort",
  "reverse",
  "join",
  "split",
  "unique",
  "includes",
  "find",
  "findIndex",
  "filter",
  "some",
  "every",
  "map",
  "flat",
] as const;

/** Proposed extensions (§8), gated by engineVersion or exposed as extension flag. */
export const PROPOSED_FUNCTION_NAMES = [
  "isError",
  "toText",
  "toBoolean",
  "startsWith",
  "endsWith",
  "indexOf",
  "padStart",
  "dateFormat",
  "inTimeZone",
  "regexTest",
  "average",
  "count",
] as const;

export const ALL_FUNCTION_NAMES: readonly string[] = [...OFFICIAL_FUNCTION_NAMES, ...PROPOSED_FUNCTION_NAMES];

const DATE_UNITS = new Set([
  "years",
  "year",
  "quarters",
  "quarter",
  "months",
  "month",
  "weeks",
  "week",
  "days",
  "day",
  "hours",
  "hour",
  "minutes",
  "minute",
  "seconds",
  "second",
]);

export function isBuiltinFunction(name: string): boolean {
  return name in BUILTIN_FUNCTIONS || LAZY_FUNCTIONS.has(name);
}

export const LAZY_FUNCTIONS = new Set([
  "if",
  "ifs",
  "and",
  "or",
  "let",
  "lets",
  "filter",
  "some",
  "every",
  "find",
  "findIndex",
  "map",
]);

export function expectNumber(value: FormulaValue, label = "valor"): number {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} está vazio`);
  if (typeof value !== "number" || Number.isNaN(value)) throw new FormulaError("E_TYPE", `${label} deve ser número`);
  return value;
}

export function expectString(value: FormulaValue, label = "valor"): string {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} está vazio`);
  if (typeof value !== "string") throw new FormulaError("E_TYPE", `${label} deve ser texto`);
  return value;
}

export function expectBoolean(value: FormulaValue, label = "condição"): boolean {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} está vazia`);
  if (typeof value !== "boolean") throw new FormulaError("E_TYPE", `${label} deve ser booleana`);
  return value;
}

export function expectDate(value: FormulaValue, label = "data"): Date {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} está vazia`);
  if (value instanceof Date) return value;
  if (isDateRangeValue(value)) return value.start;
  throw new FormulaError("E_TYPE", `${label} deve ser data`);
}

export function expectList(value: FormulaValue, label = "lista"): FormulaValue[] {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} está vazia`);
  if (!Array.isArray(value)) throw new FormulaError("E_TYPE", `${label} deve ser lista`);
  return value;
}

export function isFormulaValueEqual(a: FormulaValue, b: FormulaValue): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isFormulaValueEqual(item, b[index] ?? null));
  }
  if (isDateRangeValue(a) && isDateRangeValue(b)) {
    return a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();
  }
  return false;
}

export function isEmptyValue(value: FormulaValue): boolean {
  if (value === null) return true;
  if (value === 0 || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

const numberFormatCache = new Map<string, Intl.NumberFormat>();

function numberFormatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}:${JSON.stringify(options)}`;
  let formatter = numberFormatCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options);
    numberFormatCache.set(key, formatter);
  }
  return formatter;
}

function monthName(date: Date, timezone: string, style: "long" | "short"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: style }).format(date);
}

function weekdayName(date: Date, timezone: string, style: "long" | "short"): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: style }).format(date);
}

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function zonedParts(date: Date, timezone: string): ZonedDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour === "24" ? "0" : parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function timezoneOffsetMs(date: Date, timezone: string): number {
  const parts = zonedParts(date, timezone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function zonedTimeToUtc(
  parts: Pick<ZonedDateParts, "year" | "month" | "day"> & Partial<Pick<ZonedDateParts, "hour" | "minute" | "second">>,
  timezone: string,
): Date {
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0);
  const firstOffset = timezoneOffsetMs(new Date(guess), timezone);
  const adjusted = guess - firstOffset;
  const secondOffset = timezoneOffsetMs(new Date(adjusted), timezone);
  return new Date(guess - secondOffset);
}

export function parseDateString(raw: string, timezone: string): Date {
  const text = raw.trim();
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (!match) {
    const parsed = Date.parse(text);
    if (Number.isNaN(parsed)) throw new FormulaError("E_TYPE", `Data inválida: "${raw}"`);
    return new Date(parsed);
  }
  const [, year, month, day, hour, minute, second, millis, zone] = match;
  if (zone) {
    const iso = `${year}-${month}-${day}T${hour ?? "00"}:${minute ?? "00"}:${second ?? "00"}.${(millis ?? "0").padEnd(3, "0")}${
      zone === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`
    }`;
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed)) throw new FormulaError("E_TYPE", `Data inválida: "${raw}"`);
    return new Date(parsed);
  }
  return zonedTimeToUtc(
    {
      year: Number(year),
      month: Number(month),
      day: Number(day),
      hour: Number(hour ?? 0),
      minute: Number(minute ?? 0),
      second: Number(second ?? 0),
    },
    timezone,
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addCalendarMonths(date: Date, monthsToAdd: number, timezone: string): Date {
  const parts = zonedParts(date, timezone);
  const totalMonths = parts.year * 12 + (parts.month - 1) + monthsToAdd;
  const year = Math.floor(totalMonths / 12);
  const month = (((totalMonths % 12) + 12) % 12) + 1;
  const day = Math.min(parts.day, daysInMonth(year, month));
  return zonedTimeToUtc({ year, month, day, hour: parts.hour, minute: parts.minute, second: parts.second }, timezone);
}

function addCalendarDays(date: Date, daysToAdd: number, timezone: string): Date {
  const parts = zonedParts(date, timezone);
  const base = Date.UTC(parts.year, parts.month - 1, parts.day + daysToAdd);
  const shifted = new Date(base);
  return zonedTimeToUtc(
    {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: parts.hour,
      minute: parts.minute,
      second: parts.second,
    },
    timezone,
  );
}

function normalizeUnit(unit: string): string {
  const lower = unit.toLowerCase();
  if (!DATE_UNITS.has(lower)) throw new FormulaError("E_TYPE", `Unidade de data inválida: "${unit}"`);
  if (lower.endsWith("s")) return lower;
  return `${lower}s`;
}

export function addDate(date: Date, amount: number, unitRaw: string, timezone: string): Date {
  const unit = normalizeUnit(unitRaw);
  switch (unit) {
    case "years":
      return addCalendarMonths(date, amount * 12, timezone);
    case "quarters":
      return addCalendarMonths(date, amount * 3, timezone);
    case "months":
      return addCalendarMonths(date, amount, timezone);
    case "weeks":
      return addCalendarDays(date, amount * 7, timezone);
    case "days":
      return addCalendarDays(date, amount, timezone);
    case "hours":
      return new Date(date.getTime() + amount * 3_600_000);
    case "minutes":
      return new Date(date.getTime() + amount * 60_000);
    case "seconds":
      return new Date(date.getTime() + amount * 1_000);
    default:
      throw new FormulaError("E_TYPE", `Unidade de data inválida: "${unitRaw}"`);
  }
}

function startOfDay(date: Date, timezone: string): Date {
  const parts = zonedParts(date, timezone);
  return zonedTimeToUtc({ year: parts.year, month: parts.month, day: parts.day }, timezone);
}

function isoWeek(date: Date, timezone: string): number {
  const parts = zonedParts(date, timezone);
  const utc = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayNumber = utc.getUTCDay() === 0 ? 7 : utc.getUTCDay();
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

function wholeMonthsBetween(start: Date, end: Date, timezone: string): number {
  const a = zonedParts(start, timezone);
  const b = zonedParts(end, timezone);
  let months = (b.year - a.year) * 12 + (b.month - a.month);
  const endBefore =
    b.day < a.day ||
    (b.day === a.day &&
      (b.hour < a.hour ||
        (b.hour === a.hour && (b.minute < a.minute || (b.minute === a.minute && b.second < a.second)))));
  if (months > 0 && endBefore) months -= 1;
  if (months < 0 && !endBefore) months += 1;
  return months;
}

export function dateBetween(start: Date, end: Date, unitRaw: string, timezone: string): number {
  const unit = normalizeUnit(unitRaw);
  const diff = end.getTime() - start.getTime();
  switch (unit) {
    case "years":
      return Math.trunc(wholeMonthsBetween(start, end, timezone) / 12);
    case "quarters":
      return Math.trunc(wholeMonthsBetween(start, end, timezone) / 3);
    case "months":
      return wholeMonthsBetween(start, end, timezone);
    case "weeks":
      return Math.trunc(diff / (7 * 86_400_000));
    case "days":
      return Math.trunc(diff / 86_400_000);
    case "hours":
      return Math.trunc(diff / 3_600_000);
    case "minutes":
      return Math.trunc(diff / 60_000);
    case "seconds":
      return Math.trunc(diff / 1_000);
    default:
      throw new FormulaError("E_TYPE", `Unidade de data inválida: "${unitRaw}"`);
  }
}

function pad(value: number, size = 2): string {
  return String(value).padStart(size, "0");
}

export function formatDateValue(date: Date, pattern: string, timezone: string): string {
  const p = zonedParts(date, timezone);
  const tokens: Array<[string, string]> = [
    ["YYYY", pad(p.year, 4)],
    ["YY", pad(p.year % 100, 2)],
    ["MMMM", monthName(date, timezone, "long")],
    ["MMM", monthName(date, timezone, "short")],
    ["MM", pad(p.month)],
    ["M", String(p.month)],
    ["DD", pad(p.day)],
    ["D", String(p.day)],
    ["dddd", weekdayName(date, timezone, "long")],
    ["ddd", weekdayName(date, timezone, "short")],
    ["HH", pad(p.hour)],
    ["H", String(p.hour)],
    ["hh", pad(p.hour % 12 === 0 ? 12 : p.hour % 12)],
    ["h", String(p.hour % 12 === 0 ? 12 : p.hour % 12)],
    ["mm", pad(p.minute)],
    ["m", String(p.minute)],
    ["ss", pad(p.second)],
    ["s", String(p.second)],
    ["A", p.hour < 12 ? "AM" : "PM"],
    ["a", p.hour < 12 ? "am" : "pm"],
  ];
  let output = "";
  let index = 0;
  while (index < pattern.length) {
    let matched = false;
    for (const [token, replacement] of tokens) {
      if (pattern.startsWith(token, index)) {
        output += replacement;
        index += token.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      const char = pattern[index]!;
      if (char === "'" && pattern[index + 1] === "'") {
        output += "'";
        index += 2;
      } else {
        output += char;
        index += 1;
      }
    }
  }
  return output;
}

export function formatValue(value: FormulaValue, timezone: string): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return formatDateValue(value, "MMMM D, YYYY HH:mm", timezone);
  if (Array.isArray(value)) return value.map((item) => formatValue(item, timezone)).join(", ");
  if (isDateRangeValue(value))
    return `${formatDateValue(value.start, "MMMM D, YYYY", timezone)} → ${formatDateValue(value.end, "MMMM D, YYYY", timezone)}`;
  if (isPageValue(value)) return value.title ?? getPagePropertyText(value, "Name") ?? value.id;
  if (isPersonValue(value)) return value.name ?? value.email ?? value.id;
  return "";
}

function getPagePropertyText(page: PageValue, name: string): string | undefined {
  const value = page.properties[name];
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function getPageTitle(page: PageValue): string {
  if (page.title) return page.title;
  for (const key of ["Name", "Title", "Título", "title", "name"]) {
    const value = page.properties[key];
    if (typeof value === "string") return value;
  }
  return page.id;
}

function toNumberValue(value: FormulaValue, timezone: string): number {
  if (value === null) throw new FormulaError("E_EMPTY", "Valor vazio não pode ser convertido em número");
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") throw new FormulaError("E_TYPE", "Texto vazio não pode ser convertido em número");
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) throw new FormulaError("E_TYPE", `Não foi possível converter "${value}" em número`);
    return parsed;
  }
  if (Array.isArray(value)) throw new FormulaError("E_TYPE", "Lista não pode ser convertida em número");
  void timezone;
  throw new FormulaError("E_TYPE", "Valor não pode ser convertido em número");
}

function flattenNumbers(args: FormulaValue[]): number[] {
  const numbers: number[] = [];
  const visit = (value: FormulaValue): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null) return;
    numbers.push(expectNumber(value));
  };
  for (const arg of args) visit(arg);
  return numbers;
}

function roundHalfAwayFromZero(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  const rounded = roundHalfAwayFromZero(Number(scaled.toPrecision(15)));
  return rounded / factor;
}

function compareValues(a: FormulaValue, b: FormulaValue): number {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  throw new FormulaError("E_TYPE", "Valores de tipos incompatíveis não podem ser comparados");
}

function regexTestValue(text: string, pattern: string, flags = ""): boolean {
  try {
    return new RegExp(pattern, flags).test(text);
  } catch {
    throw new FormulaError("E_REGEX", `Expressão regular inválida: ${pattern}`);
  }
}

export const BUILTIN_FUNCTIONS: Record<string, BuiltinFunction> = {
  // ---------- Logic / equality ----------
  equal: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "equal espera 2 argumentos");
    return isFormulaValueEqual(args[0] ?? null, args[1] ?? null);
  },
  unequal: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "unequal espera 2 argumentos");
    return !isFormulaValueEqual(args[0] ?? null, args[1] ?? null);
  },
  empty: (args) => {
    if (args.length === 0) return null;
    if (args.length !== 1) throw new FormulaError("E_ARITY", "empty espera 0 ou 1 argumento");
    return isEmptyValue(args[0] ?? null);
  },

  // ---------- Text ----------
  length: (args) => {
    const input = args[0] ?? null;
    if (typeof input === "string") return input.length;
    if (Array.isArray(input)) return input.length;
    if (input === null) return 0;
    throw new FormulaError("E_TYPE", "length espera texto ou lista");
  },
  substring: (args) => {
    const text = expectString(args[0] ?? null, "texto");
    const start = Math.trunc(expectNumber(args[1] ?? null, "início"));
    const end = args[2] === undefined ? text.length : Math.trunc(expectNumber(args[2], "fim"));
    if (start < 0 || end < 0) throw new FormulaError("E_RANGE", "Índice negativo não suportado em substring");
    return text.slice(start, end);
  },
  contains: (args) => {
    const haystack = args[0] ?? null;
    const needle = args[1] ?? null;
    if (Array.isArray(haystack)) return haystack.some((item) => isFormulaValueEqual(item, needle));
    return expectString(haystack, "texto").includes(expectString(needle, "busca"));
  },
  test: (args) => regexTestValue(expectString(args[0] ?? null, "texto"), expectString(args[1] ?? null, "regex")),
  regexTest: (args) =>
    regexTestValue(
      expectString(args[0] ?? null, "texto"),
      expectString(args[1] ?? null, "regex"),
      args[2] === undefined || args[2] === null ? "" : expectString(args[2], "flags"),
    ),
  match: (args) => {
    const text = expectString(args[0] ?? null, "texto");
    const pattern = expectString(args[1] ?? null, "regex");
    try {
      const regex = new RegExp(pattern, "g");
      return [...text.matchAll(regex)].map((item) => item[0]);
    } catch {
      throw new FormulaError("E_REGEX", `Expressão regular inválida: ${pattern}`);
    }
  },
  replace: (args) => {
    const text = expectString(args[0] ?? null, "texto");
    const pattern = expectString(args[1] ?? null, "regex");
    const replacement = expectString(args[2] ?? null, "substituto");
    try {
      return text.replace(new RegExp(pattern), replacement);
    } catch {
      throw new FormulaError("E_REGEX", `Expressão regular inválida: ${pattern}`);
    }
  },
  replaceAll: (args) => {
    const text = expectString(args[0] ?? null, "texto");
    const pattern = expectString(args[1] ?? null, "regex");
    const replacement = expectString(args[2] ?? null, "substituto");
    try {
      const regex = new RegExp(pattern, "g");
      return text.replace(regex, replacement);
    } catch {
      throw new FormulaError("E_REGEX", `Expressão regular inválida: ${pattern}`);
    }
  },
  lower: (args) => expectString(args[0] ?? null).toLowerCase(),
  upper: (args) => expectString(args[0] ?? null).toUpperCase(),
  repeat: (args) => {
    const text = expectString(args[0] ?? null);
    const count = Math.trunc(expectNumber(args[1] ?? null, "n"));
    if (count < 0) throw new FormulaError("E_RANGE", "Número de repetições inválido");
    return text.repeat(count);
  },
  link: (args) => {
    const label = expectString(args[0] ?? null, "rótulo");
    const url = expectString(args[1] ?? null, "url");
    try {
      new URL(url);
    } catch {
      // Data validation belongs to the caller; formulas preserve the label even for relative URLs.
    }
    return label;
  },
  style: (args) => expectString(args[0] ?? null, "texto"),
  unstyle: (args) => expectString(args[0] ?? null, "texto"),
  format: (args, runtime) => formatValue(args[0] ?? null, runtime.timezone),
  trim: (args) => expectString(args[0] ?? null).trim(),
  toText: (args, runtime) => formatValue(args[0] ?? null, runtime.timezone),
  toBoolean: (args) => {
    const value = args[0] ?? null;
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") {
      const lower = value.trim().toLowerCase();
      if (["true", "1", "yes", "sim"].includes(lower)) return true;
      if (["false", "0", "no", "não", "nao", ""].includes(lower)) return false;
    }
    if (value === null) return false;
    throw new FormulaError("E_TYPE", "Valor não pode ser convertido em booleano");
  },
  startsWith: (args) => expectString(args[0] ?? null).startsWith(expectString(args[1] ?? null, "prefixo")),
  endsWith: (args) => expectString(args[0] ?? null).endsWith(expectString(args[1] ?? null, "sufixo")),
  indexOf: (args) => {
    const haystack = args[0] ?? null;
    const needle = args[1] ?? null;
    if (Array.isArray(haystack)) {
      return haystack.findIndex((item) => isFormulaValueEqual(item, needle));
    }
    return expectString(haystack).indexOf(expectString(needle));
  },
  padStart: (args) => {
    const text = expectString(args[0] ?? null);
    const size = Math.trunc(expectNumber(args[1] ?? null, "tamanho"));
    const fill = args[2] === undefined || args[2] === null ? " " : expectString(args[2], "preenchimento");
    return text.padStart(size, fill);
  },

  // ---------- Numbers ----------
  add: (args) => flattenNumbers(args).reduce((total, value) => total + value, 0),
  subtract: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "subtract espera 2 argumentos");
    return expectNumber(args[0] ?? null) - expectNumber(args[1] ?? null);
  },
  multiply: (args) => flattenNumbers(args).reduce((total, value) => total * value, 1),
  divide: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "divide espera 2 argumentos");
    const divisor = expectNumber(args[1] ?? null, "divisor");
    if (divisor === 0) throw new FormulaError("E_MATH", "Divisão por zero");
    const result = expectNumber(args[0] ?? null) / divisor;
    if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Resultado matemático inválido");
    return result;
  },
  mod: (args) => {
    const divisor = expectNumber(args[1] ?? null, "divisor");
    if (divisor === 0) throw new FormulaError("E_MATH", "Módulo por zero");
    return expectNumber(args[0] ?? null) % divisor;
  },
  pow: (args) => {
    const result = expectNumber(args[0] ?? null) ** expectNumber(args[1] ?? null);
    if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Potência resultou em valor inválido");
    return result;
  },
  min: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "min sem valores");
    return Math.min(...values);
  },
  max: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "max sem valores");
    return Math.max(...values);
  },
  sum: (args) => flattenNumbers(args).reduce((total, value) => total + value, 0),
  median: (args) => {
    const values = flattenNumbers(args).sort((a, b) => a - b);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "median sem valores");
    const middle = Math.floor(values.length / 2);
    if (values.length % 2 === 1) return values[middle]!;
    return (values[middle - 1]! + values[middle]!) / 2;
  },
  mean: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "mean sem valores");
    return values.reduce((total, value) => total + value, 0) / values.length;
  },
  average: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "average sem valores");
    return values.reduce((total, value) => total + value, 0) / values.length;
  },
  abs: (args) => Math.abs(expectNumber(args[0] ?? null)),
  round: (args) => {
    const value = expectNumber(args[0] ?? null);
    const decimals = args[1] === undefined || args[1] === null ? 0 : Math.trunc(expectNumber(args[1], "casas"));
    return roundTo(value, decimals);
  },
  ceil: (args) => Math.ceil(expectNumber(args[0] ?? null)),
  floor: (args) => Math.floor(expectNumber(args[0] ?? null)),
  sqrt: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value < 0) throw new FormulaError("E_MATH", "Raiz quadrada de número negativo");
    return Math.sqrt(value);
  },
  cbrt: (args) => Math.cbrt(expectNumber(args[0] ?? null)),
  exp: (args) => {
    const result = Math.exp(expectNumber(args[0] ?? null));
    if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Resultado matemático inválido");
    return result;
  },
  ln: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value <= 0) throw new FormulaError("E_MATH", "Logaritmo de valor não positivo");
    return Math.log(value);
  },
  log10: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value <= 0) throw new FormulaError("E_MATH", "Logaritmo de valor não positivo");
    return Math.log10(value);
  },
  log2: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value <= 0) throw new FormulaError("E_MATH", "Logaritmo de valor não positivo");
    return Math.log2(value);
  },
  sign: (args) => Math.sign(expectNumber(args[0] ?? null)),
  pi: (args) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "pi não espera argumentos");
    return Math.PI;
  },
  e: (args) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "e não espera argumentos");
    return Math.E;
  },
  toNumber: (args, runtime) => toNumberValue(args[0] ?? null, runtime.timezone),
  formatNumber: (args) => {
    const value = expectNumber(args[0] ?? null);
    const format =
      args[1] === undefined || args[1] === null ? "number" : expectString(args[1], "formato").toLowerCase();
    const decimals = args[2] === undefined || args[2] === null ? undefined : Math.trunc(expectNumber(args[2], "casas"));
    if (format === "percent" || format === "percentage") {
      return numberFormatter("en-US", {
        style: "percent",
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value);
    }
    const currency =
      /^[a-z]{3}$/.test(format) && format !== "usd" ? format.toUpperCase() : format === "usd" ? "USD" : "";
    if (currency) {
      return numberFormatter("en-US", {
        style: "currency",
        currency,
        minimumFractionDigits: decimals ?? 2,
        maximumFractionDigits: decimals ?? 2,
      }).format(value);
    }
    return numberFormatter("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  },
  count: (args) => {
    const input = args[0] ?? null;
    if (!Array.isArray(input)) throw new FormulaError("E_TYPE", "count espera uma lista");
    return input.length;
  },
  isError: () => false,

  // ---------- Dates ----------
  now: (args, runtime) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "now não espera argumentos");
    return runtime.now;
  },
  today: (args, runtime) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "today não espera argumentos");
    return startOfDay(runtime.now, runtime.timezone);
  },
  minute: (args, runtime) => zonedParts(expectDate(args[0] ?? null), runtime.timezone).minute,
  hour: (args, runtime) => zonedParts(expectDate(args[0] ?? null), runtime.timezone).hour,
  day: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const weekday = new Intl.DateTimeFormat("en-US", {
      timeZone: runtime.timezone,
      weekday: "short",
    }).format(date);
    const map: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
    return map[weekday] ?? 1;
  },
  date: (args, runtime) => zonedParts(expectDate(args[0] ?? null), runtime.timezone).day,
  week: (args, runtime) => isoWeek(expectDate(args[0] ?? null), runtime.timezone),
  month: (args, runtime) => zonedParts(expectDate(args[0] ?? null), runtime.timezone).month,
  year: (args, runtime) => zonedParts(expectDate(args[0] ?? null), runtime.timezone).year,
  dateAdd: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const amount = expectNumber(args[1] ?? null, "quantidade");
    const unit = expectString(args[2] ?? null, "unidade");
    return addDate(date, amount, unit, runtime.timezone);
  },
  dateSubtract: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const amount = expectNumber(args[1] ?? null, "quantidade");
    const unit = expectString(args[2] ?? null, "unidade");
    return addDate(date, -amount, unit, runtime.timezone);
  },
  dateBetween: (args, runtime) => {
    const start = expectDate(args[0] ?? null, "data inicial");
    const end = expectDate(args[1] ?? null, "data final");
    const unit = expectString(args[2] ?? null, "unidade");
    return dateBetween(start, end, unit, runtime.timezone);
  },
  dateRange: (args) => {
    const start = expectDate(args[0] ?? null, "início");
    const end = expectDate(args[1] ?? null, "fim");
    if (end.getTime() < start.getTime()) throw new FormulaError("E_RANGE", "Intervalo de datas invertido");
    return { kind: "date_range", start, end } satisfies DateRangeValue;
  },
  dateStart: (args) => {
    const value = args[0] ?? null;
    if (isDateRangeValue(value)) return value.start;
    return expectDate(value);
  },
  dateEnd: (args) => {
    const value = args[0] ?? null;
    if (isDateRangeValue(value)) return value.end;
    return expectDate(value);
  },
  timestamp: (args) => expectDate(args[0] ?? null).getTime(),
  fromTimestamp: (args) => {
    const ms = expectNumber(args[0] ?? null, "timestamp");
    // Blueprint: fromTimestamp discards seconds and milliseconds.
    return new Date(Math.floor(ms / 60_000) * 60_000);
  },
  formatDate: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const pattern = expectString(args[1] ?? null, "formato");
    const timezone = args[2] === undefined || args[2] === null ? runtime.timezone : expectString(args[2], "fuso");
    return formatDateValue(date, pattern, timezone);
  },
  dateFormat: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const pattern = expectString(args[1] ?? null, "formato");
    const timezone = args[2] === undefined || args[2] === null ? runtime.timezone : expectString(args[2], "fuso");
    return formatDateValue(date, pattern, timezone);
  },
  parseDate: (args, runtime) => parseDateString(expectString(args[0] ?? null, "texto de data"), runtime.timezone),
  inTimeZone: (args) => {
    const value = args[0] ?? null;
    const timezone = expectString(args[1] ?? null, "fuso");
    // Validate timezone and return the same instant; callers format it with the requested zone.
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return value instanceof Date ? value : expectDate(value);
  },

  // ---------- Person / Page ----------
  name: (args) => {
    const value = args[0] ?? null;
    if (isPersonValue(value)) return value.name ?? value.email ?? "";
    if (isPageValue(value)) return getPageTitle(value);
    if (value === null) return "";
    throw new FormulaError("E_TYPE", "name espera uma pessoa ou página");
  },
  email: (args) => {
    const value = args[0] ?? null;
    if (isPersonValue(value)) return value.email ?? "";
    if (isPageValue(value)) {
      const email = value.properties.Email ?? value.properties.email;
      return typeof email === "string" ? email : "";
    }
    if (value === null) return "";
    throw new FormulaError("E_TYPE", "email espera uma pessoa ou página");
  },
  id: (args) => {
    const value = args[0] ?? null;
    if (isPersonValue(value) || isPageValue(value)) return value.id;
    if (value === null) return "";
    throw new FormulaError("E_TYPE", "id espera uma pessoa ou página");
  },

  // ---------- Lists ----------
  at: (args) => {
    const list = expectList(args[0] ?? null);
    const index = Math.trunc(expectNumber(args[1] ?? null, "índice"));
    if (index < 0) throw new FormulaError("E_RANGE", "Índice negativo não suportado");
    return list[index] ?? null;
  },
  first: (args) => {
    const list = expectList(args[0] ?? null);
    return list[0] ?? null;
  },
  last: (args) => {
    const list = expectList(args[0] ?? null);
    return list[list.length - 1] ?? null;
  },
  slice: (args) => {
    const list = expectList(args[0] ?? null);
    const start = Math.trunc(expectNumber(args[1] ?? null, "início"));
    const end = args[2] === undefined || args[2] === null ? list.length : Math.trunc(expectNumber(args[2], "fim"));
    if (start < 0 || end < 0) throw new FormulaError("E_RANGE", "Índice negativo não suportado em slice");
    return list.slice(start, end);
  },
  concat: (args) => {
    const result: FormulaValue[] = [];
    for (const arg of args) {
      if (Array.isArray(arg)) result.push(...arg);
      else if (typeof arg === "string") result.push(arg);
      else if (arg !== null) throw new FormulaError("E_TYPE", "concat espera listas ou textos");
    }
    return result;
  },
  sort: (args) => {
    const list = expectList(args[0] ?? null);
    const direction =
      args[1] === undefined || args[1] === null ? "ascending" : expectString(args[1], "direção").toLowerCase();
    const sorted = [...list].sort((a, b) => compareValues(a, b));
    if (direction === "descending" || direction === "desc") sorted.reverse();
    return sorted;
  },
  reverse: (args) => [...expectList(args[0] ?? null)].reverse(),
  join: (args) => {
    const list = expectList(args[0] ?? null);
    const separator = args[1] === undefined || args[1] === null ? ", " : expectString(args[1], "separador");
    return list.map((item) => formatValue(item, "UTC")).join(separator);
  },
  split: (args) => {
    const text = expectString(args[0] ?? null, "texto");
    const separator = expectString(args[1] ?? null, "separador");
    if (separator === "") return [...text];
    return text.split(separator);
  },
  unique: (args) => {
    const list = expectList(args[0] ?? null);
    const result: FormulaValue[] = [];
    for (const item of list) {
      if (!result.some((existing) => isFormulaValueEqual(existing, item))) result.push(item);
    }
    return result;
  },
  includes: (args) => {
    const collection = args[0] ?? null;
    const value = args[1] ?? null;
    if (Array.isArray(collection)) return collection.some((item) => isFormulaValueEqual(item, value));
    return expectString(collection, "coleção").includes(expectString(value, "valor"));
  },
  flat: (args) => {
    const list = expectList(args[0] ?? null);
    const depth = args[1] === undefined || args[1] === null ? 1 : Math.trunc(expectNumber(args[1], "profundidade"));
    let result: FormulaValue[] = list;
    let remaining = Math.max(0, depth);
    while (remaining > 0) {
      const next: FormulaValue[] = [];
      for (const item of result) {
        if (Array.isArray(item)) next.push(...item);
        else next.push(item);
      }
      result = next;
      remaining -= 1;
    }
    return result;
  },
};
