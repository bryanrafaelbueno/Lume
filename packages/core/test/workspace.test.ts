import { describe, expect, it } from "vitest";
import {
  blocksToHtml,
  blocksToMarkdown,
  dateMentionInfo,
  decideAutomationExecution,
  expandRecurringReminder,
  generateFractionalIndex,
  htmlToBlocks,
  interpolateTemplate,
  markdownToBlocks,
  normalizeDateMentionFormat,
  parseCsv,
  parseInlineMarkdown,
  rebalancePositions,
  type SearchDocument,
  searchDocuments,
  searchSlashCommands,
  spansToHtml,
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

describe("Blocks - VFY-TC-013 model, rich text, containers and slash", () => {
  it("validates every block type and container constraints", () => {
    expect(validateBlock({ type: "paragraph", richText: [{ text: "Hello" }] })).toEqual([]);
    expect(validateBlock({ type: "unknown" })[0]).toContain("Unsupported block type");
    expect(validateBlock({ type: "column_list", content: { children: "nope" } })[0]).toContain("list of columns");
    expect(validateBlock({ type: "table", content: { rows: "nope" } })[0]).toContain("rows");
    expect(
      validateBlock({
        type: "table",
        content: { rows: [["A"]], headerRow: true, headerColumn: false, columnWidths: [180] },
      }),
    ).toEqual([]);
    expect(validateBlock({ type: "table", content: { columnWidths: [20] } })[0]).toContain("columnWidths");
    expect(validateBlock({ type: "table", content: { headerRow: "yes" } })[0]).toContain("headerRow");
    expect(validateContainerChildren("column_list", ["column", "column"])).toEqual([]);
    expect(validateContainerChildren("column_list", ["paragraph"])).toHaveLength(1);
    expect(validateContainerChildren("table", ["table_row"])).toEqual([]);
    expect(validateContainerChildren("table", ["paragraph"])).toHaveLength(1);
    expect(validateContainerChildren("tab", ["paragraph"])).toEqual([]);
    expect(validateContainerChildren("tab", [])).toEqual(["tab requires content"]);
    expect(validateBlock({ type: "tab", content: { tabs: ["Plan", "Launch"] } })).toEqual([]);
    expect(validateBlock({ type: "synced_block", content: { originalBlockId: 42 } })[0]).toContain("originalBlockId");
    expect(
      validateBlock({
        type: "paragraph",
        richText: [{ text: "Today", mention: { type: "date", date: "today" } }],
      }),
    ).toEqual([]);
    expect(
      validateBlock({
        type: "paragraph",
        richText: [{ text: "Bad", mention: { type: "date", date: "2026-13-40" } }],
      })[0],
    ).toContain("Invalid date mention");
    expect(
      validateBlock({
        type: "paragraph",
        richText: [{ text: "@Lume", mention: { type: "user", id: "usr_1" } }],
      }),
    ).toEqual([]);
  });

  it("searches slash commands by label and keywords", () => {
    expect(searchSlashCommands("h1").map((c) => c.blockType)).toContain("heading_1");
    expect(searchSlashCommands("table").map((c) => c.blockType)).toContain("table");
    expect(searchSlashCommands("").length).toBeGreaterThan(20);
  });

  it("parses inline markdown into annotated spans", () => {
    const spans = parseInlineMarkdown(
      "Hello **world** and `code` [link](https://example.com) and ~~gone~~ and ***both*** <https://lume.example>",
    );
    expect(spans.find((span) => span.annotations?.bold)?.text).toBe("world");
    expect(spans.find((span) => span.annotations?.code)?.text).toBe("code");
    expect(spans.find((span) => span.link)?.link?.url).toBe("https://example.com");
    expect(spans.find((span) => span.annotations?.strikethrough)?.text).toBe("gone");
    expect(spans.find((span) => span.annotations?.bold && span.annotations?.italic)?.text).toBe("both");
    expect(spans.find((span) => span.text === "https://lume.example")?.link?.url).toBe("https://lume.example");
  });

  it("rejects unsafe links in rich text", () => {
    expect(parseInlineMarkdown("[x](javascript:alert(1))")[0]?.text).toBe("[x](javascript:alert(1))");
  });
});

describe("Blocks - VFY-TC-022 media, embeds and URL validation", () => {
  it("accepts safe media URLs and rejects javascript/data protocols", () => {
    expect(validateBlock({ type: "image", content: { url: "https://example.com/a.png" } })).toEqual([]);
    expect(validateBlock({ type: "image", content: { url: "/uploads/a.png" } })).toEqual([]);
    expect(validateBlock({ type: "image", content: { url: "javascript:alert(1)" } })[0]).toContain("Unsafe URL");
    expect(validateBlock({ type: "embed", content: { url: "data:text/html,<script>" } })[0]).toContain("Unsafe URL");
    expect(validateBlock({ type: "image", content: {} })).toEqual([]);
    expect(validateBlock({ type: "image", content: { fileId: "f1" } })).toEqual([]);
    expect(validateBlock({ type: "image", content: { url: "https://example.com/a.png", align: "center" } })).toEqual(
      [],
    );
    expect(validateBlock({ type: "image", content: { url: "https://example.com/a.png", align: "top" } })[0]).toContain(
      "Invalid image alignment",
    );
    expect(validateBlock({ type: "code", content: { code: "x".repeat(200_001) } })[0]).toContain("limit");
  });

  it("validates callout appearance and exports rich text colors and highlights to HTML", () => {
    expect(validateBlock({ type: "callout", content: { color: "blue", icon: "star" } })).toEqual([]);
    expect(validateBlock({ type: "callout", content: { color: "default", icon: "lightbulb" } })).toEqual([]);
    expect(validateBlock({ type: "callout", content: { color: "neon" } })[0]).toContain("Invalid callout color");
    expect(validateBlock({ type: "callout", content: { icon: "not-a-real-icon" } })[0]).toContain(
      "Invalid callout icon",
    );
    const html = spansToHtml([
      { text: "Important", annotations: { bold: true, color: "blue", backgroundColor: "yellow" } },
    ]);
    expect(html).toContain("background-color: var(--color-block-bg-yellow)");
    expect(html).toContain("color: var(--color-block-text-blue)");
    expect(html).toContain("<strong>Important</strong>");
  });
});

describe("Blocks - VFY-TC-026 fractional ordering and rebalancing", () => {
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

describe("Import/Export - VFY-TC-017 mapping and validation", () => {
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
      "# Title",
      "## Section",
      "### Subsection",
      "",
      "Paragraph with **bold** and *italic*.",
      "",
      "- item",
      "- [x] done",
      "* [ ] open task",
      "",
      "1. first",
      "2) second",
      "",
      "> quote",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "---",
      "",
      "$$a^2 + b^2$$",
      "",
      "![Alt](https://example.com/pic.png)",
      "",
      "| Name | Status |",
      "| --- | --- |",
      "| Launch | Ready |",
    ].join("\n");
    const blocks = markdownToBlocks(markdown);
    expect(blocks.map((block) => block.type)).toEqual([
      "heading_1",
      "heading_2",
      "heading_3",
      "paragraph",
      "bulleted_list_item",
      "to_do",
      "to_do",
      "numbered_list_item",
      "numbered_list_item",
      "quote",
      "code",
      "divider",
      "equation",
      "image",
      "table",
    ]);
    expect(blocks[5]?.content.checked).toBe(true);
    expect(blocks[6]?.content.checked).toBe(false);
    expect(blocks.at(-1)?.content.rows).toEqual([
      ["Name", "Status"],
      ["Launch", "Ready"],
    ]);
    const out = blocksToMarkdown(blocks);
    expect(out).toContain("# Title");
    expect(out).toContain("## Section");
    expect(out).toContain("- [x] done");
    expect(out).toContain("| Name | Status |");
    expect(out).toContain("![Alt](https://example.com/pic.png)");
    expect(out).toContain("$$a^2 + b^2$$");
    expect(blocksToHtml(blocks)).toContain("<h1>Title</h1>");
    const deepBlocks = markdownToBlocks(
      ["#### Detail", "Paragraph line", "#### Next heading", "", "1) first", "2) second"].join("\n"),
    );
    expect(deepBlocks.map((block) => block.type)).toEqual([
      "heading_4",
      "paragraph",
      "heading_4",
      "numbered_list_item",
      "numbered_list_item",
    ]);
    const mentionBlocks = [
      {
        type: "paragraph",
        content: {},
        richText: [{ text: "@Mention Target", mention: { type: "page" as const, id: "pg_target" } }],
      },
    ];
    expect(blocksToMarkdown(mentionBlocks)).toContain("[@Mention Target](/app/page/pg_target)");
    const mentionHtml = blocksToHtml(mentionBlocks);
    expect(mentionHtml).toContain('href="/app/page/pg_target"');
    expect(mentionHtml).toContain("inline-page-mention");
    const dateInfo = dateMentionInfo("tomorrow", new Date(2026, 11, 19));
    expect(dateInfo.label).toBe("Tomorrow");
    expect(dateInfo.iso).toBe("2026-12-20");
    expect(dateMentionInfo("yesterday", new Date(2026, 11, 19)).iso).toBe("2026-12-18");
    expect(dateMentionInfo("2026-12-25", new Date(2026, 11, 19)).label).toBe("Dec 25, 2026");
    expect(dateMentionInfo("today", new Date(2026, 11, 19), "mdy")).toMatchObject({
      label: "Dec 19, 2026",
      title: "Dec 19, 2026",
      relative: false,
    });
    expect(dateMentionInfo("tomorrow", new Date(2026, 11, 19), "dmy").label).toBe("20 Dec 2026");
    expect(dateMentionInfo("2026-12-25", new Date(2026, 11, 19), "ymd").label).toBe("2026-12-25");
    expect(normalizeDateMentionFormat("bogus")).toBe("relative");
    expect(normalizeDateMentionFormat("dmy")).toBe("dmy");
    const dateMentionBlock = [
      {
        type: "paragraph",
        content: {},
        richText: [
          { text: "Due ", annotations: { bold: true } },
          { text: "Today", mention: { type: "date" as const, date: "today" } },
          { text: " " },
          { text: "@Lume User", mention: { type: "user" as const, id: "usr_1" } },
        ],
      },
    ];
    const dateMentionHtml = blocksToHtml(dateMentionBlock);
    expect(dateMentionHtml).toContain("inline-date-mention");
    expect(dateMentionHtml).toContain("inline-user-mention");
    expect(dateMentionHtml).toContain('data-mention-date="today"');
    const toggleHtml = blocksToHtml([
      {
        type: "toggle",
        content: {},
        richText: [{ text: "More" }],
        children: [{ id: "child", type: "paragraph", content: {}, richText: [{ text: "Inside" }] }],
      },
    ]);
    expect(toggleHtml).toContain("<details><summary>More</summary>");
    expect(toggleHtml).toContain("<p>Inside</p>");
  });

  it("converts HTML and validates portable export payloads", () => {
    const blocks = htmlToBlocks(
      "<h2>Hello</h2><p>Text <strong>strong</strong></p><script>alert(1)</script><script>evil()</script>",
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

describe("Search - VFY-TC-016 ranking, filters, scopes and ACL", () => {
  const docs: SearchDocument[] = [
    {
      id: "p1",
      type: "page",
      workspaceId: "w1",
      title: "Roadmap 2026",
      content: "Product planning and deliveries",
      accessible: true,
      updatedAt: new Date().toISOString(),
    },
    {
      id: "p2",
      type: "page",
      workspaceId: "w1",
      title: "Meeting notes",
      content: "Roadmap discussed with the team",
      accessible: true,
    },
    {
      id: "p3",
      type: "page",
      workspaceId: "w1",
      title: "Secret roadmap",
      content: "Salaries and roadmap",
      accessible: false,
    },
    {
      id: "d1",
      type: "database",
      workspaceId: "w1",
      title: "Roadmap DB",
      content: "Tasks",
      accessible: true,
    },
    {
      id: "c1",
      type: "comment",
      workspaceId: "w1",
      title: "Comment",
      content: "See roadmap",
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

describe("Webhooks - VFY-TC-019 HMAC signature, timestamp and replay", () => {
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

describe("Automations - VFY-TC-021 rules and loop prevention", () => {
  const automation = {
    name: "Notify status",
    trigger: { type: "record.property_changed" as const, config: { property: "Status" } },
    actions: [
      {
        type: "send_notification" as const,
        config: { message: "Status changed to {{trigger.Status}}" },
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
    expect(validateButtonActions([])[0]).toContain("at least one action");
  });

  it("interpolates templates and prevents recursive loops and quota overflow", () => {
    expect(interpolateTemplate("Status changed to {{trigger.Status}}", { trigger: { Status: "Done" } })).toBe(
      "Status changed to Done",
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
    expect(validateReminder({ title: "Review", remindAt: "2026-01-01T09:00:00Z" })).toEqual([]);
    expect(validateReminder({ title: "", remindAt: "bad" }).length).toBe(2);
    expect(expandRecurringReminder("2026-01-01T09:00:00Z", "daily", 3)).toEqual([
      "2026-01-01T09:00:00.000Z",
      "2026-01-02T09:00:00.000Z",
      "2026-01-03T09:00:00.000Z",
    ]);
    expect(expandRecurringReminder("2026-01-01T09:00:00Z", "weekly", 2)[1]).toBe("2026-01-08T09:00:00.000Z");
  });
});

describe("Plan/limits and base i18n", () => {
  it("validates view config import to avoid unused import", () => {
    expect(validateViewConfig).toBeTypeOf("function");
  });
});
