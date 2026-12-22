import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function createToken(
  session: { cookie: string; csrf: string },
  workspaceId: string | null,
  name: string,
  capabilities: string[],
) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/tokens",
    headers: headers(session),
    payload: { name, kind: "mcp", workspaceId, capabilities },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { token: string; id: string }).token;
}

async function mcpCall(token: string, method: string, params?: Record<string, unknown>, id: number | null = 1) {
  return built.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) },
  });
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "mcp-server-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Inbound MCP server configuration and tools", () => {
  it("exposes MCP server metadata and serves read/write tools with permissions and confirmation", async () => {
    const stamp = Date.now();
    const owner = await register(`mcp-server-${stamp}@example.com`, "MCP Server Owner");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "MCP Server WS" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;

    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "MCP Searchable Page", text: "MCP unique content zebra" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;

    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "MCP Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "status", config: { options: ["Open", "Done"] } },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: { database: { id: string }; dataSources: Array<{ id: string }>; views: Array<{ id: string }> };
    };
    const databaseId = databaseBody.database.database.id;
    const dataSourceId = databaseBody.database.dataSources[0]!.id;
    const viewId = databaseBody.database.views[0]!.id;
    const recordResponse = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "MCP Record", Status: "Open" } },
    });
    expect(recordResponse.statusCode, recordResponse.body).toBe(201);

    const serverInfo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/server`,
      headers: { cookie: owner.cookie },
    });
    expect(serverInfo.statusCode, serverInfo.body).toBe(200);
    const info = serverInfo.json() as {
      endpoint: string;
      transport: string;
      protocolVersion: string;
      authentication: string;
      requiresConfirmation: string[];
      recommendedCapabilities: string[];
      tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
    };
    expect(info).toMatchObject({
      endpoint: "/mcp",
      transport: "streamable-http",
      protocolVersion: "2025-06-18",
      authentication: "bearer",
    });
    expect(info.requiresConfirmation).toEqual(["create_page", "append_blocks", "create_comment"]);
    expect(info.recommendedCapabilities).toContain("read_content");
    expect(info.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "search_pages",
        "fetch_page",
        "list_databases",
        "query_database",
        "create_page",
        "append_blocks",
        "list_comments",
        "create_comment",
        "list_skills",
      ]),
    );
    for (const tool of info.tools) {
      expect(tool.description.length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }

    const anonymousInfo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/server`,
    });
    expect(anonymousInfo.statusCode).toBe(401);
    const outsider = await register(`mcp-outsider-${stamp}@example.com`, "MCP Outsider");
    const nonMemberInfo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/server`,
      headers: { cookie: outsider.cookie },
    });
    expect(nonMemberInfo.statusCode).toBe(404);

    const getMcp = await built.app.inject({ method: "GET", url: "/mcp" });
    expect(getMcp.statusCode).toBe(405);
    expect(getMcp.headers.allow).toBe("POST");
    expect(getMcp.json()).toMatchObject({ transport: "streamable-http" });

    const noToken = await built.app.inject({
      method: "POST",
      url: "/mcp",
      payload: { jsonrpc: "2.0", id: 1, method: "initialize" },
    });
    expect(noToken.statusCode).toBe(401);
    const sessionOnly = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: headers(owner),
      payload: { jsonrpc: "2.0", id: 1, method: "initialize" },
    });
    expect(sessionOnly.statusCode).toBe(401);
    expect(sessionOnly.body).toContain("MCP requires an API token");

    const unscopedToken = await createToken(owner, null, "Unscoped MCP", ["read_content"]);
    const unscoped = await mcpCall(unscopedToken, "initialize");
    expect(unscoped.statusCode).toBe(400);
    expect(unscoped.body).toContain("MCP token must be linked to a workspace");

    const token = await createToken(owner, workspaceId, "MCP Server Test", [
      "read_content",
      "insert_content",
      "update_content",
      "read_comments",
      "insert_comments",
    ]);
    const init = await mcpCall(token, "initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "vitest", version: "1.0.0" },
    });
    expect(init.statusCode, init.body).toBe(200);
    expect(init.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "lume-mcp", version: "1.0.0" },
      },
    });
    const initialized = await mcpCall(token, "notifications/initialized", undefined, null);
    expect(initialized.statusCode).toBe(202);
    const ping = await mcpCall(token, "ping", undefined, 2);
    expect(ping.json()).toMatchObject({ jsonrpc: "2.0", id: 2, result: {} });
    const unsupported = await mcpCall(token, "resources/list", undefined, 3);
    expect(unsupported.json()).toMatchObject({ error: { code: -32601 } });

    const listed = await mcpCall(token, "tools/list", undefined, 4);
    expect(listed.statusCode).toBe(200);
    expect((listed.json() as { result: { tools: unknown[] } }).result.tools.length).toBeGreaterThanOrEqual(9);

    const search = await mcpCall(token, "tools/call", { name: "search_pages", arguments: { query: "zebra" } }, 5);
    const searchResult = (
      search.json() as {
        result: { isError?: boolean; structuredContent: { results: Array<{ pageId: string; title: string }> } };
      }
    ).result;
    expect(searchResult.isError).toBeUndefined();
    expect(searchResult.structuredContent.results).toEqual(
      expect.arrayContaining([expect.objectContaining({ pageId, title: "MCP Searchable Page" })]),
    );

    const fetch = await mcpCall(token, "tools/call", { name: "fetch_page", arguments: { pageId } }, 6);
    const fetchResult = (
      fetch.json() as {
        result: {
          isError?: boolean;
          structuredContent: { page: { id: string; title: string }; text: string; blocks: unknown[] };
        };
      }
    ).result;
    expect(fetchResult.isError).toBeUndefined();
    expect(fetchResult.structuredContent.page).toMatchObject({ id: pageId, title: "MCP Searchable Page" });
    expect(fetchResult.structuredContent.text).toContain("MCP unique content zebra");
    expect(fetchResult.structuredContent.blocks.length).toBeGreaterThan(0);

    const databases = await mcpCall(token, "tools/call", { name: "list_databases", arguments: {} }, 7);
    expect(
      (
        databases.json() as {
          result: { structuredContent: { databases: Array<{ id: string; name: string }> } };
        }
      ).result.structuredContent.databases,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id: databaseId, name: "MCP Database" })]));

    const queryBySource = await mcpCall(
      token,
      "tools/call",
      { name: "query_database", arguments: { dataSourceId, limit: 5 } },
      8,
    );
    const queryResult = (
      queryBySource.json() as {
        result: { structuredContent: { records: Array<{ properties: Record<string, unknown> }>; total: number } };
      }
    ).result;
    expect(queryResult.structuredContent.records.some((record) => record.properties.Name === "MCP Record")).toBe(true);
    const queryByView = await mcpCall(token, "tools/call", { name: "query_database", arguments: { viewId } }, 9);
    expect((queryByView.json() as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    const missingQueryArg = await mcpCall(token, "tools/call", { name: "query_database", arguments: {} }, 10);
    expect((missingQueryArg.json() as { result: { isError?: boolean } }).result.isError).toBe(true);
    const unknownTool = await mcpCall(token, "tools/call", { name: "does_not_exist", arguments: {} }, 11);
    expect(unknownTool.json()).toMatchObject({ error: { code: -32602 } });

    const unconfirmed = await mcpCall(
      token,
      "tools/call",
      { name: "create_page", arguments: { title: "MCP No Confirm" } },
      12,
    );
    expect((unconfirmed.json() as { result: { isError?: boolean } }).result.isError).toBe(true);
    const created = await mcpCall(
      token,
      "tools/call",
      {
        name: "create_page",
        arguments: { title: "MCP Created Page", blocks: [{ text: "Created by MCP" }], confirm: true },
      },
      13,
    );
    const createdPageId = (created.json() as { result: { structuredContent: { pageId: string } } }).result
      .structuredContent.pageId;
    expect(createdPageId).toBeTruthy();
    const appended = await mcpCall(
      token,
      "tools/call",
      {
        name: "append_blocks",
        arguments: { pageId: createdPageId, blocks: [{ text: "Appended by MCP" }], confirm: true },
      },
      14,
    );
    expect((appended.json() as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    const fetchedCreated = await mcpCall(
      token,
      "tools/call",
      { name: "fetch_page", arguments: { pageId: createdPageId } },
      15,
    );
    expect(
      (fetchedCreated.json() as { result: { structuredContent: { text: string } } }).result.structuredContent.text,
    ).toContain("Appended by MCP");

    const unconfirmedComment = await mcpCall(
      token,
      "tools/call",
      { name: "create_comment", arguments: { pageId, text: "No confirm" } },
      16,
    );
    expect((unconfirmedComment.json() as { result: { isError?: boolean } }).result.isError).toBe(true);
    const comment = await mcpCall(
      token,
      "tools/call",
      { name: "create_comment", arguments: { pageId, text: "MCP comment", confirm: true } },
      17,
    );
    expect((comment.json() as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    const comments = await mcpCall(token, "tools/call", { name: "list_comments", arguments: { pageId } }, 18);
    expect(
      (
        comments.json() as { result: { structuredContent: { comments: Array<{ content: string }> } } }
      ).result.structuredContent.comments.some((item) => item.content === "MCP comment"),
    ).toBe(true);
    const skills = await mcpCall(token, "tools/call", { name: "list_skills", arguments: {} }, 19);
    expect((skills.json() as { result: { isError?: boolean } }).result.isError).toBeUndefined();

    const readOnlyToken = await createToken(owner, workspaceId, "Read Only MCP", ["read_content"]);
    const forbiddenCreate = await mcpCall(
      readOnlyToken,
      "tools/call",
      { name: "create_page", arguments: { title: "Denied", confirm: true } },
      20,
    );
    expect((forbiddenCreate.json() as { result: { isError?: boolean } }).result.isError).toBe(true);
    const forbiddenComments = await mcpCall(
      readOnlyToken,
      "tools/call",
      { name: "list_comments", arguments: { pageId } },
      21,
    );
    expect((forbiddenComments.json() as { result: { isError?: boolean } }).result.isError).toBe(true);
  });
});
