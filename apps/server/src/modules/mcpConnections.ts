import { validateWebhookUrl } from "@lume/core/webhooks";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { decryptSecret, encryptSecret } from "../lib/secrets";

const MCP_TRANSPORTS = ["streamable-http", "sse"] as const;
type McpTransport = (typeof MCP_TRANSPORTS)[number];

interface McpConnectionRow {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
  transport?: string | null;
  auth_token_enc: string | null;
  status: string;
  tools: Array<{ name?: string; description?: string; inputSchema?: Record<string, unknown> }>;
  last_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

interface SseEvent {
  event: string;
  data: string;
}

function mcpTransport(row: McpConnectionRow): McpTransport {
  return row.transport === "sse" ? "sse" : "streamable-http";
}

function mcpJson(row: McpConnectionRow) {
  const tools = Array.isArray(row.tools)
    ? row.tools
        .filter((tool) => tool && typeof tool.name === "string")
        .map((tool) => ({
          name: String(tool.name),
          description: typeof tool.description === "string" ? tool.description : "",
          inputSchema: tool.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : { type: "object" },
        }))
    : [];
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    url: row.url,
    transport: mcpTransport(row),
    status: row.status,
    hasAuthToken: Boolean(row.auth_token_enc),
    tools,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mcpAuthHeaders(connection: McpConnectionRow, signingSecret: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (connection.auth_token_enc) {
    try {
      const token = decryptSecret(signingSecret, connection.auth_token_enc);
      if (token) headers.authorization = `Bearer ${token}`;
    } catch {
      throw new Error("Stored MCP credential could not be decrypted");
    }
  }
  return headers;
}

function parseToolsResult(result: unknown): Array<{
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}> {
  const payload = (result ?? {}) as { tools?: unknown };
  return Array.isArray(payload.tools)
    ? payload.tools
        .filter((tool): tool is Record<string, unknown> => Boolean(tool && typeof tool === "object"))
        .map((tool) => ({
          name: String(tool.name ?? ""),
          description: typeof tool.description === "string" ? tool.description : "",
          inputSchema:
            tool.inputSchema && typeof tool.inputSchema === "object"
              ? (tool.inputSchema as Record<string, unknown>)
              : { type: "object" },
        }))
        .filter((tool) => tool.name)
    : [];
}

function initializePayload(id: number, protocolVersion: string) {
  return {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: "lume-workspace", version: "1.0.0" },
    },
  };
}

function parseJsonRpcBody(body: string, contentType: string): JsonRpcResponse {
  const trimmed = body.trim();
  if (!trimmed) return {};
  if (contentType.includes("text/event-stream")) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let index = dataLines.length - 1; index >= 0; index -= 1) {
      try {
        const parsed = JSON.parse(dataLines[index]!) as JsonRpcResponse;
        if (parsed.result !== undefined || parsed.error !== undefined) return parsed;
      } catch {
        // Try the next SSE data line.
      }
    }
    throw new Error("MCP server returned an invalid event stream");
  }
  return JSON.parse(trimmed) as JsonRpcResponse;
}

async function mcpRequest(
  connection: McpConnectionRow,
  signingSecret: string,
  payload: Record<string, unknown>,
  sessionId?: string | null,
): Promise<{ response: JsonRpcResponse; sessionId: string | null }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...mcpAuthHeaders(connection, signingSecret),
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const response = await fetch(connection.url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12_000),
  });
  const nextSession = response.headers.get("mcp-session-id") ?? sessionId ?? null;
  const text = await response.text();
  if (!response.ok) {
    const detail = text.replace(/\s+/g, " ").slice(0, 240);
    throw new Error(`MCP server returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
  }
  if (!text.trim()) return { response: {}, sessionId: nextSession };
  const parsed = parseJsonRpcBody(text, response.headers.get("content-type") ?? "");
  if (parsed.error) throw new Error(parsed.error.message ?? `MCP error ${parsed.error.code ?? ""}`.trim());
  return { response: parsed, sessionId: nextSession };
}

function parseSseBlock(block: string): SseEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    const colon = rawLine.indexOf(":");
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    let value = colon === -1 ? "" : rawLine.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value || "message";
    else if (field === "data") data.push(value);
  }
  return data.length > 0 ? { event, data: data.join("\n") } : null;
}

interface SseSession {
  request: (payload: Record<string, unknown>) => Promise<JsonRpcResponse>;
  close: () => void;
}

/**
 * Opens a legacy MCP HTTP+SSE session (GET event stream + endpoint event + POST JSON-RPC).
 * The stream is closed by `close()` as soon as the short-lived operation completes.
 */
async function openSseSession(connection: McpConnectionRow, signingSecret: string): Promise<SseSession> {
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 30_000);
  const authHeaders = mcpAuthHeaders(connection, signingSecret);
  const response = await fetch(connection.url, {
    method: "GET",
    headers: { accept: "text/event-stream", ...authHeaders },
    signal: controller.signal,
  });
  if (!response.ok || !response.body) {
    const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 240);
    controller.abort();
    clearTimeout(abortTimer);
    throw new Error(`MCP SSE server returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const queue: SseEvent[] = [];
  const waiters: Array<(event: SseEvent | null) => void> = [];
  let closed = false;
  let streamError: Error | null = null;
  const pushEvent = (event: SseEvent) => {
    const waiter = waiters.shift();
    if (waiter) waiter(event);
    else queue.push(event);
  };
  void (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let match = /\r?\n\r?\n/.exec(buffer);
        while (match) {
          const block = buffer.slice(0, match.index);
          buffer = buffer.slice(match.index + match[0].length);
          const parsed = parseSseBlock(block);
          if (parsed) pushEvent(parsed);
          match = /\r?\n\r?\n/.exec(buffer);
        }
      }
    } catch (caught) {
      if (!controller.signal.aborted) {
        streamError = caught instanceof Error ? caught : new Error("MCP SSE stream failed");
      }
    } finally {
      closed = true;
      while (waiters.length > 0) waiters.shift()!(null);
    }
  })();
  function nextEvent(timeoutMs: number): Promise<SseEvent> {
    if (queue.length > 0) return Promise.resolve(queue.shift()!);
    if (closed) return Promise.reject(streamError ?? new Error("MCP SSE stream closed"));
    return new Promise<SseEvent>((resolve, reject) => {
      let onEvent: (event: SseEvent | null) => void = () => undefined;
      const timer = setTimeout(
        () => {
          const index = waiters.indexOf(onEvent);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error("Timed out waiting for MCP SSE event"));
        },
        Math.max(1, timeoutMs),
      );
      onEvent = (event) => {
        clearTimeout(timer);
        if (event) resolve(event);
        else reject(streamError ?? new Error("MCP SSE stream closed"));
      };
      waiters.push(onEvent);
    });
  }
  const close = () => {
    clearTimeout(abortTimer);
    controller.abort();
    void reader.cancel().catch(() => undefined);
  };
  try {
    let endpoint: string | null = null;
    const deadline = Date.now() + 12_000;
    while (!endpoint) {
      const event = await nextEvent(deadline - Date.now());
      if (event.event !== "endpoint") continue;
      const raw = event.data.trim();
      let resolved: URL;
      try {
        resolved = new URL(raw, connection.url);
      } catch {
        throw new Error("MCP SSE server returned an invalid endpoint");
      }
      if (resolved.origin !== new URL(connection.url).origin) {
        throw new Error("MCP SSE endpoint must use the same origin as the server URL");
      }
      endpoint = resolved.toString();
    }
    const endpointUrl = endpoint;
    async function request(payload: Record<string, unknown>): Promise<JsonRpcResponse> {
      const post = await fetch(endpointUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...authHeaders,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12_000),
      });
      if (!post.ok) {
        const detail = (await post.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 240);
        throw new Error(`MCP SSE server returned HTTP ${post.status}${detail ? `: ${detail}` : ""}`);
      }
      await post.text().catch(() => "");
      if (payload.id === undefined || payload.id === null) return {};
      const deadlineMs = Date.now() + 12_000;
      while (Date.now() < deadlineMs) {
        const event = await nextEvent(deadlineMs - Date.now());
        if (event.event !== "message") continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          continue;
        }
        const candidates = Array.isArray(parsed) ? parsed : [parsed];
        for (const candidate of candidates) {
          if (!candidate || typeof candidate !== "object") continue;
          const rpc = candidate as JsonRpcResponse;
          if (String(rpc.id) !== String(payload.id)) continue;
          if (rpc.error) throw new Error(rpc.error.message ?? `MCP error ${rpc.error.code ?? ""}`.trim());
          return rpc;
        }
      }
      throw new Error("Timed out waiting for MCP SSE response");
    }
    return { request, close };
  } catch (caught) {
    close();
    throw caught;
  }
}

async function withSseSession<T>(
  connection: McpConnectionRow,
  signingSecret: string,
  handler: (request: (payload: Record<string, unknown>) => Promise<JsonRpcResponse>) => Promise<T>,
): Promise<T> {
  const session = await openSseSession(connection, signingSecret);
  try {
    return await handler(session.request);
  } finally {
    session.close();
  }
}

async function connectMcpServer(connection: McpConnectionRow, signingSecret: string) {
  if (mcpTransport(connection) === "sse") {
    return withSseSession(connection, signingSecret, async (request) => {
      const init = await request(initializePayload(1, "2024-11-05"));
      const info = (init.result ?? {}) as { serverInfo?: { name?: string; version?: string } };
      await request({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }).catch(() => undefined);
      const listed = await request({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
      return { info: info.serverInfo ?? {}, tools: parseToolsResult(listed.result) };
    });
  }
  const init = await mcpRequest(connection, signingSecret, initializePayload(1, "2025-03-26"));
  const sessionId = init.sessionId;
  const info = (init.response.result ?? {}) as { serverInfo?: { name?: string; version?: string } };
  await mcpRequest(
    connection,
    signingSecret,
    { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
    sessionId,
  ).catch(() => undefined);
  const listed = await mcpRequest(
    connection,
    signingSecret,
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    sessionId,
  );
  return { info: info.serverInfo ?? {}, tools: parseToolsResult(listed.response.result) };
}

export function registerMcpConnectionRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  app.get("/api/workspaces/:wid/mcp/connections", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<McpConnectionRow>(
      "SELECT * FROM mcp_connections WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return { connections: rows.rows.map(mcpJson) };
  });

  app.post("/api/workspaces/:wid/mcp/connections", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only owners/admins can add MCP connections");
    }
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        url: z.string().url().max(2000),
        authToken: z.string().max(4000).optional(),
        transport: z.enum(MCP_TRANSPORTS).optional(),
      })
      .parse(request.body);
    const urlError = validateWebhookUrl(input.url);
    if (urlError && !config.allowPrivateWebhooks) throw errors.validation(urlError);
    const id = newId("mcp");
    const token = input.authToken?.trim();
    const transport = input.transport ?? "streamable-http";
    await db.query(
      "INSERT INTO mcp_connections (id, workspace_id, name, url, transport, auth_token_enc, status, created_by) VALUES ($1, $2, $3, $4, $5, $6, 'disconnected', $7)",
      [
        id,
        wid,
        input.name,
        input.url,
        transport,
        token ? encryptSecret(config.signingSecret, token) : null,
        auth.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mcp.connection_created",
      resourceType: "mcp_connection",
      resourceId: id,
      metadata: { name: input.name, url: input.url, transport },
    });
    const row = await db.query<McpConnectionRow>("SELECT * FROM mcp_connections WHERE id = $1", [id]);
    reply.code(201);
    return { connection: mcpJson(row.rows[0]!) };
  });

  app.patch("/api/workspaces/:wid/mcp/connections/:connectionId", async (request) => {
    const { wid, connectionId } = z.object({ wid: z.string(), connectionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const existing = await db.query<McpConnectionRow>(
      "SELECT * FROM mcp_connections WHERE id = $1 AND workspace_id = $2",
      [connectionId, wid],
    );
    if (!existing.rows[0]) throw errors.notFound("MCP connection not found");
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        url: z.string().url().max(2000).optional(),
        authToken: z.string().max(4000).nullable().optional(),
        transport: z.enum(MCP_TRANSPORTS).optional(),
      })
      .parse(request.body);
    if (input.url) {
      const urlError = validateWebhookUrl(input.url);
      if (urlError && !config.allowPrivateWebhooks) throw errors.validation(urlError);
    }
    let tokenEnc = existing.rows[0].auth_token_enc;
    if (input.authToken !== undefined) {
      const token = input.authToken?.trim() ?? "";
      tokenEnc = token ? encryptSecret(config.signingSecret, token) : null;
    }
    await db.query(
      `UPDATE mcp_connections
       SET name = COALESCE($2, name), url = COALESCE($3, url), auth_token_enc = $4,
           transport = COALESCE($5, transport),
           status = CASE WHEN url <> COALESCE($3, url) OR transport <> COALESCE($5, transport) THEN 'disconnected' ELSE status END,
           updated_at = now()
       WHERE id = $1 AND workspace_id = $6`,
      [connectionId, input.name ?? null, input.url ?? null, tokenEnc, input.transport ?? null, wid],
    );
    const row = await db.query<McpConnectionRow>("SELECT * FROM mcp_connections WHERE id = $1", [connectionId]);
    return { connection: mcpJson(row.rows[0]!) };
  });

  app.delete("/api/workspaces/:wid/mcp/connections/:connectionId", async (request) => {
    const { wid, connectionId } = z.object({ wid: z.string(), connectionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const result = await db.query("DELETE FROM mcp_connections WHERE id = $1 AND workspace_id = $2", [
      connectionId,
      wid,
    ]);
    if (result.rowCount === 0) throw errors.notFound("MCP connection not found");
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/mcp/connections/:connectionId/connect", async (request) => {
    const { wid, connectionId } = z.object({ wid: z.string(), connectionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const existing = await db.query<McpConnectionRow>(
      "SELECT * FROM mcp_connections WHERE id = $1 AND workspace_id = $2",
      [connectionId, wid],
    );
    const connection = existing.rows[0];
    if (!connection) throw errors.notFound("MCP connection not found");
    try {
      const connected = await connectMcpServer(connection, config.signingSecret);
      const updated = await db.query<McpConnectionRow>(
        "UPDATE mcp_connections SET status = 'connected', tools = $2::jsonb, last_error = NULL, updated_at = now() WHERE id = $1 RETURNING *",
        [connectionId, JSON.stringify(connected.tools)],
      );
      await recordAudit(db, {
        workspaceId: wid,
        actorId: auth.userId,
        action: "mcp.connection_connected",
        resourceType: "mcp_connection",
        resourceId: connectionId,
        metadata: { tools: connected.tools.length, transport: mcpTransport(connection) },
      });
      return { connection: mcpJson(updated.rows[0]!) };
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "MCP connection failed";
      await db.query("UPDATE mcp_connections SET status = 'error', last_error = $2, updated_at = now() WHERE id = $1", [
        connectionId,
        message.slice(0, 500),
      ]);
      throw errors.validation(`MCP connection failed: ${message}`);
    }
  });

  app.post("/api/workspaces/:wid/mcp/connections/:connectionId/tools/:toolName/call", async (request) => {
    const { wid, connectionId, toolName } = z
      .object({ wid: z.string(), connectionId: z.string(), toolName: z.string() })
      .parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const input = z.object({ arguments: z.record(z.string(), z.unknown()).default({}) }).parse(request.body ?? {});
    const existing = await db.query<McpConnectionRow>(
      "SELECT * FROM mcp_connections WHERE id = $1 AND workspace_id = $2",
      [connectionId, wid],
    );
    const connection = existing.rows[0];
    if (!connection) throw errors.notFound("MCP connection not found");
    if (connection.status !== "connected") throw errors.validation("Connect the MCP server before calling tools");
    if (!connection.tools.some((tool) => tool.name === toolName)) {
      throw errors.validation(`Unknown MCP tool: ${toolName}`);
    }
    let result: unknown;
    if (mcpTransport(connection) === "sse") {
      result = await withSseSession(connection, config.signingSecret, async (request) => {
        await request(initializePayload(1, "2024-11-05"));
        await request({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }).catch(() => undefined);
        const called = await request({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: toolName, arguments: input.arguments },
        });
        return called.result ?? null;
      });
    } else {
      const init = await mcpRequest(connection, config.signingSecret, initializePayload(1, "2025-03-26"));
      await mcpRequest(
        connection,
        config.signingSecret,
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        init.sessionId,
      ).catch(() => undefined);
      const called = await mcpRequest(
        connection,
        config.signingSecret,
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: toolName, arguments: input.arguments } },
        init.sessionId,
      );
      result = called.response.result ?? null;
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mcp.tool_called",
      resourceType: "mcp_connection",
      resourceId: connectionId,
      metadata: { tool: toolName, transport: mcpTransport(connection) },
    });
    return { ok: true, result };
  });
}
