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

interface McpConnectionRow {
  id: string;
  workspace_id: string;
  name: string;
  url: string;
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
    status: row.status,
    hasAuthToken: Boolean(row.auth_token_enc),
    tools,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  if (connection.auth_token_enc) {
    try {
      const token = decryptSecret(signingSecret, connection.auth_token_enc);
      if (token) headers.authorization = `Bearer ${token}`;
    } catch {
      throw new Error("Stored MCP credential could not be decrypted");
    }
  }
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

async function connectMcpServer(connection: McpConnectionRow, signingSecret: string) {
  const init = await mcpRequest(connection, signingSecret, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "lume-workspace", version: "1.0.0" },
    },
  });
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
  const result = (listed.response.result ?? {}) as { tools?: unknown };
  const tools = Array.isArray(result.tools)
    ? result.tools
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
  return { info: info.serverInfo ?? {}, tools };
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
      })
      .parse(request.body);
    const urlError = validateWebhookUrl(input.url);
    if (urlError && !config.allowPrivateWebhooks) throw errors.validation(urlError);
    const id = newId("mcp");
    const token = input.authToken?.trim();
    await db.query(
      "INSERT INTO mcp_connections (id, workspace_id, name, url, auth_token_enc, status, created_by) VALUES ($1, $2, $3, $4, $5, 'disconnected', $6)",
      [id, wid, input.name, input.url, token ? encryptSecret(config.signingSecret, token) : null, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mcp.connection_created",
      resourceType: "mcp_connection",
      resourceId: id,
      metadata: { name: input.name, url: input.url },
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
      "UPDATE mcp_connections SET name = COALESCE($2, name), url = COALESCE($3, url), auth_token_enc = $4, status = CASE WHEN url <> COALESCE($3, url) THEN 'disconnected' ELSE status END, updated_at = now() WHERE id = $1 AND workspace_id = $5",
      [connectionId, input.name ?? null, input.url ?? null, tokenEnc, wid],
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
        metadata: { tools: connected.tools.length },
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
    const init = await mcpRequest(connection, config.signingSecret, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "lume-workspace", version: "1.0.0" },
      },
    });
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
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mcp.tool_called",
      resourceType: "mcp_connection",
      resourceId: connectionId,
      metadata: { tool: toolName },
    });
    return { ok: true, result: called.response.result ?? null };
  });
}
