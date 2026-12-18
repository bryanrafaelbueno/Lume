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
  "padStart",
  "padEnd",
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
  "count",
  "includes",
  "find",
  "findIndex",
  "filter",
  "some",
  "every",
  "map",
  "flat",
  "splice",
] as const;

/** Proposed extensions (§8), gated by engineVersion or exposed as extension flag. */
export const PROPOSED_FUNCTION_NAMES = [
  "isError",
  "toText",
  "toBoolean",
  "startsWith",
  "endsWith",
  "indexOf",
  "dateFormat",
  "inTimeZone",
  "regexTest",
  "average",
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
  "count",
]);

export function expectNumber(value: FormulaValue, label = "value"): number {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} is empty`);
  if (typeof value !== "number" || Number.isNaN(value)) throw new FormulaError("E_TYPE", `${label} must be a number`);
  return value;
}

export function expectString(value: FormulaValue, label = "value"): string {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} is empty`);
  if (typeof value !== "string") throw new FormulaError("E_TYPE", `${label} must be a string`);
  return value;
}

export function expectBoolean(value: FormulaValue, label = "condition"): boolean {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} is empty`);
  if (typeof value !== "boolean") throw new FormulaError("E_TYPE", `${label} must be a boolean`);
  return value;
}

export function expectDate(value: FormulaValue, label = "date"): Date {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} is empty`);
  if (value instanceof Date) return value;
  if (isDateRangeValue(value)) return value.start;
  throw new FormulaError("E_TYPE", `${label} must be a date`);
}

export function expectList(value: FormulaValue, label = "list"): FormulaValue[] {
  if (value === null) throw new FormulaError("E_EMPTY", `${label} is empty`);
  if (!Array.isArray(value)) throw new FormulaError("E_TYPE", `${label} must be a list`);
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
    if (Number.isNaN(parsed)) throw new FormulaError("E_TYPE", `Invalid date: "${raw}"`);
    return new Date(parsed);
  }
  const [, year, month, day, hour, minute, second, millis, zone] = match;
  if (zone) {
    const iso = `${year}-${month}-${day}T${hour ?? "00"}:${minute ?? "00"}:${second ?? "00"}.${(millis ?? "0").padEnd(3, "0")}${
      zone === "Z" ? "Z" : zone.includes(":") ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`
    }`;
    const parsed = Date.parse(iso);
    if (Number.isNaN(parsed)) throw new FormulaError("E_TYPE", `Invalid date: "${raw}"`);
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
  if (!DATE_UNITS.has(lower)) throw new FormulaError("E_TYPE", `Invalid date unit: "${unit}"`);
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
      throw new FormulaError("E_TYPE", `Invalid date unit: "${unitRaw}"`);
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
      throw new FormulaError("E_TYPE", `Invalid date unit: "${unitRaw}"`);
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
  for (const key of ["Name", "Title", "title", "name"]) {
    const value = page.properties[key];
    if (typeof value === "string") return value;
  }
  return page.id;
}

function toNumberValue(value: FormulaValue, timezone: string): number {
  if (value === null) throw new FormulaError("E_EMPTY", "Empty value cannot be converted to a number");
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") throw new FormulaError("E_TYPE", "Empty text cannot be converted to a number");
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) throw new FormulaError("E_TYPE", `Could not convert "${value}" to a number`);
    return parsed;
  }
  if (Array.isArray(value)) throw new FormulaError("E_TYPE", "List cannot be converted to a number");
  void timezone;
  throw new FormulaError("E_TYPE", "Value cannot be converted to a number");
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

const CURRENCY_PREFIXES: Record<string, string> = {
  usd: "$",
  dollar: "$",
  aud: "A$",
  cad: "CA$",
  sgd: "SGD ",
  eur: "€",
  euro: "€",
  gbp: "£",
  jpy: "¥",
  yen: "¥",
  rub: "RUB ",
  inr: "₹",
  krw: "₩",
  cny: "CN¥",
  brl: "R$",
  try: "TRY ",
  idr: "IDR ",
  chf: "CHF ",
  hkd: "HK$",
  nzd: "NZ$",
  sek: "SEK ",
  nok: "NOK ",
  mxn: "MX$",
  zar: "ZAR ",
  twd: "NT$",
  dkk: "DKK ",
  pln: "PLN ",
  thb: "THB ",
  huf: "HUF ",
  czk: "CZK ",
  ils: "₪",
  clp: "CLP ",
  php: "₱",
  aed: "AED ",
  cop: "COP ",
  sar: "SAR ",
  myr: "MYR ",
  ron: "RON ",
  ars: "ARS ",
  uyu: "UYU ",
  pen: "PEN ",
};

const ZERO_DECIMAL_CURRENCIES = new Set(["jpy", "krw", "clp"]);
const DECIMAL_BYTE_UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB"];
const BINARY_BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];

function formatNumberValue(value: number, formatRaw: string, precision?: number): string {
  const format = formatRaw === "number" ? "commas" : formatRaw;
  const formatPlain = (amount: number, min: number, max: number) =>
    numberFormatter("en-US", { minimumFractionDigits: min, maximumFractionDigits: max }).format(amount);

  if (format === "commas" || format === "number") {
    return formatPlain(value, precision ?? 0, precision ?? 12);
  }
  if (format === "percent" || format === "percentage") {
    return `${formatPlain(value * 100, precision ?? 0, precision ?? 12)}%`;
  }
  if (format === "humanize" || format === "compact") {
    return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
  }
  if (format === "bytes_binary" || format === "bytes" || format === "bytes_decimal") {
    const binary = format !== "bytes_decimal";
    const base = binary ? 1024 : 1000;
    const units = binary ? BINARY_BYTE_UNITS : DECIMAL_BYTE_UNITS;
    const sign = value < 0 ? "-" : "";
    let scaled = Math.abs(value);
    let unitIndex = 0;
    while (scaled >= base && unitIndex < units.length - 1) {
      scaled /= base;
      unitIndex += 1;
    }
    const maxDecimals = precision === undefined ? 2 : precision;
    return `${sign}${formatPlain(scaled, 0, maxDecimals)} ${units[unitIndex]}`;
  }
  const prefix = CURRENCY_PREFIXES[format];
  if (prefix) {
    if (ZERO_DECIMAL_CURRENCIES.has(format)) {
      const sign = value < 0 ? "-" : "";
      return `${sign}${prefix}${formatPlain(Math.abs(value), 0, 0)}`;
    }
    const sign = value < 0 ? "-" : "";
    return `${sign}${prefix}${formatPlain(Math.abs(value), precision ?? 0, precision ?? 12)}`;
  }
  throw new FormulaError("E_TYPE", `Unsupported number format: "${formatRaw}"`);
}

function compareValues(a: FormulaValue, b: FormulaValue): number {
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  throw new FormulaError("E_TYPE", "Values of incompatible types cannot be compared");
}

function regexTestValue(text: string, pattern: string, flags = ""): boolean {
  try {
    return new RegExp(pattern, flags).test(text);
  } catch {
    throw new FormulaError("E_REGEX", `Invalid regular expression: ${pattern}`);
  }
}

export const BUILTIN_FUNCTIONS: Record<string, BuiltinFunction> = {
  // ---------- Logic / equality ----------
  equal: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "equal expects 2 arguments");
    return isFormulaValueEqual(args[0] ?? null, args[1] ?? null);
  },
  unequal: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "unequal expects 2 arguments");
    return !isFormulaValueEqual(args[0] ?? null, args[1] ?? null);
  },
  empty: (args) => {
    if (args.length === 0) return null;
    if (args.length !== 1) throw new FormulaError("E_ARITY", "empty expects 0 or 1 argument");
    return isEmptyValue(args[0] ?? null);
  },

  // ---------- Text ----------
  length: (args) => {
    const input = args[0] ?? null;
    if (typeof input === "string") return input.length;
    if (Array.isArray(input)) return input.length;
    if (input === null) return 0;
    throw new FormulaError("E_TYPE", "length expects text or list");
  },
  substring: (args) => {
    const text = expectString(args[0] ?? null, "text");
    const start = Math.trunc(expectNumber(args[1] ?? null, "start"));
    const end = args[2] === undefined ? text.length : Math.trunc(expectNumber(args[2], "end"));
    if (start < 0 || end < 0) throw new FormulaError("E_RANGE", "Negative index not supported in substring");
    return text.slice(start, end);
  },
  contains: (args) => {
    const haystack = args[0] ?? null;
    const needle = args[1] ?? null;
    if (Array.isArray(haystack)) return haystack.some((item) => isFormulaValueEqual(item, needle));
    return expectString(haystack, "text").includes(expectString(needle, "search"));
  },
  test: (args) => regexTestValue(expectString(args[0] ?? null, "text"), expectString(args[1] ?? null, "regex")),
  regexTest: (args) =>
    regexTestValue(
      expectString(args[0] ?? null, "text"),
      expectString(args[1] ?? null, "regex"),
      args[2] === undefined || args[2] === null ? "" : expectString(args[2], "flags"),
    ),
  match: (args) => {
    const text = expectString(args[0] ?? null, "text");
    const pattern = expectString(args[1] ?? null, "regex");
    try {
      const regex = new RegExp(pattern, "g");
      return [...text.matchAll(regex)].map((item) => item[0]);
    } catch {
      throw new FormulaError("E_REGEX", `Invalid regular expression: ${pattern}`);
    }
  },
  replace: (args) => {
    const text = expectString(args[0] ?? null, "text");
    const pattern = expectString(args[1] ?? null, "regex");
    const replacement = expectString(args[2] ?? null, "replacement");
    try {
      return text.replace(new RegExp(pattern), replacement);
    } catch {
      throw new FormulaError("E_REGEX", `Invalid regular expression: ${pattern}`);
    }
  },
  replaceAll: (args) => {
    const text = expectString(args[0] ?? null, "text");
    const pattern = expectString(args[1] ?? null, "regex");
    const replacement = expectString(args[2] ?? null, "replacement");
    try {
      const regex = new RegExp(pattern, "g");
      return text.replace(regex, replacement);
    } catch {
      throw new FormulaError("E_REGEX", `Invalid regular expression: ${pattern}`);
    }
  },
  lower: (args) => expectString(args[0] ?? null).toLowerCase(),
  upper: (args) => expectString(args[0] ?? null).toUpperCase(),
  repeat: (args) => {
    const text = expectString(args[0] ?? null);
    const count = Math.trunc(expectNumber(args[1] ?? null, "n"));
    if (count < 0) throw new FormulaError("E_RANGE", "Invalid number of repetitions");
    return text.repeat(count);
  },
  link: (args) => {
    const label = expectString(args[0] ?? null, "label");
    const url = expectString(args[1] ?? null, "url");
    try {
      new URL(url);
    } catch {
      // Data validation belongs to the caller; formulas preserve the label even for relative URLs.
    }
    return label;
  },
  style: (args) => expectString(args[0] ?? null, "text"),
  unstyle: (args) => {
    let text = expectString(args[0] ?? null, "text");
    const styles = args
      .slice(1)
      .flatMap((item) =>
        Array.isArray(item)
          ? item.map((part) => expectString(part, "style").toLowerCase())
          : [expectString(item, "style").toLowerCase()],
      );
    const stripAll = styles.length === 0;
    if (stripAll || styles.includes("c")) text = text.replace(/`/g, "");
    if (stripAll || styles.includes("b")) text = text.replace(/\*\*|__/g, "");
    if (stripAll || styles.includes("s")) text = text.replace(/~~/g, "");
    if (stripAll || styles.includes("i")) text = text.replace(/\*|_/g, "");
    return text;
  },
  format: (args, runtime) => formatValue(args[0] ?? null, runtime.timezone),
  trim: (args) => expectString(args[0] ?? null).trim(),
  toText: (args, runtime) => formatValue(args[0] ?? null, runtime.timezone),
  toBoolean: (args) => {
    const value = args[0] ?? null;
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") {
      const lower = value.trim().toLowerCase();
      if (["true", "1", "yes"].includes(lower)) return true;
      if (["false", "0", "no", ""].includes(lower)) return false;
    }
    if (value === null) return false;
    throw new FormulaError("E_TYPE", "Value cannot be converted to a boolean");
  },
  startsWith: (args) => expectString(args[0] ?? null).startsWith(expectString(args[1] ?? null, "prefix")),
  endsWith: (args) => expectString(args[0] ?? null).endsWith(expectString(args[1] ?? null, "suffix")),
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
    const size = Math.trunc(expectNumber(args[1] ?? null, "size"));
    if (size < 0) throw new FormulaError("E_RANGE", "Invalid pad size");
    const fill = args[2] === undefined || args[2] === null ? " " : expectString(args[2], "fill");
    return text.padStart(size, fill);
  },
  padEnd: (args) => {
    const text = expectString(args[0] ?? null);
    const size = Math.trunc(expectNumber(args[1] ?? null, "size"));
    if (size < 0) throw new FormulaError("E_RANGE", "Invalid pad size");
    const fill = args[2] === undefined || args[2] === null ? " " : expectString(args[2], "fill");
    return text.padEnd(size, fill);
  },

  // ---------- Numbers ----------
  add: (args) => flattenNumbers(args).reduce((total, value) => total + value, 0),
  subtract: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "subtract expects 2 arguments");
    return expectNumber(args[0] ?? null) - expectNumber(args[1] ?? null);
  },
  multiply: (args) => flattenNumbers(args).reduce((total, value) => total * value, 1),
  divide: (args) => {
    if (args.length !== 2) throw new FormulaError("E_ARITY", "divide expects 2 arguments");
    const divisor = expectNumber(args[1] ?? null, "divisor");
    if (divisor === 0) throw new FormulaError("E_MATH", "Division by zero");
    const result = expectNumber(args[0] ?? null) / divisor;
    if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Invalid mathematical result");
    return result;
  },
  mod: (args) => {
    const divisor = expectNumber(args[1] ?? null, "divisor");
    if (divisor === 0) throw new FormulaError("E_MATH", "Modulo by zero");
    return expectNumber(args[0] ?? null) % divisor;
  },
  pow: (args) => {
    const result = expectNumber(args[0] ?? null) ** expectNumber(args[1] ?? null);
    if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Exponentiation resulted in an invalid value");
    return result;
  },
  min: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "min without values");
    return Math.min(...values);
  },
  max: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "max without values");
    return Math.max(...values);
  },
  sum: (args) => flattenNumbers(args).reduce((total, value) => total + value, 0),
  median: (args) => {
    const values = flattenNumbers(args).sort((a, b) => a - b);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "median without values");
    const middle = Math.floor(values.length / 2);
    if (values.length % 2 === 1) return values[middle]!;
    return (values[middle - 1]! + values[middle]!) / 2;
  },
  mean: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "mean without values");
    return values.reduce((total, value) => total + value, 0) / values.length;
  },
  average: (args) => {
    const values = flattenNumbers(args);
    if (values.length === 0) throw new FormulaError("E_EMPTY", "average without values");
    return values.reduce((total, value) => total + value, 0) / values.length;
  },
  abs: (args) => Math.abs(expectNumber(args[0] ?? null)),
  round: (args) => {
    const value = expectNumber(args[0] ?? null);
    const decimals = args[1] === undefined || args[1] === null ? 0 : Math.trunc(expectNumber(args[1], "places"));
    return roundTo(value, decimals);
  },
  ceil: (args) => Math.ceil(expectNumber(args[0] ?? null)),
  floor: (args) => Math.floor(expectNumber(args[0] ?? null)),
  sqrt: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value < 0) throw new FormulaError("E_MATH", "Square root of a negative number");
    return Math.sqrt(value);
  },
  cbrt: (args) => Math.cbrt(expectNumber(args[0] ?? null)),
  exp: (args) => {
    const result = Math.exp(expectNumber(args[0] ?? null));
    if (!Number.isFinite(result)) throw new FormulaError("E_MATH", "Invalid mathematical result");
    return result;
  },
  ln: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value <= 0) throw new FormulaError("E_MATH", "Logarithm of a non-positive value");
    return Math.log(value);
  },
  log10: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value <= 0) throw new FormulaError("E_MATH", "Logarithm of a non-positive value");
    return Math.log10(value);
  },
  log2: (args) => {
    const value = expectNumber(args[0] ?? null);
    if (value <= 0) throw new FormulaError("E_MATH", "Logarithm of a non-positive value");
    return Math.log2(value);
  },
  sign: (args) => Math.sign(expectNumber(args[0] ?? null)),
  pi: (args) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "pi expects no arguments");
    return Math.PI;
  },
  e: (args) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "e expects no arguments");
    return Math.E;
  },
  toNumber: (args, runtime) => toNumberValue(args[0] ?? null, runtime.timezone),
  formatNumber: (args) => {
    const value = expectNumber(args[0] ?? null);
    const formatRaw =
      args[1] === undefined || args[1] === null ? "commas" : expectString(args[1], "format").trim().toLowerCase();
    const format = formatRaw || "commas";
    const precision =
      args[2] === undefined || args[2] === null ? undefined : Math.trunc(expectNumber(args[2], "places"));
    if (precision !== undefined && (precision < 0 || precision > 12)) {
      throw new FormulaError("E_RANGE", "formatNumber precision must be between 0 and 12");
    }
    return formatNumberValue(value, format, precision);
  },
  isError: () => false,

  // ---------- Dates ----------
  now: (args, runtime) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "now expects no arguments");
    return runtime.now;
  },
  today: (args, runtime) => {
    if (args.length !== 0) throw new FormulaError("E_ARITY", "today expects no arguments");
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
    const amount = expectNumber(args[1] ?? null, "amount");
    const unit = expectString(args[2] ?? null, "unit");
    return addDate(date, amount, unit, runtime.timezone);
  },
  dateSubtract: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const amount = expectNumber(args[1] ?? null, "amount");
    const unit = expectString(args[2] ?? null, "unit");
    return addDate(date, -amount, unit, runtime.timezone);
  },
  dateBetween: (args, runtime) => {
    const start = expectDate(args[0] ?? null, "start date");
    const end = expectDate(args[1] ?? null, "end date");
    const unit = expectString(args[2] ?? null, "unit");
    return dateBetween(start, end, unit, runtime.timezone);
  },
  dateRange: (args) => {
    const start = expectDate(args[0] ?? null, "start");
    const end = expectDate(args[1] ?? null, "end");
    if (end.getTime() < start.getTime()) throw new FormulaError("E_RANGE", "Reversed date range");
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
    const pattern = expectString(args[1] ?? null, "format");
    const timezone = args[2] === undefined || args[2] === null ? runtime.timezone : expectString(args[2], "timezone");
    return formatDateValue(date, pattern, timezone);
  },
  dateFormat: (args, runtime) => {
    const date = expectDate(args[0] ?? null);
    const pattern = expectString(args[1] ?? null, "format");
    const timezone = args[2] === undefined || args[2] === null ? runtime.timezone : expectString(args[2], "timezone");
    return formatDateValue(date, pattern, timezone);
  },
  parseDate: (args, runtime) => parseDateString(expectString(args[0] ?? null, "date text"), runtime.timezone),
  inTimeZone: (args) => {
    const value = args[0] ?? null;
    const timezone = expectString(args[1] ?? null, "timezone");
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
    throw new FormulaError("E_TYPE", "name expects a person or page");
  },
  email: (args) => {
    const value = args[0] ?? null;
    if (isPersonValue(value)) return value.email ?? "";
    if (isPageValue(value)) {
      const email = value.properties.Email ?? value.properties.email;
      return typeof email === "string" ? email : "";
    }
    if (value === null) return "";
    throw new FormulaError("E_TYPE", "email expects a person or page");
  },
  id: (args, runtime) => {
    if (args.length === 0) return runtime.context.pageId ?? "";
    if (args.length !== 1) throw new FormulaError("E_ARITY", "id expects 0 or 1 argument");
    const value = args[0] ?? null;
    if (isPersonValue(value) || isPageValue(value)) return value.id;
    if (value === null) return "";
    throw new FormulaError("E_TYPE", "id expects a person or page");
  },

  // ---------- Lists ----------
  at: (args) => {
    const list = expectList(args[0] ?? null);
    const index = Math.trunc(expectNumber(args[1] ?? null, "index"));
    const resolved = index < 0 ? list.length + index : index;
    return list[resolved] ?? null;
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
    const start = Math.trunc(expectNumber(args[1] ?? null, "start"));
    const end = args[2] === undefined || args[2] === null ? undefined : Math.trunc(expectNumber(args[2], "end"));
    return list.slice(start, end);
  },
  concat: (args) => {
    const result: FormulaValue[] = [];
    for (const arg of args) {
      if (Array.isArray(arg)) result.push(...arg);
      else if (typeof arg === "string") result.push(arg);
      else if (arg !== null) throw new FormulaError("E_TYPE", "concat expects lists or strings");
    }
    return result;
  },
  sort: (args) => {
    const list = expectList(args[0] ?? null);
    const direction =
      args[1] === undefined || args[1] === null ? "ascending" : expectString(args[1], "direction").toLowerCase();
    const sorted = [...list].sort((a, b) => compareValues(a, b));
    if (direction === "descending" || direction === "desc") sorted.reverse();
    return sorted;
  },
  reverse: (args) => [...expectList(args[0] ?? null)].reverse(),
  join: (args) => {
    const list = expectList(args[0] ?? null);
    const separator = args[1] === undefined || args[1] === null ? ", " : expectString(args[1], "separator");
    return list.map((item) => formatValue(item, "UTC")).join(separator);
  },
  split: (args) => {
    const text = expectString(args[0] ?? null, "text");
    const separator = expectString(args[1] ?? null, "separator");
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
    return expectString(collection, "collection").includes(expectString(value, "value"));
  },
  flat: (args) => {
    const list = expectList(args[0] ?? null);
    const depth = args[1] === undefined || args[1] === null ? 1 : Math.trunc(expectNumber(args[1], "depth"));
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
  splice: (args) => {
    if (args.length < 2) throw new FormulaError("E_ARITY", "splice expects a list and a start index");
    const list = expectList(args[0] ?? null);
    const startIndex = Math.trunc(expectNumber(args[1] ?? null, "start index"));
    const deleteCount =
      args[2] === undefined || args[2] === null ? 0 : Math.trunc(expectNumber(args[2], "delete count"));
    if (deleteCount < 0) throw new FormulaError("E_RANGE", "splice delete count cannot be negative");
    const items = args.slice(3);
    const result = [...list];
    result.splice(startIndex, deleteCount, ...items);
    return result;
  },
};
