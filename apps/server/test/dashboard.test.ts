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
  const body = response.json() as { csrfToken: string };
  const setCookie = response.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  return { cookie, csrf: body.csrfToken };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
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
});
