import { describe, expect, it } from "vitest";
import {
  ALL_FUNCTION_NAMES,
  type EvaluationContext,
  evaluateFormula,
  evaluateFormulaOrThrow,
  OFFICIAL_FUNCTION_NAMES,
  PROPOSED_FUNCTION_NAMES,
  parseDateString,
  tryParseFormula,
} from "../src";

const baseCtx: EvaluationContext = {
  props: {
    Name: "Task A",
    Status: "Done",
    Number: 10,
    Price: 1234.5,
    Due: "2023-07-10T17:35:00Z",
    Checked: true,
    Tags: ["Finance", "Ops"],
    Person: [{ kind: "person", id: "u1", name: "Ana", email: "ana@example.com" }],
    EmptyText: "",
  },
  now: new Date("2023-08-30T17:55:00Z"),
  timezone: "UTC",
};

function evalValue(expression: string, extra: Partial<EvaluationContext> = {}) {
  return evaluateFormulaOrThrow(expression, { ...baseCtx, ...extra });
}

describe("Formula - VFY-TC-001 parser, precedence and syntax", () => {
  it("resolves arithmetic precedence, parentheses, unary and right-associative power", () => {
    expect(evalValue("1 + 2 * 3")).toBe(7);
    expect(evalValue("(1 + 2) * 3")).toBe(9);
    expect(evalValue("2 ^ 3 ^ 2")).toBe(512);
    expect(evalValue("-2 ^ 2")).toBe(-4);
    expect(evalValue("10 - 3 - 2")).toBe(5);
    expect(evalValue("5 % 10")).toBe(5);
    expect(evalValue("5 / 10")).toBe(0.5);
  });

  it("resolves logical precedence, short-circuit and ternary", () => {
    expect(evalValue("true or false and false")).toBe(true);
    expect(evalValue("true && false || true")).toBe(true);
    expect(evalValue("not false and !false")).toBe(true);
    expect(evalValue('1 < 2 ? "yes" : "no"')).toBe("yes");
    expect(evalValue("false ? 1 / 0 : 42")).toBe(42);
    expect(evalValue('true ? "a" : unknown_identifier')).toBe("a");
  });

  it("supports method chains and property references", () => {
    expect(evalValue('prop("Tags").includes("Finance")')).toBe(true);
    expect(evalValue('prop("Tags").length()')).toBe(2);
    expect(evalValue('prop("Name").lower().replace("task", "job")')).toBe("job a");
    expect(evalValue('prop("Person").first().name()')).toBe("Ana");
    expect(evalValue('prop("Person").at(0).email()')).toBe("ana@example.com");
  });

  it("reports syntax errors with codes", () => {
    expect(tryParseFormula("1 +")).toMatchObject({ ok: false, error: { code: "E_SYNTAX" } });
    expect(tryParseFormula("(1 + 2")).toMatchObject({ ok: false, error: { code: "E_SYNTAX" } });
    expect(tryParseFormula("")).toMatchObject({ ok: false, error: { code: "E_SYNTAX" } });
    const result = evaluateFormula("random()", baseCtx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("E_UNKNOWN_FUNCTION");
  });

  it("enforces expression size limit", () => {
    const huge = "1".repeat(10_001);
    expect(tryParseFormula(huge)).toMatchObject({ ok: false, error: { code: "E_LIMIT" } });
  });
});

describe("Formula - VFY-TC-002 relation, depth and cycle limits", () => {
  const page = (id: string, props: Record<string, unknown>, databaseId = "ds1") => ({
    kind: "page" as const,
    id,
    databaseId,
    properties: props,
  });

  it("allows two hops and rejects a third hop", () => {
    const level3 = page("r3", { Status: "Done" });
    const level2 = page("r2", { Status: "Done", Project: [level3] });
    const level1 = page("r1", { Project: [level2] });
    const context: EvaluationContext = { props: { Relations: [level1] }, strictProps: false };
    expect(evalValue('prop("Relations").first().prop("Project").first().prop("Status")', context)).toBe("Done");
    const deep3 = page("d3", { Next: [level3] });
    const deep2 = page("d2", { Next: [deep3] });
    const deep1 = page("d1", { Next: [deep2] });
    const result = evaluateFormula(
      'prop("Relations").first().prop("Next").first().prop("Next").first().prop("Next").first().prop("Status")',
      {
        props: { Relations: [deep1] },
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("E_DEPTH");
  });

  it("enforces data source limit of 10", () => {
    const pages = Array.from({ length: 12 }, (_, index) => page(`p${index}`, { Value: index }, `ds-${index}`));
    const result = evaluateFormula('prop("Pages").map(current.Value).sum()', {
      props: { Pages: pages },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("E_DEPTH");
  });

  it("enforces max formula depth and detects depth via context", () => {
    const shallow = evaluateFormula("1 + 1", { ...baseCtx, depth: 16, maxDepth: 15 });
    expect(shallow.ok).toBe(false);
    if (!shallow.ok) expect(shallow.error.code).toBe("E_DEPTH");
    const within = evaluateFormula("1 + 1", { ...baseCtx, depth: 15, maxDepth: 15 });
    expect(within).toEqual({ ok: true, value: 2 });
  });
});

describe("Formula - VFY-TC-003 typing, read-only and error isolation", () => {
  it("reports runtime errors without crashing the evaluator", () => {
    const division = evaluateFormula("1 / 0", baseCtx);
    expect(division.ok).toBe(false);
    if (!division.ok) {
      expect(division.error.code).toBe("E_MATH");
      expect(division.error.message).toContain("zero");
    }
    const typeError = evaluateFormula('prop("Name") - 2', baseCtx);
    expect(typeError.ok).toBe(false);
    if (!typeError.ok) expect(typeError.error.code).toBe("E_TYPE");
  });

  it("supports strict property validation", () => {
    const missing = evaluateFormula('prop("DoesNotExist")', { ...baseCtx, strictProps: true });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("E_UNKNOWN_PROPERTY");
    expect(
      evalValue('prop("DoesNotExist") == empty()', {
        props: { ...baseCtx.props, DoesNotExist: null },
      }),
    ).toBe(true);
  });

  it("protects branches via lazy if/ifs and reports conditional errors", () => {
    expect(evalValue('if(prop("EmptyText") != "", prop("EmptyText") / 2, 0)')).toBe(0);
    expect(evalValue("ifs(false, 1/0, true, 5, 9)")).toBe(5);
    expect(evalValue("ifs(false, 1/0, false, 2/0, 7)")).toBe(7);
    expect(evalValue("false && (1/0 > 1)")).toBe(false);
    expect(evalValue("true || (1/0 > 1)")).toBe(true);
  });
});

describe("Formula - VFY-TC-004 function catalogue, aliases and extensions", () => {
  it("exposes the official and proposed function catalogues", () => {
    expect(OFFICIAL_FUNCTION_NAMES.length).toBeGreaterThanOrEqual(88);
    expect(new Set(OFFICIAL_FUNCTION_NAMES).size).toBe(OFFICIAL_FUNCTION_NAMES.length);
    expect(PROPOSED_FUNCTION_NAMES).toContain("isError");
    expect(ALL_FUNCTION_NAMES).toContain("map");
  });

  it("implements control-flow functions", () => {
    expect(evalValue("if(true, 1, 2)")).toBe(1);
    expect(evalValue("ifs(false, 1, false, 2, 3)")).toBe(3);
    expect(evalValue("and(true, false)")).toBe(false);
    expect(evalValue("or(true, false)")).toBe(true);
    expect(evalValue("equal(1, 1)")).toBe(true);
    expect(evalValue("unequal(1, 2)")).toBe(true);
    expect(evalValue('let(person, "Alan", "Hello, " + person + "!")')).toBe("Hello, Alan!");
    expect(evalValue("let(radius, 4, round(pi() * radius ^ 2))")).toBe(50);
    expect(evalValue('lets(a, "Hello", b, "world", a + " " + b)')).toBe("Hello world");
  });

  it("implements text and regex functions", () => {
    expect(evalValue("empty(0)")).toBe(true);
    expect(evalValue("empty([])")).toBe(true);
    expect(evalValue('empty("x")')).toBe(false);
    expect(evalValue('length("hello")')).toBe(5);
    expect(evalValue('substring("Notion", 0, 3)')).toBe("Not");
    expect(evalValue('substring("Notion", 3)')).toBe("ion");
    expect(evalValue('contains("Notion", "ot")')).toBe(true);
    expect(evalValue('test("Notion", "Not")')).toBe(true);
    expect(evalValue('test("Notion", "\\\\d")')).toBe(false);
    expect(evalValue('match("Notion 123 Notion 456", "\\\\d+")')).toEqual(["123", "456"]);
    expect(evalValue('replace("Notion Notion", "N", "M")')).toBe("Motion Notion");
    expect(evalValue('replaceAll("Notion 123", "\\\\d", "")')).toBe("Notion ");
    expect(evalValue('lower("NOTION")')).toBe("notion");
    expect(evalValue('upper("notion")')).toBe("NOTION");
    expect(evalValue('repeat("0", 4)')).toBe("0000");
    expect(evalValue('trim(" notion ")')).toBe("notion");
    expect(evalValue('" notion ".trim()')).toBe("notion");
    expect(evalValue('startsWith("notion", "no")')).toBe(true);
    expect(evalValue('endsWith("notion", "on")')).toBe(true);
    expect(evalValue('indexOf("notion", "ti")')).toBe(2);
    expect(evalValue('padStart("7", 3, "0")')).toBe("007");
    expect(evalValue("toText(123)")).toBe("123");
    expect(evalValue('toBoolean("true")')).toBe(true);
    expect(evalValue('style("Notion", "blue", "gray_background")')).toBe("Notion");
    expect(evalValue('link("Notion", "https://example.com")')).toBe("Notion");
  });

  it("implements numeric functions", () => {
    expect(evalValue("add(5, 10)")).toBe(15);
    expect(evalValue("subtract(5, 10)")).toBe(-5);
    expect(evalValue("multiply(5, 10)")).toBe(50);
    expect(evalValue("divide(5, 10)")).toBe(0.5);
    expect(evalValue("mod(5, 10)")).toBe(5);
    expect(evalValue("pow(5, 10)")).toBe(9765625);
    expect(evalValue("min(1, 2, 3)")).toBe(1);
    expect(evalValue("min([1, 2, 3])")).toBe(1);
    expect(evalValue("max(1, 2, 3)")).toBe(3);
    expect(evalValue("sum(1, 2, 3)")).toBe(6);
    expect(evalValue("sum([1, 2, 3], 4, 5)")).toBe(15);
    expect(evalValue("median(1, 2, 4)")).toBe(2);
    expect(evalValue("median([1, 2, 3], 4)")).toBe(2.5);
    expect(evalValue("mean(1, 2, 3)")).toBe(2);
    expect(evalValue("mean([1, 2, 3], 4, 5)")).toBe(3);
    expect(evalValue("average(2, 4)")).toBe(3);
    expect(evalValue("abs(-10)")).toBe(10);
    expect(evalValue("round(0.4)")).toBe(0);
    expect(evalValue("round(-0.6)")).toBe(-1);
    expect(evalValue("round(1.234, 2)")).toBe(1.23);
    expect(evalValue("round(1234, -2)")).toBe(1200);
    expect(evalValue("ceil(0.4)")).toBe(1);
    expect(evalValue("floor(-0.6)")).toBe(-1);
    expect(evalValue("sqrt(7)")).toBeCloseTo(2.6457513110645907, 10);
    expect(evalValue("cbrt(64)")).toBe(4);
    expect(evalValue("exp(1)")).toBeCloseTo(Math.E, 10);
    expect(evalValue("ln(e())")).toBeCloseTo(1, 10);
    expect(evalValue("log10(100000)")).toBe(5);
    expect(evalValue("log2(1024)")).toBe(10);
    expect(evalValue("sign(-10)")).toBe(-1);
    expect(evalValue("pi()")).toBeCloseTo(Math.PI, 10);
    expect(evalValue('toNumber("2")')).toBe(2);
    expect(evalValue("toNumber(true)")).toBe(1);
    expect(evalValue('formatNumber(1234, "usd", 0)')).toBe("$1,234");
  });

  it("implements date functions", () => {
    expect(evalValue('formatDate(now(), "YYYY-MM-DD HH:mm")')).toBe("2023-08-30 17:55");
    expect(evalValue('parseDate("2022-01-01") < parseDate("2022-01-02")')).toBe(true);
    expect(evalValue('minute(parseDate("2023-07-10T17:35Z"))')).toBe(35);
    expect(evalValue('hour(parseDate("2023-07-10T17:35Z"))')).toBe(17);
    expect(evalValue('day(parseDate("2023-07-10T17:35Z"))')).toBe(1);
    expect(evalValue('date(parseDate("2023-07-10T17:35Z"))')).toBe(10);
    expect(evalValue('week(parseDate("2023-01-02"))')).toBe(1);
    expect(evalValue('month(parseDate("2023-07-10T17:35Z"))')).toBe(7);
    expect(evalValue('year(parseDate("2023-07-10T17:35Z"))')).toBe(2023);
    expect(evalValue('formatDate(dateAdd(parseDate("2023-01-31"), 1, "months"), "YYYY-MM-DD")')).toBe("2023-02-28");
    expect(evalValue('formatDate(dateSubtract(parseDate("2023-03-01"), 1, "days"), "YYYY-MM-DD")')).toBe("2023-02-28");
    expect(evalValue('dateBetween(parseDate("2023-01-01"), parseDate("2023-03-01"), "months")')).toBe(2);
    expect(
      evalValue('formatDate(dateStart(dateRange(parseDate("2023-01-01"), parseDate("2023-01-10"))), "YYYY-MM-DD")'),
    ).toBe("2023-01-01");
    expect(
      evalValue('formatDate(dateEnd(dateRange(parseDate("2023-01-01"), parseDate("2023-01-10"))), "YYYY-MM-DD")'),
    ).toBe("2023-01-10");
    expect(evalValue('timestamp(parseDate("1970-01-01T00:00Z"))')).toBe(0);
    expect(evalValue("timestamp(fromTimestamp(1689024900000))")).toBe(1689024900000);
    expect(evalValue("timestamp(fromTimestamp(1689024912345))")).toBe(1689024900000);
    expect(evalValue('toNumber(parseDate("1970-01-01T00:00:01Z"))')).toBe(1000);
  });

  it("implements list higher-order functions with current/index bindings", () => {
    expect(evalValue("map([1, 2, 3], current + index)")).toEqual([1, 3, 5]);
    expect(evalValue("filter([1, 2, 3, 4], current > 2)")).toEqual([3, 4]);
    expect(evalValue("some([1, 2, 3], current > 2)")).toBe(true);
    expect(evalValue("some([], current > 2)")).toBe(false);
    expect(evalValue("every([], current > 2)")).toBe(true);
    expect(evalValue("find([1, 2, 3], current > 5)")).toBeNull();
    expect(evalValue("findIndex([1, 2, 3], current > 5)")).toBe(-1);
    expect(evalValue("findIndex([1, 2, 3], current > 1)")).toBe(1);
    expect(evalValue("at([1, 2, 3], 1)")).toBe(2);
    expect(evalValue("at([1, 2, 3], 9)")).toBeNull();
    expect(evalValue("first([1, 2, 3])")).toBe(1);
    expect(evalValue("last([1, 2, 3])")).toBe(3);
    expect(evalValue("slice([1, 2, 3, 4], 1, 3)")).toEqual([2, 3]);
    expect(evalValue("concat([1, 2], [3])")).toEqual([1, 2, 3]);
    expect(evalValue("sort([3, 1, 2])")).toEqual([1, 2, 3]);
    expect(evalValue('sort(["b", "a"], "descending")')).toEqual(["b", "a"]);
    expect(evalValue("reverse([1, 2, 3])")).toEqual([3, 2, 1]);
    expect(evalValue('join(["a", "b"], "-")')).toBe("a-b");
    expect(evalValue('split("a,b,c", ",")')).toEqual(["a", "b", "c"]);
    expect(evalValue("unique([1, 2, 1, 3, 2])")).toEqual([1, 2, 3]);
    expect(evalValue("includes([1, 2, 3], 2)")).toBe(true);
    expect(evalValue("flat([[1, 2], [3, [4]]])")).toEqual([1, 2, 3, [4]]);
    expect(evalValue("count([1, 2, 3])")).toBe(3);
  });

  it("implements Notion 2025/2026 formula updates (splice, padEnd, count predicates, formatNumber, id)", () => {
    expect(evalValue('padEnd("hi", 5, ".")')).toBe("hi...");
    expect(evalValue('splice([1, 2, 3, 4, 5], 1, 2, "A", "B")')).toEqual([1, "A", "B", 4, 5]);
    expect(evalValue("splice([1, 2, 3, 4, 5], -1, 1)")).toEqual([1, 2, 3, 4]);
    expect(evalValue("splice([1, 2, 3], 5, 0, 4)")).toEqual([1, 2, 3, 4]);
    expect(evalValue("count([1, 2, 3], current > 1)")).toBe(2);
    expect(evalValue('["a", "b", "a"].count(current == "a")')).toBe(2);
    expect(evalValue('["a", "b", "a"].count(index > 0)')).toBe(2);
    expect(evalValue("formatNumber(12345)")).toBe("12,345");
    expect(evalValue('formatNumber(12345, "commas", 2)')).toBe("12,345.00");
    expect(evalValue('formatNumber(0.856, "percent")')).toBe("85.6%");
    expect(evalValue('formatNumber(0.856, "percent", 0)')).toBe("86%");
    expect(evalValue('formatNumber(1234567, "humanize")')).toBe("1.2M");
    expect(evalValue('formatNumber(1234567, "compact")')).toBe("1.2M");
    expect(evalValue('formatNumber(12345678, "bytes_decimal")')).toBe("12.35 MB");
    expect(evalValue('formatNumber(12345678, "bytes_binary")')).toBe("11.77 MiB");
    expect(evalValue('formatNumber(1.2345, "bytes_decimal", 4)')).toBe("1.2345 B");
    expect(evalValue('formatNumber(1, "bytes_decimal", 4)')).toBe("1 B");
    expect(evalValue('formatNumber(1234.56, "usd")')).toBe("$1,234.56");
    expect(evalValue('formatNumber(1234.56, "eur")')).toBe("€1,234.56");
    expect(evalValue('formatNumber(1234.56, "jpy")')).toBe("¥1,235");
    expect(evalValue('formatNumber(1234.56, "sgd")')).toBe("SGD 1,234.56");
    expect(evalValue('formatNumber(-1234.56, "usd")')).toBe("-$1,234.56");
    expect(evalValue('formatNumber(1234, "usd", 0)')).toBe("$1,234");
    expect(evalValue("id()", { pageId: "pg_record_1" })).toBe("pg_record_1");
    expect(evalValue('id(prop("Person").first())')).toBe("u1");
    expect(evalValue('unstyle("***Thomas Frank***")')).toBe("Thomas Frank");
    expect(evalValue('unstyle("**bold** text", "b")')).toBe("bold text");
    expect(evalValue("at([1, 2, 3], -1)")).toBe(3);
    expect(evalValue("slice([1, 2, 3, 4], -2)")).toEqual([3, 4]);
    expect(OFFICIAL_FUNCTION_NAMES).toEqual(
      expect.arrayContaining(["padStart", "padEnd", "splice", "count", "formatNumber", "id"]),
    );
  });
});

describe("Formula - VFY-TC-005 empty, null, coercion and error handling", () => {
  it("handles empty/nil semantics and string concatenation coercion", () => {
    expect(evalValue("empty()")).toBeNull();
    expect(evalValue("format(empty())")).toBe("");
    expect(evalValue('"Revenue: " + formatNumber(1234, "usd", 0)')).toBe("Revenue: $1,234");
    expect(evalValue("equal(empty(), empty())")).toBe(true);
    expect(evalValue("empty() == 0")).toBe(false);
    expect(evalValue("format(1234)")).toBe("1234");
    expect(evaluateFormula('toNumber("abc")', baseCtx)).toMatchObject({
      ok: false,
      error: { code: "E_TYPE" },
    });
  });

  it("throws E_TYPE for invalid conversions and E_MATH for invalid domains", () => {
    for (const expression of ['toNumber("abc")', "sqrt(-1)", "ln(0)", 'prop("Name") * 2', "1 / 0", 'toNumber("")']) {
      const result = evaluateFormula(expression, baseCtx);
      expect(result.ok, expression).toBe(false);
    }
    const invalidDate = evaluateFormula('parseDate("not-a-date")', baseCtx);
    expect(invalidDate.ok).toBe(false);
  });

  it("handles unicode escape, comments and case sensitivity", () => {
    expect(evalValue('"\\u0041"')).toBe("A");
    expect(evalValue("1 + 1 // comment")).toBe(2);
    expect(evalValue('"a\\nb"')).toBe("a\nb");
  });
});

describe("Formula - VFY-TC-006 dates, timezones and parseDate", () => {
  it("uses ISO week and weekday semantics in the configured timezone", () => {
    expect(evalValue('formatDate(parseDate("2023-01-02"), "dddd", "UTC")')).toBe("Monday");
    expect(evalValue('day(parseDate("2023-01-01"))')).toBe(7);
    expect(
      evalValue('formatDate(today(), "YYYY-MM-DD")', {
        now: new Date("2023-08-30T23:30:00Z"),
        timezone: "America/Sao_Paulo",
      }),
    ).toBe("2023-08-30");
  });

  it("parses dates with offsets and preserves instant", () => {
    const parsed = parseDateString("2023-07-10T17:35:00-03:00", "UTC");
    expect(parsed.toISOString()).toBe("2023-07-10T20:35:00.000Z");
    expect(evalValue('parseDate("2023-07-10T17:35Z") == parseDate("2023-07-10T20:35Z")')).toBe(false);
    expect(
      evalValue(
        'formatDate(inTimeZone(parseDate("2023-07-10T17:35Z"), "America/Sao_Paulo"), "HH:mm", "America/Sao_Paulo")',
      ),
    ).toBe("14:35");
  });
});
