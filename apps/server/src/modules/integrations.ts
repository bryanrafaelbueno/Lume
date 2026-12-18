import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth, requireUserId } from "../lib/auth";
import { errors } from "../lib/errors";
import { publishEvent, recordAudit } from "../lib/events";
import { newId } from "../lib/ids";

interface IntegrationProvider {
  id: string;
  name: string;
  category: string;
  description: string;
  actions: string[];
  events: string[];
  envVars: string[];
}

export const INTEGRATION_CATALOG: IntegrationProvider[] = [
  {
    id: "slack",
    name: "Slack",
    category: "communication",
    description: "Send messages to Slack channels from Lume actions and automations.",
    actions: ["post_message"],
    events: ["message.posted", "link.shared", "slash_command"],
    envVars: ["LUME_SLACK_BOT_TOKEN", "LUME_SLACK_SIGNING_SECRET"],
  },
  {
    id: "github",
    name: "GitHub",
    category: "developer",
    description: "Create GitHub issues from Lume pages, databases and automations.",
    actions: ["create_issue"],
    events: ["issues.opened", "pull_request.opened", "push"],
    envVars: ["LUME_GITHUB_TOKEN", "LUME_GITHUB_WEBHOOK_SECRET"],
  },
  {
    id: "zapier",
    name: "Zapier",
    category: "automation",
    description: "Trigger Zaps from Lume webhook events.",
    actions: ["trigger_webhook"],
    events: ["zap.triggered"],
    envVars: [],
  },
  {
    id: "make",
    name: "Make",
    category: "automation",
    description: "Trigger Make scenarios from Lume webhook events.",
    actions: ["trigger_webhook"],
    events: ["scenario.triggered"],
    envVars: [],
  },
  {
    id: "n8n",
    name: "n8n",
    category: "automation",
    description: "Trigger n8n workflows from Lume webhook events.",
    actions: ["trigger_webhook"],
    events: ["workflow.triggered"],
    envVars: [],
  },
];

export function providerConfigured(provider: IntegrationProvider): boolean {
  const env = process.env;
  if (provider.id === "slack") return Boolean(env.LUME_SLACK_BOT_TOKEN);
  if (provider.id === "github") return Boolean(env.LUME_GITHUB_TOKEN);
  return true;
}

export function registerIntegrationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/integrations/catalog", async (request) => {
    requireAuth(request);
    return {
      providers: INTEGRATION_CATALOG.map((provider) => ({
        ...provider,
        configured: providerConfigured(provider),
      })),
    };
  });

  app.get("/api/workspaces/:wid/integrations", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      provider: string;
      name: string;
      status: string;
      config: Record<string, unknown>;
      scopes: string[];
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, provider, name, status, config, scopes, created_at, updated_at FROM integration_connections WHERE workspace_id = $1 ORDER BY created_at DESC",
      [wid],
    );
    return {
      connections: rows.rows.map((row) => {
        const provider = INTEGRATION_CATALOG.find((item) => item.id === row.provider);
        const configured = provider ? providerConfigured(provider) : false;
        const status =
          row.status === "connected" && configured ? "connected" : row.status === "error" ? "error" : "disconnected";
        return {
          id: row.id,
          provider: row.provider,
          name: row.name || provider?.name || row.provider,
          status,
          configured,
          config: row.config,
          scopes: row.scopes,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      }),
    };
  });

  app.post("/api/workspaces/:wid/integrations", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role))
      throw errors.forbidden("Only owners/admins can connect integrations");
    const input = z
      .object({
        provider: z.enum(INTEGRATION_CATALOG.map((item) => item.id) as [string, ...string[]]),
        name: z.string().trim().max(100).optional(),
        config: z
          .record(z.string(), z.union([z.string().max(300), z.number(), z.boolean(), z.array(z.string().max(200))]))
          .default({}),
        scopes: z.array(z.string().max(100)).default([]),
      })
      .parse(request.body);
    const provider = INTEGRATION_CATALOG.find((item) => item.id === input.provider)!;
    if (!providerConfigured(provider)) {
      throw errors.validation(
        `Configure the server credentials for ${provider.name} (${provider.envVars.join(", ")}) before connecting it.`,
      );
    }
    if (Object.keys(input.config).some((key) => /token|secret|password|api[_-]?key/i.test(key))) {
      throw errors.validation("Credentials are not stored in config; use server environment variables");
    }
    const id = newId("itg");
    await db.query(
      "INSERT INTO integration_connections (id, workspace_id, provider, name, status, config, scopes, connected_by) VALUES ($1, $2, $3, $4, 'connected', $5::jsonb, $6::jsonb, $7)",
      [
        id,
        wid,
        provider.id,
        input.name ?? provider.name,
        JSON.stringify(input.config),
        JSON.stringify(input.scopes),
        auth.userId,
      ],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "integration.connected",
      resourceType: "integration",
      resourceId: id,
      metadata: { provider: provider.id },
    });
    reply.code(201);
    return {
      connection: {
        id,
        provider: provider.id,
        name: input.name ?? provider.name,
        status: "connected",
        config: input.config,
        scopes: input.scopes,
      },
    };
  });

  app.patch("/api/workspaces/:wid/integrations/:connectionId", async (request) => {
    const { wid, connectionId } = z.object({ wid: z.string(), connectionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().max(100).optional(),
        status: z.enum(["connected", "disconnected", "error"]).optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    if (input.config && Object.keys(input.config).some((key) => /token|secret|password|api[_-]?key/i.test(key)))
      throw errors.validation("Credentials cannot be persisted in config");
    const existing = await db.query<{ provider: string }>(
      "SELECT provider FROM integration_connections WHERE id = $1 AND workspace_id = $2",
      [connectionId, wid],
    );
    if (!existing.rows[0]) throw errors.notFound("Connection not found");
    if (input.status === "connected") {
      const provider = INTEGRATION_CATALOG.find((item) => item.id === existing.rows[0]!.provider);
      if (!provider || !providerConfigured(provider)) {
        throw errors.validation("Configure the integration server credentials before enabling it.");
      }
    }
    await db.query(
      "UPDATE integration_connections SET name = COALESCE($3, name), status = COALESCE($4, status), config = COALESCE($5::jsonb, config), updated_at = now() WHERE id = $1 AND workspace_id = $2",
      [connectionId, wid, input.name ?? null, input.status ?? null, input.config ? JSON.stringify(input.config) : null],
    );
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid/integrations/:connectionId", async (request) => {
    const { wid, connectionId } = z.object({ wid: z.string(), connectionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const result = await db.query("DELETE FROM integration_connections WHERE id = $1 AND workspace_id = $2", [
      connectionId,
      wid,
    ]);
    if (result.rowCount === 0) throw errors.notFound("Connection not found");
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/integrations/:connectionId/actions/:action", async (request) => {
    const { wid, connectionId, action } = z
      .object({ wid: z.string(), connectionId: z.string(), action: z.string() })
      .parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const connectionResult = await db.query<{
      id: string;
      provider: string;
      status: string;
      config: Record<string, unknown>;
    }>("SELECT id, provider, status, config FROM integration_connections WHERE id = $1 AND workspace_id = $2", [
      connectionId,
      wid,
    ]);
    const connection = connectionResult.rows[0];
    if (!connection) throw errors.notFound("Connection not found");
    if (connection.status !== "connected") throw errors.validation("Connection is not active");
    const provider = INTEGRATION_CATALOG.find((item) => item.id === connection.provider);
    if (!provider) throw errors.notFound("Unknown provider");
    if (!providerConfigured(provider)) {
      throw errors.validation(`${provider.name} is not configured on the server.`);
    }
    if (!provider.actions.includes(action))
      throw errors.validation(`Action "${action}" is not supported by ${provider.name}`);
    const input = z.object({ payload: z.record(z.string(), z.unknown()).default({}) }).parse(request.body ?? {});
    const payload = input.payload;
    let result: Record<string, unknown>;

    if (provider.id === "slack") {
      const channel = String(payload.channel ?? connection.config.channel ?? "#general");
      const text = String(payload.text ?? "Message from Lume");
      const response = await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: {
          authorization: `Bearer ${process.env.LUME_SLACK_BOT_TOKEN ?? ""}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ channel, text }),
        signal: AbortSignal.timeout(8000),
      });
      const data = (await response.json()) as Record<string, unknown>;
      if (!response.ok || !data.ok) {
        throw errors.validation(`Slack returned an error: ${String(data.error ?? `HTTP ${response.status}`)}`);
      }
      result = { ok: true, channel, ts: data.ts, message: text };
    } else if (provider.id === "github") {
      const repo = String(payload.repo ?? connection.config.repo ?? "");
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw errors.validation("A GitHub repository (owner/repo) is required");
      const title = String(payload.title ?? "Issue created by Lume");
      const body = String(payload.body ?? "");
      const response = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${process.env.LUME_GITHUB_TOKEN ?? ""}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "user-agent": "Lume-Workspace",
        },
        body: JSON.stringify({ title, body }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw errors.validation(`GitHub returned HTTP ${response.status}`);
      const data = (await response.json()) as { number: number; html_url: string };
      result = { ok: true, repo, number: data.number, url: data.html_url };
    } else {
      await publishEvent(db, {
        workspaceId: wid,
        type: "webhook.test",
        aggregateType: "integration",
        aggregateId: connection.id,
        payload: { provider: provider.id, payload },
      });
      result = {
        ok: true,
        queued: true,
        provider: provider.id,
        note: "Event queued for workspace webhooks",
      };
    }
    const eventId = newId("iev");
    await db.query(
      "INSERT INTO integration_events (id, workspace_id, provider, direction, event_type, payload, status) VALUES ($1, $2, $3, 'outbound', $4, $5::jsonb, 'processed')",
      [eventId, wid, provider.id, action, JSON.stringify({ connectionId, input: payload, result })],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "integration.action_executed",
      resourceType: "integration",
      resourceId: connection.id,
      metadata: { provider: provider.id, action },
    });
    return { ok: true, action, result, eventId };
  });

  app.post("/api/integrations/inbound/:provider", async (request, reply) => {
    const { provider } = z.object({ provider: z.string() }).parse(request.params);
    const known = INTEGRATION_CATALOG.find((item) => item.id === provider);
    if (!known) throw errors.notFound("Unknown provider");
    const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.from(JSON.stringify(request.body ?? {}));
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
    } catch {
      throw errors.validation("Invalid JSON payload");
    }
    let verified = false;
    const header = (name: string) => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    if (provider === "slack" && process.env.LUME_SLACK_SIGNING_SECRET) {
      const timestamp = header("x-slack-request-timestamp") ?? "";
      const signature = header("x-slack-signature") ?? "";
      const expected = `v0=${createHmac("sha256", process.env.LUME_SLACK_SIGNING_SECRET)
        .update(`v0:${timestamp}:${rawBody.toString("utf8")}`)
        .digest("hex")}`;
      const a = Buffer.from(expected);
      const b = Buffer.from(signature);
      verified = a.length === b.length && timingSafeEqual(a, b);
    } else if (provider === "github" && process.env.LUME_GITHUB_WEBHOOK_SECRET) {
      const signature = header("x-hub-signature-256") ?? "";
      const expected = `sha256=${createHmac("sha256", process.env.LUME_GITHUB_WEBHOOK_SECRET).update(rawBody).digest("hex")}`;
      const a = Buffer.from(expected);
      const b = Buffer.from(signature);
      verified = a.length === b.length && timingSafeEqual(a, b);
    } else {
      const shared = process.env.LUME_INTEGRATION_SECRET;
      if (shared) {
        const provided = header("x-lume-integration-secret") ?? "";
        const a = Buffer.from(shared);
        const b = Buffer.from(provided);
        verified = a.length === b.length && timingSafeEqual(a, b);
      }
    }
    if (!verified) throw errors.unauthorized("Invalid integration signature/secret");
    const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : null;
    if (!workspaceId) throw errors.validation("workspaceId is required in inbound events");
    const workspace = await db.query("SELECT 1 FROM workspaces WHERE id = $1 AND deleted_at IS NULL", [workspaceId]);
    if (!workspace.rows[0]) throw errors.notFound("Workspace not found");
    const eventType =
      typeof body.type === "string"
        ? body.type
        : (header("x-github-event") ?? header("x-slack-event-type") ?? "inbound.event");
    const eventId = newId("iev");
    await db.query(
      "INSERT INTO integration_events (id, workspace_id, provider, direction, event_type, payload, status) VALUES ($1, $2, $3, 'inbound', $4, $5::jsonb, 'processed')",
      [eventId, workspaceId, provider, eventType, JSON.stringify(body.payload ?? body)],
    );
    await recordAudit(db, {
      workspaceId,
      actorId: null,
      actorType: "integration",
      action: "integration.inbound_received",
      resourceType: "integration_event",
      resourceId: eventId,
      metadata: { provider, eventType },
    });
    reply.code(202);
    return { ok: true, eventId, provider, eventType };
  });

  app.get("/api/workspaces/:wid/integrations/events", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    const query = z
      .object({
        provider: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);
    const rows = await db.query<{
      id: string;
      provider: string;
      direction: string;
      event_type: string;
      payload: Record<string, unknown>;
      status: string;
      created_at: string;
    }>(
      `SELECT id, provider, direction, event_type, payload, status, created_at FROM integration_events WHERE workspace_id = $1 ${query.provider ? "AND provider = $3" : ""} ORDER BY created_at DESC LIMIT $2`,
      query.provider ? [wid, query.limit, query.provider] : [wid, query.limit],
    );
    return {
      events: rows.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        direction: row.direction,
        eventType: row.event_type,
        payload: row.payload,
        status: row.status,
        createdAt: row.created_at,
      })),
    };
  });
}
