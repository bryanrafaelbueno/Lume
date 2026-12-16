import { describe, expect, it } from "vitest";
import {
  blocksToHtml,
  blocksToMarkdown,
  decideAutomationExecution,
  expandRecurringReminder,
  generateFractionalIndex,
  htmlToBlocks,
  interpolateTemplate,
  markdownToBlocks,
  parseCsv,
  parseInlineMarkdown,
  rebalancePositions,
  type SearchDocument,
  searchDocuments,
  searchSlashCommands,
  toCsv,
  validateAutomation,
  validateBlock,
  validateButtonActions,
  validateContainerChildren,
  validatePortableExport,
  validateReminder,
  validateViewConfig,
} from "../src";
import {
  buildWebhookEnvelope,
  nextAttemptAt as nextWebhookAttemptAt,
  retryDelayMs,
  shouldRetry,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSignature as verifyWebhook,
  verifyWebhookSignature,
} from "../src/webhooks";

describe("Blocos — VFY-TC-013 modelo, rich text, containers e slash", () => {
  it("validates every block type and container constraints", () => {
    expect(validateBlock({ type: "paragraph", richText: [{ text: "Olá" }] })).toEqual([]);
    expect(validateBlock({ type: "unknown" })[0]).toContain("não suportado");
    expect(validateBlock({ type: "column_list", content: { children: "nope" } })[0]).toContain("lista de colunas");
    expect(validateBlock({ type: "table", content: { rows: "nope" } })[0]).toContain("linhas");
    expect(validateContainerChildren("column_list", ["column", "column"])).toEqual([]);
    expect(validateContainerChildren("column_list", ["paragraph"])).toHaveLength(1);
    expect(validateContainerChildren("table", ["table_row"])).toEqual([]);
    expect(validateContainerChildren("table", ["paragraph"])).toHaveLength(1);
  });

  it("searches slash commands by label and keywords", () => {
    expect(searchSlashCommands("h1").map((c) => c.blockType)).toContain("heading_1");
    expect(searchSlashCommands("tabela").map((c) => c.blockType)).toContain("table");
    expect(searchSlashCommands("").length).toBeGreaterThan(20);
  });

  it("parses inline markdown into annotated spans", () => {
    const spans = parseInlineMarkdown("Olá **mundo** e `código` [link](https://example.com)");
    expect(spans.find((span) => span.annotations?.bold)?.text).toBe("mundo");
    expect(spans.find((span) => span.annotations?.code)?.text).toBe("código");
    expect(spans.find((span) => span.link)?.link?.url).toBe("https://example.com");
  });

  it("rejects unsafe links in rich text", () => {
    expect(parseInlineMarkdown("[x](javascript:alert(1))")[0]?.text).toBe("[x](javascript:alert(1))");
  });
});

describe("Blocos — VFY-TC-022 validação de mídia, embeds e URLs", () => {
  it("accepts safe media URLs and rejects javascript/data protocols", () => {
    expect(validateBlock({ type: "image", content: { url: "https://example.com/a.png" } })).toEqual([]);
    expect(validateBlock({ type: "image", content: { url: "/uploads/a.png" } })).toEqual([]);
    expect(validateBlock({ type: "image", content: { url: "javascript:alert(1)" } })[0]).toContain("insegura");
    expect(validateBlock({ type: "embed", content: { url: "data:text/html,<script>" } })[0]).toContain("insegura");
    expect(validateBlock({ type: "image", content: {} })[0]).toContain("URL ou fileId");
    expect(validateBlock({ type: "image", content: { fileId: "f1" } })).toEqual([]);
    expect(validateBlock({ type: "code", content: { code: "x".repeat(200_001) } })[0]).toContain("limite");
  });
});

describe("Blocos — VFY-TC-026 ordenação fracionária e rebalanceamento", () => {
  it("generates keys strictly between neighbors", () => {
    let previous: string | null = null;
    const keys: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const key = generateFractionalIndex(previous, null);
      if (previous !== null) expect(key > previous).toBe(true);
      keys.push(key);
      previous = key;
    }
    expect([...keys].sort()).toEqual(keys);
    const first = generateFractionalIndex(null, null);
    const before = generateFractionalIndex(null, first);
    const after = generateFractionalIndex(first, null);
    expect(before < first).toBe(true);
    expect(after > first).toBe(true);
    let left = "A";
    let right = "B";
    for (let index = 0; index < 20; index += 1) {
      const middle = generateFractionalIndex(left, right);
      expect(middle > left).toBe(true);
      expect(middle < right).toBe(true);
      if (index % 2 === 0) left = middle;
      else right = middle;
    }
    expect(() => generateFractionalIndex("B", "A")).toThrow();
  });

  it("rebalances an arbitrary number of positions", () => {
    for (const count of [1, 5, 20, 100]) {
      const positions = rebalancePositions(count);
      expect(positions).toHaveLength(count);
      expect(new Set(positions).size).toBe(count);
      expect([...positions].sort()).toEqual(positions);
    }
  });
});

describe("Import/Export — VFY-TC-017 mapeamento e validação", () => {
  it("parses and serializes CSV including quotes and commas", () => {
    const csv = 'Name,Notes,Points\n"Alpha, Inc","Line 1\nLine 2",10\nBeta,"Say ""hi""",20\n';
    const parsed = parseCsv(csv);
    expect(parsed.headers).toEqual(["Name", "Notes", "Points"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toEqual({ Name: "Alpha, Inc", Notes: "Line 1\nLine 2", Points: "10" });
    expect(parsed.rows[1]?.Notes).toBe('Say "hi"');
    const roundTrip = parseCsv(toCsv(parsed.rows, parsed.headers));
    expect(roundTrip.rows).toEqual(parsed.rows);
    expect(() => parseCsv("A,A\n1,2")).toThrow();
    expect(() => parseCsv('A,B\n"unclosed,2')).toThrow();
  });

  it("round-trips Markdown to blocks and back", () => {
    const markdown = [
      "# Título",
      "",
      "Parágrafo com **negrito** e *itálico*.",
      "",
      "- item",
      "- [x] feito",
      "",
      "1. primeiro",
      "",
      "> citação",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "---",
      "",
      "$$a^2 + b^2$$",
    ].join("\n");
    const blocks = markdownToBlocks(markdown);
    expect(blocks.map((block) => block.type)).toEqual([
      "heading_1",
      "paragraph",
      "bulleted_list_item",
      "to_do",
      "numbered_list_item",
      "quote",
      "code",
      "divider",
      "equation",
    ]);
    expect(blocks[3]?.content.checked).toBe(true);
    const out = blocksToMarkdown(blocks);
    expect(out).toContain("# Título");
    expect(out).toContain("- [x] feito");
    expect(out).toContain("$$a^2 + b^2$$");
    expect(blocksToHtml(blocks)).toContain("<h1>Título</h1>");
  });

  it("converts HTML and validates portable export payloads", () => {
    const blocks = htmlToBlocks(
      "<h2>Olá</h2><p>Texto <strong>forte</strong></p><script>alert(1)</script><script>evil()</script>",
    );
    expect(blocks[0]?.type).toBe("heading_2");
    expect(blocks[1]?.type).toBe("paragraph");
    expect(JSON.stringify(blocks)).not.toContain("evil");
    const valid = {
      format: "lume-portable-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      workspace: { id: "w1", name: "W" },
      pages: [
        {
          id: "p1",
          title: "T",
          parentId: null,
          blocks: [{ type: "paragraph", richText: [{ text: "ok" }], content: {} }],
        },
      ],
    };
    expect(validatePortableExport(valid)).toEqual([]);
    const invalid = {
      ...valid,
      format: "other",
      pages: [
        {
          id: "p1",
          title: "T",
          parentId: null,
          blocks: [
            {
              type: "paragraph",
              richText: [{ text: "x", link: { url: "javascript:alert(1)" } }],
              content: {},
            },
          ],
        },
      ],
    };
    expect(validatePortableExport(invalid).length).toBeGreaterThanOrEqual(2);
  });
});

describe("Busca — VFY-TC-016 ranking, filtros, escopos e ACL", () => {
  const docs: SearchDocument[] = [
    {
      id: "p1",
      type: "page",
      workspaceId: "w1",
      title: "Roadmap 2026",
      content: "Planejamento de produto e entregas",
      accessible: true,
      updatedAt: new Date().toISOString(),
    },
    {
      id: "p2",
      type: "page",
      workspaceId: "w1",
      title: "Notas de reunião",
      content: "Roadmap discutido com o time",
      accessible: true,
    },
    {
      id: "p3",
      type: "page",
      workspaceId: "w1",
      title: "Roadmap secreto",
      content: "Salários e roadmap",
      accessible: false,
    },
    {
      id: "d1",
      type: "database",
      workspaceId: "w1",
      title: "Roadmap DB",
      content: "Tarefas",
      accessible: true,
    },
    {
      id: "c1",
      type: "comment",
      workspaceId: "w1",
      title: "Comentário",
      content: "Ver roadmap",
      accessible: true,
    },
  ];

  it("ranks title matches above content matches and excludes inaccessible docs", () => {
    const response = searchDocuments(docs, { text: "roadmap" });
    expect(response.results.map((hit) => hit.document.id)).not.toContain("p3");
    expect(response.results[0]?.document.id).toBe("p1");
    expect(response.results.findIndex((hit) => hit.document.id === "d1")).toBeLessThan(
      response.results.findIndex((hit) => hit.document.id === "c1"),
    );
  });

  it("filters by type, scope and paginates with cursor", () => {
    expect(
      searchDocuments(docs, { text: "roadmap", types: ["database"] }).results.map((hit) => hit.document.id),
    ).toEqual(["d1"]);
    expect(
      searchDocuments(docs, { text: "", scope: "recent", recentIds: ["c1", "p1"] }).results.map(
        (hit) => hit.document.id,
      ),
    ).toEqual(["c1", "p1"]);
    expect(
      searchDocuments(docs, { text: "", scope: "favorites", favoriteIds: ["p2"] }).results.map(
        (hit) => hit.document.id,
      ),
    ).toEqual(["p2"]);
    const page = searchDocuments(docs, { text: "roadmap", limit: 1 });
    expect(page.results).toHaveLength(1);
    expect(page.nextCursor).toBeTruthy();
    const second = searchDocuments(docs, { text: "roadmap", limit: 1, cursor: page.nextCursor });
    expect(second.results).toHaveLength(1);
    expect(second.results[0]?.document.id).not.toBe(page.results[0]?.document.id);
  });
});

describe("Webhooks — VFY-TC-019 assinatura HMAC, timestamp e replay", () => {
  const secret = "whsec_test_secret";
  const body = JSON.stringify(
    buildWebhookEnvelope({
      id: "evt_1",
      type: "page.created",
      workspaceId: "w1",
      data: { id: "p1" },
    }),
  );
  const timestamp = "1700000000";
  const signature = signWebhookPayload(secret, timestamp, body);

  it("accepts a valid signature within tolerance and rejects tampering", () => {
    const headers = {
      "x-lume-signature": signature,
      "x-lume-timestamp": timestamp,
      "x-lume-delivery": "evt_1",
    };
    expect(
      verifyWebhookSignature(headers, body, secret, {
        now: 1_700_000_000_000,
        seenDeliveryIds: new Set(),
      }).valid,
    ).toBe(true);
    expect(verifyWebhookSignature(headers, `${body} `, secret, { now: 1_700_000_000_000 }).reason).toBe(
      "invalid_signature",
    );
    expect(
      verifyWebhookSignature({ ...headers, "x-lume-timestamp": "1700000001" }, body, secret, {
        now: 1_700_000_000_000,
      }).reason,
    ).toBe("invalid_signature");
    expect(verifyWebhookSignature({}, body, secret).reason).toBe("missing_headers");
  });

  it("enforces replay tolerance and delivery deduplication", () => {
    const oldHeaders = {
      "x-lume-signature": signWebhookPayload(secret, "1600000000", body),
      "x-lume-timestamp": "1600000000",
    };
    expect(verifyWebhookSignature(oldHeaders, body, secret, { now: 1_700_000_000_000 }).reason).toBe(
      "timestamp_out_of_tolerance",
    );
    const seen = new Set<string>();
    const headers = {
      ...{ "x-lume-signature": signature, "x-lume-timestamp": timestamp },
      "x-lume-delivery": "evt_1",
    };
    expect(
      verifyWebhookSignature(headers, body, secret, {
        now: 1_700_000_000_000,
        seenDeliveryIds: seen,
      }).valid,
    ).toBe(true);
    expect(
      verifyWebhookSignature(headers, body, secret, {
        now: 1_700_000_000_000,
        seenDeliveryIds: seen,
      }).reason,
    ).toBe("replay");
  });

  it("blocks private webhook destinations and computes retry backoff/DLQ", () => {
    expect(validateWebhookUrl("http://169.254.169.254/latest/meta-data")).toContain("SSRF");
    expect(validateWebhookUrl("http://localhost:8080/hook")).toContain("SSRF");
    expect(validateWebhookUrl("https://hooks.example.com/lume")).toBeNull();
    expect(validateWebhookUrl("ftp://example.com")).toContain("http");
    expect(retryDelayMs(1)).toBeLessThan(retryDelayMs(2));
    expect(shouldRetry(7)).toBe(true);
    expect(shouldRetry(8)).toBe(false);
    expect(Date.parse(nextWebhookAttemptAt(3))).toBeGreaterThan(Date.now());
  });

  it("supports verification helper via subpath export", () => {
    const headers = { "x-lume-signature": signature, "x-lume-timestamp": timestamp };
    expect(verifyWebhook(headers, body, secret, { now: 1_700_000_000_000 }).valid).toBe(true);
  });
});

describe("Automações — VFY-TC-021 regras e prevenção de loops", () => {
  const automation = {
    name: "Notificar status",
    trigger: { type: "record.property_changed" as const, config: { property: "Status" } },
    actions: [
      {
        type: "send_notification" as const,
        config: { message: "Status mudou para {{trigger.Status}}" },
      },
      { type: "edit_property" as const, config: { property: "Notified", value: true } },
    ],
  };

  it("validates automation definitions and button actions", () => {
    expect(validateAutomation(automation)).toEqual({ ok: true, errors: [] });
    const invalid = validateAutomation({
      name: "",
      trigger: { type: "unknown" as never },
      actions: [{ type: "open_url", config: { url: "javascript:alert(1)" } }],
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(3);
    expect(validateButtonActions([{ type: "open_url", config: { url: "https://example.com" } }])).toEqual([]);
    expect(validateButtonActions([{ type: "open_url", config: { url: "javascript:x" } }])).toHaveLength(1);
    expect(validateButtonActions([])[0]).toContain("ao menos uma ação");
  });

  it("interpolates templates and prevents recursive loops and quota overflow", () => {
    expect(interpolateTemplate("Status mudou para {{trigger.Status}}", { trigger: { Status: "Done" } })).toBe(
      "Status mudou para Done",
    );
    expect(interpolateTemplate("{{missing}}", {})).toBe("");
    expect(interpolateTemplate("{{now}}", { now: new Date("2026-01-01T00:00:00Z") })).toBe("2026-01-01T00:00:00.000Z");
    const event = {
      type: "record.property_changed" as const,
      record: { Status: "Done" },
      previous: { Status: "Todo" },
      changedProperty: "Status",
    };
    expect(
      decideAutomationExecution(automation, event, {
        chainDepth: 0,
        runsInWindow: 0,
        maxRunsPerWindow: 100,
      }),
    ).toEqual({ allowed: true });
    expect(
      decideAutomationExecution(automation, event, {
        chainDepth: 3,
        runsInWindow: 0,
        maxRunsPerWindow: 100,
      }).reason,
    ).toBe("loop");
    expect(
      decideAutomationExecution(automation, event, {
        chainDepth: 0,
        runsInWindow: 100,
        maxRunsPerWindow: 100,
      }).reason,
    ).toBe("quota");
    expect(
      decideAutomationExecution({ ...automation, enabled: false }, event, {
        chainDepth: 0,
        runsInWindow: 0,
        maxRunsPerWindow: 100,
      }).reason,
    ).toBe("disabled");
    expect(
      decideAutomationExecution(
        automation,
        { ...event, changedProperty: "Other" },
        { chainDepth: 0, runsInWindow: 0, maxRunsPerWindow: 100 },
      ).reason,
    ).toBe("no_match");
  });

  it("validates reminders and expands recurrence", () => {
    expect(validateReminder({ title: "Revisar", remindAt: "2026-01-01T09:00:00Z" })).toEqual([]);
    expect(validateReminder({ title: "", remindAt: "bad" }).length).toBe(2);
    expect(expandRecurringReminder("2026-01-01T09:00:00Z", "daily", 3)).toEqual([
      "2026-01-01T09:00:00.000Z",
      "2026-01-02T09:00:00.000Z",
      "2026-01-03T09:00:00.000Z",
    ]);
    expect(expandRecurringReminder("2026-01-01T09:00:00Z", "weekly", 2)[1]).toBe("2026-01-08T09:00:00.000Z");
  });
});

describe("Plano/limites e i18n de base", () => {
  it("validates view config import to avoid unused import", () => {
    expect(validateViewConfig).toBeTypeOf("function");
  });
});
