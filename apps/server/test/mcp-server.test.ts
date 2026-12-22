import { createHash, randomBytes } from "node:crypto";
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

  it("supports OAuth discovery, dynamic public client registration and OAuth access tokens on /mcp", async () => {
    const stamp = Date.now();
    const owner = await register(`mcp-oauth-${stamp}@example.com`, "MCP OAuth Owner");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "MCP OAuth WS" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "OAuth MCP Page", text: "OAuth MCP searchable zebra" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;

    const metadata = await built.app.inject({ method: "GET", url: "/.well-known/oauth-authorization-server" });
    expect(metadata.statusCode, metadata.body).toBe(200);
    expect(metadata.json()).toMatchObject({
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    });
    const metadataBody = metadata.json() as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      introspection_endpoint: string;
      revocation_endpoint: string;
    };
    expect(metadataBody.authorization_endpoint).toMatch(/\/v1\/oauth\/authorize$/);
    expect(metadataBody.token_endpoint).toMatch(/\/v1\/oauth\/token$/);
    expect(metadataBody.registration_endpoint).toMatch(/\/v1\/oauth\/register$/);
    expect(metadataBody.introspection_endpoint).toMatch(/\/v1\/oauth\/introspect$/);
    expect(metadataBody.revocation_endpoint).toMatch(/\/v1\/oauth\/revoke$/);

    const protectedResource = await built.app.inject({
      method: "GET",
      url: "/.well-known/oauth-protected-resource",
    });
    expect(protectedResource.statusCode, protectedResource.body).toBe(200);
    const resourceBody = protectedResource.json() as { resource: string; authorization_servers: string[] };
    expect(resourceBody.resource).toMatch(/\/mcp$/);
    expect(resourceBody.authorization_servers).toHaveLength(1);
    const pathProtectedResource = await built.app.inject({
      method: "GET",
      url: "/.well-known/oauth-protected-resource/mcp",
    });
    expect(pathProtectedResource.statusCode).toBe(200);

    const registered = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/register",
      payload: {
        client_name: "MCP Public Client",
        redirect_uris: ["http://localhost:33418/callback"],
        token_endpoint_auth_method: "none",
        scope: "read_content insert_content",
      },
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const publicClient = registered.json() as {
      client_id: string;
      client_secret?: string;
      client_name: string;
      redirect_uris: string[];
      token_endpoint_auth_method: string;
      scope: string;
    };
    expect(publicClient).toMatchObject({
      client_name: "MCP Public Client",
      redirect_uris: ["http://localhost:33418/callback"],
      token_endpoint_auth_method: "none",
      scope: "read_content insert_content",
    });
    expect(publicClient.client_id).toBeTruthy();
    expect(publicClient.client_secret).toBeUndefined();

    for (const [payload, message] of [
      [{ client_name: "Bad", redirect_uris: ["http://evil.example/callback"] }, "redirect_uris must use https"],
      [{ client_name: "Bad", redirect_uris: ["javascript:alert(1)"] }, "redirect_uris must use https"],
      [{ client_name: "Bad", redirect_uris: ["https://app.example.com/cb"], scope: "super_admin" }, "Invalid scope"],
      [
        {
          client_name: "Bad",
          redirect_uris: ["https://app.example.com/cb"],
          grant_types: ["refresh_token"],
        },
        "grant_types must include authorization_code",
      ],
    ] as const) {
      const invalid = await built.app.inject({ method: "POST", url: "/v1/oauth/register", payload });
      expect(invalid.statusCode, `${JSON.stringify(payload)} ${invalid.body}`).toBe(400);
      expect(invalid.body).toContain(message);
    }
    const confidential = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/register",
      payload: {
        client_name: "MCP Confidential Client",
        redirect_uris: ["https://client.example.com/callback"],
        token_endpoint_auth_method: "client_secret_post",
      },
    });
    expect(confidential.statusCode, confidential.body).toBe(201);
    const confidentialBody = confidential.json() as { client_id: string; client_secret?: string };
    expect(confidentialBody.client_secret).toBeTruthy();

    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authorize = await built.app.inject({
      method: "GET",
      url: `/v1/oauth/authorize?client_id=${publicClient.client_id}&redirect_uri=${encodeURIComponent("http://localhost:33418/callback")}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&scope=${encodeURIComponent("read_content insert_content")}&state=oauth-state&workspace_id=${workspaceId}`,
      headers: { cookie: owner.cookie },
    });
    expect(authorize.statusCode, authorize.body).toBe(302);
    const location = new URL(String(authorize.headers.location));
    expect(location.searchParams.get("state")).toBe("oauth-state");
    const code = location.searchParams.get("code")!;
    const tokenResponse = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: publicClient.client_id,
        code,
        code_verifier: verifier,
        redirect_uri: "http://localhost:33418/callback",
      },
    });
    expect(tokenResponse.statusCode, tokenResponse.body).toBe(200);
    const tokens = tokenResponse.json() as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    expect(tokens.access_token).toMatch(/^lume_oauth_/);
    expect(tokens.scope).toBe("read_content insert_content");

    const initialized = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${tokens.access_token}` },
      payload: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    });
    expect(initialized.statusCode, initialized.body).toBe(200);
    const oauthSearch = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${tokens.access_token}` },
      payload: {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "search_pages", arguments: { query: "zebra" } },
      },
    });
    expect(
      (
        oauthSearch.json() as {
          result: { structuredContent: { results: Array<{ pageId: string; title: string }> } };
        }
      ).result.structuredContent.results,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ pageId, title: "OAuth MCP Page" })]));
    const oauthCreate = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${tokens.access_token}` },
      payload: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "create_page", arguments: { title: "OAuth MCP Created", confirm: true } },
      },
    });
    expect((oauthCreate.json() as { result: { isError?: boolean } }).result.isError).toBeUndefined();

    const introspected = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/introspect",
      payload: { token: tokens.access_token, client_id: publicClient.client_id },
    });
    expect(introspected.statusCode, introspected.body).toBe(200);
    expect(introspected.json()).toMatchObject({ active: true, workspace_id: workspaceId });

    const refreshed = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "refresh_token",
        client_id: publicClient.client_id,
        refresh_token: tokens.refresh_token,
      },
    });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    const refreshedTokens = refreshed.json() as { access_token: string };

    const revoked = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/revoke",
      payload: { token: refreshedTokens.access_token, client_id: publicClient.client_id },
    });
    expect(revoked.statusCode, revoked.body).toBe(200);
    const afterRevoke = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${refreshedTokens.access_token}` },
      payload: { jsonrpc: "2.0", id: 4, method: "ping" },
    });
    expect(afterRevoke.statusCode).toBe(401);
    expect(String(afterRevoke.headers["www-authenticate"])).toContain("resource_metadata=");
    expect(String(afterRevoke.headers["www-authenticate"])).toContain("/.well-known/oauth-protected-resource");

    const noAuthMcp = await built.app.inject({
      method: "POST",
      url: "/mcp",
      payload: { jsonrpc: "2.0", id: 5, method: "ping" },
    });
    expect(noAuthMcp.statusCode).toBe(401);
    expect(String(noAuthMcp.headers["www-authenticate"])).toContain("resource_metadata=");

    const confidentialNoSecret = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: confidentialBody.client_id,
        code: "invalid-code",
        code_verifier: verifier,
        redirect_uri: "https://client.example.com/callback",
      },
    });
    expect(confidentialNoSecret.statusCode).toBe(401);

    const serverInfo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/server`,
      headers: { cookie: owner.cookie },
    });
    expect(serverInfo.json()).toMatchObject({
      oauth: {
        authorizationServerMetadata: "/.well-known/oauth-authorization-server",
        protectedResourceMetadata: "/.well-known/oauth-protected-resource",
        registrationEndpoint: "/v1/oauth/register",
        pkce: "S256",
        publicClients: true,
        dynamicClientRegistration: true,
      },
    });
  });
});
