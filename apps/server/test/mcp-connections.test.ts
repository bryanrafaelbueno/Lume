import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeMcp: http.Server;
let authHeaderSeen = "";

beforeAll(async () => {
  fakeMcp = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += String(chunk)));
    req.on("end", () => {
      authHeaderSeen = req.headers.authorization ?? "";
      const payload = JSON.parse(body || "{}") as {
        id?: unknown;
        method?: string;
        params?: { arguments?: Record<string, unknown> };
      };
      if (payload.method === "notifications/initialized") {
        res.writeHead(202, { "mcp-session-id": "mcp-test-session" });
        res.end();
        return;
      }
      let result: unknown = {};
      if (payload.method === "initialize") {
        result = {
          protocolVersion: "2025-03-26",
          serverInfo: { name: "fake-mcp", version: "1.2.0" },
          capabilities: {},
        };
      } else if (payload.method === "tools/list") {
        result = {
          tools: [
            { name: "echo", description: "Echo a message", inputSchema: { type: "object" } },
            { name: "add", description: "Add numbers", inputSchema: { type: "object" } },
          ],
        };
      } else if (payload.method === "tools/call") {
        result = { content: [{ type: "text", text: `called:${String(payload.params?.arguments?.message ?? "")}` }] };
      }
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "mcp-test-session" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id ?? null, result }));
    });
  });
  await new Promise<void>((resolve) => fakeMcp.listen(0, "127.0.0.1", () => resolve()));
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "mcp-test-secret",
      mailProvider: "none",
      aiProvider: "none",
      allowPrivateWebhooks: true,
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeMcp.close(() => resolve()));
});

async function ownerContext() {
  const reg = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `mcp-owner-${Date.now()}@example.com`, name: "MCP Owner", password: "StrongPassword123" },
  });
  expect(reg.statusCode, reg.body).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  const csrf = (reg.json() as { csrfToken: string }).csrfToken;
  const headers = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: "MCP WS" },
    headers,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return { workspaceId: (ws.json() as { workspace: { id: string } }).workspace.id, headers };
}

describe("Outbound MCP connections", () => {
  it("adds, connects, lists tools, invokes a tool and removes an external MCP server", async () => {
    const { workspaceId, headers } = await ownerContext();
    const port = (fakeMcp.address() as AddressInfo).port;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mcp/connections`,
      headers,
      payload: { name: "Echo MCP", url: `http://127.0.0.1:${port}/mcp`, authToken: "mcp-test-token" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const connection = (created.json() as { connection: { id: string; status: string; hasAuthToken: boolean } })
      .connection;
    expect(connection).toMatchObject({ status: "disconnected", hasAuthToken: true });

    const connected = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mcp/connections/${connection.id}/connect`,
      headers,
    });
    expect(connected.statusCode, connected.body).toBe(200);
    const connectedBody = connected.json() as {
      connection: { status: string; tools: Array<{ name: string; description: string }> };
    };
    expect(connectedBody.connection.status).toBe("connected");
    expect(connectedBody.connection.tools.map((tool) => tool.name)).toEqual(["echo", "add"]);
    expect(authHeaderSeen).toBe("Bearer mcp-test-token");

    const called = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mcp/connections/${connection.id}/tools/echo/call`,
      headers,
      payload: { arguments: { message: "hello" } },
    });
    expect(called.statusCode, called.body).toBe(200);
    expect(JSON.stringify((called.json() as { result: unknown }).result)).toContain("called:hello");

    const listed = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/connections`,
      headers,
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const listedBody = listed.json() as {
      connections: Array<{ id: string; status: string; hasAuthToken: boolean; tools: unknown[] }>;
    };
    expect(listedBody.connections[0]).toMatchObject({
      id: connection.id,
      status: "connected",
      hasAuthToken: true,
    });
    expect(listedBody.connections[0]?.tools).toHaveLength(2);

    const unknownTool = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mcp/connections/${connection.id}/tools/missing/call`,
      headers,
      payload: { arguments: {} },
    });
    expect(unknownTool.statusCode).toBe(400);

    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/mcp/connections/${connection.id}`,
      headers,
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const empty = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mcp/connections`,
      headers,
    });
    expect((empty.json() as { connections: unknown[] }).connections).toHaveLength(0);
  });

  it("blocks private MCP destinations when private webhooks are not allowed", async () => {
    const publicApp = await buildApp({
      config: {
        nodeEnv: "test",
        signingSecret: "mcp-public-secret",
        mailProvider: "none",
        aiProvider: "none",
        allowPrivateWebhooks: false,
      },
      memoryDb: true,
    });
    try {
      const reg = await publicApp.app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: {
          email: `mcp-private-${Date.now()}@example.com`,
          name: "Private Check",
          password: "StrongPassword123",
        },
      });
      const setCookie = reg.headers["set-cookie"];
      const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
      const csrf = (reg.json() as { csrfToken: string }).csrfToken;
      const headers = { cookie, "x-csrf-token": csrf };
      const ws = await publicApp.app.inject({
        method: "POST",
        url: "/api/workspaces",
        payload: { name: "Private MCP WS" },
        headers,
      });
      const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
      const blocked = await publicApp.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/mcp/connections`,
        headers,
        payload: { name: "Local blocked", url: "http://127.0.0.1:9999/mcp" },
      });
      expect(blocked.statusCode).toBe(400);
      expect(blocked.body).toContain("Private webhook destination blocked");
    } finally {
      await publicApp.close();
    }
  });
});
