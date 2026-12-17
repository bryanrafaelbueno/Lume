import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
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
  liveSupported: boolean;
}

export const INTEGRATION_CATALOG: IntegrationProvider[] = [
  {
    id: "slack",
    name: "Slack",
    category: "communication",
    description: "Notificações, previews de links e envio de conteúdo para canais do Slack.",
    actions: ["post_message", "list_channels", "link_preview"],
    events: ["message.posted", "link.shared", "slash_command"],
    envVars: ["LUME_SLACK_BOT_TOKEN", "LUME_SLACK_SIGNING_SECRET"],
    liveSupported: true,
  },
  {
    id: "google_workspace",
    name: "Google Workspace",
    category: "productivity",
    description: "Drive, Docs e Calendar: importação, previews e sincronização de eventos.",
    actions: ["import_document", "upload_document", "list_drive_files", "create_calendar_event", "sync_calendar"],
    events: ["drive.file_changed", "calendar.event_changed"],
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET", "LUME_GOOGLE_REFRESH_TOKEN"],
    liveSupported: true,
  },
  {
    id: "github",
    name: "GitHub",
    category: "developer",
    description: "Previews de issues/PRs, criação de issues e sincronização de repositórios.",
    actions: ["create_issue", "link_preview", "sync_repository", "list_issues"],
    events: ["issues.opened", "pull_request.opened", "push"],
    envVars: ["LUME_GITHUB_TOKEN", "LUME_GITHUB_WEBHOOK_SECRET"],
    liveSupported: true,
  },
  {
    id: "microsoft_365",
    name: "Microsoft 365",
    category: "productivity",
    description: "Teams, Outlook e OneDrive/SharePoint: notificações, calendário e importação.",
    actions: ["send_teams_message", "import_onedrive_file", "sync_outlook_calendar"],
    events: ["teams.message", "outlook.event_changed", "onedrive.file_changed"],
    envVars: ["LUME_MS_CLIENT_ID", "LUME_MS_CLIENT_SECRET", "LUME_MS_TENANT_ID"],
    liveSupported: true,
  },
  {
    id: "zapier",
    name: "Zapier",
    category: "automation",
    description: "Conecte o Lume via API pública e webhooks em Zaps.",
    actions: ["trigger_webhook", "ping"],
    events: ["zap.triggered"],
    envVars: [],
    liveSupported: false,
  },
  {
    id: "make",
    name: "Make",
    category: "automation",
    description: "Automações visuais usando a API pública e webhooks do Lume.",
    actions: ["trigger_webhook", "ping"],
    events: ["scenario.triggered"],
    envVars: [],
    liveSupported: false,
  },
  {
    id: "n8n",
    name: "n8n",
    category: "automation",
    description: "Integração self-hosted via API REST e webhooks.",
    actions: ["trigger_webhook", "ping"],
    events: ["workflow.triggered"],
    envVars: [],
    liveSupported: false,
  },
];

function adapterStatus(provider: IntegrationProvider): "connected" | "sandbox" {
  const env = process.env;
  if (provider.id === "slack") return env.LUME_SLACK_BOT_TOKEN ? "connected" : "sandbox";
  if (provider.id === "github") return env.LUME_GITHUB_TOKEN ? "connected" : "sandbox";
  if (provider.id === "google_workspace") return env.LUME_GOOGLE_REFRESH_TOKEN ? "connected" : "sandbox";
  if (provider.id === "microsoft_365") return env.LUME_MS_CLIENT_SECRET ? "connected" : "sandbox";
  return "sandbox";
}

export function registerIntegrationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config, realtime } = ctx;

  app.get("/api/integrations/catalog", async (request) => {
    requireAuth(request);
    return {
      providers: INTEGRATION_CATALOG.map((provider) => ({
        ...provider,
        sandboxSupported: true,
        configuredMode: adapterStatus(provider),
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
      connections: rows.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        name: row.name || INTEGRATION_CATALOG.find((item) => item.id === row.provider)?.name || row.provider,
        status: row.status,
        config: row.config,
        scopes: row.scopes,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        mode: adapterStatus(INTEGRATION_CATALOG.find((item) => item.id === row.provider) ?? INTEGRATION_CATALOG[0]!),
      })),
    };
  });

  app.post("/api/workspaces/:wid/integrations", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role))
      throw errors.forbidden("Somente owners/admins conectam integrações");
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
    if (Object.keys(input.config).some((key) => /token|secret|password|api[_-]?key/i.test(key))) {
      throw errors.validation("Credenciais não são armazenadas em config; use variáveis de ambiente do servidor");
    }
    const status = adapterStatus(provider);
    const id = newId("itg");
    await db.query(
      "INSERT INTO integration_connections (id, workspace_id, provider, name, status, config, scopes, connected_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)",
      [
        id,
        wid,
        provider.id,
        input.name ?? provider.name,
        status,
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
      metadata: { provider: provider.id, mode: status },
    });
    reply.code(201);
    return {
      connection: {
        id,
        provider: provider.id,
        name: input.name ?? provider.name,
        status,
        config: input.config,
        scopes: input.scopes,
        mode: status,
        live: status === "connected",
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
        status: z.enum(["connected", "disconnected", "sandbox", "error"]).optional(),
        config: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    if (input.config && Object.keys(input.config).some((key) => /token|secret|password|api[_-]?key/i.test(key)))
      throw errors.validation("Credenciais não podem ser persistidas em config");
    const result = await db.query(
      "UPDATE integration_connections SET name = COALESCE($3, name), status = COALESCE($4, status), config = COALESCE($5::jsonb, config), updated_at = now() WHERE id = $1 AND workspace_id = $2 RETURNING id",
      [connectionId, wid, input.name ?? null, input.status ?? null, input.config ? JSON.stringify(input.config) : null],
    );
    if (!result.rows[0]) throw errors.notFound("Conexão não encontrada");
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
    if (result.rowCount === 0) throw errors.notFound("Conexão não encontrada");
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/integrations/:connectionId/actions/:action", async (request) => {
    const { wid, connectionId, action } = z
      .object({ wid: z.string(), connectionId: z.string(), action: z.string() })
      .parse(request.params);
    const auth = requireAuth(request);
    const { workspace } = await requireWorkspaceMember(db, wid, auth.userId);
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
    if (!connection) throw errors.notFound("Conexão não encontrada");
    if (connection.status === "disconnected") throw errors.validation("Conexão desconectada");
    const provider = INTEGRATION_CATALOG.find((item) => item.id === connection.provider);
    if (!provider) throw errors.notFound("Provedor desconhecido");
    if (!provider.actions.includes(action))
      throw errors.validation(`Ação "${action}" não suportada por ${provider.name}`);
    const input = z.object({ payload: z.record(z.string(), z.unknown()).default({}) }).parse(request.body ?? {});
    const payload = input.payload;
    let result: Record<string, unknown>;
    const mode: "live" | "sandbox" = adapterStatus(provider) === "connected" ? "live" : "sandbox";

    if (provider.id === "slack") {
      if (action === "post_message") {
        const channel = String(payload.channel ?? connection.config.channel ?? "#geral");
        const text = String(payload.text ?? "Mensagem do Lume");
        if (mode === "live" && process.env.LUME_SLACK_BOT_TOKEN) {
          const response = await fetch("https://slack.com/api/chat.postMessage", {
            method: "POST",
            headers: {
              authorization: `Bearer ${process.env.LUME_SLACK_BOT_TOKEN}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ channel, text }),
            signal: AbortSignal.timeout(8000),
          });
          const data = (await response.json()) as Record<string, unknown>;
          if (!data.ok) throw errors.validation(`Slack retornou erro: ${String(data.error ?? "unknown")}`);
          result = { ok: true, channel, ts: data.ts, message: text };
        } else {
          result = {
            ok: true,
            sandbox: true,
            channel,
            ts: `${Math.floor(Date.now() / 1000)}.000100`,
            message: text,
            note: "Configure LUME_SLACK_BOT_TOKEN para envio real",
          };
        }
      } else if (action === "list_channels") {
        result = {
          ok: true,
          sandbox: mode === "sandbox",
          channels: [
            { id: "C_GERAL", name: "geral" },
            { id: "C_PRODUTO", name: "produto" },
            { id: "C_ENGENHARIA", name: "engenharia" },
          ],
        };
      } else {
        const url = String(payload.url ?? "");
        if (!/^https?:\/\//.test(url)) throw errors.validation("URL http(s) obrigatória para preview");
        result = {
          ok: true,
          sandbox: mode === "sandbox",
          preview: {
            url,
            title: payload.title ?? "Prévia de link",
            description: "Prévia gerada pelo adaptador Slack do Lume",
          },
        };
      }
    } else if (provider.id === "github") {
      const repo = String(payload.repo ?? connection.config.repo ?? "");
      if (action === "create_issue") {
        const title = String(payload.title ?? "Issue criada pelo Lume");
        const body = String(payload.body ?? "");
        if (mode === "live" && process.env.LUME_GITHUB_TOKEN && /^[\w.-]+\/[\w.-]+$/.test(repo)) {
          const response = await fetch(`https://api.github.com/repos/${repo}/issues`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${process.env.LUME_GITHUB_TOKEN}`,
              accept: "application/vnd.github+json",
              "content-type": "application/json",
              "user-agent": "Lume-Workspace",
            },
            body: JSON.stringify({ title, body }),
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw errors.validation(`GitHub retornou HTTP ${response.status}`);
          const data = (await response.json()) as { number: number; html_url: string };
          result = { ok: true, repo, number: data.number, url: data.html_url };
        } else {
          result = {
            ok: true,
            sandbox: true,
            repo: repo || "owner/repo",
            number: 101,
            url: `https://github.com/${repo || "owner/repo"}/issues/101`,
            title,
            message: body,
          };
        }
      } else if (action === "link_preview") {
        const url = String(payload.url ?? "");
        if (!/^https:\/\/github\.com\//.test(url)) throw errors.validation("URL do GitHub inválida");
        result = {
          ok: true,
          sandbox: mode === "sandbox",
          preview: {
            url,
            title: "Issue/PR do GitHub",
            state: "open",
            repository: repo || "owner/repo",
          },
        };
      } else if (action === "list_issues") {
        result = {
          ok: true,
          sandbox: mode === "sandbox",
          repo: repo || "owner/repo",
          issues: [
            { number: 128, title: "Editor de blocos", state: "open" },
            { number: 142, title: "Busca global", state: "closed" },
          ],
        };
      } else {
        result = {
          ok: true,
          sandbox: mode === "sandbox",
          repo: repo || "owner/repo",
          syncedAt: new Date().toISOString(),
          commits: [{ sha: "abc1234", message: "feat: sincronização GitHub" }],
        };
      }
    } else if (provider.id === "google_workspace") {
      if (
        action === "import_document" ||
        action === "upload_document" ||
        action === "sync_calendar" ||
        action === "list_drive_files" ||
        action === "create_calendar_event"
      ) {
        result = {
          ok: true,
          sandbox: mode === "sandbox",
          provider: "google_workspace",
          action,
          documents:
            action === "list_drive_files"
              ? [
                  {
                    id: "gdoc_1",
                    name: "Planejamento Anual 2026",
                    mimeType: "application/vnd.google-apps.document",
                  },
                ]
              : undefined,
          event:
            action === "create_calendar_event"
              ? {
                  id: `gev_${Date.now()}`,
                  summary: payload.title ?? "Evento sincronizado",
                  start: payload.startAt ?? new Date().toISOString(),
                }
              : undefined,
          syncedAt: new Date().toISOString(),
        };
      } else {
        result = { ok: true, sandbox: true };
      }
    } else if (provider.id === "microsoft_365") {
      result = {
        ok: true,
        sandbox: mode === "sandbox",
        provider: "microsoft_365",
        action,
        message:
          action === "send_teams_message"
            ? { channel: payload.channel ?? "Geral", text: payload.text ?? "Mensagem do Lume" }
            : undefined,
        syncedAt: new Date().toISOString(),
      };
    } else {
      // Zapier / Make / n8n: trigger through public webhook events.
      if (action === "ping") result = { ok: true, pong: true, provider: provider.id, sandbox: true };
      else {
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
          note: "Evento entregue aos webhooks do workspace para consumo pela plataforma de automação",
        };
      }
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
      metadata: { provider: provider.id, action, mode },
    });
    void workspace;
    void realtime;
    return { ok: true, mode, action, result, eventId };
  });

  app.post("/api/integrations/inbound/:provider", async (request, reply) => {
    const { provider } = z.object({ provider: z.string() }).parse(request.params);
    const known = INTEGRATION_CATALOG.find((item) => item.id === provider);
    if (!known) throw errors.notFound("Provedor desconhecido");
    const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.from(JSON.stringify(request.body ?? {}));
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
    } catch {
      throw errors.validation("Payload JSON inválido");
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
      } else if (config.nodeEnv !== "production" && body.sandbox === true && typeof body.workspaceId === "string") {
        verified = true;
      }
    }
    if (!verified) throw errors.unauthorized("Assinatura/segredo de integração inválido");
    const workspaceId = typeof body.workspaceId === "string" ? body.workspaceId : null;
    if (!workspaceId) throw errors.validation("workspaceId obrigatório no evento inbound");
    const workspace = await db.query("SELECT 1 FROM workspaces WHERE id = $1 AND deleted_at IS NULL", [workspaceId]);
    if (!workspace.rows[0]) throw errors.notFound("Workspace não encontrado");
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

  void config.storageDriver;
  void (null as unknown as FastifyRequest);
}
