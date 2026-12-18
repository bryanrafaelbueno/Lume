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
    id: "github",
    name: "GitHub",
    category: "developer",
    description: "Create GitHub issues from Lume pages, databases and automations.",
    actions: ["create_issue"],
    events: ["issues.opened", "pull_request.opened", "push"],
    envVars: ["LUME_GITHUB_TOKEN", "LUME_GITHUB_WEBHOOK_SECRET"],
  },
  {
    id: "google_drive",
    name: "Google Drive",
    category: "productivity",
    description: "Search Google Drive files from Lume integrations and automations.",
    actions: ["search_files"],
    events: [],
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET", "LUME_GOOGLE_REFRESH_TOKEN"],
  },
  {
    id: "figma",
    name: "Figma",
    category: "design",
    description: "Read Figma file metadata and links from Lume integrations and automations.",
    actions: ["get_file"],
    events: ["file.updated"],
    envVars: ["LUME_FIGMA_TOKEN"],
  },
  {
    id: "zendesk",
    name: "Zendesk",
    category: "support",
    description: "Search Zendesk tickets from Lume integrations and automations.",
    actions: ["search_tickets"],
    events: ["ticket.created", "ticket.updated"],
    envVars: ["LUME_ZENDESK_SUBDOMAIN", "LUME_ZENDESK_EMAIL", "LUME_ZENDESK_API_TOKEN"],
  },
];

export function providerConfigured(provider: IntegrationProvider): boolean {
  const env = process.env;
  if (provider.id === "github") return Boolean(env.LUME_GITHUB_TOKEN);
  if (provider.id === "google_drive") {
    return Boolean(env.LUME_GOOGLE_CLIENT_ID && env.LUME_GOOGLE_CLIENT_SECRET && env.LUME_GOOGLE_REFRESH_TOKEN);
  }
  if (provider.id === "figma") return Boolean(env.LUME_FIGMA_TOKEN);
  if (provider.id === "zendesk") {
    return Boolean(env.LUME_ZENDESK_SUBDOMAIN && env.LUME_ZENDESK_EMAIL && env.LUME_ZENDESK_API_TOKEN);
  }
  return false;
}

async function googleDriveAccessToken(): Promise<string | null> {
  const clientId = process.env.LUME_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.LUME_GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.LUME_GOOGLE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) return null;
  try {
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { access_token?: string };
    return data.access_token ?? null;
  } catch {
    return null;
  }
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
    if (provider.id === "github") {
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
    } else if (provider.id === "google_drive") {
      const query = String(payload.query ?? "").slice(0, 300);
      const safeQuery = query.replace(/'/g, "");
      const token = await googleDriveAccessToken();
      if (!token) throw errors.validation("Google Drive access token is unavailable; reconnect Google credentials.");
      const response = await fetch(
        `https://www.googleapis.com/drive/v3/files?pageSize=10&fields=files(id,name,mimeType,webViewLink,modifiedTime)&q=${encodeURIComponent(`name contains '${safeQuery}' and trashed = false`)}`,
        {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw errors.validation(`Google Drive returned HTTP ${response.status}`);
      const data = (await response.json()) as {
        files?: Array<{ id?: string; name?: string; mimeType?: string; webViewLink?: string; modifiedTime?: string }>;
      };
      result = {
        ok: true,
        query,
        files: (data.files ?? []).map((file) => ({
          id: file.id ?? "",
          name: file.name ?? "Untitled",
          mimeType: file.mimeType ?? "",
          url: file.webViewLink ?? "",
          modifiedTime: file.modifiedTime ?? "",
        })),
      };
    } else if (provider.id === "figma") {
      const fileKey = String(payload.fileKey ?? connection.config.fileKey ?? "").trim();
      if (!/^[A-Za-z0-9_-]+$/.test(fileKey)) throw errors.validation("A Figma file key is required");
      const response = await fetch(`https://api.figma.com/v1/files/${encodeURIComponent(fileKey)}?depth=1`, {
        headers: { "X-Figma-Token": process.env.LUME_FIGMA_TOKEN ?? "" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw errors.validation(`Figma returned HTTP ${response.status}`);
      const data = (await response.json()) as {
        name?: string;
        lastModified?: string;
        version?: string;
        thumbnail_url?: string;
      };
      result = {
        ok: true,
        fileKey,
        name: data.name ?? "Untitled Figma file",
        lastModified: data.lastModified ?? "",
        version: data.version ?? "",
        thumbnailUrl: data.thumbnail_url ?? "",
        url: `https://www.figma.com/file/${fileKey}`,
      };
    } else {
      const query = String(payload.query ?? "").slice(0, 300);
      const subdomain = String(connection.config.subdomain ?? process.env.LUME_ZENDESK_SUBDOMAIN ?? "").trim();
      if (!/^[A-Za-z0-9-]+$/.test(subdomain)) throw errors.validation("A Zendesk subdomain is required");
      const email = process.env.LUME_ZENDESK_EMAIL ?? "";
      const token = process.env.LUME_ZENDESK_API_TOKEN ?? "";
      const response = await fetch(
        `https://${subdomain}.zendesk.com/api/v2/search.json?query=${encodeURIComponent(`type:ticket ${query}`)}`,
        {
          headers: {
            authorization: `Basic ${Buffer.from(`${email}/token:${token}`).toString("base64")}`,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw errors.validation(`Zendesk returned HTTP ${response.status}`);
      const data = (await response.json()) as {
        results?: Array<{ id?: number; subject?: string; status?: string; url?: string }>;
      };
      result = {
        ok: true,
        query,
        tickets: (data.results ?? []).slice(0, 10).map((ticket) => ({
          id: String(ticket.id ?? ""),
          subject: ticket.subject ?? "Untitled ticket",
          status: ticket.status ?? "",
          url: ticket.url ?? "",
        })),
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
    if (provider === "github" && process.env.LUME_GITHUB_WEBHOOK_SECRET) {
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
    const eventType = typeof body.type === "string" ? body.type : (header("x-github-event") ?? "inbound.event");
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
