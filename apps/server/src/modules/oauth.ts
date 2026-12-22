import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, sha256 } from "../lib/ids";
import { encryptSecret } from "../lib/secrets";
import { disconnectAiConnectorsForOAuthProvider, ensureAiConnectorsForOAuthProvider } from "../services/aiConnectors";
import { ensureDefaultCalendars, googleCalendarId } from "../services/calendarService";
import { googleAccessTokenForUser, signOAuthState, verifyOAuthState } from "../services/googleOAuth";
import {
  buildOAuthAuthorizeUrl,
  exchangeOAuthCode,
  type OAuthProvider,
  oauthProviderConfigured,
  oauthRedirectUri,
  parseZendeskSubdomain,
  revokeOAuthConnection,
} from "../services/oauthProviders";

const OAUTH_PROVIDER_INTEGRATION: Record<OAuthProvider, string | null> = {
  google: "google_drive",
  github: "github",
  figma: "figma",
  zendesk: "zendesk",
};

const INTEGRATION_NAMES: Record<string, string> = {
  github: "GitHub",
  google_drive: "Google Drive",
  figma: "Figma",
  zendesk: "Zendesk",
};

function safeReturnTo(value: unknown, fallback: string): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : fallback;
}

function redirectWithOAuthResult(
  reply: FastifyReply,
  webOrigin: string,
  returnTo: string,
  provider: OAuthProvider,
  status: "connected" | "error",
): void {
  const target = new URL(returnTo, `${webOrigin.replace(/\/+$/, "")}/`);
  target.searchParams.set("oauth", status);
  target.searchParams.set("provider", provider);
  reply.redirect(target.toString());
}

async function ensureIntegrationConnection(
  ctx: AppContext,
  workspaceId: string,
  userId: string,
  integrationProvider: string,
  configPatch: Record<string, unknown>,
): Promise<void> {
  const { db } = ctx;
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM integration_connections WHERE workspace_id = $1 AND provider = $2 ORDER BY created_at ASC LIMIT 1",
    [workspaceId, integrationProvider],
  );
  if (existing.rows[0]) {
    await db.query(
      `UPDATE integration_connections
       SET status = 'connected', connected_by = $2, config = config || $3::jsonb, updated_at = now()
       WHERE id = $1`,
      [existing.rows[0].id, userId, JSON.stringify(configPatch)],
    );
    return;
  }
  await db.query(
    `INSERT INTO integration_connections (id, workspace_id, provider, name, status, config, scopes, connected_by)
     VALUES ($1, $2, $3, $4, 'connected', $5::jsonb, '[]'::jsonb, $6)`,
    [
      newId("itg"),
      workspaceId,
      integrationProvider,
      INTEGRATION_NAMES[integrationProvider] ?? integrationProvider,
      JSON.stringify(configPatch),
      userId,
    ],
  );
}

export function registerOAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  async function handleCallback(
    provider: OAuthProvider,
    query: {
      code?: string;
      state?: string;
      error?: string;
      error_description?: string;
    },
    reply: FastifyReply,
  ): Promise<void> {
    if (!query.state) throw errors.validation("Missing OAuth state");
    const state = verifyOAuthState(config, query.state);
    if (
      !state ||
      state.provider !== provider ||
      typeof state.userId !== "string" ||
      typeof state.workspaceId !== "string"
    ) {
      throw errors.validation("Invalid or expired OAuth state");
    }
    const fallbackReturnTo = provider === "google" ? "/app/mail" : "/app/settings?tab=connections";
    const returnTo = safeReturnTo(state.returnTo, fallbackReturnTo);
    if (query.error || !query.code) {
      redirectWithOAuthResult(reply, config.webOrigin, returnTo, provider, "error");
      return;
    }
    if (!oauthProviderConfigured(config, provider)) {
      redirectWithOAuthResult(reply, config.webOrigin, returnTo, provider, "error");
      return;
    }
    const subdomain = provider === "zendesk" ? parseZendeskSubdomain(String(state.subdomain ?? "")) : undefined;
    let exchanged: Awaited<ReturnType<typeof exchangeOAuthCode>>;
    try {
      exchanged = await exchangeOAuthCode(config, provider, query.code, oauthRedirectUri(config, provider), {
        subdomain,
      });
    } catch {
      app.log.warn({ provider }, "OAuth callback exchange failed");
      redirectWithOAuthResult(reply, config.webOrigin, returnTo, provider, "error");
      return;
    }
    const accessEnc = encryptSecret(config.signingSecret, exchanged.accessToken);
    const refreshEnc = exchanged.refreshToken ? encryptSecret(config.signingSecret, exchanged.refreshToken) : null;
    const connectionId = newId("oau");
    await db.query(
      `INSERT INTO oauth_connections
        (id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc, expires_at, scopes, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, 'connected', $10::jsonb)
       ON CONFLICT (workspace_id, user_id, provider) DO UPDATE SET
         account_email = EXCLUDED.account_email,
         access_token_enc = EXCLUDED.access_token_enc,
         refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, oauth_connections.refresh_token_enc),
         expires_at = EXCLUDED.expires_at,
         scopes = EXCLUDED.scopes,
         status = 'connected',
         metadata = EXCLUDED.metadata,
         updated_at = now()`,
      [
        connectionId,
        state.workspaceId,
        state.userId,
        provider,
        exchanged.accountEmail,
        accessEnc,
        refreshEnc,
        exchanged.expiresAt,
        JSON.stringify(exchanged.scopes),
        JSON.stringify(exchanged.metadata ?? {}),
      ],
    );

    if (provider === "google" && exchanged.accountEmail) {
      await db.query(
        `INSERT INTO mail_accounts (id, workspace_id, user_id, provider, email, display_name, status, settings)
         VALUES ($1, $2, $3, 'gmail', $4, $5, 'connected', '{"oauth":true}'::jsonb)
         ON CONFLICT (workspace_id, user_id, provider, email) DO UPDATE SET
           status = 'connected', updated_at = now()`,
        [
          newId("mal"),
          state.workspaceId,
          state.userId,
          exchanged.accountEmail.toLowerCase(),
          exchanged.accountEmail.split("@")[0] ?? exchanged.accountEmail,
        ],
      );
    }

    const integrationProvider = OAUTH_PROVIDER_INTEGRATION[provider];
    const shouldConnectIntegration =
      provider === "google"
        ? state.connect === "google_drive"
        : integrationProvider !== null && (state.connect === undefined || state.connect === integrationProvider);
    if (integrationProvider && shouldConnectIntegration) {
      const configPatch: Record<string, unknown> = {};
      if (provider === "zendesk" && subdomain) configPatch.subdomain = subdomain;
      await ensureIntegrationConnection(ctx, state.workspaceId, state.userId, integrationProvider, configPatch);
    }
    await ensureAiConnectorsForOAuthProvider(db, state.workspaceId, provider, state.userId);

    await recordAudit(db, {
      workspaceId: state.workspaceId,
      actorId: state.userId,
      action: "oauth.connected",
      resourceType: "oauth_connection",
      resourceId: connectionId,
      metadata: {
        provider,
        email: exchanged.accountEmail || null,
        scopes: exchanged.scopes,
        ...(shouldConnectIntegration && integrationProvider ? { integration: integrationProvider } : {}),
      },
    });
    redirectWithOAuthResult(reply, config.webOrigin, returnTo, provider, "connected");
  }

  app.get("/api/oauth/google/start", async (request, reply) => {
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    const query = z
      .object({
        workspaceId: z.string().min(1),
        returnTo: z.string().max(500).default("/app/mail"),
        connect: z.enum(["google_drive"]).optional(),
      })
      .parse(request.query);
    const { membership } = await requireWorkspaceMember(db, query.workspaceId, auth.userId);
    if (query.connect && !["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only workspace owners and admins can connect integrations.");
    }
    if (!oauthProviderConfigured(config, "google")) {
      throw errors.validation("Google sign-in is not configured on this server yet.");
    }
    const returnTo = safeReturnTo(query.returnTo, "/app/mail");
    const state = signOAuthState(config, {
      userId: auth.userId,
      workspaceId: query.workspaceId,
      provider: "google",
      returnTo,
      ...(query.connect ? { connect: query.connect } : {}),
      exp: Date.now() + 10 * 60_000,
    });
    const redirectUri = oauthRedirectUri(config, "google");
    reply.redirect(buildOAuthAuthorizeUrl(config, "google", state, redirectUri));
  });

  app.get("/api/oauth/google/callback", async (request, reply) => {
    const query = z
      .object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
        error_description: z.string().optional(),
      })
      .parse(request.query);
    await handleCallback("google", query, reply);
  });

  for (const provider of ["github", "figma"] as const) {
    app.get(`/api/oauth/${provider}/start`, async (request, reply) => {
      const auth = requireAuth(request);
      if (!auth.userId) throw errors.unauthorized();
      const query = z
        .object({
          workspaceId: z.string().min(1),
          returnTo: z.string().max(500).default("/app/settings?tab=connections"),
        })
        .parse(request.query);
      const { membership } = await requireWorkspaceMember(db, query.workspaceId, auth.userId);
      if (!["owner", "admin"].includes(membership.role)) {
        throw errors.forbidden("Only workspace owners and admins can connect integrations.");
      }
      if (!oauthProviderConfigured(config, provider)) {
        throw errors.validation(
          `${provider === "github" ? "GitHub" : "Figma"} sign-in is not configured on this server yet.`,
        );
      }
      const returnTo = safeReturnTo(query.returnTo, "/app/settings?tab=connections");
      const state = signOAuthState(config, {
        userId: auth.userId,
        workspaceId: query.workspaceId,
        provider,
        connect: provider,
        returnTo,
        exp: Date.now() + 10 * 60_000,
      });
      const redirectUri = oauthRedirectUri(config, provider);
      reply.redirect(buildOAuthAuthorizeUrl(config, provider, state, redirectUri));
    });

    app.get(`/api/oauth/${provider}/callback`, async (request, reply) => {
      const query = z
        .object({
          code: z.string().optional(),
          state: z.string().optional(),
          error: z.string().optional(),
          error_description: z.string().optional(),
        })
        .parse(request.query);
      await handleCallback(provider, query, reply);
    });
  }

  app.get("/api/oauth/zendesk/start", async (request, reply) => {
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    const query = z
      .object({
        workspaceId: z.string().min(1),
        subdomain: z.string().min(1),
        returnTo: z.string().max(500).default("/app/settings?tab=connections"),
      })
      .parse(request.query);
    const { membership } = await requireWorkspaceMember(db, query.workspaceId, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only workspace owners and admins can connect integrations.");
    }
    if (!oauthProviderConfigured(config, "zendesk")) {
      throw errors.validation("Zendesk sign-in is not configured on this server yet.");
    }
    const subdomain = parseZendeskSubdomain(query.subdomain);
    const returnTo = safeReturnTo(query.returnTo, "/app/settings?tab=connections");
    const state = signOAuthState(config, {
      userId: auth.userId,
      workspaceId: query.workspaceId,
      provider: "zendesk",
      connect: "zendesk",
      subdomain,
      returnTo,
      exp: Date.now() + 10 * 60_000,
    });
    const redirectUri = oauthRedirectUri(config, "zendesk");
    reply.redirect(buildOAuthAuthorizeUrl(config, "zendesk", state, redirectUri, { subdomain }));
  });

  app.get("/api/oauth/zendesk/callback", async (request, reply) => {
    const query = z
      .object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
        error_description: z.string().optional(),
      })
      .parse(request.query);
    await handleCallback("zendesk", query, reply);
  });

  app.get("/api/workspaces/:wid/oauth-connections", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const rows = await db.query<{
      id: string;
      provider: string;
      account_email: string;
      scopes: string[];
      status: string;
      metadata: Record<string, unknown>;
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, provider, account_email, scopes, status, metadata, created_at, updated_at FROM oauth_connections WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC",
      [wid, auth.userId],
    );
    return {
      googleConfigured: oauthProviderConfigured(config, "google"),
      providers: {
        google: oauthProviderConfigured(config, "google"),
        github: oauthProviderConfigured(config, "github"),
        figma: oauthProviderConfigured(config, "figma"),
        zendesk: oauthProviderConfigured(config, "zendesk"),
      },
      connections: rows.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        email: row.account_email,
        scopes: row.scopes,
        status: row.status,
        metadata: row.metadata ?? {},
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    };
  });

  app.delete("/api/oauth-connections/:connectionId", async (request) => {
    const { connectionId } = z.object({ connectionId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    const row = await db.query<{
      id: string;
      workspace_id: string;
      user_id: string;
      provider: OAuthProvider;
      account_email: string;
      access_token_enc: string | null;
      refresh_token_enc: string | null;
      expires_at: string | null;
      scopes: string[];
      status: string;
      metadata: Record<string, unknown>;
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc, expires_at, scopes, status, metadata, created_at, updated_at FROM oauth_connections WHERE id = $1",
      [connectionId],
    );
    const connection = row.rows[0];
    if (!connection) throw errors.notFound("Connection not found");
    const { membership } = await requireWorkspaceMember(db, connection.workspace_id, auth.userId);
    if (connection.user_id !== auth.userId && !["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden();
    }
    await revokeOAuthConnection(config, {
      ...connection,
      access_token_enc: connection.access_token_enc ?? "",
      metadata: connection.metadata ?? {},
    });
    await db.query("DELETE FROM oauth_connections WHERE id = $1", [connectionId]);
    if (connection.provider === "google" && connection.account_email) {
      await db.query(
        "DELETE FROM mail_accounts WHERE workspace_id = $1 AND user_id = $2 AND provider = 'gmail' AND lower(email) = lower($3)",
        [connection.workspace_id, connection.user_id, connection.account_email],
      );
    }
    await disconnectAiConnectorsForOAuthProvider(db, connection.workspace_id, connection.provider);
    await recordAudit(db, {
      workspaceId: connection.workspace_id,
      actorId: auth.userId,
      action: "oauth.disconnected",
      resourceType: "oauth_connection",
      resourceId: connectionId,
      metadata: { provider: connection.provider },
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/calendar/google/sync", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    await requireWorkspaceMember(db, wid, auth.userId);
    const token = await googleAccessTokenForUser(db, config, wid, auth.userId);
    if (!token) throw errors.validation("Connect your Google account first.");
    const input = z.object({ from: z.string().optional(), to: z.string().optional() }).parse(request.body ?? {});
    const from = input.from ? new Date(input.from) : new Date(Date.now() - 30 * 86_400_000);
    const to = input.to ? new Date(input.to) : new Date(Date.now() + 90 * 86_400_000);
    const calendarBase = config.googleCalendarApiUrl.replace(/\/+$/, "");
    await ensureDefaultCalendars(db, wid, auth.userId);
    type GoogleCalendarEntry = { externalId: string; name: string; color: string; primary: boolean };
    let googleCalendars: GoogleCalendarEntry[] = [];
    try {
      const listResponse = await fetch(`${calendarBase}/users/me/calendarList`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (listResponse.ok) {
        const listData = (await listResponse.json()) as {
          items?: Array<{
            id?: string;
            summary?: string;
            summaryOverride?: string;
            backgroundColor?: string;
            primary?: boolean;
          }>;
        };
        for (const item of listData.items ?? []) {
          if (!item.id) continue;
          const primary = item.primary === true;
          googleCalendars.push({
            externalId: primary ? "primary" : item.id,
            name: item.summaryOverride ?? item.summary ?? (primary ? "Google Calendar" : item.id),
            color: item.backgroundColor ?? (primary ? "#0F9D58" : "#4285F4"),
            primary,
          });
        }
      }
    } catch {
      // Fall back to the primary calendar when the calendar list is unavailable.
    }
    if (googleCalendars.length === 0) {
      googleCalendars = [{ externalId: "primary", name: "Google Calendar", color: "#0F9D58", primary: true }];
    }
    let synced = 0;
    let truncated = false;
    let anyCalendarFailed = false;
    const seenLocalIds = new Set<string>();
    for (const calendar of googleCalendars) {
      const calendarRowId = googleCalendarId(wid, calendar.externalId);
      await db.query(
        `INSERT INTO calendar_calendars (id, workspace_id, provider, external_id, name, color, is_primary, created_by)
         VALUES ($1, $2, 'google', $3, $4, $5, $6, $7)
         ON CONFLICT (workspace_id, provider, external_id) DO UPDATE SET
           name = EXCLUDED.name, color = EXCLUDED.color, is_primary = EXCLUDED.is_primary, updated_at = now()`,
        [calendarRowId, wid, calendar.externalId, calendar.name, calendar.color, calendar.primary, auth.userId],
      );
      const baseUrl = `${calendarBase}/calendars/${
        calendar.externalId === "primary" ? "primary" : encodeURIComponent(calendar.externalId)
      }/events`;
      let pageToken: string | undefined;
      let pages = 0;
      while (true) {
        const url = new URL(baseUrl);
        url.searchParams.set("singleEvents", "true");
        url.searchParams.set("orderBy", "startTime");
        url.searchParams.set("timeMin", from.toISOString());
        url.searchParams.set("timeMax", to.toISOString());
        url.searchParams.set("maxResults", "250");
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const response = await fetch(url, {
          headers: { authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) {
          if (calendar.externalId === "primary") {
            throw errors.validation(`Google Calendar returned HTTP ${response.status}`);
          }
          anyCalendarFailed = true;
          break;
        }
        const data = (await response.json()) as {
          nextPageToken?: string;
          items?: Array<{
            id?: string;
            summary?: string;
            description?: string;
            location?: string;
            start?: { dateTime?: string; date?: string; timeZone?: string };
            end?: { dateTime?: string; date?: string };
          }>;
        };
        for (const item of data.items ?? []) {
          const start = item.start?.dateTime ?? item.start?.date;
          const end = item.end?.dateTime ?? item.end?.date ?? start;
          if (!item.id || !start || !end) continue;
          const eventId = `gcal_${sha256(`${wid}:${calendar.externalId}:${item.id}`).slice(0, 24)}`;
          const allDay = Boolean(item.start?.date && !item.start?.dateTime);
          await db.query(
            `INSERT INTO calendar_events
              (id, workspace_id, title, description, start_at, end_at, all_day, timezone, location, provider, calendar_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'google', $10, $11)
             ON CONFLICT (id) DO UPDATE SET
               title = EXCLUDED.title, description = EXCLUDED.description, start_at = EXCLUDED.start_at,
               end_at = EXCLUDED.end_at, all_day = EXCLUDED.all_day, timezone = EXCLUDED.timezone,
               location = EXCLUDED.location, provider = 'google', calendar_id = EXCLUDED.calendar_id, updated_at = now()`,
            [
              eventId,
              wid,
              item.summary ?? "Google Calendar event",
              item.description ?? "",
              new Date(start).toISOString(),
              new Date(end).toISOString(),
              allDay,
              item.start?.timeZone ?? "UTC",
              item.location ?? null,
              calendarRowId,
              auth.userId,
            ],
          );
          seenLocalIds.add(eventId);
          synced += 1;
        }
        pageToken = typeof data.nextPageToken === "string" && data.nextPageToken ? data.nextPageToken : undefined;
        pages += 1;
        if (!pageToken) break;
        if (pages >= 40) {
          truncated = true;
          break;
        }
      }
      if (truncated) break;
    }
    let removed = 0;
    if (!truncated && !anyCalendarFailed) {
      const existing = await db.query<{ id: string }>(
        `SELECT id FROM calendar_events
         WHERE workspace_id = $1 AND provider = 'google' AND start_at < $3 AND end_at > $2`,
        [wid, from.toISOString(), to.toISOString()],
      );
      const staleIds = existing.rows.map((row) => row.id).filter((id) => !seenLocalIds.has(id));
      if (staleIds.length > 0) {
        const deleted = await db.query<{ id: string }>(
          "DELETE FROM calendar_events WHERE workspace_id = $1 AND provider = 'google' AND id = ANY($2::text[]) RETURNING id",
          [wid, staleIds],
        );
        removed = deleted.rows.length;
      }
    }
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "calendar.google_synced",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { synced, removed, calendars: googleCalendars.length },
    });
    return { ok: true, synced, removed, calendars: googleCalendars.length, provider: "google" };
  });
}
