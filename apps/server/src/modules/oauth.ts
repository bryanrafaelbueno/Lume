import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, sha256 } from "../lib/ids";
import { encryptSecret } from "../lib/secrets";
import {
  buildGoogleAuthUrl,
  exchangeGoogleCode,
  fetchGoogleAccountEmail,
  googleAccessTokenForUser,
  googleOAuthConfigured,
  googleRedirectUri,
  revokeGoogleTokens,
  signOAuthState,
  verifyOAuthState,
} from "../services/googleOAuth";

export function registerOAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  app.get("/api/oauth/google/start", async (request, reply) => {
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    const query = z
      .object({
        workspaceId: z.string().min(1),
        returnTo: z.string().max(500).default("/app/mail"),
      })
      .parse(request.query);
    await requireWorkspaceMember(db, query.workspaceId, auth.userId);
    if (!googleOAuthConfigured(config)) {
      throw errors.validation(
        "Google OAuth is not configured. Set LUME_GOOGLE_CLIENT_ID and LUME_GOOGLE_CLIENT_SECRET.",
      );
    }
    const returnTo = query.returnTo.startsWith("/") && !query.returnTo.startsWith("//") ? query.returnTo : "/app/mail";
    const state = signOAuthState(config, {
      userId: auth.userId,
      workspaceId: query.workspaceId,
      returnTo,
      exp: Date.now() + 10 * 60_000,
    });
    const redirectUri = googleRedirectUri(config);
    reply.redirect(buildGoogleAuthUrl(config, state, redirectUri));
  });

  app.get("/api/oauth/google/callback", async (request, reply) => {
    const query = z
      .object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
      })
      .parse(request.query);
    if (!query.state) throw errors.validation("Missing OAuth state");
    const state = verifyOAuthState(config, query.state);
    if (!state || typeof state.userId !== "string" || typeof state.workspaceId !== "string") {
      throw errors.validation("Invalid or expired OAuth state");
    }
    const returnTo =
      typeof state.returnTo === "string" && state.returnTo.startsWith("/") && !state.returnTo.startsWith("//")
        ? state.returnTo
        : "/app/mail";
    const base = `${config.webOrigin.replace(/\/+$/, "")}${returnTo}`;
    if (query.error || !query.code) {
      const separator = base.includes("?") ? "&" : "?";
      reply.redirect(`${base}${separator}oauth=error&provider=google`);
      return;
    }
    if (!googleOAuthConfigured(config)) throw errors.validation("Google OAuth is not configured");
    const redirectUri = googleRedirectUri(config);
    const tokens = await exchangeGoogleCode(config, query.code, redirectUri);
    const email = await fetchGoogleAccountEmail(config, tokens.accessToken).catch(() => "");
    const accessEnc = encryptSecret(config.signingSecret, tokens.accessToken);
    const refreshEnc = tokens.refreshToken ? encryptSecret(config.signingSecret, tokens.refreshToken) : null;
    const scopes = tokens.scope.split(/\s+/).filter(Boolean);
    const connectionId = newId("oau");
    await db.query(
      `INSERT INTO oauth_connections
        (id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc, expires_at, scopes, status)
       VALUES ($1, $2, $3, 'google', $4, $5, $6, $7, $8::jsonb, 'connected')
       ON CONFLICT (workspace_id, user_id, provider) DO UPDATE SET
         account_email = EXCLUDED.account_email,
         access_token_enc = EXCLUDED.access_token_enc,
         refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, oauth_connections.refresh_token_enc),
         expires_at = EXCLUDED.expires_at,
         scopes = EXCLUDED.scopes,
         status = 'connected',
         updated_at = now()`,
      [
        connectionId,
        state.workspaceId,
        state.userId,
        email,
        accessEnc,
        refreshEnc,
        tokens.expiresAt,
        JSON.stringify(scopes),
      ],
    );
    if (email) {
      await db.query(
        `INSERT INTO mail_accounts (id, workspace_id, user_id, provider, email, display_name, status, settings)
         VALUES ($1, $2, $3, 'gmail', $4, $5, 'connected', '{"oauth":true}'::jsonb)
         ON CONFLICT (workspace_id, user_id, provider, email) DO UPDATE SET
           status = 'connected', updated_at = now()`,
        [newId("mal"), state.workspaceId, state.userId, email.toLowerCase(), email.split("@")[0] ?? email],
      );
    }
    await recordAudit(db, {
      workspaceId: state.workspaceId,
      actorId: state.userId,
      action: "oauth.connected",
      resourceType: "oauth_connection",
      resourceId: connectionId,
      metadata: { provider: "google", email: email || null, scopes },
    });
    const separator = base.includes("?") ? "&" : "?";
    reply.redirect(`${base}${separator}oauth=connected&provider=google`);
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
      created_at: string;
      updated_at: string;
    }>(
      "SELECT id, provider, account_email, scopes, status, created_at, updated_at FROM oauth_connections WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC",
      [wid, auth.userId],
    );
    return {
      googleConfigured: googleOAuthConfigured(config),
      connections: rows.rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        email: row.account_email,
        scopes: row.scopes,
        status: row.status,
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
      provider: string;
      account_email: string;
      access_token_enc: string | null;
      refresh_token_enc: string | null;
    }>(
      "SELECT id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc FROM oauth_connections WHERE id = $1",
      [connectionId],
    );
    const connection = row.rows[0];
    if (!connection) throw errors.notFound("Connection not found");
    const { membership } = await requireWorkspaceMember(db, connection.workspace_id, auth.userId);
    if (connection.user_id !== auth.userId && !["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden();
    }
    await revokeGoogleTokens(config, {
      accessTokenEnc: connection.access_token_enc,
      refreshTokenEnc: connection.refresh_token_enc,
    });
    await db.query("DELETE FROM oauth_connections WHERE id = $1", [connectionId]);
    if (connection.provider === "google" && connection.account_email) {
      await db.query(
        "DELETE FROM mail_accounts WHERE workspace_id = $1 AND user_id = $2 AND provider = 'gmail' AND lower(email) = lower($3)",
        [connection.workspace_id, connection.user_id, connection.account_email],
      );
    }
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
    const baseUrl = `${config.googleCalendarApiUrl.replace(/\/+$/, "")}/calendars/primary/events`;
    let pageToken: string | undefined;
    let pages = 0;
    let truncated = false;
    let synced = 0;
    const seenLocalIds = new Set<string>();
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
        throw errors.validation(`Google Calendar returned HTTP ${response.status}`);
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
        const eventId = `gcal_${sha256(`${wid}:${item.id}`).slice(0, 24)}`;
        const allDay = Boolean(item.start?.date && !item.start?.dateTime);
        await db.query(
          `INSERT INTO calendar_events
            (id, workspace_id, title, description, start_at, end_at, all_day, timezone, location, provider, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'google', $10)
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title, description = EXCLUDED.description, start_at = EXCLUDED.start_at,
             end_at = EXCLUDED.end_at, all_day = EXCLUDED.all_day, timezone = EXCLUDED.timezone,
             location = EXCLUDED.location, provider = 'google', updated_at = now()`,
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
    let removed = 0;
    if (!truncated) {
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
      metadata: { synced, removed },
    });
    return { ok: true, synced, removed, provider: "google" };
  });
}
