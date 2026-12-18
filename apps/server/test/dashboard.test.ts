import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Dashboard User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", allowPrivateWebhooks: true }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Dashboard databases - row buttons, progress formulas and add-record buttons", () => {
  it("runs increment, decrement and reset button properties and evaluates a progress formula", async () => {
    const session = await register(`dashboard-${Date.now()}@example.com`);
    const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "Study Dashboard" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers,
      payload: {
        name: "Questions",
        properties: [
          { name: "Name", type: "title" },
          { name: "Questions", type: "number" },
          { name: "Goal", type: "number" },
          { name: "Status", type: "status", config: { options: ["Not started", "In progress", "Done"] } },
          {
            name: "Progress",
            type: "formula",
            config: { expression: 'prop("Questions") / prop("Goal") * 100', display: "progress" },
          },
          {
            name: "Add",
            type: "button",
            config: { action: "increment", targetProperty: "Questions", step: 1 },
          },
          {
            name: "Subtract",
            type: "button",
            config: { action: "decrement", targetProperty: "Questions", step: 1 },
          },
          {
            name: "Reset",
            type: "button",
            config: { action: "reset", targetProperty: "Questions" },
          },
        ],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const database = (
      created.json() as {
        database: {
          database: { id: string };
          dataSources: Array<{
            id: string;
            properties: Array<{ id: string; name: string; type: string; config: Record<string, unknown> }>;
          }>;
        };
      }
    ).database;
    const dataSource = database.dataSources[0]!;
    const property = (name: string) => dataSource.properties.find((item) => item.name === name)!;
    const addButton = property("Add");
    const subtractButton = property("Subtract");
    const resetButton = property("Reset");
    expect(property("Progress").config.display).toBe("progress");

    const recordCreate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSource.id}/records`,
      headers,
      payload: { properties: { Name: "Math", Questions: 0, Goal: 10, Status: "Not started" } },
    });
    expect(recordCreate.statusCode, recordCreate.body).toBe(201);
    const recordId = (recordCreate.json() as { record: { id: string } }).record.id;

    const press = async (propertyId: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/records/${recordId}/buttons/${propertyId}`,
        headers,
        payload: {},
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json() as {
        record: { properties: Record<string, unknown> };
        properties: Record<string, unknown>;
      };
    };

    let result = await press(addButton.id);
    expect(result.record.properties.Questions).toBe(1);
    expect(result.properties.Progress).toBeCloseTo(10);
    result = await press(addButton.id);
    expect(result.record.properties.Questions).toBe(2);
    expect(result.properties.Progress).toBeCloseTo(20);
    result = await press(subtractButton.id);
    expect(result.record.properties.Questions).toBe(1);
    expect(result.properties.Progress).toBeCloseTo(10);
    result = await press(resetButton.id);
    expect(result.record.properties.Questions).toBe(0);
    expect(result.properties.Progress).toBeCloseTo(0);

    // Button blocks can add rows to a database (for example, an activity log).
    const pageCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers,
      payload: { title: "Dashboard" },
    });
    expect(pageCreate.statusCode, pageCreate.body).toBe(201);
    const pageId = (pageCreate.json() as { page: { id: string } }).page.id;
    const blockCreate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers,
      payload: {
        type: "button",
        content: {
          actions: [{ type: "add_record", config: { databaseId: database.database.id, title: "Log entry" } }],
        },
        richText: [{ text: "Add line to LOG" }],
      },
    });
    expect(blockCreate.statusCode, blockCreate.body).toBe(201);
    const blockId = (blockCreate.json() as { block: { id: string } }).block.id;
    const execute = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/buttons/${blockId}/execute`,
      headers,
      payload: {},
    });
    expect(execute.statusCode, execute.body).toBe(200);
    const executed = execute.json() as { results: Array<{ type: string; result?: { recordId?: string } }> };
    expect(executed.results[0]?.type).toBe("add_record");
    expect(executed.results[0]?.result?.recordId).toBeTruthy();
    const list = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${dataSource.id}/records?limit=100`,
      headers: { cookie: session.cookie },
    });
    expect(JSON.stringify(list.json())).toContain("Log entry");

    const replaced = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/ai/apply`,
      headers,
      payload: { markdown: "# Plan\n\n- One\n- Two", mode: "replace" },
    });
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(replaced.json()).toMatchObject({ ok: true, mode: "replace", blocks: 3 });
    const pageAfterReplace = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: session.cookie },
    });
    expect(pageAfterReplace.statusCode, pageAfterReplace.body).toBe(200);
    const blocksAfterReplace = (pageAfterReplace.json() as { blocks: Array<{ type: string }> }).blocks;
    expect(blocksAfterReplace.map((block) => block.type)).toEqual([
      "heading_1",
      "bulleted_list_item",
      "bulleted_list_item",
    ]);
    expect(JSON.stringify(blocksAfterReplace)).toContain("Plan");
    const appended = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/ai/apply`,
      headers,
      payload: { markdown: "## Extra\n\n1. First", mode: "append" },
    });
    expect(appended.statusCode, appended.body).toBe(200);
    expect(appended.json()).toMatchObject({ ok: true, mode: "append", blocks: 2 });
    const pageAfterAppend = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: session.cookie },
    });
    const blocksAfterAppend = (pageAfterAppend.json() as { blocks: Array<{ type: string }> }).blocks;
    expect(blocksAfterAppend.map((block) => block.type)).toEqual([
      "heading_1",
      "bulleted_list_item",
      "bulleted_list_item",
      "heading_2",
      "numbered_list_item",
    ]);
  });

  it("supports the full Notion-style button action set with confirmation, variables, webhooks and database edits", async () => {
    const session = await register(`button-actions-${Date.now()}@example.com`);
    const headers = { cookie: session.cookie, "x-csrf-token": session.csrf };
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "Button Actions" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const dbCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers,
      payload: {
        name: "Tasks DB",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "status", config: { options: ["Todo", "Done"] } },
          { name: "Points", type: "number" },
        ],
      },
    });
    expect(dbCreate.statusCode, dbCreate.body).toBe(201);
    const bundle = (
      dbCreate.json() as {
        database: {
          database: { id: string };
          dataSources: Array<{ id: string; properties: Array<{ name: string }> }>;
        };
      }
    ).database;
    const databaseId = bundle.database.id;
    const dataSourceId = bundle.dataSources[0]!.id;
    for (const [name, status, points] of [
      ["Task A", "Todo", 1],
      ["Task B", "Done", 2],
    ] as const) {
      const created = await built.app.inject({
        method: "POST",
        url: `/api/data-sources/${dataSourceId}/records`,
        headers,
        payload: { properties: { Name: name, Status: status, Points: points } },
      });
      expect(created.statusCode, created.body).toBe(201);
    }
    const pageCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers,
      payload: { title: "Actions Page" },
    });
    expect(pageCreate.statusCode, pageCreate.body).toBe(201);
    const pageId = (pageCreate.json() as { page: { id: string } }).page.id;

    const webhookEvents: Array<{ body: string; contentType: string | undefined }> = [];
    const webhookServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        webhookEvents.push({ body, contentType: req.headers["content-type"] });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ received: true }));
      });
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, "127.0.0.1", () => resolve()));
    const address = webhookServer.address();
    if (!address || typeof address === "string") throw new Error("missing webhook port");
    try {
      const actions = [
        {
          type: "define_variables",
          config: {
            variables: [
              { name: "greeting", value: "Hello {{user.name}}", formula: false },
              { name: "total", value: "2 + 3", formula: true },
            ],
          },
        },
        {
          type: "show_confirmation",
          config: { message: "Proceed {{greeting}}?" },
        },
        {
          type: "insert_blocks",
          config: { template: "## Added heading\n\n- One\n\n- Two", placement: "above" },
        },
        {
          type: "add_page",
          config: {
            databaseId,
            title: "Created by {{greeting}}",
            content: "# Notes\n\nBody {{total}}",
            propertyEdits: [
              { property: "Status", value: "Todo" },
              { property: "Points", value: "5" },
            ],
          },
        },
        {
          type: "edit_pages",
          config: {
            databaseId,
            filters: [{ property: "Status", operator: "equals", value: "Todo" }],
            propertyEdits: [{ property: "Points", value: "10" }],
          },
        },
        { type: "open_page", config: { useCreatedPage: true } },
        {
          type: "send_notification",
          config: {
            recipientIds: [session.userId],
            title: "Button update",
            message: "Notification: {{greeting}} / {{total}}",
          },
        },
        {
          type: "send_webhook",
          config: {
            url: `http://127.0.0.1:${address.port}/hook`,
            payload: '{"source":"button"}',
          },
        },
      ];
      const blockCreate = await built.app.inject({
        method: "POST",
        url: `/api/pages/${pageId}/blocks`,
        headers,
        payload: { type: "button", content: { actions }, richText: [{ text: "Run workflow" }] },
      });
      expect(blockCreate.statusCode, blockCreate.body).toBe(201);
      const blockId = (blockCreate.json() as { block: { id: string } }).block.id;

      const unconfirmed = await built.app.inject({
        method: "POST",
        url: `/api/pages/${pageId}/buttons/${blockId}/execute`,
        headers,
        payload: {},
      });
      expect(unconfirmed.statusCode, unconfirmed.body).toBe(200);
      expect(unconfirmed.json()).toMatchObject({
        ok: false,
        requiresConfirmation: true,
        confirmationMessage: "Proceed Hello Dashboard User?",
      });
      expect(webhookEvents).toHaveLength(0);

      const execute = await built.app.inject({
        method: "POST",
        url: `/api/pages/${pageId}/buttons/${blockId}/execute`,
        headers,
        payload: { confirmed: true },
      });
      expect(execute.statusCode, execute.body).toBe(200);
      const body = execute.json() as {
        ok: boolean;
        results: Array<{ type: string; result?: Record<string, unknown> }>;
      };
      expect(body.ok).toBe(true);
      expect(body.results.find((item) => item.type === "define_variables")?.result).toMatchObject({
        variables: ["greeting", "total"],
      });
      const addPageResult = body.results.find((item) => item.type === "add_page")?.result;
      const createdPageId = String(addPageResult?.pageId ?? "");
      expect(createdPageId).toBeTruthy();
      expect(body.results.find((item) => item.type === "open_page")?.result).toMatchObject({
        navigateTo: `/app/page/${createdPageId}`,
      });
      expect(body.results.find((item) => item.type === "edit_pages")?.result).toMatchObject({ updated: 2 });
      expect(body.results.find((item) => item.type === "send_notification")?.result).toMatchObject({
        recipients: 1,
      });
      expect(webhookEvents).toHaveLength(1);
      expect(webhookEvents[0]?.contentType).toContain("application/json");
      const hookPayload = JSON.parse(webhookEvents[0]!.body) as {
        event: string;
        button: { label: string };
        variables: Record<string, string>;
        payload: { source: string };
      };
      expect(hookPayload.event).toBe("button.clicked");
      expect(hookPayload.button.label).toBe("Run workflow");
      expect(hookPayload.variables.greeting).toBe("Hello Dashboard User");
      expect(hookPayload.variables.total).toBe("5");
      expect(hookPayload.payload).toEqual({ source: "button" });

      const blocks = await built.ctx.db.query<{ id: string; type: string; position: string; parent_id: string | null }>(
        "SELECT id, type, position, parent_id FROM blocks WHERE page_id = $1 AND archived = false ORDER BY position ASC",
        [pageId],
      );
      const addedTypes = blocks.rows.map((row) => row.type);
      expect(addedTypes).toEqual(expect.arrayContaining(["heading_2", "bulleted_list_item", "button"]));
      const buttonIndex = blocks.rows.findIndex((row) => row.id === blockId);
      const headingIndex = blocks.rows.findIndex((row) => row.type === "heading_2");
      expect(headingIndex).toBeGreaterThanOrEqual(0);
      expect(headingIndex).toBeLessThan(buttonIndex);

      const createdPage = await built.app.inject({
        method: "GET",
        url: `/api/pages/${createdPageId}`,
        headers: { cookie: session.cookie },
      });
      expect(createdPage.statusCode, createdPage.body).toBe(200);
      const createdDetail = createdPage.json() as { page: { title: string }; blocks: Array<{ type: string }> };
      expect(createdDetail.page.title).toBe("Created by Hello Dashboard User");
      expect(JSON.stringify(createdDetail.blocks)).toContain("Body 5");

      const records = await built.ctx.db.query<{ properties: Record<string, unknown> }>(
        "SELECT properties FROM records WHERE data_source_id = $1 ORDER BY created_at ASC",
        [dataSourceId],
      );
      expect(records.rows.map((row) => row.properties.Name)).toEqual(
        expect.arrayContaining(["Task A", "Task B", "Created by Hello Dashboard User"]),
      );
      const todoRecords = records.rows.filter((row) => row.properties.Status === "Todo");
      expect(todoRecords.length).toBe(2);
      expect(todoRecords.every((row) => row.properties.Points === 10)).toBe(true);
      const doneRecord = records.rows.find((row) => row.properties.Name === "Task B");
      expect(doneRecord?.properties.Points).toBe(2);

      const notifications = await built.ctx.db.query<{ title: string; body: string; type: string }>(
        "SELECT title, body, type FROM notifications WHERE workspace_id = $1 AND user_id = $2",
        [workspaceId, session.userId],
      );
      expect(
        notifications.rows.some(
          (row) => row.type === "button" && row.body === "Notification: Hello Dashboard User / 5",
        ),
      ).toBe(true);

      // A button action that requires an unconfigured external service returns a clear validation error.
      const mailBlock = await built.app.inject({
        method: "POST",
        url: `/api/pages/${pageId}/blocks`,
        headers,
        payload: {
          type: "button",
          content: {
            actions: [{ type: "send_mail", config: { to: "client@example.com", subject: "Hi", message: "Body" } }],
          },
          richText: [{ text: "Send mail" }],
        },
      });
      const mailBlockId = (mailBlock.json() as { block: { id: string } }).block.id;
      const mailExecute = await built.app.inject({
        method: "POST",
        url: `/api/pages/${pageId}/buttons/${mailBlockId}/execute`,
        headers,
        payload: {},
      });
      expect(mailExecute.statusCode, mailExecute.body).toBe(400);
      expect(mailExecute.body).toContain("Connect a Gmail or IMAP/SMTP account");
    } finally {
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  });
});
