import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth, requireUserId } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import {
  getOAuthAccessToken,
  type OAuthProvider,
  oauthProviderConfigured,
  parseZendeskSubdomain,
  workspaceHasOAuthConnection,
} from "../services/oauthProviders";

interface IntegrationProvider {
  id: "github" | "google_drive" | "figma" | "zendesk";
  name: string;
  category: string;
  description: string;
  actions: string[];
  events: string[];
  envVars: string[];
  oauthProvider: OAuthProvider;
}

export const INTEGRATION_CATALOG: IntegrationProvider[] = [
  {
    id: "github",
    name: "GitHub",
    category: "developer",
    description: "Create GitHub issues and search pull requests with each member's connected GitHub account.",
    actions: ["create_issue"],
    events: ["issues.opened", "pull_request.opened", "push"],
    envVars: ["LUME_GITHUB_CLIENT_ID", "LUME_GITHUB_CLIENT_SECRET", "LUME_GITHUB_WEBHOOK_SECRET"],
    oauthProvider: "github",
  },
  {
    id: "google_drive",
    name: "Google Drive",
    category: "productivity",
    description: "Search and sync Google Drive files with a connected Google account.",
    actions: ["search_files"],
    events: [],
    envVars: ["LUME_GOOGLE_CLIENT_ID", "LUME_GOOGLE_CLIENT_SECRET"],
    oauthProvider: "google",
  },
  {
    id: "figma",
    name: "Figma",
    category: "design",
    description: "Read Figma file metadata and links with a connected Figma account.",
    actions: ["get_file"],
    events: ["file.updated"],
    envVars: ["LUME_FIGMA_CLIENT_ID", "LUME_FIGMA_CLIENT_SECRET"],
    oauthProvider: "figma",
  },
  {
    id: "zendesk",
    name: "Zendesk",
    category: "support",
    description: "Search Zendesk tickets with a connected Zendesk account.",
    actions: ["search_tickets"],
    events: ["ticket.created", "ticket.updated"],
    envVars: ["LUME_ZENDESK_CLIENT_ID", "LUME_ZENDESK_CLIENT_SECRET"],
    oauthProvider: "zendesk",
  },
];

function providerAppConfigured(config: AppConfig, provider: IntegrationProvider): boolean {
  return oauthProviderConfigured(config, provider.oauthProvider);
}

interface ConnectorItem {
  id: string;
  title: string;
  url: string;
  subtitle: string;
  updatedAt?: string;
  provider: string;
}

const CONNECTOR_PROVIDERS = ["google_drive", "figma", "github_pull_request", "zendesk_ticket"] as const;
type ConnectorProvider = (typeof CONNECTOR_PROVIDERS)[number];

const CONNECTOR_PROVIDER_META: Record<ConnectorProvider, { integration: IntegrationProvider["id"]; label: string }> = {
  google_drive: { integration: "google_drive", label: "Google Drive" },
  figma: { integration: "figma", label: "Figma" },
  github_pull_request: { integration: "github", label: "GitHub" },
  zendesk_ticket: { integration: "zendesk", label: "Zendesk" },
};

function extractProviderId(provider: ConnectorProvider, externalId: string, url: string): string {
  const candidates = [externalId.trim(), url.trim()];
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (provider === "google_drive") {
      if (/^[A-Za-z0-9_-]{5,}$/.test(candidate)) return candidate;
      const match = /\/d\/([A-Za-z0-9_-]+)/.exec(candidate);
      if (match) return match[1]!;
    } else if (provider === "figma") {
      if (/^[A-Za-z0-9_-]{5,}$/.test(candidate)) return candidate;
      const match = /\/(?:file|design)\/([A-Za-z0-9_-]+)/.exec(candidate);
      if (match) return match[1]!;
    } else if (provider === "github_pull_request") {
      if (/^\d+$/.test(candidate)) return candidate;
      const match = /\/(?:pull|issues)\/(\d+)/.exec(candidate);
      if (match) return match[1]!;
    } else {
      if (/^\d+$/.test(candidate)) return candidate;
      const match = /\/tickets\/(\d+)/.exec(candidate);
      if (match) return match[1]!;
    }
  }
  throw errors.validation(`Could not determine the external item ID for ${provider}. Paste its link or search again.`);
}

function mapDriveFile(file: {
  id?: string;
  name?: string;
  mimeType?: string;
  webViewLink?: string;
  modifiedTime?: string;
}): ConnectorItem {
  const id = file.id ?? "";
  return {
    id,
    title: file.name ?? "Untitled Drive file",
    url: file.webViewLink ?? `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`,
    subtitle: file.mimeType ?? "Google Drive file",
    ...(file.modifiedTime ? { updatedAt: file.modifiedTime } : {}),
    provider: "google_drive",
  };
}

function mapFigmaFile(
  fileKey: string,
  file: { name?: string; lastModified?: string; version?: string },
): ConnectorItem {
  return {
    id: fileKey,
    title: file.name ?? "Untitled Figma file",
    url: `https://www.figma.com/file/${fileKey}`,
    subtitle: `Figma file${file.version ? ` · version ${file.version}` : ""}`,
    ...(file.lastModified ? { updatedAt: file.lastModified } : {}),
    provider: "figma",
  };
}

function mapGithubPull(
  repo: string,
  issue: { number?: number; title?: string; html_url?: string; state?: string; updated_at?: string },
): ConnectorItem {
  const number = Number(issue.number ?? 0);
  return {
    id: String(number),
    title: `#${number} ${issue.title ?? "Pull request"}`,
    url: issue.html_url ?? `https://github.com/${repo}/pull/${number}`,
    subtitle: `${issue.state ?? "open"} · ${repo}`,
    ...(issue.updated_at ? { updatedAt: issue.updated_at } : {}),
    provider: "github_pull_request",
  };
}

function mapZendeskTicket(
  subdomain: string,
  ticket: { id?: number; subject?: string; status?: string; updated_at?: string },
): ConnectorItem {
  const id = String(ticket.id ?? "");
  return {
    id,
    title: ticket.subject ?? `Ticket #${id}`,
    url: `https://${subdomain}.zendesk.com/agent/tickets/${id}`,
    subtitle: `${ticket.status ?? "open"} · Zendesk ticket`,
    ...(ticket.updated_at ? { updatedAt: ticket.updated_at } : {}),
    provider: "zendesk_ticket",
  };
}

function providerError(status: number, name: string): Error {
  if (status === 401 || status === 403) {
    return errors.validation(
      `${name} rejected the connection (HTTP ${status}). Reconnect your ${name} account in Settings -> Connections.`,
    );
  }
  return errors.validation(`${name} returned HTTP ${status}.`);
}

function githubRepoFromText(text: string): string {
  const match = /github\.com\/([\w.-]+\/[\w.-]+)(?:\/|$)/.exec(text);
  return match?.[1] ?? "";
}

export function registerIntegrationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  async function workspaceProviderConfigured(
    workspaceId: string,
    provider: IntegrationProvider,
    subdomain?: string,
  ): Promise<boolean> {
    if (!providerAppConfigured(config, provider)) return false;
    return workspaceHasOAuthConnection(db, workspaceId, provider.oauthProvider, subdomain);
  }

  app.get("/api/integrations/catalog", async (request) => {
    const auth = requireAuth(request);
    const query = z.object({ workspaceId: z.string().optional() }).parse(request.query);
    const currentUserConnections = query.workspaceId
      ? (
          await db.query<{ provider: string; account_email: string }>(
            "SELECT provider, account_email FROM oauth_connections WHERE workspace_id = $1 AND user_id = $2 AND status = 'connected'",
            [query.workspaceId, auth.userId],
          )
        ).rows
      : [];
    if (query.workspaceId) await requireWorkspaceMember(db, query.workspaceId, auth.userId);
    const providers = await Promise.all(
      INTEGRATION_CATALOG.map(async (provider) => {
        const appConfigured = providerAppConfigured(config, provider);
        const accountConnected = query.workspaceId
          ? appConfigured && (await workspaceHasOAuthConnection(db, query.workspaceId, provider.oauthProvider))
          : false;
        const ownConnection = currentUserConnections.find(
          (connection) => connection.provider === provider.oauthProvider,
        );
        return {
          ...provider,
          configured: appConfigured,
          accountConnected,
          accountEmail: ownConnection?.account_email ?? null,
        };
      }),
    );
    return { providers };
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
      connections: await Promise.all(
        rows.rows.map(async (row) => {
          const provider = INTEGRATION_CATALOG.find((item) => item.id === row.provider);
          const subdomain =
            provider?.id === "zendesk" && typeof row.config.subdomain === "string"
              ? parseZendeskSubdomain(row.config.subdomain)
              : undefined;
          const configured = provider ? await workspaceProviderConfigured(wid, provider, subdomain) : false;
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
      ),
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
    if (!providerAppConfigured(config, provider)) {
      throw errors.validation(`${provider.name} sign-in is not available on this server yet.`);
    }
    const subdomain =
      provider.id === "zendesk" && typeof input.config.subdomain === "string"
        ? parseZendeskSubdomain(input.config.subdomain)
        : undefined;
    if (!(await workspaceProviderConfigured(wid, provider, subdomain))) {
      throw errors.validation(`Connect a ${provider.name} account from Settings -> Connections first.`);
    }
    if (Object.keys(input.config).some((key) => /token|secret|password|api[_-]?key/i.test(key))) {
      throw errors.validation("Credentials are never stored in connection config; connect with OAuth instead.");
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
    const existing = await db.query<{ provider: string; config: Record<string, unknown> }>(
      "SELECT provider, config FROM integration_connections WHERE id = $1 AND workspace_id = $2",
      [connectionId, wid],
    );
    if (!existing.rows[0]) throw errors.notFound("Connection not found");
    if (input.status === "connected") {
      const provider = INTEGRATION_CATALOG.find((item) => item.id === existing.rows[0]!.provider);
      const mergedConfig = { ...existing.rows[0]!.config, ...(input.config ?? {}) };
      const subdomain =
        provider?.id === "zendesk" && typeof mergedConfig.subdomain === "string"
          ? parseZendeskSubdomain(mergedConfig.subdomain)
          : undefined;
      if (!provider || !(await workspaceProviderConfigured(wid, provider, subdomain))) {
        throw errors.validation(
          `Connect a ${provider?.name ?? "provider"} account from Settings -> Connections before enabling it.`,
        );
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

  async function requireZendeskToken(
    workspaceId: string,
    userId: string,
    connection: { config: Record<string, unknown> },
  ): Promise<{ token: string; subdomain: string }> {
    const configuredSubdomain =
      typeof connection.config.subdomain === "string" && connection.config.subdomain.trim()
        ? parseZendeskSubdomain(connection.config.subdomain)
        : undefined;
    const result = await getOAuthAccessToken(db, config, "zendesk", workspaceId, userId, {
      ...(configuredSubdomain ? { subdomain: configuredSubdomain } : {}),
    });
    if (!result) throw errors.validation("Connect Zendesk from Settings -> Connections first.");
    const subdomain = configuredSubdomain ?? parseZendeskSubdomain(String(result.connection.metadata?.subdomain ?? ""));
    return { token: result.accessToken, subdomain };
  }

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
    if (!provider.actions.includes(action))
      throw errors.validation(`Action "${action}" is not supported by ${provider.name}`);
    if (!(await workspaceProviderConfigured(wid, provider))) {
      throw errors.validation(`Connect a ${provider.name} account from Settings -> Connections first.`);
    }
    const input = z.object({ payload: z.record(z.string(), z.unknown()).default({}) }).parse(request.body ?? {});
    const payload = input.payload;
    let result: Record<string, unknown>;
    if (provider.id === "github") {
      const oauth = await getOAuthAccessToken(db, config, "github", wid, auth.userId);
      if (!oauth) throw errors.validation("Connect GitHub from Settings -> Connections first.");
      const repo = String(payload.repo ?? connection.config.repo ?? "");
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw errors.validation("A GitHub repository (owner/repo) is required");
      const title = String(payload.title ?? "Issue created by Lume");
      const body = String(payload.body ?? "");
      const response = await fetch(`${config.githubApiUrl.replace(/\/+$/, "")}/repos/${repo}/issues`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${oauth.accessToken}`,
          accept: "application/vnd.github+json",
          "content-type": "application/json",
          "user-agent": "Lume-Workspace",
        },
        body: JSON.stringify({ title, body }),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw providerError(response.status, "GitHub");
      const data = (await response.json()) as { number: number; html_url: string };
      result = { ok: true, repo, number: data.number, url: data.html_url };
    } else if (provider.id === "google_drive") {
      const oauth = await getOAuthAccessToken(db, config, "google", wid, auth.userId);
      if (!oauth) throw errors.validation("Connect a Google account from Settings -> Connections first.");
      const query = String(payload.query ?? "").slice(0, 300);
      const safeQuery = query.replace(/'/g, "");
      const response = await fetch(
        `https://www.googleapis.com/drive/v3/files?pageSize=10&fields=files(id,name,mimeType,webViewLink,modifiedTime)&q=${encodeURIComponent(`name contains '${safeQuery}' and trashed = false`)}`,
        {
          headers: { authorization: `Bearer ${oauth.accessToken}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw providerError(response.status, "Google Drive");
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
      const oauth = await getOAuthAccessToken(db, config, "figma", wid, auth.userId);
      if (!oauth) throw errors.validation("Connect Figma from Settings -> Connections first.");
      const fileKey = String(payload.fileKey ?? connection.config.fileKey ?? "").trim();
      if (!/^[A-Za-z0-9_-]+$/.test(fileKey)) throw errors.validation("A Figma file key is required");
      const response = await fetch(
        `${config.figmaApiUrl.replace(/\/+$/, "")}/v1/files/${encodeURIComponent(fileKey)}?depth=1`,
        {
          headers: { authorization: `Bearer ${oauth.accessToken}` },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw providerError(response.status, "Figma");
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
      const zendesk = await requireZendeskToken(wid, auth.userId, connection);
      const query = String(payload.query ?? "").slice(0, 300);
      const response = await fetch(
        `https://${zendesk.subdomain}.zendesk.com/api/v2/search.json?query=${encodeURIComponent(`type:ticket ${query}`)}`,
        {
          headers: { authorization: `Bearer ${zendesk.token}`, accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw providerError(response.status, "Zendesk");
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
          url:
            ticket.url ??
            `https://${zendesk.subdomain}.zendesk.com/agent/tickets/${encodeURIComponent(String(ticket.id ?? ""))}`,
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

  async function requireConnectorContext(workspaceId: string, provider: ConnectorProvider) {
    const meta = CONNECTOR_PROVIDER_META[provider];
    const catalogProvider = INTEGRATION_CATALOG.find((item) => item.id === meta.integration)!;
    if (!providerAppConfigured(config, catalogProvider)) {
      throw errors.validation(`${meta.label} sign-in is not available on this server yet.`);
    }
    const row = await db.query<{ id: string; provider: string; config: Record<string, unknown> }>(
      "SELECT id, provider, config FROM integration_connections WHERE workspace_id = $1 AND provider = $2 AND status = 'connected' ORDER BY created_at DESC LIMIT 1",
      [workspaceId, meta.integration],
    );
    const connection = row.rows[0];
    if (!connection) {
      throw errors.validation(`Connect ${meta.label} from Settings -> Connections before selecting items.`);
    }
    if (!(await workspaceHasOAuthConnection(db, workspaceId, catalogProvider.oauthProvider))) {
      throw errors.validation(
        `Your ${meta.label} account is not connected anymore. Reconnect it in Settings -> Connections.`,
      );
    }
    return { meta, catalogProvider, connection };
  }

  async function googleDriveSearch(workspaceId: string, userId: string, query: string): Promise<ConnectorItem[]> {
    const oauth = await getOAuthAccessToken(db, config, "google", workspaceId, userId);
    if (!oauth) throw errors.validation("Connect a Google account from Settings -> Connections first.");
    const safeQuery = query.replace(/'/g, "");
    const q = safeQuery ? `name contains '${safeQuery}' and trashed = false` : "trashed = false";
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files?pageSize=10&orderBy=modifiedTime desc&fields=files(id,name,mimeType,webViewLink,modifiedTime)&q=${encodeURIComponent(q)}`,
      { headers: { authorization: `Bearer ${oauth.accessToken}` }, signal: AbortSignal.timeout(8000) },
    );
    if (!response.ok) throw providerError(response.status, "Google Drive");
    const data = (await response.json()) as {
      files?: Array<{ id?: string; name?: string; mimeType?: string; webViewLink?: string; modifiedTime?: string }>;
    };
    return (data.files ?? []).map(mapDriveFile);
  }

  async function figmaGetFile(workspaceId: string, userId: string, fileKey: string): Promise<ConnectorItem> {
    const oauth = await getOAuthAccessToken(db, config, "figma", workspaceId, userId);
    if (!oauth) throw errors.validation("Connect Figma from Settings -> Connections first.");
    const response = await fetch(
      `${config.figmaApiUrl.replace(/\/+$/, "")}/v1/files/${encodeURIComponent(fileKey)}?depth=1`,
      {
        headers: { authorization: `Bearer ${oauth.accessToken}` },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw providerError(response.status, "Figma");
    const data = (await response.json()) as { name?: string; lastModified?: string; version?: string };
    return mapFigmaFile(fileKey, data);
  }

  function resolveGithubRepo(connection: { config: Record<string, unknown> }, query = ""): string {
    const configured = String(connection.config.repo ?? "").trim();
    if (/^[\w.-]+\/[\w.-]+$/.test(configured)) return configured;
    const fromQuery = githubRepoFromText(query);
    if (fromQuery) return fromQuery;
    throw errors.validation(
      "Set a default GitHub repository (owner/repo) on the GitHub connection in Settings -> Connections.",
    );
  }

  async function githubSearchPullRequests(
    workspaceId: string,
    userId: string,
    repo: string,
    query: string,
  ): Promise<ConnectorItem[]> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw errors.validation("A GitHub repository (owner/repo) is required");
    const oauth = await getOAuthAccessToken(db, config, "github", workspaceId, userId);
    if (!oauth) throw errors.validation("Connect GitHub from Settings -> Connections first.");
    const q = `repo:${repo} is:pr ${query}`.trim();
    const response = await fetch(
      `${config.githubApiUrl.replace(/\/+$/, "")}/search/issues?q=${encodeURIComponent(q)}&per_page=10`,
      {
        headers: {
          authorization: `Bearer ${oauth.accessToken}`,
          accept: "application/vnd.github+json",
          "user-agent": "Lume-Workspace",
        },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw providerError(response.status, "GitHub");
    const data = (await response.json()) as {
      items?: Array<{ number?: number; title?: string; html_url?: string; state?: string; updated_at?: string }>;
    };
    return (data.items ?? []).map((item) => mapGithubPull(repo, item));
  }

  async function zendeskSearchTickets(
    workspaceId: string,
    userId: string,
    connection: { config: Record<string, unknown> },
    query: string,
  ): Promise<ConnectorItem[]> {
    const { token, subdomain } = await requireZendeskToken(workspaceId, userId, connection);
    const response = await fetch(
      `https://${subdomain}.zendesk.com/api/v2/search.json?query=${encodeURIComponent(`type:ticket ${query}`.trim())}`,
      {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw providerError(response.status, "Zendesk");
    const data = (await response.json()) as {
      results?: Array<{ id?: number; subject?: string; status?: string; updated_at?: string }>;
    };
    return (data.results ?? []).slice(0, 10).map((ticket) => mapZendeskTicket(subdomain, ticket));
  }

  app.get("/api/workspaces/:wid/connector-items", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const query = z
      .object({
        provider: z.enum(CONNECTOR_PROVIDERS),
        query: z.string().max(300).default(""),
      })
      .parse(request.query);
    const { connection } = await requireConnectorContext(wid, query.provider);
    const search = query.query.trim();
    let items: ConnectorItem[] = [];
    if (query.provider === "google_drive") {
      items = await googleDriveSearch(wid, auth.userId, search);
    } else if (query.provider === "figma") {
      let key = "";
      try {
        key = extractProviderId("figma", "", search);
      } catch {
        key = "";
      }
      if (!key) key = typeof connection.config.fileKey === "string" ? connection.config.fileKey.trim() : "";
      if (!key) {
        throw errors.validation("Enter a Figma file URL or key (or set a default file key on the connection).");
      }
      items = [await figmaGetFile(wid, auth.userId, key)];
    } else if (query.provider === "github_pull_request") {
      const repo = resolveGithubRepo(connection, search);
      const urlMatch = /github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+/.exec(search);
      items = await githubSearchPullRequests(wid, auth.userId, repo, urlMatch ? "" : search);
    } else {
      items = await zendeskSearchTickets(wid, auth.userId, connection, search);
    }
    return { items };
  });

  app.post("/api/workspaces/:wid/connector-items/sync", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const input = z
      .object({
        provider: z.enum(CONNECTOR_PROVIDERS),
        externalId: z.string().max(500).default(""),
        url: z.string().max(2000).default(""),
      })
      .parse(request.body);
    const { connection } = await requireConnectorContext(wid, input.provider);
    const externalId = extractProviderId(input.provider, input.externalId, input.url);
    let item: ConnectorItem;
    if (input.provider === "google_drive") {
      const oauth = await getOAuthAccessToken(db, config, "google", wid, auth.userId);
      if (!oauth) throw errors.validation("Connect a Google account from Settings -> Connections first.");
      const response = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(externalId)}?fields=id,name,mimeType,webViewLink,modifiedTime`,
        { headers: { authorization: `Bearer ${oauth.accessToken}` }, signal: AbortSignal.timeout(8000) },
      );
      if (!response.ok) throw providerError(response.status, "Google Drive");
      item = mapDriveFile(
        (await response.json()) as {
          id?: string;
          name?: string;
          mimeType?: string;
          webViewLink?: string;
          modifiedTime?: string;
        },
      );
    } else if (input.provider === "figma") {
      item = await figmaGetFile(wid, auth.userId, externalId);
    } else if (input.provider === "github_pull_request") {
      const oauth = await getOAuthAccessToken(db, config, "github", wid, auth.userId);
      if (!oauth) throw errors.validation("Connect GitHub from Settings -> Connections first.");
      const repo = resolveGithubRepo(connection, input.url);
      const response = await fetch(
        `${config.githubApiUrl.replace(/\/+$/, "")}/repos/${repo}/issues/${encodeURIComponent(externalId)}`,
        {
          headers: {
            authorization: `Bearer ${oauth.accessToken}`,
            accept: "application/vnd.github+json",
            "user-agent": "Lume-Workspace",
          },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw providerError(response.status, "GitHub");
      item = mapGithubPull(
        repo,
        (await response.json()) as {
          number?: number;
          title?: string;
          html_url?: string;
          state?: string;
          updated_at?: string;
        },
      );
    } else {
      const zendesk = await requireZendeskToken(wid, auth.userId, connection);
      const response = await fetch(
        `https://${zendesk.subdomain}.zendesk.com/api/v2/tickets/${encodeURIComponent(externalId)}.json`,
        {
          headers: { authorization: `Bearer ${zendesk.token}`, accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw providerError(response.status, "Zendesk");
      const data = (await response.json()) as {
        ticket?: { id?: number; subject?: string; status?: string; updated_at?: string };
      };
      item = mapZendeskTicket(zendesk.subdomain, data.ticket ?? {});
    }
    return { item };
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
