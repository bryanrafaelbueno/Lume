import vm from "node:vm";
import { type Capability, normalizeCapabilities } from "@lume/core";
import { buildWebhookEnvelope, validateWebhookUrl, WEBHOOK_EVENTS } from "@lume/core/webhooks";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap, getMembership, requirePageAccess, requirePageView } from "../lib/access";
import { createApiToken, requireAuth, requireUserId, type TokenAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, newToken } from "../lib/ids";
import { encryptSecret } from "../lib/secrets";
import { loadDatabaseBundle, queryDataSource, queryView } from "../services/databaseService";
import { createPage, getPageRow, listBlocksFlat, rebuildPageDerivedData } from "../services/pageService";

const VALID_CAPABILITIES: Capability[] = [
  "read_content",
  "insert_content",
  "update_content",
  "read_comments",
  "insert_comments",
  "read_user_info_with_email",
  "read_user_info_without_email",
  "view_agents",
  "edit_agents",
];

const DANGEROUS_CODE_PATTERN =
  /\b(process|require|module|exports|globalThis|global|Function|eval|import|fetch|XMLHttpRequest|WebSocket|Deno|Bun)\b|constructor\s*\[|__proto__|prototype\s*\[/;

function hasCapability(auth: TokenAuth, capability: Capability): boolean {
  if (auth.capabilities.includes(capability)) return true;
  if (capability === "read_user_info_without_email" && auth.capabilities.includes("read_user_info_with_email"))
    return true;
  return false;
}

const MCP_PROTOCOL_VERSION = "2025-06-18";
const MCP_INSTRUCTIONS = "Lume Workspace MCP server. Write tools require confirm=true and appropriate capabilities.";
const MCP_RECOMMENDED_CAPABILITIES: Capability[] = [
  "read_content",
  "insert_content",
  "update_content",
  "read_comments",
  "insert_comments",
];

type McpClientConfigStyle = "mcpServers" | "servers" | "url";

interface McpClientDefinition {
  id: string;
  name: string;
  description: string;
  configStyle: McpClientConfigStyle;
}

const MCP_CLIENT_CATALOG: McpClientDefinition[] = [
  {
    id: "claude",
    name: "Claude",
    description: "Add a custom connector with the endpoint URL and OAuth or a Bearer token.",
    configStyle: "mcpServers",
  },
  {
    id: "cursor",
    name: "Cursor",
    description: "Add this server to ~/.cursor/mcp.json.",
    configStyle: "mcpServers",
  },
  {
    id: "vscode",
    name: "VS Code",
    description: "Add this server to .vscode/mcp.json.",
    configStyle: "servers",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    description: "Add a custom MCP connector with the endpoint URL.",
    configStyle: "url",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    description: "Add this server to ~/.codeium/windsurf/mcp_config.json.",
    configStyle: "mcpServers",
  },
  {
    id: "cline",
    name: "Cline",
    description: "Add this server in Cline MCP servers settings.",
    configStyle: "mcpServers",
  },
  {
    id: "zed",
    name: "Zed",
    description: "Add this server to Zed context_servers settings.",
    configStyle: "mcpServers",
  },
  {
    id: "continue",
    name: "Continue",
    description: "Add this server to the Continue MCP configuration.",
    configStyle: "mcpServers",
  },
  {
    id: "raycast",
    name: "Raycast",
    description: "Add Lume as a custom MCP server in Raycast.",
    configStyle: "mcpServers",
  },
  {
    id: "codex",
    name: "Codex",
    description: "Add Lume to the Codex MCP server settings.",
    configStyle: "mcpServers",
  },
];

const MCP_CONNECTION_TYPES = [
  {
    id: "streamable-http",
    label: "Streamable HTTP",
    description: "Recommended for new clients.",
  },
  {
    id: "stdio",
    label: "STDIO (via mcp-remote)",
    description: "Use this when the client does not support remote HTTP connections.",
  },
] as const;

function mcpClientConfigs(
  client: McpClientDefinition,
  endpointUrl: string,
  token: string,
): Record<"streamable-http" | "stdio", string> {
  const headers = { Authorization: `Bearer ${token}` };
  const httpEntry = { type: "http", url: endpointUrl, headers };
  const stdioEntry = {
    command: "npx",
    args: ["-y", "mcp-remote", endpointUrl, "--header", `Authorization: Bearer ${token}`],
  };
  if (client.configStyle === "servers") {
    return {
      "streamable-http": JSON.stringify({ servers: { lume: httpEntry } }, null, 2),
      stdio: JSON.stringify({ servers: { lume: { type: "stdio", ...stdioEntry } } }, null, 2),
    };
  }
  if (client.configStyle === "url") {
    return {
      "streamable-http": JSON.stringify({ url: endpointUrl, headers }, null, 2),
      stdio: JSON.stringify({ mcpServers: { lume: stdioEntry } }, null, 2),
    };
  }
  return {
    "streamable-http": JSON.stringify({ mcpServers: { lume: httpEntry } }, null, 2),
    stdio: JSON.stringify({ mcpServers: { lume: stdioEntry } }, null, 2),
  };
}

export function registerDeveloperRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  function mcpOrigin(request: FastifyRequest): string {
    const configured = config.webOrigin || config.publicUrl;
    if (configured) return configured.replace(/\/+$/, "");
    const host = typeof request.headers.host === "string" ? request.headers.host : `localhost:${config.port}`;
    return `${request.protocol}://${host}`;
  }

  // -------------------------------------------------------------------------
  // Tokens (FUN-113)
  // -------------------------------------------------------------------------
  app.get("/api/tokens", async (request) => {
    const userId = requireUserId(request);
    const rows = await db.query<{
      id: string;
      name: string;
      kind: string;
      workspace_id: string | null;
      token_prefix: string;
      capabilities: string[];
      created_at: string;
      last_used_at: string | null;
      expires_at: string | null;
      revoked_at: string | null;
    }>(
      "SELECT id, name, kind, workspace_id, token_prefix, capabilities, created_at, last_used_at, expires_at, revoked_at FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC",
      [userId],
    );
    return {
      tokens: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        workspaceId: row.workspace_id,
        prefix: row.token_prefix,
        capabilities: row.capabilities,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
      })),
    };
  });

  app.post("/api/tokens", async (request, reply) => {
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden("Token creation requires a user session");
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        workspaceId: z.string().nullable().optional(),
        kind: z.enum(["pat", "internal", "service", "mcp"]).default("pat"),
        capabilities: z.array(z.enum(VALID_CAPABILITIES as [Capability, ...Capability[]])).min(1),
        expiresAt: z.string().datetime().nullable().optional(),
      })
      .parse(request.body);
    if (input.workspaceId) {
      const membership = await getMembership(db, input.workspaceId, auth.userId);
      if (!membership) throw errors.notFound("Workspace not found");
      if (input.kind === "service" && !["owner", "admin"].includes(membership.role))
        throw errors.forbidden("Service tokens require an owner or admin role");
    }
    const capabilities = normalizeCapabilities(input.capabilities);
    const created = await createApiToken(db, {
      userId: auth.userId,
      workspaceId: input.workspaceId ?? null,
      name: input.name,
      kind: input.kind,
      capabilities,
      expiresAt: input.expiresAt ?? null,
    });
    await recordAudit(db, {
      workspaceId: input.workspaceId ?? null,
      actorId: auth.userId,
      action: "token.created",
      resourceType: "api_token",
      resourceId: created.id,
      metadata: { name: input.name, kind: input.kind, capabilities },
    });
    reply.code(201);
    return {
      token: created.token,
      id: created.id,
      prefix: created.prefix,
      capabilities,
      warning: "Save the token; it will not be shown again.",
    };
  });

  app.delete("/api/tokens/:tokenId", async (request) => {
    const userId = requireUserId(request);
    const { tokenId } = z.object({ tokenId: z.string() }).parse(request.params);
    const result = await db.query<{ workspace_id: string | null }>(
      "UPDATE api_tokens SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING workspace_id",
      [tokenId, userId],
    );
    if (!result.rows[0]) throw errors.notFound("Token not found");
    await recordAudit(db, {
      workspaceId: result.rows[0].workspace_id,
      actorId: userId,
      action: "token.revoked",
      resourceType: "api_token",
      resourceId: tokenId,
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Webhooks management & delivery log (FUN-116)
  // -------------------------------------------------------------------------
  async function requireWorkspaceManager(request: FastifyRequest, workspaceId: string) {
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden("Webhook management requires a user session");
    const { membership } = await import("../lib/access").then((module) =>
      module.requireWorkspaceMember(db, workspaceId, auth.userId),
    );
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden("Only owners/admins manage webhooks");
    return auth;
  }

  app.get("/api/workspaces/:wid/webhooks", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMemberRead(wid, auth.userId);
    const rows = await db.query<{
      id: string;
      url: string;
      events: string[];
      description: string;
      active: boolean;
      created_at: string;
      last_triggered_at: string | null;
    }>(
      "SELECT id, url, events, description, active, created_at, last_triggered_at FROM webhooks WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      webhooks: rows.rows.map((row) => ({
        id: row.id,
        url: row.url,
        events: row.events,
        description: row.description,
        active: row.active,
        createdAt: row.created_at,
        lastTriggeredAt: row.last_triggered_at,
        secretMasked: "whsec_••••••••",
      })),
    };
  });

  async function requireWorkspaceMemberRead(workspaceId: string, userId: string | null) {
    if (!userId) throw errors.unauthorized();
    const member = await db.query(
      "SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
      [workspaceId, userId],
    );
    if (!member.rows[0]) throw errors.notFound("Workspace not found");
  }

  app.post("/api/workspaces/:wid/webhooks", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = await requireWorkspaceManager(request, wid);
    const input = z
      .object({
        url: z.string().url().max(2000),
        events: z.array(z.string()).default([]),
        description: z.string().max(300).default(""),
        active: z.boolean().default(true),
      })
      .parse(request.body);
    for (const event of input.events) {
      if (!(WEBHOOK_EVENTS as readonly string[]).includes(event))
        throw errors.validation(`Invalid webhook event: ${event}`);
    }
    const urlError = validateWebhookUrl(input.url);
    if (urlError && !config.allowPrivateWebhooks) throw errors.validation(urlError);
    const id = newId("whk");
    const secret = newToken("whsec", 24);
    await db.query(
      "INSERT INTO webhooks (id, workspace_id, url, secret, events, description, active, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)",
      [
        id,
        wid,
        input.url,
        encryptSecret(config.signingSecret, secret),
        JSON.stringify(input.events),
        input.description,
        input.active,
        auth.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "webhook.created",
      resourceType: "webhook",
      resourceId: id,
      metadata: { url: input.url, events: input.events },
    });
    reply.code(201);
    return {
      webhook: {
        id,
        url: input.url,
        events: input.events,
        description: input.description,
        active: input.active,
        secretMasked: "whsec_••••••••",
      },
      secret,
      warning: "Save the secret; it will not be shown again.",
    };
  });

  app.patch("/api/workspaces/:wid/webhooks/:webhookId", async (request) => {
    const { wid, webhookId } = z.object({ wid: z.string(), webhookId: z.string() }).parse(request.params);
    const auth = await requireWorkspaceManager(request, wid);
    const input = z
      .object({
        url: z.string().url().max(2000).optional(),
        events: z.array(z.string()).optional(),
        description: z.string().max(300).optional(),
        active: z.boolean().optional(),
      })
      .parse(request.body);
    if (input.events) {
      for (const event of input.events)
        if (!(WEBHOOK_EVENTS as readonly string[]).includes(event)) throw errors.validation(`Invalid event: ${event}`);
    }
    if (input.url) {
      const urlError = validateWebhookUrl(input.url);
      if (urlError && !config.allowPrivateWebhooks) throw errors.validation(urlError);
    }
    const existing = await db.query("SELECT 1 FROM webhooks WHERE id = $1 AND workspace_id = $2", [webhookId, wid]);
    if (!existing.rows[0]) throw errors.notFound("Webhook not found");
    await db.query(
      "UPDATE webhooks SET url = COALESCE($2, url), events = COALESCE($3::jsonb, events), description = COALESCE($4, description), active = COALESCE($5, active), updated_at = now() WHERE id = $1",
      [
        webhookId,
        input.url ?? null,
        input.events ? JSON.stringify(input.events) : null,
        input.description ?? null,
        input.active ?? null,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "webhook.updated",
      resourceType: "webhook",
      resourceId: webhookId,
    });
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid/webhooks/:webhookId", async (request) => {
    const { wid, webhookId } = z.object({ wid: z.string(), webhookId: z.string() }).parse(request.params);
    const auth = await requireWorkspaceManager(request, wid);
    const result = await db.query("DELETE FROM webhooks WHERE id = $1 AND workspace_id = $2", [webhookId, wid]);
    if (result.rowCount === 0) throw errors.notFound("Webhook not found");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "webhook.deleted",
      resourceType: "webhook",
      resourceId: webhookId,
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/webhooks/:webhookId/rotate-secret", async (request) => {
    const { wid, webhookId } = z.object({ wid: z.string(), webhookId: z.string() }).parse(request.params);
    const auth = await requireWorkspaceManager(request, wid);
    const existing = await db.query("SELECT 1 FROM webhooks WHERE id = $1 AND workspace_id = $2", [webhookId, wid]);
    if (!existing.rows[0]) throw errors.notFound("Webhook not found");
    const secret = newToken("whsec", 24);
    await db.query("UPDATE webhooks SET secret = $2, updated_at = now() WHERE id = $1", [
      webhookId,
      encryptSecret(config.signingSecret, secret),
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "webhook.secret_rotated",
      resourceType: "webhook",
      resourceId: webhookId,
    });
    return { ok: true, secret };
  });

  app.post("/api/workspaces/:wid/webhooks/:webhookId/test", async (request, reply) => {
    const { wid, webhookId } = z.object({ wid: z.string(), webhookId: z.string() }).parse(request.params);
    const auth = await requireWorkspaceManager(request, wid);
    const webhook = await db.query<{ id: string; events: string[] }>(
      "SELECT id, events FROM webhooks WHERE id = $1 AND workspace_id = $2",
      [webhookId, wid],
    );
    if (!webhook.rows[0]) throw errors.notFound("Webhook not found");
    const eventId = newId("evt");
    const envelope = buildWebhookEnvelope({
      id: eventId,
      type: "webhook.test",
      workspaceId: wid,
      data: { message: "Lume test event", webhookId },
    });
    const deliveryId = newId("whd");
    await db.query(
      "INSERT INTO webhook_deliveries (id, workspace_id, webhook_id, event_id, event_type, payload, status, next_attempt_at) VALUES ($1, $2, $3, $4, 'webhook.test', $5::jsonb, 'pending', now())",
      [deliveryId, wid, webhookId, eventId, JSON.stringify(envelope)],
    );
    void auth;
    reply.code(202);
    return { ok: true, deliveryId, eventId };
  });

  app.get("/api/workspaces/:wid/webhooks/:webhookId/deliveries", async (request) => {
    const { wid, webhookId } = z.object({ wid: z.string(), webhookId: z.string() }).parse(request.params);
    requireAuth(request);
    await requireWorkspaceManager(request, wid);
    const rows = await db.query<{
      id: string;
      event_id: string;
      event_type: string;
      status: string;
      attempts: number;
      last_status_code: number | null;
      last_error: string | null;
      next_attempt_at: string | null;
      created_at: string;
      delivered_at: string | null;
    }>(
      "SELECT id, event_id, event_type, status, attempts, last_status_code, last_error, next_attempt_at, created_at, delivered_at FROM webhook_deliveries WHERE webhook_id = $1 AND workspace_id = $2 ORDER BY created_at DESC LIMIT 100",
      [webhookId, wid],
    );
    return {
      deliveries: rows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        eventType: row.event_type,
        status: row.status,
        attempts: row.attempts,
        lastStatusCode: row.last_status_code,
        lastError: row.last_error,
        nextAttemptAt: row.next_attempt_at,
        createdAt: row.created_at,
        deliveredAt: row.delivered_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/webhooks/deliveries/:deliveryId/replay", async (request) => {
    const { wid, deliveryId } = z.object({ wid: z.string(), deliveryId: z.string() }).parse(request.params);
    const auth = await requireWorkspaceManager(request, wid);
    const result = await db.query(
      "UPDATE webhook_deliveries SET status = 'pending', attempts = 0, next_attempt_at = now(), last_error = NULL, delivered_at = NULL WHERE id = $1 AND workspace_id = $2 RETURNING id",
      [deliveryId, wid],
    );
    if (!result.rows[0]) throw errors.notFound("Delivery not found");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "webhook.delivery_replayed",
      resourceType: "webhook_delivery",
      resourceId: deliveryId,
    });
    return { ok: true };
  });

  app.get("/api/workspaces/:wid/webhooks/events", async (request) => {
    z.object({ wid: z.string() }).parse(request.params);
    requireAuth(request);
    return {
      events: WEBHOOK_EVENTS,
      signature: {
        header: "x-lume-signature",
        timestampHeader: "x-lume-timestamp",
        scheme: "sha256=hex(HMAC_SHA256(secret, <timestamp>.<rawBody>))",
        toleranceSeconds: 300,
      },
    };
  });

  // -------------------------------------------------------------------------
  // Workers (FUN-121) - isolated JS execution with timeout
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/workers", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMemberRead(wid, auth.userId);
    const rows = await db.query<{
      id: string;
      name: string;
      code: string;
      triggers: unknown[];
      enabled: boolean;
      created_at: string;
    }>(
      "SELECT id, name, code, triggers, enabled, created_at FROM workers WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      workers: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code,
        triggers: row.triggers,
        enabled: row.enabled,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/workers", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden();
    const member = await db.query<{ role: string }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
      [wid, auth.userId],
    );
    if (!member.rows[0] || ["guest", "restricted"].includes(member.rows[0].role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        code: z.string().min(1).max(20_000),
        triggers: z.array(z.string().max(100)).default([]),
        enabled: z.boolean().default(true),
      })
      .parse(request.body);
    validateWorkerCode(input.code);
    const id = newId("wrk");
    await db.query(
      "INSERT INTO workers (id, workspace_id, name, code, triggers, enabled, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)",
      [id, wid, input.name, input.code, JSON.stringify(input.triggers), input.enabled, auth.userId],
    );
    reply.code(201);
    return { worker: { id, ...input } };
  });

  app.patch("/api/workspaces/:wid/workers/:workerId", async (request) => {
    const { wid, workerId } = z.object({ wid: z.string(), workerId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        code: z.string().min(1).max(20_000).optional(),
        triggers: z.array(z.string().max(100)).optional(),
        enabled: z.boolean().optional(),
      })
      .parse(request.body);
    if (input.code) validateWorkerCode(input.code);
    const result = await db.query(
      "UPDATE workers SET name = COALESCE($3, name), code = COALESCE($4, code), triggers = COALESCE($5::jsonb, triggers), enabled = COALESCE($6, enabled), updated_at = now() WHERE id = $1 AND workspace_id = $2 RETURNING id",
      [
        workerId,
        wid,
        input.name ?? null,
        input.code ?? null,
        input.triggers ? JSON.stringify(input.triggers) : null,
        input.enabled ?? null,
      ],
    );
    if (!result.rows[0]) throw errors.notFound("Worker not found");
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/workers/:workerId/run", async (request) => {
    const { wid, workerId } = z.object({ wid: z.string(), workerId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden();
    await requireWorkspaceMemberRead(wid, auth.userId);
    const worker = await db.query<{ id: string; code: string; enabled: boolean }>(
      "SELECT id, code, enabled FROM workers WHERE id = $1 AND workspace_id = $2",
      [workerId, wid],
    );
    if (!worker.rows[0]) throw errors.notFound("Worker not found");
    if (!worker.rows[0].enabled) throw errors.validation("Worker disabled");
    const input = z.object({ input: z.unknown().default({}) }).parse(request.body ?? {});
    const runId = newId("wrn");
    const started = Date.now();
    const logs: string[] = [];
    try {
      const value = executeWorkerCode(worker.rows[0].code, input.input, logs);
      await db.query(
        "INSERT INTO worker_runs (id, workspace_id, worker_id, status, input, output, logs, finished_at) VALUES ($1, $2, $3, 'success', $4::jsonb, $5::jsonb, $6::jsonb, now())",
        [
          runId,
          wid,
          workerId,
          JSON.stringify(input.input ?? {}),
          JSON.stringify({ value: value ?? null }),
          JSON.stringify(logs),
        ],
      );
      return { ok: true, runId, output: value ?? null, logs, durationMs: Date.now() - started };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Worker error";
      await db.query(
        "INSERT INTO worker_runs (id, workspace_id, worker_id, status, input, error, logs, finished_at) VALUES ($1, $2, $3, 'failed', $4::jsonb, $5, $6::jsonb, now())",
        [runId, wid, workerId, JSON.stringify(input.input ?? {}), message, JSON.stringify(logs)],
      );
      throw errors.validation(`Worker failed: ${message}`);
    }
  });

  app.get("/api/workspaces/:wid/workers/:workerId/runs", async (request) => {
    const { wid, workerId } = z.object({ wid: z.string(), workerId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMemberRead(wid, auth.userId);
    const rows = await db.query<{
      id: string;
      status: string;
      input: unknown;
      output: unknown;
      error: string | null;
      logs: unknown;
      started_at: string;
      finished_at: string | null;
    }>(
      "SELECT id, status, input, output, error, logs, started_at, finished_at FROM worker_runs WHERE worker_id = $1 AND workspace_id = $2 ORDER BY started_at DESC LIMIT 50",
      [workerId, wid],
    );
    return {
      runs: rows.rows.map((row) => ({
        id: row.id,
        status: row.status,
        input: row.input,
        output: row.output,
        error: row.error,
        logs: row.logs,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
      })),
    };
  });

  // -------------------------------------------------------------------------
  // Custom Blocks (FUN-122)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/custom-blocks", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMemberRead(wid, auth.userId);
    const rows = await db.query<{
      id: string;
      name: string;
      code: string;
      manifest: Record<string, unknown>;
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, name, code, manifest, created_at, updated_at FROM custom_blocks WHERE workspace_id = $1 ORDER BY name",
      [wid],
    );
    return {
      customBlocks: rows.rows.map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code,
        manifest: row.manifest,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  });

  app.post("/api/workspaces/:wid/custom-blocks", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden();
    const member = await db.query<{ role: string }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
      [wid, auth.userId],
    );
    if (!member.rows[0] || ["guest", "restricted"].includes(member.rows[0].role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100),
        code: z.string().min(1).max(40_000),
        manifest: z
          .object({
            props: z
              .array(
                z.object({
                  name: z.string().max(60),
                  type: z.string().max(30),
                  default: z.unknown().optional(),
                }),
              )
              .max(20)
              .optional(),
            description: z.string().max(300).optional(),
          })
          .default({}),
      })
      .parse(request.body);
    validateCustomBlockCode(input.code);
    const id = newId("cbl");
    await db.query(
      "INSERT INTO custom_blocks (id, workspace_id, name, code, manifest, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6)",
      [id, wid, input.name, input.code, JSON.stringify(input.manifest), auth.userId],
    );
    reply.code(201);
    return { customBlock: { id, name: input.name, code: input.code, manifest: input.manifest } };
  });

  app.patch("/api/workspaces/:wid/custom-blocks/:blockId", async (request) => {
    const { wid, blockId } = z.object({ wid: z.string(), blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        code: z.string().min(1).max(40_000).optional(),
        manifest: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    if (input.code) validateCustomBlockCode(input.code);
    const result = await db.query(
      "UPDATE custom_blocks SET name = COALESCE($3, name), code = COALESCE($4, code), manifest = COALESCE($5::jsonb, manifest), updated_at = now() WHERE id = $1 AND workspace_id = $2 RETURNING id",
      [blockId, wid, input.name ?? null, input.code ?? null, input.manifest ? JSON.stringify(input.manifest) : null],
    );
    if (!result.rows[0]) throw errors.notFound("Custom block not found");
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid/custom-blocks/:blockId", async (request) => {
    const { wid, blockId } = z.object({ wid: z.string(), blockId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session") throw errors.forbidden();
    const result = await db.query("DELETE FROM custom_blocks WHERE id = $1 AND workspace_id = $2", [blockId, wid]);
    if (result.rowCount === 0) throw errors.notFound("Custom block not found");
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Jobs listing
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/jobs", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMemberRead(wid, auth.userId);
    const query = z
      .object({
        type: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(30),
      })
      .parse(request.query);
    const rows = await db.query<{
      id: string;
      type: string;
      status: string;
      payload: Record<string, unknown>;
      result: Record<string, unknown> | null;
      error: string | null;
      attempts: number;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, type, status, payload, result, error, attempts, created_at, updated_at FROM jobs WHERE workspace_id = $1 ${query.type ? "AND type = $3" : ""} ORDER BY created_at DESC LIMIT $2`,
      query.type ? [wid, query.limit, query.type] : [wid, query.limit],
    );
    return {
      jobs: rows.rows.map((row) => ({
        id: row.id,
        type: row.type,
        status: row.status,
        payload: row.payload,
        result: row.result,
        error: row.error,
        attempts: row.attempts,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  });

  // -------------------------------------------------------------------------
  // MCP server - Streamable HTTP JSON-RPC (FUN-107)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/mcp/server", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    await requireWorkspaceMemberRead(wid, auth.userId);
    const membership = await db.query<{ role: string }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
      [wid, auth.userId],
    );
    const settingsRow = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM workspaces WHERE id = $1",
      [wid],
    );
    const skipApprovals = settingsRow.rows[0]?.settings?.aiSkipApprovals === true;
    return {
      endpoint: "/mcp",
      transport: "streamable-http",
      protocolVersion: MCP_PROTOCOL_VERSION,
      authentication: "bearer",
      instructions: skipApprovals
        ? "Lume Workspace MCP server. Workspace approval policy: skip approvals for write tools (confirm=true is optional)."
        : MCP_INSTRUCTIONS,
      recommendedCapabilities: MCP_RECOMMENDED_CAPABILITIES,
      requiresConfirmation: skipApprovals ? [] : ["create_page", "append_blocks", "create_comment"],
      skipApprovals,
      canManage: ["owner", "admin"].includes(membership.rows[0]?.role ?? ""),
      connectionTypes: MCP_CONNECTION_TYPES,
      clients: MCP_CLIENT_CATALOG,
      oauth: {
        authorizationServerMetadata: "/.well-known/oauth-authorization-server",
        protectedResourceMetadata: "/.well-known/oauth-protected-resource",
        registrationEndpoint: "/v1/oauth/register",
        authorizationEndpoint: "/v1/oauth/authorize",
        tokenEndpoint: "/v1/oauth/token",
        pkce: "S256",
        publicClients: true,
        dynamicClientRegistration: true,
      },
      tools: mcpTools(skipApprovals).map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    };
  });

  app.post("/api/workspaces/:wid/mcp/clients/activate", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session" || !auth.userId) {
      throw errors.forbidden("MCP client activation requires a user session");
    }
    const membership = await getMembership(db, wid, auth.userId);
    if (!membership) throw errors.notFound("Workspace not found");
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z.object({ clientId: z.string().trim().min(1).max(80) }).parse(request.body);
    const client = MCP_CLIENT_CATALOG.find((item) => item.id === input.clientId);
    if (!client) throw errors.notFound("MCP client not found");
    const capabilities = normalizeCapabilities(MCP_RECOMMENDED_CAPABILITIES);
    const created = await createApiToken(db, {
      userId: auth.userId,
      workspaceId: wid,
      name: client.name,
      kind: "mcp",
      capabilities,
      expiresAt: null,
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mcp.client_activated",
      resourceType: "api_token",
      resourceId: created.id,
      metadata: { clientId: client.id, clientName: client.name },
    });
    const endpointUrl = `${mcpOrigin(request)}/mcp`;
    reply.code(201);
    return {
      client: {
        id: client.id,
        name: client.name,
        description: client.description,
        configStyle: client.configStyle,
      },
      token: created.token,
      tokenId: created.id,
      tokenPrefix: created.prefix,
      endpoint: "/mcp",
      endpointUrl,
      capabilities,
      configs: mcpClientConfigs(client, endpointUrl, created.token),
      oauth: {
        authorizationServerMetadata: "/.well-known/oauth-authorization-server",
        protectedResourceMetadata: "/.well-known/oauth-protected-resource",
        registrationEndpoint: "/v1/oauth/register",
        pkce: "S256",
      },
    };
  });

  app.delete("/api/workspaces/:wid/mcp/clients", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind !== "session" || !auth.userId) {
      throw errors.forbidden("MCP client management requires a user session");
    }
    const membership = await getMembership(db, wid, auth.userId);
    if (!membership) throw errors.notFound("Workspace not found");
    if (!["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only owners/admins can disconnect MCP clients");
    }
    const revoked = await db.query<{ id: string }>(
      "UPDATE api_tokens SET revoked_at = now() WHERE workspace_id = $1 AND kind = 'mcp' AND revoked_at IS NULL RETURNING id",
      [wid],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "mcp.clients_disconnected",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { revoked: revoked.rows.length },
    });
    return { ok: true, revoked: revoked.rows.length };
  });

  app.get("/mcp", async (_request, reply) => {
    reply.header("allow", "POST");
    reply.code(405);
    return { error: "Use POST /mcp with JSON-RPC 2.0 (Streamable HTTP).", transport: "streamable-http" };
  });

  app.post("/mcp", async (request, reply) => {
    const resourceMetadata = `${mcpOrigin(request)}/.well-known/oauth-protected-resource`;
    if (!request.auth) {
      reply.header("www-authenticate", `Bearer resource_metadata="${resourceMetadata}"`);
      throw errors.unauthorized();
    }
    const auth = requireAuth(request);
    if (auth.kind !== "token") {
      reply.header("www-authenticate", `Bearer resource_metadata="${resourceMetadata}"`);
      throw errors.unauthorized("MCP requires an API token (Bearer)");
    }
    if (!auth.workspaceId) throw errors.validation("MCP token must be linked to a workspace");
    const workspaceId = auth.workspaceId;
    const workspaceSettingsRow = await db.query<{ settings: Record<string, unknown> }>(
      "SELECT settings FROM workspaces WHERE id = $1",
      [workspaceId],
    );
    const skipApprovals = workspaceSettingsRow.rows[0]?.settings?.aiSkipApprovals === true;
    const rpc = z
      .object({
        jsonrpc: z.literal("2.0"),
        id: z.union([z.string(), z.number(), z.null()]).optional(),
        method: z.string(),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const respond = (result: unknown) => ({ jsonrpc: "2.0", id: rpc.id ?? null, result });
    const rpcError = (code: number, message: string, data?: unknown) => ({
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code, message, ...(data !== undefined ? { data } : {}) },
    });

    if (rpc.method === "notifications/initialized") {
      reply.code(202);
      return { ok: true };
    }
    if (rpc.method === "initialize") {
      return respond({
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "lume-mcp", version: "1.0.0" },
        instructions: skipApprovals
          ? "Lume Workspace MCP server. Workspace approval policy: skip approvals for write tools (confirm=true is optional)."
          : MCP_INSTRUCTIONS,
      });
    }
    const tools = mcpTools(skipApprovals);
    if (rpc.method === "tools/list") return respond({ tools });
    if (rpc.method === "ping") return respond({});
    if (rpc.method !== "tools/call") return rpcError(-32601, `Unsupported method: ${rpc.method}`);
    const params = rpc.params ?? {};
    const name = String(params.name ?? "");
    const args = (typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {}) as Record<
      string,
      unknown
    >;
    const toolResult = async (text: string, payload?: unknown, isError = false) =>
      respond({
        content: [{ type: "text", text }],
        ...(payload !== undefined ? { structuredContent: payload } : {}),
        ...(isError ? { isError: true } : {}),
      });
    try {
      switch (name) {
        case "search_pages": {
          if (!hasCapability(auth, "read_content"))
            return toolResult("Missing read_content capability", undefined, true);
          const query = String(args.query ?? "");
          const map = await buildWorkspaceAccessMap(db, { workspaceId, auth });
          if (!map.membership) return toolResult("Workspace not found", undefined, true);
          const rows = await db.query<{
            object_type: string;
            object_id: string;
            title: string;
            content: string;
            metadata: Record<string, unknown>;
          }>("SELECT object_type, object_id, title, content, metadata FROM search_index WHERE workspace_id = $1", [
            workspaceId,
          ]);
          const q = query.toLowerCase();
          const results = rows.rows
            .filter((row) => {
              const pageId =
                typeof row.metadata.pageId === "string"
                  ? row.metadata.pageId
                  : row.object_type === "page"
                    ? row.object_id
                    : null;
              return (
                pageId &&
                (map.levels.get(pageId) ?? "none") !== "none" &&
                (q === "" || row.title.toLowerCase().includes(q) || row.content.toLowerCase().includes(q))
              );
            })
            .slice(0, Number(args.limit ?? 10))
            .map((row) => ({
              id: row.object_id,
              type: row.object_type,
              title: row.title,
              pageId: row.metadata.pageId ?? (row.object_type === "page" ? row.object_id : null),
              snippet: row.content.slice(0, 200),
            }));
          return toolResult(`${results.length} result(s) found.`, { results });
        }
        case "fetch_page": {
          if (!hasCapability(auth, "read_content"))
            return toolResult("Missing read_content capability", undefined, true);
          const pageId = String(args.pageId ?? "");
          const page = await getPageRow(db, pageId);
          await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
          const blocks = await listBlocksFlat(db, pageId);
          const text = blocks
            .map(
              (block) =>
                (block.rich_text ?? []).map((span) => span.text).join("") ||
                String(block.content.code ?? block.content.expression ?? ""),
            )
            .filter(Boolean)
            .join("\n");
          return toolResult(`Page "${page.title}" (${blocks.length} blocks).`, {
            page: { id: page.id, title: page.title, icon: page.icon, updatedAt: page.updated_at },
            text,
            blocks: blocks.map((block) => ({
              id: block.id,
              type: block.type,
              text: (block.rich_text ?? []).map((span) => span.text).join(""),
              content: block.content,
            })),
          });
        }
        case "create_page": {
          if (args.confirm !== true && !skipApprovals)
            return toolResult(
              "Human confirmation required: send arguments.confirm=true to create the page.",
              undefined,
              true,
            );
          if (!hasCapability(auth, "insert_content"))
            return toolResult("Missing insert_content capability", undefined, true);
          const title = String(args.title ?? "New page");
          const parentPageId = typeof args.parentPageId === "string" ? args.parentPageId : null;
          if (parentPageId)
            await requirePageAccess(db, {
              workspaceId,
              auth,
              pageId: parentPageId,
              action: "edit_content",
            });
          const blocksInput = Array.isArray(args.blocks)
            ? (args.blocks as Array<{ type?: string; text?: string }>)
            : [];
          const page = await db.transaction(async (tx) =>
            createPage(tx, {
              workspaceId,
              parentType: parentPageId ? "page" : "workspace",
              parentId: parentPageId,
              title: title.slice(0, 300),
              createdBy: auth.userId,
              blocks: blocksInput.map((block) => ({
                type: block.type ?? "paragraph",
                content: {},
                richText: block.text ? [{ text: String(block.text) }] : [],
              })),
            }),
          );
          await rebuildPageDerivedData(db, page);
          await recordAudit(db, {
            workspaceId,
            actorId: auth.userId,
            actorType: "mcp",
            action: "mcp.page_created",
            resourceType: "page",
            resourceId: page.id,
          });
          return toolResult(`Page created: ${page.id}`, { pageId: page.id, title: page.title });
        }
        case "append_blocks": {
          if (args.confirm !== true && !skipApprovals)
            return toolResult(
              "Human confirmation required: send arguments.confirm=true to insert blocks.",
              undefined,
              true,
            );
          if (!hasCapability(auth, "insert_content"))
            return toolResult("Missing insert_content capability", undefined, true);
          const pageId = String(args.pageId ?? "");
          const access = await requirePageAccess(db, {
            workspaceId,
            auth,
            pageId,
            action: "create_record",
          });
          void access;
          const incoming = Array.isArray(args.blocks) ? (args.blocks as Array<{ type?: string; text?: string }>) : [];
          const inserted: string[] = [];
          let previous =
            (
              await db.query<{ position: string }>(
                "SELECT position FROM blocks WHERE page_id = $1 AND parent_id IS NULL AND archived = false ORDER BY position DESC LIMIT 1",
                [pageId],
              )
            ).rows[0]?.position ?? null;
          for (const block of incoming) {
            const type = block.type ?? "paragraph";
            const core = await import("@lume/core");
            const validation = core.validateBlock({
              type,
              content: {},
              richText: block.text ? [{ text: String(block.text) }] : [],
            });
            if (validation.length > 0) throw errors.validation("Invalid block", validation);
            const position = core.generateFractionalIndex(previous, null);
            previous = position;
            const id = newId("blk");
            await db.query(
              "INSERT INTO blocks (id, workspace_id, page_id, type, content, rich_text, position, created_by) VALUES ($1, $2, $3, $4, '{}'::jsonb, $5::jsonb, $6, $7)",
              [
                id,
                workspaceId,
                pageId,
                type,
                JSON.stringify(block.text ? [{ text: String(block.text) }] : []),
                position,
                auth.userId,
              ],
            );
            inserted.push(id);
          }
          await rebuildPageDerivedData(db, await getPageRow(db, pageId));
          await recordAudit(db, {
            workspaceId,
            actorId: auth.userId,
            actorType: "mcp",
            action: "mcp.blocks_appended",
            resourceType: "page",
            resourceId: pageId,
            metadata: { count: inserted.length },
          });
          return toolResult(`${inserted.length} block(s) inserted.`, { blockIds: inserted });
        }
        case "list_databases": {
          if (!hasCapability(auth, "read_content"))
            return toolResult("Missing read_content capability", undefined, true);
          const map = await buildWorkspaceAccessMap(db, { workspaceId, auth });
          const rows = await db.query<{ id: string; name: string; page_id: string | null }>(
            "SELECT id, name, page_id FROM databases WHERE workspace_id = $1 AND archived_at IS NULL",
            [workspaceId],
          );
          const visible = rows.rows.filter((row) => row.page_id && (map.levels.get(row.page_id) ?? "none") !== "none");
          return toolResult(`${visible.length} accessible database(s).`, { databases: visible });
        }
        case "query_database": {
          if (!hasCapability(auth, "read_content"))
            return toolResult("Missing read_content capability", undefined, true);
          if (typeof args.viewId === "string") {
            const viewRow = await db.query<{ database_id: string }>(
              "SELECT database_id FROM views WHERE id = $1 AND workspace_id = $2",
              [args.viewId, workspaceId],
            );
            if (!viewRow.rows[0]) return toolResult("View not found", undefined, true);
            const bundle = await loadDatabaseBundle(db, viewRow.rows[0].database_id, workspaceId);
            if (!bundle.database.page_id) return toolResult("Database has no page", undefined, true);
            await requirePageView(db, { workspaceId, auth, pageId: bundle.database.page_id });
            const result = await queryView(db, {
              workspaceId,
              viewId: args.viewId,
              limit: Number(args.limit ?? 25),
            });
            return toolResult(`${result.result.records.length} record(s) returned.`, {
              records: result.result.records,
              total: result.result.total,
              nextCursor: result.result.nextCursor,
            });
          }
          if (typeof args.dataSourceId === "string") {
            const ds = await db.query<{ database_id: string }>(
              "SELECT database_id FROM data_sources WHERE id = $1 AND workspace_id = $2",
              [args.dataSourceId, workspaceId],
            );
            if (!ds.rows[0]) return toolResult("Data source not found", undefined, true);
            const database = await db.query<{ page_id: string | null }>("SELECT page_id FROM databases WHERE id = $1", [
              ds.rows[0].database_id,
            ]);
            if (!database.rows[0]?.page_id) return toolResult("Database has no page", undefined, true);
            await requirePageView(db, { workspaceId, auth, pageId: database.rows[0].page_id });
            const result = await queryDataSource(db, {
              workspaceId,
              dataSourceId: args.dataSourceId,
              limit: Number(args.limit ?? 25),
            });
            return toolResult(`${result.records.length} record(s) returned.`, {
              records: result.records,
              total: result.total,
              nextCursor: result.nextCursor,
            });
          }
          return toolResult("Provide viewId or dataSourceId", undefined, true);
        }
        case "list_comments": {
          if (!hasCapability(auth, "read_comments"))
            return toolResult("Missing read_comments capability", undefined, true);
          const pageId = String(args.pageId ?? "");
          const page = await getPageRow(db, pageId);
          await requirePageView(db, { workspaceId: page.workspace_id, auth, pageId });
          const rows = await db.query<{
            id: string;
            content: string;
            resolved: boolean;
            created_at: string;
          }>(
            "SELECT id, content, resolved, created_at FROM comments WHERE page_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 100",
            [pageId],
          );
          return toolResult(`${rows.rows.length} comment(s).`, { comments: rows.rows });
        }
        case "create_comment": {
          if (args.confirm !== true && !skipApprovals)
            return toolResult("Human confirmation required: send arguments.confirm=true to comment.", undefined, true);
          if (!hasCapability(auth, "insert_comments"))
            return toolResult("Missing insert_comments capability", undefined, true);
          const pageId = String(args.pageId ?? "");
          const text = String(args.text ?? "").trim();
          if (!text) return toolResult("text is required", undefined, true);
          const page = await getPageRow(db, pageId);
          await requirePageAccess(db, {
            workspaceId: page.workspace_id,
            auth,
            pageId,
            action: "comment",
          });
          const id = newId("cmt");
          await db.query(
            "INSERT INTO comments (id, workspace_id, page_id, author_id, content) VALUES ($1, $2, $3, $4, $5)",
            [id, workspaceId, pageId, auth.userId, text.slice(0, 10_000)],
          );
          return toolResult(`Comment created: ${id}`, { commentId: id });
        }
        case "list_skills": {
          if (!hasCapability(auth, "read_content"))
            return toolResult("Missing read_content capability", undefined, true);
          const rows = await db.query<{ id: string; name: string; description: string }>(
            "SELECT id, name, description FROM ai_skills WHERE workspace_id = $1 ORDER BY name",
            [workspaceId],
          );
          return toolResult(`${rows.rows.length} skill(s).`, { skills: rows.rows });
        }
        default:
          return rpcError(-32602, `Unknown tool: ${name}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Tool error";
      return toolResult(message, undefined, true);
    }
  });
}

function validateWorkerCode(code: string): void {
  if (DANGEROUS_CODE_PATTERN.test(code))
    throw errors.validation("Worker code contains a construct forbidden in the isolated runtime");
  if (code.length > 20_000) throw errors.validation("Worker code exceeds 20,000 characters");
}

function executeWorkerCode(code: string, input: unknown, logs: string[]): unknown {
  const runtimeGlobals: Record<string, unknown> = {
    input: JSON.parse(JSON.stringify(input ?? {})),
    console: {
      log: (...args: unknown[]) =>
        logs.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")),
    },
  };
  const context = vm.createContext(runtimeGlobals, { codeGeneration: { strings: false, wasm: false } });
  const wrapped = `(function(input) { "use strict";\n${code}\n})`;
  const fn = vm.runInContext(wrapped, context, { timeout: 500 }) as (inputValue: unknown) => unknown;
  const value = fn(runtimeGlobals.input);
  return JSON.parse(JSON.stringify(value ?? null));
}

function validateCustomBlockCode(code: string): void {
  if (/<script[^>]+src=/i.test(code)) throw errors.validation("Custom blocks cannot load external scripts");
  if (/\b(top|parent)\.location\b|document\.cookie|localStorage|sessionStorage/i.test(code))
    throw errors.validation("Custom blocks cannot access host top/storage");
  if (code.length > 40_000) throw errors.validation("Custom block code exceeds 40,000 characters");
}

function mcpTools(skipApprovals = false) {
  return [
    {
      name: "search_pages",
      description: "Searches accessible pages and content in the workspace (respects ACL and capabilities).",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" }, limit: { type: "number" } },
        required: ["query"],
      },
    },
    {
      name: "fetch_page",
      description: "Reads the title, text and blocks of an accessible page.",
      inputSchema: {
        type: "object",
        properties: { pageId: { type: "string" } },
        required: ["pageId"],
      },
    },
    {
      name: "create_page",
      description: skipApprovals
        ? "Creates a page (requires insert_content; approvals are skipped by workspace policy)."
        : "Creates a page (requires insert_content and confirm=true).",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          parentPageId: { type: "string" },
          blocks: { type: "array", items: { type: "object" } },
          confirm: { type: "boolean" },
        },
        required: skipApprovals ? ["title"] : ["title", "confirm"],
      },
    },
    {
      name: "append_blocks",
      description: skipApprovals
        ? "Appends blocks to a page (requires insert_content; approvals are skipped by workspace policy)."
        : "Appends blocks to a page (requires insert_content and confirm=true).",
      inputSchema: {
        type: "object",
        properties: {
          pageId: { type: "string" },
          blocks: { type: "array", items: { type: "object" } },
          confirm: { type: "boolean" },
        },
        required: skipApprovals ? ["pageId", "blocks"] : ["pageId", "blocks", "confirm"],
      },
    },
    {
      name: "list_databases",
      description: "Lists accessible databases.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "query_database",
      description: "Queries an accessible view or data source.",
      inputSchema: {
        type: "object",
        properties: {
          viewId: { type: "string" },
          dataSourceId: { type: "string" },
          limit: { type: "number" },
        },
      },
    },
    {
      name: "list_comments",
      description: "Lists comments on an accessible page (requires read_comments).",
      inputSchema: {
        type: "object",
        properties: { pageId: { type: "string" } },
        required: ["pageId"],
      },
    },
    {
      name: "create_comment",
      description: skipApprovals
        ? "Creates a comment (requires insert_comments; approvals are skipped by workspace policy)."
        : "Creates a comment (requires insert_comments and confirm=true).",
      inputSchema: {
        type: "object",
        properties: {
          pageId: { type: "string" },
          text: { type: "string" },
          confirm: { type: "boolean" },
        },
        required: skipApprovals ? ["pageId", "text"] : ["pageId", "text", "confirm"],
      },
    },
    {
      name: "list_skills",
      description: "Lists workspace skills.",
      inputSchema: { type: "object", properties: {} },
    },
  ];
}
