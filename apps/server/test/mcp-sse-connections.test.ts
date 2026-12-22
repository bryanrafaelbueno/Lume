import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeSse: http.Server;
let sseBaseUrl = "";
const sseClients = new Map<string, http.ServerResponse>();
const getAuthHeaders: string[] = [];
const postAuthHeaders: string[] = [];

beforeAll(async () => {
  fakeSse = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && (url.pathname === "/sse" || url.pathname === "/sse-cross-origin")) {
      getAuthHeaders.push(req.headers.authorization ?? "");
      const sessionId = url.pathname === "/sse" ? "sse-session-1" : "sse-session-cross";
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const endpoint =
        url.pathname === "/sse" ? `/messages?sessionId=${sessionId}` : "http://127.0.0.1:1/messages?sessionId=cross";
      res.write(`event: endpoint\ndata: ${endpoint}\n\n`);
      if (url.pathname === "/sse") sseClients.set(sessionId, res);
      res.on("close", () => {
        sseClients.delete(sessionId);
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/messages") {
      postAuthHeaders.push(req.headers.authorization ?? "");
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}") as {
          id?: unknown;
          method?: string;
          params?: { arguments?: Record<string, unknown> };
        };
        res.writeHead(202);
        res.end();
        if (payload.id === undefined || payload.id === null) return;
        let result: unknown = {};
        if (payload.method === "initialize") {
          result = {
            protocolVersion: "2024-11-05",
            serverInfo: { name: "fake-sse-mcp", version: "1.0.0" },
            capabilities: {},
          };
        } else if (payload.method === "tools/list") {
          result = {
            tools: [
              {
                name: "sse_echo",
                description: "Echo a message over SSE",
                inputSchema: { type: "object" },
              },
            ],
          };
        } else if (payload.method === "tools/call") {
          result = {
            content: [{ type: "text", text: `sse:${String(payload.params?.arguments?.message ?? "")}` }],
          };
        }
        const sessionId = url.searchParams.get("sessionId") ?? "";
        const client = sseClients.get(sessionId);
        client?.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: payload.id, result })}\n\n`);
      });
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  await new Promise<void>((resolve) => fakeSse.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeSse.address();
  if (!address || typeof address === "string") throw new Error("missing fake SSE port");
  sseBaseUrl = `http://127.0.0.1:${address.port}`;
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "mcp-sse-test-secret",
      mailProvider: "none",
      aiProvider: "none",
      allowPrivateWebhooks: true,
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeSse.close(() => resolve()));
});

async function ownerContext() {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `mcp-sse-${Date.now()}@example.com`, name: "SSE Owner", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  const csrf = (response.json() as { csrfToken: string }).csrfToken;
  const headers = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: `SSE MCP WS ${Date.now()}` },
    headers,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return { workspaceId: (ws.json() as { workspace: { id: string } }).workspace.id, headers };
}

describe("SSE outbound MCP connections", () => {
  it("connects to a legacy SSE MCP server, lists tools and calls a tool", async () => {
    const { workspaceId, headers } = await ownerContext();
    const base = `/api/workspaces/${workspaceId}/mcp/connections`;
    const created = await built.app.inject({
      method: "POST",
      url: base,
      headers,
      payload: {
        name: "SSE Echo MCP",
        url: `${sseBaseUrl}/sse`,
        authToken: "sse-test-token",
        transport: "sse",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const connection = (
      created.json() as {
        connection: { id: string; transport: string; status: string; hasAuthToken: boolean };
      }
    ).connection;
    expect(connection).toMatchObject({
      transport: "sse",
      status: "disconnected",
      hasAuthToken: true,
    });

    const connected = await built.app.inject({
      method: "POST",
      url: `${base}/${connection.id}/connect`,
      headers,
    });
    expect(connected.statusCode, connected.body).toBe(200);
    const connectedBody = connected.json() as {
      connection: { status: string; transport: string; tools: Array<{ name: string; description: string }> };
    };
    expect(connectedBody.connection).toMatchObject({ status: "connected", transport: "sse" });
    expect(connectedBody.connection.tools.map((tool) => tool.name)).toEqual(["sse_echo"]);
    expect(getAuthHeaders).toContain("Bearer sse-test-token");
    expect(postAuthHeaders).toContain("Bearer sse-test-token");

    const called = await built.app.inject({
      method: "POST",
      url: `${base}/${connection.id}/tools/sse_echo/call`,
      headers,
      payload: { arguments: { message: "hello sse" } },
    });
    expect(called.statusCode, called.body).toBe(200);
    expect(JSON.stringify((called.json() as { result: unknown }).result)).toContain("sse:hello sse");

    const listed = await built.app.inject({ method: "GET", url: base, headers });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json() as unknown).toMatchObject({
      connections: [
        expect.objectContaining({
          id: connection.id,
          transport: "sse",
          status: "connected",
          hasAuthToken: true,
        }),
      ],
    });
  });

  it("keeps Streamable HTTP as default, validates transports and blocks cross-origin SSE endpoints", async () => {
    const { workspaceId, headers } = await ownerContext();
    const base = `/api/workspaces/${workspaceId}/mcp/connections`;
    const defaultTransport = await built.app.inject({
      method: "POST",
      url: base,
      headers,
      payload: { name: "Default HTTP MCP", url: `${sseBaseUrl}/mcp` },
    });
    expect(defaultTransport.statusCode, defaultTransport.body).toBe(201);
    expect((defaultTransport.json() as { connection: { transport: string } }).connection.transport).toBe(
      "streamable-http",
    );

    const invalidTransport = await built.app.inject({
      method: "POST",
      url: base,
      headers,
      payload: { name: "Bad transport", url: `${sseBaseUrl}/sse`, transport: "websocket" },
    });
    expect(invalidTransport.statusCode).toBe(400);

    const crossOrigin = await built.app.inject({
      method: "POST",
      url: base,
      headers,
      payload: { name: "Cross origin SSE", url: `${sseBaseUrl}/sse-cross-origin`, transport: "sse" },
    });
    expect(crossOrigin.statusCode, crossOrigin.body).toBe(201);
    const crossId = (crossOrigin.json() as { connection: { id: string } }).connection.id;
    const failed = await built.app.inject({
      method: "POST",
      url: `${base}/${crossId}/connect`,
      headers,
    });
    expect(failed.statusCode).toBe(400);
    expect(failed.body).toContain("same origin");

    const switched = await built.app.inject({
      method: "PATCH",
      url: `${base}/${crossId}`,
      headers,
      payload: { transport: "streamable-http" },
    });
    expect(switched.statusCode, switched.body).toBe(200);
    expect(switched.json() as unknown).toMatchObject({
      connection: { transport: "streamable-http", status: "disconnected" },
    });

    const removed = await built.app.inject({ method: "DELETE", url: `${base}/${crossId}`, headers });
    expect(removed.statusCode, removed.body).toBe(200);
  });
});
