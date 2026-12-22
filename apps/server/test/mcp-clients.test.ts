import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "mcp-clients-test-secret" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "MCP Client User",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function createWorkspace(owner: { cookie: string; csrf: string }, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(owner),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string } }).workspace.id;
}

async function addMember(workspaceId: string, userId: string, role: string) {
  await built.ctx.db.query(
    "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, $3, 'active', now())",
    [workspaceId, userId, role],
  );
}

function activate(session: { cookie: string; csrf: string }, workspaceId: string, clientId: string) {
  return built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/mcp/clients/activate`,
    headers: headers(session),
    payload: { clientId },
  });
}

function mcpInitialize(token: string) {
  return built.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
  });
}

describe("One-click MCP client activation and workspace controls", () => {
  it("exposes the client catalog and activates clients with ready-to-use HTTP and STDIO configs", async () => {
    const stamp = Date.now();
    const owner = await register("mcp-activate");
    const workspaceId = await createWorkspace(owner, `MCP Activate WS ${stamp}`);

    const info = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/server`,
      headers: { cookie: owner.cookie },
    });
    expect(info.statusCode, info.body).toBe(200);
    const server = info.json() as {
      canManage: boolean;
      clients: Array<{ id: string; name: string; description: string; configStyle: string }>;
      connectionTypes: Array<{ id: string; label: string; description: string }>;
    };
    expect(server.canManage).toBe(true);
    expect(server.clients.map((client) => client.id)).toEqual(
      expect.arrayContaining(["claude", "cursor", "vscode", "chatgpt"]),
    );
    expect(server.connectionTypes.map((type) => type.id)).toEqual(["streamable-http", "stdio"]);

    const cursor = await activate(owner, workspaceId, "cursor");
    expect(cursor.statusCode, cursor.body).toBe(201);
    const cursorBody = cursor.json() as {
      client: { id: string; name: string; configStyle: string };
      token: string;
      tokenId: string;
      tokenPrefix: string;
      endpoint: string;
      endpointUrl: string;
      capabilities: string[];
      configs: { "streamable-http": string; stdio: string };
    };
    expect(cursorBody.client).toMatchObject({ id: "cursor", name: "Cursor", configStyle: "mcpServers" });
    expect(cursorBody.token).toMatch(/^lume_mcp_/);
    expect(cursorBody.tokenPrefix).toBe(cursorBody.token.slice(0, 16));
    expect(cursorBody.endpoint).toBe("/mcp");
    expect(cursorBody.endpointUrl).toMatch(/\/mcp$/);
    expect(cursorBody.capabilities).toEqual(
      expect.arrayContaining(["read_content", "insert_content", "update_content"]),
    );
    expect(cursorBody.configs["streamable-http"]).toContain('"mcpServers"');
    expect(cursorBody.configs["streamable-http"]).toContain(`"Authorization": "Bearer ${cursorBody.token}"`);
    expect(cursorBody.configs["streamable-http"]).toContain(cursorBody.endpointUrl);
    expect(cursorBody.configs.stdio).toContain("mcp-remote");
    expect(cursorBody.configs.stdio).toContain(cursorBody.token);

    const initialized = await mcpInitialize(cursorBody.token);
    expect(initialized.statusCode, initialized.body).toBe(200);
    expect(initialized.json()).toMatchObject({ result: { serverInfo: { name: "lume-mcp" } } });

    const tokensResponse = await built.app.inject({
      method: "GET",
      url: "/api/tokens",
      headers: { cookie: owner.cookie },
    });
    const tokens = (tokensResponse.json() as { tokens: Array<{ name: string; kind: string; workspaceId: string }> })
      .tokens;
    expect(tokens).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "Cursor", kind: "mcp", workspaceId })]),
    );

    const vscode = await activate(owner, workspaceId, "vscode");
    expect(vscode.statusCode, vscode.body).toBe(201);
    const vscodeBody = vscode.json() as { configs: { "streamable-http": string; stdio: string } };
    expect(vscodeBody.configs["streamable-http"]).toContain('"servers"');
    expect(vscodeBody.configs["streamable-http"]).not.toContain('"mcpServers"');
    expect(vscodeBody.configs.stdio).toContain('"type": "stdio"');

    const chatgpt = await activate(owner, workspaceId, "chatgpt");
    expect(chatgpt.statusCode, chatgpt.body).toBe(201);
    const chatgptBody = chatgpt.json() as { configs: { "streamable-http": string }; endpointUrl: string };
    expect(chatgptBody.configs["streamable-http"]).toContain('"url"');
    expect(chatgptBody.configs["streamable-http"]).toContain(chatgptBody.endpointUrl);

    const unknownClient = await activate(owner, workspaceId, "not-a-client");
    expect(unknownClient.statusCode).toBe(404);

    // Members can activate clients, but guests/restricted members cannot.
    const member = await register("mcp-member");
    await addMember(workspaceId, member.userId, "member");
    const memberActivation = await activate(member, workspaceId, "claude");
    expect(memberActivation.statusCode, memberActivation.body).toBe(201);
    const guest = await register("mcp-guest");
    await addMember(workspaceId, guest.userId, "guest");
    const guestActivation = await activate(guest, workspaceId, "cursor");
    expect(guestActivation.statusCode).toBe(403);
    const outsider = await register("mcp-outsider-activate");
    const outsiderActivation = await activate(outsider, workspaceId, "cursor");
    expect(outsiderActivation.statusCode).toBe(404);
  });

  it("lets owners disconnect all MCP clients and rejects non-managers", async () => {
    const stamp = Date.now();
    const owner = await register("mcp-disconnect");
    const workspaceId = await createWorkspace(owner, `MCP Disconnect WS ${stamp}`);
    const first = await activate(owner, workspaceId, "cursor");
    const second = await activate(owner, workspaceId, "vscode");
    expect(first.statusCode, first.body).toBe(201);
    expect(second.statusCode, second.body).toBe(201);
    const token = (first.json() as { token: string }).token;
    expect((await mcpInitialize(token)).statusCode).toBe(200);

    const member = await register("mcp-disconnect-member");
    await addMember(workspaceId, member.userId, "member");
    const memberInfo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/server`,
      headers: { cookie: member.cookie },
    });
    expect((memberInfo.json() as { canManage: boolean }).canManage).toBe(false);
    const blocked = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/mcp/clients`,
      headers: headers(member),
    });
    expect(blocked.statusCode).toBe(403);

    const disconnected = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/mcp/clients`,
      headers: headers(owner),
    });
    expect(disconnected.statusCode, disconnected.body).toBe(200);
    expect(disconnected.json()).toMatchObject({ ok: true, revoked: 2 });
    expect((await mcpInitialize(token)).statusCode).toBe(401);

    const again = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/mcp/clients`,
      headers: headers(owner),
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ ok: true, revoked: 0 });
  });
});
