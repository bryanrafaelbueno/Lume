import { describe, expect, it } from "vitest";
import {
  applyFilters,
  applySorts,
  calculateColumn,
  computeDataSourceRecords,
  computeRollup,
  type DataSourceData,
  defaultViewConfig,
  groupRecords,
  matchesFilter,
  type PropertyDefinition,
  parseVerificationValue,
  type RecordData,
  validateFilterAst,
  validatePropertyValue,
  validateRecordProperties,
  validateViewConfig,
} from "../src";

const properties: PropertyDefinition[] = [
  { id: "p-title", name: "Name", type: "title" },
  { id: "p-status", name: "Status", type: "status" },
  { id: "p-tags", name: "Tags", type: "multi_select" },
  { id: "p-number", name: "Points", type: "number" },
  { id: "p-date", name: "Due", type: "date" },
  { id: "p-check", name: "Done", type: "checkbox" },
  { id: "p-email", name: "Email", type: "email" },
  { id: "p-url", name: "URL", type: "url" },
  { id: "p-phone", name: "Phone", type: "phone" },
  { id: "p-select", name: "Priority", type: "select" },
  {
    id: "p-formula",
    name: "Double",
    type: "formula",
    config: { expression: 'prop("Points") * 2' },
  },
];

const records: RecordData[] = [
  {
    id: "r1",
    properties: {
      Name: "Alpha",
      Status: "Done",
      Tags: ["Finance"],
      Points: 10,
      Due: "2026-01-10",
      Done: true,
    },
  },
  {
    id: "r2",
    properties: {
      Name: "Beta",
      Status: "In progress",
      Tags: ["Ops"],
      Points: 20,
      Due: "2026-01-05",
      Done: false,
    },
  },
  {
    id: "r3",
    properties: {
      Name: "Gamma",
      Status: "Done",
      Tags: ["Finance", "Ops"],
      Points: 30,
      Due: "2026-02-01",
      Done: true,
    },
  },
  {
    id: "r4",
    properties: {
      Name: "Delta",
      Status: "Blocked",
      Tags: [],
      Points: null,
      Due: null,
      Done: false,
    },
  },
];

describe("Databases - VFY-TC-010 filters, sorts, grouping and calculations", () => {
  it("evaluates compound AND/OR/NOT filters", () => {
    const filter = {
      and: [
        { property: "Status", equals: "Done" },
        { property: "Points", greater_than: 15 },
      ],
    };
    expect(applyFilters(records, filter, properties).map((record) => record.id)).toEqual(["r3"]);
    const orFilter = {
      or: [
        { property: "Tags", contains: "Ops" },
        { property: "Done", equals: true },
      ],
    };
    expect(applyFilters(records, orFilter, properties).map((record) => record.id)).toEqual(["r1", "r2", "r3"]);
    const notFilter = { not: { property: "Status", equals: "Done" } };
    expect(applyFilters(records, notFilter, properties).map((record) => record.id)).toEqual(["r2", "r4"]);
  });

  it("supports empty, date and text operators", () => {
    expect(matchesFilter({ property: "Points", is_empty: true }, records[3]!, properties)).toBe(true);
    expect(matchesFilter({ property: "Due", before: "2026-01-08" }, records[1]!, properties)).toBe(true);
    expect(matchesFilter({ property: "Name", starts_with: "al" }, records[0]!, properties)).toBe(true);
    expect(matchesFilter({ property: "Status", does_not_equal: "Done" }, records[1]!, properties)).toBe(true);
    expect(matchesFilter({ property: "Tags", does_not_contain: "Finance" }, records[1]!, properties)).toBe(true);
  });

  it("validates filter AST and rejects unknown properties and prototype keys", () => {
    expect(validateFilterAst({ property: "Status", equals: "Done" }, properties)).toBeNull();
    expect(validateFilterAst({ property: "Nope", equals: 1 }, properties)).toContain("nonexistent property");
    expect(validateFilterAst({ and: "x" }, properties)).toContain("list");
    expect(validateFilterAst(JSON.parse('{"property":"Status","__proto__":{"x":1}}'), properties)).toContain(
      "forbidden key",
    );
  });

  it("sorts ascending/descending with nulls last and multiple tie-breakers", () => {
    const sorted = applySorts(records, [{ property: "Points", direction: "descending" }], properties);
    expect(sorted.map((record) => record.id)).toEqual(["r3", "r2", "r1", "r4"]);
    const tied = applySorts(
      [
        { id: "a", properties: { Name: "B", Status: "Done" } },
        { id: "b", properties: { Name: "A", Status: "Done" } },
        { id: "c", properties: { Name: "C", Status: "Done" } },
      ],
      [
        { property: "Status", direction: "ascending" },
        { property: "Name", direction: "ascending" },
      ],
      properties,
    );
    expect(tied.map((record) => record.id)).toEqual(["b", "a", "c"]);
  });

  it("groups records and calculates column summaries", () => {
    const groups = groupRecords(records, "Status", properties);
    expect(groups.map((group) => [group.label, group.records.length])).toEqual([
      ["Blocked", 1],
      ["Done", 2],
      ["In progress", 1],
    ]);
    expect(calculateColumn(records, "Points", "sum", properties)).toBe(60);
    expect(calculateColumn(records, "Points", "average", properties)).toBe(20);
    expect(calculateColumn(records, "Points", "count", properties)).toBe(4);
    expect(calculateColumn(records, "Points", "count_values", properties)).toBe(3);
    expect(calculateColumn(records, "Done", "checked", properties)).toBe(2);
    expect(calculateColumn(records, "Done", "percent_checked", properties)).toBe(0.5);
    expect(calculateColumn(records, "Points", "earliest_date", properties)).toBeNull();
    expect(calculateColumn(records, "Due", "earliest_date", properties)).toBe("2026-01-05T00:00:00.000Z");
    const emptyGroups = groupRecords(records, null, properties);
    expect(emptyGroups).toHaveLength(1);
  });
});

describe("Databases - VFY-TC-011 property type validation", () => {
  const prop = (type: PropertyDefinition["type"], config?: Record<string, unknown>): PropertyDefinition => ({
    id: `p-${type}`,
    name: type,
    type,
    config,
  });

  it("validates scalar property types and rejects unsafe input", () => {
    expect(validatePropertyValue(prop("title"), "Hello").ok).toBe(true);
    expect(validatePropertyValue(prop("title"), 42).ok).toBe(false);
    expect(validatePropertyValue(prop("number"), "12.5")).toEqual({ ok: true, value: 12.5 });
    expect(validatePropertyValue(prop("number"), "abc").ok).toBe(false);
    expect(validatePropertyValue(prop("number"), Number.POSITIVE_INFINITY).ok).toBe(false);
    expect(validatePropertyValue(prop("checkbox"), true).ok).toBe(true);
    expect(validatePropertyValue(prop("checkbox"), "true").ok).toBe(false);
    expect(validatePropertyValue(prop("select"), { name: "High" })).toEqual({
      ok: true,
      value: "High",
    });
    expect(validatePropertyValue(prop("multi_select"), ["A", { name: "B" }])).toEqual({
      ok: true,
      value: ["A", "B"],
    });
    expect(validatePropertyValue(prop("email"), "bad").ok).toBe(false);
    expect(validatePropertyValue(prop("email"), "a@b.co").ok).toBe(true);
    expect(validatePropertyValue(prop("url"), "javascript:alert(1)").ok).toBe(false);
    expect(validatePropertyValue(prop("url"), "https://example.com").ok).toBe(true);
    expect(validatePropertyValue(prop("phone"), "+55 44 99999-0000").ok).toBe(true);
    expect(validatePropertyValue(prop("date"), "2026-02-30").ok).toBe(true);
    expect(validatePropertyValue(prop("date"), "not-a-date").ok).toBe(false);
    expect(validatePropertyValue(prop("date"), { start: "2026-01-01", end: "2026-01-05" }).ok).toBe(true);
  });

  it("enforces read-only computed properties and relation constraints", () => {
    expect(validatePropertyValue(prop("formula"), 10).ok).toBe(false);
    expect(validatePropertyValue(prop("created_time"), "x").ok).toBe(false);
    expect(validatePropertyValue(prop("relation", { type: "single_property" }), ["a", "b"]).ok).toBe(false);
    expect(validatePropertyValue(prop("relation", { maxItems: 1 }), ["a"]).ok).toBe(true);
    expect(validatePropertyValue(prop("place"), { lat: 95, lng: 0 }).ok).toBe(false);
    expect(validatePropertyValue(prop("place"), { lat: -25.4, lng: -49.2 }).ok).toBe(true);
    for (const connectorType of ["google_drive_file", "figma_file", "github_pull_request", "zendesk_ticket"]) {
      expect(validatePropertyValue(prop(connectorType), "https://example.com/item").ok).toBe(true);
      expect(validatePropertyValue(prop(connectorType), "javascript:alert(1)").ok).toBe(false);
      expect(
        validatePropertyValue(prop(connectorType), { url: "https://example.com/item", title: "Linked item" }),
      ).toEqual({
        ok: true,
        value: { url: "https://example.com/item", title: "Linked item" },
      });
    }
  });

  it("validates record payloads and reports field errors", () => {
    const result = validateRecordProperties(
      [
        { id: "p1", name: "Name", type: "title" },
        { id: "p2", name: "Count", type: "number" },
      ],
      {
        Name: "Ok",
        Count: "nope",
        Extra: 1,
      },
    );
    expect(result.ok).toBe(false);
    expect(result.errors.Count).toBeDefined();
    expect(result.errors.Extra).toContain("Unknown property");
  });
});

describe("Databases - VFY-TC-012 bidirectional relations, self-relation and rollups", () => {
  const projectProps: PropertyDefinition[] = [
    { id: "name", name: "Name", type: "title" },
    { id: "budget", name: "Budget", type: "number" },
    {
      id: "tasks",
      name: "Tasks",
      type: "relation",
      config: { dataSourceId: "tasks", type: "dual_property", syncedPropertyId: "project" },
    },
    {
      id: "totalBudget",
      name: "Total Budget",
      type: "rollup",
      config: { relationPropertyId: "Tasks", targetPropertyId: "Estimate", function: "sum" },
    },
    {
      id: "formula",
      name: "Budget x2",
      type: "formula",
      config: { expression: 'prop("Total Budget") * 2' },
    },
  ];
  const taskProps: PropertyDefinition[] = [
    { id: "name", name: "Name", type: "title" },
    { id: "estimate", name: "Estimate", type: "number" },
    {
      id: "project",
      name: "Project",
      type: "relation",
      config: { dataSourceId: "projects", type: "dual_property", syncedPropertyId: "tasks" },
    },
    {
      id: "projectBudget",
      name: "Project Budget",
      type: "formula",
      config: { expression: 'prop("Project").first().prop("Budget")' },
    },
  ];
  const dataSources = new Map<string, DataSourceData>([
    [
      "projects",
      {
        id: "projects",
        databaseId: "db",
        name: "Projects",
        properties: projectProps,
        records: [
          { id: "pr1", properties: { Name: "Apollo", Budget: 1000, Tasks: ["t1", "t2"] } },
          { id: "pr2", properties: { Name: "Gemini", Budget: 500, Tasks: [] } },
        ],
      },
    ],
    [
      "tasks",
      {
        id: "tasks",
        databaseId: "db",
        name: "Tasks",
        properties: taskProps,
        records: [
          { id: "t1", properties: { Name: "Design", Estimate: 50, Project: ["pr1"] } },
          { id: "t2", properties: { Name: "Build", Estimate: 70, Project: ["pr1"] } },
        ],
      },
    ],
  ]);

  it("computes relations as page values, rollups and formulas", () => {
    const result = computeDataSourceRecords("projects", dataSources, {
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(result.rendered.get("pr1")?.["Total Budget"]).toBe(120);
    expect(result.rendered.get("pr1")?.["Budget x2"]).toBe(240);
    expect(result.rendered.get("pr2")?.["Total Budget"]).toBe(0);
    const tasks = computeDataSourceRecords("tasks", dataSources, {
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(tasks.rendered.get("t1")?.["Project Budget"]).toBe(1000);
    expect(tasks.errors.size).toBe(0);
  });

  it("implements rollup aggregation catalogue", () => {
    const values = [10, 20, 20, null];
    expect(computeRollup("count", values)).toBe(4);
    expect(computeRollup("count_values", values)).toBe(3);
    expect(computeRollup("empty", values)).toBe(1);
    expect(computeRollup("not_empty", values)).toBe(3);
    expect(computeRollup("unique", values)).toBe(2);
    expect(computeRollup("sum", values)).toBe(50);
    expect(computeRollup("average", values)).toBe(50 / 3);
    expect(computeRollup("median", values)).toBe(20);
    expect(computeRollup("min", values)).toBe(10);
    expect(computeRollup("max", values)).toBe(20);
    expect(computeRollup("range", values)).toBe(10);
    expect(computeRollup("percent_empty", values)).toBe(0.25);
    expect(computeRollup("show_unique", values)).toEqual(["10", "20"]);
    expect(computeRollup("checked", [true, false, true])).toBe(2);
    expect(computeRollup("percent_checked", [true, false])).toBe(0.5);
    expect(computeRollup("show_original", [1, 2])).toEqual([1, 2]);
    const dates = ["2026-01-01", "2026-03-01"];
    expect(computeRollup("earliest_date", dates)).toBe("2026-01-01T00:00:00.000Z");
    expect(computeRollup("latest_date", dates)).toBe("2026-03-01T00:00:00.000Z");
    expect(computeRollup("date_range", dates)).toEqual({
      start: "2026-01-01T00:00:00.000Z",
      end: "2026-03-01T00:00:00.000Z",
    });
  });

  it("isolates formula errors per record and detects formula cycles", () => {
    const cyclicProps: PropertyDefinition[] = [
      { id: "p1", name: "A", type: "formula", config: { expression: 'prop("B") + 1' } },
      { id: "p2", name: "B", type: "formula", config: { expression: 'prop("A") + 1' } },
    ];
    const cyclic = new Map<string, DataSourceData>([
      [
        "ds",
        {
          id: "ds",
          databaseId: "db",
          name: "Cyclic",
          properties: cyclicProps,
          records: [{ id: "r1", properties: {} }],
        },
      ],
    ]);
    const result = computeDataSourceRecords("ds", cyclic);
    expect(result.errors.get("r1")?.some((error) => error.code === "E_CYCLE")).toBe(true);
    const broken = new Map<string, DataSourceData>([
      [
        "ds",
        {
          id: "ds",
          databaseId: "db",
          name: "Broken",
          properties: [
            { id: "p1", name: "Good", type: "formula", config: { expression: "1 + 1" } },
            { id: "p2", name: "Bad", type: "formula", config: { expression: "1 / 0" } },
            { id: "p3", name: "Self", type: "formula", config: { expression: "id()" } },
          ],
          records: [{ id: "r1", properties: {} }],
        },
      ],
    ]);
    const brokenResult = computeDataSourceRecords("ds", broken);
    expect(brokenResult.rendered.get("r1")?.Good).toBe(2);
    expect(brokenResult.rendered.get("r1")?.Self).toBe("r1");
    expect(brokenResult.errors.get("r1")?.some((error) => error.code === "E_MATH")).toBe(true);
  });
});

describe("Databases - VFY-TC-023 view configuration and validation", () => {
  const viewProps: PropertyDefinition[] = [
    { id: "n", name: "Name", type: "title" },
    { id: "s", name: "Status", type: "status" },
    { id: "d", name: "Due", type: "date" },
    { id: "p", name: "Place", type: "place" },
  ];

  it("generates valid defaults for every view type", () => {
    for (const type of [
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
    ] as const) {
      const config = defaultViewConfig(type, viewProps);
      expect(validateViewConfig(config, viewProps), type).toEqual([]);
    }
  });

  it("allows unconfigured layouts and rejects invalid property references", () => {
    expect(validateViewConfig({ type: "board" }, viewProps)).toEqual([]);
    expect(
      validateViewConfig({ type: "board", boardGroupProperty: "Name" }, viewProps).some((error) =>
        error.includes("requires a property of type"),
      ),
    ).toBe(true);
    expect(
      validateViewConfig({ type: "calendar", dateProperty: "Name" }, viewProps).some((error) =>
        error.includes("requires a property of type"),
      ),
    ).toBe(true);
    expect(
      validateViewConfig({ type: "map", placeProperty: "Due" }, viewProps).some((error) =>
        error.includes("Location property"),
      ),
    ).toBe(true);
    expect(validateViewConfig({ type: "chart", chartType: "bar" }, viewProps)).toEqual([]);
    expect(validateViewConfig({ type: "chart", chartType: "radar" }, viewProps)).toContain("Invalid chartType");
    expect(validateViewConfig({ type: "chart", xAxis: "Missing" }, viewProps)).toContain(
      "xAxis references a nonexistent property: Missing",
    );
    expect(validateViewConfig({ type: "dashboard", widgets: [] }, viewProps)).toEqual([]);
    expect(validateViewConfig({ type: "dashboard", widgets: "invalid" as never }, viewProps)).toContain(
      "Dashboard widgets must be a list",
    );
    expect(
      validateViewConfig({ type: "form", form: { fields: ["Missing"] } }, viewProps).some((error) =>
        error.includes("Nonexistent form field"),
      ),
    ).toBe(true);
    expect(validateViewConfig({ type: "form", form: { fields: [] } }, viewProps)).toContain(
      "Form requires at least one field",
    );
    expect(
      validateViewConfig(
        { type: "table", subitemFilterScope: "parents_only", subitemDisplayMode: "flattened" },
        viewProps,
      ),
    ).toEqual([]);
    expect(validateViewConfig({ type: "table", subitemFilterScope: "invalid" as never }, viewProps)).toContain(
      "Invalid subitemFilterScope",
    );
    expect(validateViewConfig({ type: "table", subitemDisplayMode: "grid" as never }, viewProps)).toContain(
      "Invalid subitemDisplayMode",
    );
    expect(validateViewConfig({ type: "unknown" as never }, viewProps)[0]).toContain("Invalid view type");
  });
});

describe("Databases - Notion dashboard formulas, rollups and progress display parity", () => {
  it("computes relation rollups and formulas that call .first() on rollup values", () => {
    const datasources = new Map<string, DataSourceData>([
      [
        "questoes",
        {
          id: "questoes",
          databaseId: "db-questoes",
          name: "Questões",
          properties: [
            { id: "title", name: "Matérias", type: "title" },
            { id: "qtd", name: "Questões", type: "number" },
            { id: "meta", name: "Meta", type: "number" },
          ],
          records: [{ id: "r-math", properties: { Matérias: "Matemática", Questões: 10, Meta: 20 } }],
        },
      ],
      [
        "erradas",
        {
          id: "erradas",
          databaseId: "db-erradas",
          name: "Questões erradas",
          properties: [
            { id: "title", name: "Matérias", type: "title" },
            { id: "rel", name: "🗓️ QUESTÕES", type: "relation", config: { dataSourceId: "questoes" } },
            { id: "erradas-qtd", name: "Questões", type: "number" },
            {
              id: "feitas",
              name: "Feitas",
              type: "rollup",
              config: { relationPropertyId: "🗓️ QUESTÕES", targetPropertyId: "qtd", function: "show_original" },
            },
            {
              id: "taxa",
              name: "Taxa de Acertos",
              type: "formula",
              config: {
                expression: '((prop("Feitas").first() - prop("Questões")) / prop("Feitas").first())',
                display: "progress",
                numberFormat: "percent",
                precision: 0,
                maxValue: 1,
                showValue: true,
                color: "green",
              },
            },
          ],
          records: [{ id: "r-err", properties: { Matérias: "Matemática", "🗓️ QUESTÕES": ["r-math"], Questões: 4 } }],
        },
      ],
    ]);
    const computed = computeDataSourceRecords("erradas", datasources);
    expect(computed.errors.get("r-err")).toBeUndefined();
    expect(computed.rendered.get("r-err")?.Feitas).toEqual([10]);
    expect(computed.rendered.get("r-err")?.["Taxa de Acertos"]).toBe(0.6);
  });

  it("computes text-score totals, percent formatting, ifs chains and cross-source rollups", () => {
    const datasources = new Map<string, DataSourceData>([
      [
        "simulados",
        {
          id: "simulados",
          databaseId: "db-sim",
          name: "Simulados",
          properties: [
            { id: "title", name: "Prova", type: "title" },
            { id: "red", name: "Redação (0-1000)", type: "text" },
            { id: "ch", name: "CH (0-1000)", type: "text" },
            { id: "cn", name: "CN (0-1000)", type: "text" },
            { id: "lc", name: "LC (0-1000)", type: "text" },
            { id: "mt", name: "MT (0-1000)", type: "text" },
            {
              id: "nota",
              name: "Nota Total (0-5000)",
              type: "formula",
              config: {
                expression:
                  'toNumber(prop("LC (0-1000)")) + toNumber(prop("MT (0-1000)")) + toNumber(prop("CH (0-1000)")) + toNumber(prop("CN (0-1000)")) + toNumber(prop("Redação (0-1000)"))',
                display: "progress",
                maxValue: 5000,
                showValue: false,
                color: "green",
              },
            },
            {
              id: "pmax",
              name: "% do Máx.",
              type: "formula",
              config: {
                expression:
                  'if(empty(prop("Nota Total (0-5000)")), "0%", format(round(prop("Nota Total (0-5000)") / 5000 * 100, 1)) + "%")',
              },
            },
          ],
          records: [
            {
              id: "r-enem",
              properties: {
                Prova: "ENEM 2025",
                "Redação (0-1000)": "900",
                "CH (0-1000)": "600",
                "CN (0-1000)": "500",
                "LC (0-1000)": "400",
                "MT (0-1000)": "700",
              },
            },
          ],
        },
      ],
      [
        "desempenho",
        {
          id: "desempenho",
          databaseId: "db-des",
          name: "Desempenho",
          properties: [
            { id: "title", name: "Área", type: "title" },
            { id: "rel", name: "Prova", type: "relation", config: { dataSourceId: "simulados" } },
            {
              id: "roll-red",
              name: "Nota Redação",
              type: "rollup",
              config: { relationPropertyId: "Prova", targetPropertyId: "|RYL", function: "show_original" },
            },
            {
              id: "roll-ch",
              name: "Nota CH",
              type: "rollup",
              config: { relationPropertyId: "rel", targetPropertyId: "ch", function: "show_original" },
            },
            {
              id: "meu",
              name: "Meu Desempenho",
              type: "formula",
              config: {
                expression:
                  'ifs(prop("Área") == "Redação", toNumber(first(prop("Nota Redação"))), prop("Área") == "Ciências Humanas", toNumber(first(prop("Nota CH"))), 0)',
                display: "progress",
                maxValue: 1000,
                showValue: true,
                color: "green",
              },
            },
          ],
          records: [{ id: "r-red", properties: { Área: "Ciências Humanas", Prova: ["r-enem"] } }],
        },
      ],
    ]);
    const sim = computeDataSourceRecords("simulados", datasources);
    expect(sim.errors.get("r-enem")).toBeUndefined();
    expect(sim.rendered.get("r-enem")?.["Nota Total (0-5000)"]).toBe(3100);
    expect(sim.rendered.get("r-enem")?.["% do Máx."]).toBe("62%");
    const des = computeDataSourceRecords("desempenho", datasources);
    expect(des.errors.get("r-red")).toBeUndefined();
    expect(des.rendered.get("r-red")?.["Meu Desempenho"]).toBe(600);
  });

  it("validates, parses and filters verification properties", () => {
    const verification: PropertyDefinition = { id: "p-verification", name: "Verification", type: "verification" };
    expect(validatePropertyValue(verification, { state: "verified" })).toEqual({
      ok: true,
      value: { state: "verified" },
    });
    expect(validatePropertyValue(verification, { state: "unverified" })).toEqual({
      ok: true,
      value: { state: "unverified" },
    });
    expect(
      validatePropertyValue(verification, {
        state: "verified",
        date: { start: "2026-12-31" },
        verified_by: "Bryan",
      }),
    ).toEqual({
      ok: true,
      value: { state: "verified", date: "2026-12-31", verifiedBy: "Bryan" },
    });
    expect(validatePropertyValue(verification, { state: "maybe" }).ok).toBe(false);
    expect(validatePropertyValue(verification, { state: "verified", date: 42 }).ok).toBe(false);
    expect(validatePropertyValue(verification, "verified").ok).toBe(false);
    expect(validatePropertyValue(verification, [])).toMatchObject({ ok: false });
    expect(parseVerificationValue({ state: "verified", date: { start: "2026-05-01" } })).toEqual({
      state: "verified",
      date: "2026-05-01",
    });
    expect(parseVerificationValue(null)).toEqual({ state: "unverified" });

    const schema = [
      { id: "p-name", name: "Name", type: "title" as const },
      { id: "p-trust", name: "Trust", type: "verification" as const },
    ];
    const rows: RecordData[] = [
      { id: "v1", properties: { Name: "Verified doc", Trust: { state: "verified", date: "2026-12-31" } } },
      { id: "v2", properties: { Name: "Draft", Trust: { state: "unverified" } } },
    ];
    expect(matchesFilter({ property: "Trust", equals: "verified" }, rows[0]!, schema)).toBe(true);
    expect(matchesFilter({ property: "Trust", equals: "verified" }, rows[1]!, schema)).toBe(false);
    expect(matchesFilter({ property: "Trust", verification_is: "unverified" }, rows[1]!, schema)).toBe(true);
    expect(matchesFilter({ property: "Trust", verification_is_not: "verified" }, rows[1]!, schema)).toBe(true);
    expect(matchesFilter({ property: "Trust", does_not_equal: "verified" }, rows[0]!, schema)).toBe(false);
  });

  it("preserves files and place property values through computed records", () => {
    const filesProp: PropertyDefinition = { id: "p-files", name: "Attachments", type: "files" };
    const placeProp: PropertyDefinition = { id: "p-place", name: "Location", type: "place" };
    const files = [
      { name: "brief.pdf", fileId: "fil_1" },
      { name: "ref", url: "https://example.com/ref" },
    ];
    const place = { lat: -25.0945, lng: -50.1633, name: "Study café" };
    expect(validatePropertyValue(filesProp, files)).toEqual({ ok: true, value: files });
    expect(validatePropertyValue(filesProp, [{ name: "x", url: "javascript:alert(1)" }]).ok).toBe(false);
    expect(validatePropertyValue(placeProp, place)).toEqual({ ok: true, value: place });
    expect(validatePropertyValue(placeProp, { lat: 91, lng: 0 }).ok).toBe(false);
    const computed = computeDataSourceRecords(
      "ds",
      new Map([
        [
          "ds",
          {
            id: "ds",
            properties: [filesProp, placeProp],
            records: [{ id: "r1", properties: { Attachments: files, Location: place } }],
          },
        ],
      ]),
    );
    expect(computed.rendered.get("r1")).toEqual({ Attachments: files, Location: place });
  });
});
