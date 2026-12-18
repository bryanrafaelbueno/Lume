import type { AppConfig } from "../config";
import type { DbClient } from "../db/client";
import { errors } from "../lib/errors";
import { decryptSecret, encryptSecret } from "../lib/secrets";

export const OAUTH_PROVIDERS = ["google", "github", "figma", "zendesk"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export interface OAuthConnectionRow {
  id: string;
  workspace_id: string;
  user_id: string;
  provider: OAuthProvider;
  account_email: string;
  access_token_enc: string;
  refresh_token_enc: string | null;
  expires_at: Date | string | null;
  scopes: string[];
  status: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface TokenResult {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scopes: string[];
}

interface AccountProfile {
  accountEmail: string;
  metadata: Record<string, unknown>;
}

const GITHUB_SCOPES = ["read:user", "user:email", "repo"];
const FIGMA_SCOPES = ["current_user:read", "file_content:read", "file_metadata:read"];
const ZENDESK_SCOPES = ["read"];

function trimSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function basicAuth(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64")}`;
}

function expiresAtFromSeconds(seconds: unknown): string | null {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Date(Date.now() + value * 1000).toISOString();
}

export function parseZendeskSubdomain(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const hostMatch = /^https?:\/\/([a-z0-9-]+)\.zendesk\.com(?:\/.*)?$/.exec(trimmed);
  const subdomain = hostMatch ? hostMatch[1]! : trimmed;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(subdomain)) {
    throw errors.validation("Enter your Zendesk subdomain, for example acme from acme.zendesk.com.");
  }
  return subdomain;
}

export function oauthProviderConfigured(config: AppConfig, provider: OAuthProvider): boolean {
  switch (provider) {
    case "google":
      return Boolean(config.googleClientId && config.googleClientSecret);
    case "github":
      return Boolean(config.githubOAuthClientId && config.githubOAuthClientSecret);
    case "figma":
      return Boolean(config.figmaOAuthClientId && config.figmaOAuthClientSecret);
    case "zendesk":
      return Boolean(config.zendeskOAuthClientId && config.zendeskOAuthClientSecret);
  }
}

export function oauthProviderLabel(provider: OAuthProvider): string {
  switch (provider) {
    case "google":
      return "Google";
    case "github":
      return "GitHub";
    case "figma":
      return "Figma";
    case "zendesk":
      return "Zendesk";
  }
}

export function oauthRedirectUri(config: AppConfig, provider: OAuthProvider): string {
  return `${trimSlash(config.webOrigin)}/api/oauth/${provider}/callback`;
}

export function buildOAuthAuthorizeUrl(
  config: AppConfig,
  provider: OAuthProvider,
  state: string,
  redirectUri: string,
  options: { subdomain?: string } = {},
): string {
  if (!oauthProviderConfigured(config, provider)) {
    throw errors.validation(`${oauthProviderLabel(provider)} OAuth is not configured on this server.`);
  }
  if (provider === "google") {
    const url = new URL(config.googleOAuthAuthUrl);
    url.searchParams.set("client_id", config.googleClientId ?? "");
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set(
      "scope",
      [
        "openid",
        "email",
        "profile",
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/gmail.send",
        "https://www.googleapis.com/auth/calendar.events",
        "https://www.googleapis.com/auth/drive.readonly",
      ].join(" "),
    );
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", state);
    return url.toString();
  }
  if (provider === "github") {
    const url = new URL(config.githubOAuthAuthUrl);
    url.searchParams.set("client_id", config.githubOAuthClientId ?? "");
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", GITHUB_SCOPES.join(" "));
    url.searchParams.set("state", state);
    return url.toString();
  }
  if (provider === "figma") {
    const url = new URL(config.figmaOAuthAuthUrl);
    url.searchParams.set("client_id", config.figmaOAuthClientId ?? "");
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", FIGMA_SCOPES.join(" "));
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    return url.toString();
  }
  const subdomain = parseZendeskSubdomain(options.subdomain ?? "");
  const url = new URL(`https://${subdomain}.zendesk.com/oauth/authorizations/new`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("client_id", config.zendeskOAuthClientId ?? "");
  url.searchParams.set("scope", ZENDESK_SCOPES.join(" "));
  url.searchParams.set("state", state);
  return url.toString();
}

async function exchangeGithub(config: AppConfig, code: string, redirectUri: string): Promise<TokenResult> {
  const response = await fetch(config.githubOAuthTokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      "user-agent": "Lume-Workspace",
    },
    body: new URLSearchParams({
      client_id: config.githubOAuthClientId ?? "",
      client_secret: config.githubOAuthClientSecret ?? "",
      code,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!response.ok || !data.access_token) {
    throw errors.validation("GitHub authorization could not be completed. Please try again.");
  }
  const scopes = data.scope ? data.scope.split(/[\s,]+/).filter(Boolean) : GITHUB_SCOPES;
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: expiresAtFromSeconds(data.expires_in),
    scopes,
  };
}

async function githubProfile(config: AppConfig, accessToken: string): Promise<AccountProfile> {
  const base = trimSlash(config.githubApiUrl);
  const headers = {
    authorization: `Bearer ${accessToken}`,
    accept: "application/vnd.github+json",
    "user-agent": "Lume-Workspace",
  };
  const response = await fetch(`${base}/user`, { headers, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw errors.validation("GitHub account details could not be loaded.");
  const user = (await response.json()) as {
    login?: string;
    email?: string | null;
    name?: string | null;
    avatar_url?: string;
  };
  let email = user.email ?? "";
  if (!email) {
    const emailsResponse = await fetch(`${base}/user/emails`, { headers, signal: AbortSignal.timeout(10_000) });
    if (emailsResponse.ok) {
      const emails = (await emailsResponse.json()) as Array<{
        email?: string;
        primary?: boolean;
        verified?: boolean;
      }>;
      email =
        emails.find((item) => item.primary && item.verified)?.email ??
        emails.find((item) => item.verified)?.email ??
        emails[0]?.email ??
        "";
    }
  }
  const login = user.login ?? "";
  return {
    accountEmail: email || login || "GitHub account",
    metadata: {
      login,
      name: user.name ?? null,
      avatarUrl: user.avatar_url ?? null,
    },
  };
}

async function exchangeFigma(config: AppConfig, code: string, redirectUri: string): Promise<TokenResult> {
  const response = await fetch(config.figmaOAuthTokenUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: basicAuth(config.figmaOAuthClientId ?? "", config.figmaOAuthClientSecret ?? ""),
    },
    body: new URLSearchParams({
      redirect_uri: redirectUri,
      code,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!response.ok || !data.access_token) {
    throw errors.validation("Figma authorization could not be completed. Please try again.");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: expiresAtFromSeconds(data.expires_in),
    scopes: FIGMA_SCOPES,
  };
}

async function figmaProfile(config: AppConfig, accessToken: string): Promise<AccountProfile> {
  const response = await fetch(`${trimSlash(config.figmaApiUrl)}/v1/me`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw errors.validation("Figma account details could not be loaded.");
  const user = (await response.json()) as {
    id?: string;
    email?: string;
    handle?: string;
    img_url?: string;
  };
  return {
    accountEmail: user.email || user.handle || "Figma account",
    metadata: {
      userId: user.id ?? null,
      handle: user.handle ?? null,
      avatarUrl: user.img_url ?? null,
    },
  };
}

async function exchangeZendesk(
  config: AppConfig,
  subdomain: string,
  code: string,
  redirectUri: string,
): Promise<TokenResult> {
  const response = await fetch(`https://${subdomain}.zendesk.com/oauth/tokens`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      client_id: config.zendeskOAuthClientId ?? "",
      client_secret: config.zendeskOAuthClientSecret ?? "",
      redirect_uri: redirectUri,
      scope: ZENDESK_SCOPES.join(" "),
      expires_in: 172_800,
      refresh_token_expires_in: 2_592_000,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!response.ok || !data.access_token) {
    throw errors.validation("Zendesk authorization could not be completed. Please try again.");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: expiresAtFromSeconds(data.expires_in),
    scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : ZENDESK_SCOPES,
  };
}

async function zendeskProfile(subdomain: string, accessToken: string): Promise<AccountProfile> {
  const response = await fetch(`https://${subdomain}.zendesk.com/api/v2/users/me.json`, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw errors.validation("Zendesk account details could not be loaded.");
  const data = (await response.json()) as {
    user?: { id?: number; email?: string; name?: string; role?: string };
  };
  const user = data.user ?? {};
  return {
    accountEmail: user.email || user.name || "Zendesk account",
    metadata: { subdomain, name: user.name ?? null, role: user.role ?? null },
  };
}

export async function exchangeOAuthCode(
  config: AppConfig,
  provider: OAuthProvider,
  code: string,
  redirectUri: string,
  options: { subdomain?: string } = {},
): Promise<TokenResult & AccountProfile> {
  if (provider === "google") {
    const response = await fetch(config.googleOAuthTokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.googleClientId ?? "",
        client_secret: config.googleClientSecret ?? "",
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!response.ok || !data.access_token) {
      throw errors.validation("Google authorization could not be completed. Please try again.");
    }
    const profileResponse = await fetch(config.googleOAuthUserinfoUrl, {
      headers: { authorization: `Bearer ${data.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const profile = profileResponse.ok
      ? ((await profileResponse.json()) as { email?: string; name?: string; picture?: string })
      : {};
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? null,
      expiresAt: expiresAtFromSeconds(data.expires_in),
      scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : [],
      accountEmail: profile.email ?? "Google account",
      metadata: { name: profile.name ?? null, avatarUrl: profile.picture ?? null },
    };
  }
  if (provider === "github") {
    const tokens = await exchangeGithub(config, code, redirectUri);
    const profile = await githubProfile(config, tokens.accessToken);
    return { ...tokens, ...profile };
  }
  if (provider === "figma") {
    const tokens = await exchangeFigma(config, code, redirectUri);
    const profile = await figmaProfile(config, tokens.accessToken);
    return { ...tokens, ...profile };
  }
  const subdomain = parseZendeskSubdomain(options.subdomain ?? "");
  const tokens = await exchangeZendesk(config, subdomain, code, redirectUri);
  const profile = await zendeskProfile(subdomain, tokens.accessToken);
  return { ...tokens, ...profile, metadata: { ...profile.metadata, subdomain } };
}

async function refreshOAuthToken(db: DbClient, config: AppConfig, connection: OAuthConnectionRow): Promise<string> {
  if (!connection.refresh_token_enc) {
    throw errors.validation(
      `Your ${oauthProviderLabel(connection.provider)} connection has expired. Reconnect it in Settings -> Connections.`,
    );
  }
  const refreshToken = decryptSecret(config.signingSecret, connection.refresh_token_enc);
  let accessToken = "";
  let nextRefreshToken: string | null = refreshToken;
  let expiresAt: string | null = null;
  let scopes = connection.scopes;
  try {
    if (connection.provider === "google") {
      const response = await fetch(config.googleOAuthTokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: config.googleClientId ?? "",
          client_secret: config.googleClientSecret ?? "",
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!response.ok || !data.access_token) throw new Error("refresh failed");
      accessToken = data.access_token;
      nextRefreshToken = data.refresh_token ?? refreshToken;
      expiresAt = expiresAtFromSeconds(data.expires_in);
    } else if (connection.provider === "github") {
      const response = await fetch(config.githubOAuthTokenUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
          "user-agent": "Lume-Workspace",
        },
        body: new URLSearchParams({
          client_id: config.githubOAuthClientId ?? "",
          client_secret: config.githubOAuthClientSecret ?? "",
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
      };
      if (!response.ok || !data.access_token) throw new Error("refresh failed");
      accessToken = data.access_token;
      nextRefreshToken = data.refresh_token ?? refreshToken;
      expiresAt = expiresAtFromSeconds(data.expires_in);
      if (data.scope) scopes = data.scope.split(/[\s,]+/).filter(Boolean);
    } else if (connection.provider === "figma") {
      const response = await fetch(config.figmaOAuthRefreshUrl, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          authorization: basicAuth(config.figmaOAuthClientId ?? "", config.figmaOAuthClientSecret ?? ""),
        },
        body: new URLSearchParams({ refresh_token: refreshToken }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!response.ok || !data.access_token) throw new Error("refresh failed");
      accessToken = data.access_token;
      nextRefreshToken = data.refresh_token ?? refreshToken;
      expiresAt = expiresAtFromSeconds(data.expires_in);
    } else {
      const subdomain = parseZendeskSubdomain(String(connection.metadata?.subdomain ?? ""));
      const response = await fetch(`https://${subdomain}.zendesk.com/oauth/tokens`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
          client_id: config.zendeskOAuthClientId ?? "",
          client_secret: config.zendeskOAuthClientSecret ?? "",
          scope: ZENDESK_SCOPES.join(" "),
          expires_in: 172_800,
          refresh_token_expires_in: 2_592_000,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json().catch(() => ({}))) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
      };
      if (!response.ok || !data.access_token) throw new Error("refresh failed");
      accessToken = data.access_token;
      nextRefreshToken = data.refresh_token ?? refreshToken;
      expiresAt = expiresAtFromSeconds(data.expires_in);
      if (data.scope) scopes = data.scope.split(/\s+/).filter(Boolean);
    }
  } catch {
    await db.query("UPDATE oauth_connections SET status = 'error', updated_at = now() WHERE id = $1", [connection.id]);
    throw errors.validation(
      `Your ${oauthProviderLabel(connection.provider)} connection could not be refreshed. Reconnect it in Settings -> Connections.`,
    );
  }
  await db.query(
    `UPDATE oauth_connections
     SET access_token_enc = $2, refresh_token_enc = $3, expires_at = $4, scopes = $5::jsonb, status = 'connected', updated_at = now()
     WHERE id = $1`,
    [
      connection.id,
      encryptSecret(config.signingSecret, accessToken),
      encryptSecret(config.signingSecret, nextRefreshToken),
      expiresAt,
      JSON.stringify(scopes),
    ],
  );
  connection.access_token_enc = encryptSecret(config.signingSecret, accessToken);
  connection.refresh_token_enc = encryptSecret(config.signingSecret, nextRefreshToken);
  connection.expires_at = expiresAt;
  connection.scopes = scopes;
  return accessToken;
}

/**
 * Resolves a connected OAuth account for a workspace. The requesting user's own
 * connection is preferred, then other connected members of the same workspace.
 */
export async function getOAuthAccessToken(
  db: DbClient,
  config: AppConfig,
  provider: OAuthProvider,
  workspaceId: string,
  userId?: string,
  options: { subdomain?: string } = {},
): Promise<{ accessToken: string; connection: OAuthConnectionRow } | null> {
  const rows = await db.query<OAuthConnectionRow>(
    `SELECT * FROM oauth_connections
     WHERE workspace_id = $1 AND provider = $2 AND status = 'connected'
     ORDER BY CASE WHEN user_id = $3 THEN 0 ELSE 1 END, updated_at DESC`,
    [workspaceId, provider, userId ?? ""],
  );
  const wantedSubdomain = options.subdomain ? parseZendeskSubdomain(options.subdomain) : null;
  const connection =
    provider === "zendesk" && wantedSubdomain
      ? rows.rows.find((row) => String(row.metadata?.subdomain ?? "") === wantedSubdomain)
      : rows.rows[0];
  if (!connection) return null;
  if (!connection.access_token_enc) return null;
  const expiresAt = connection.expires_at ? new Date(connection.expires_at).getTime() : 0;
  if (expiresAt && expiresAt <= Date.now() + 60_000) {
    const accessToken = await refreshOAuthToken(db, config, connection);
    return { accessToken, connection };
  }
  return {
    accessToken: decryptSecret(config.signingSecret, connection.access_token_enc),
    connection,
  };
}

export async function workspaceHasOAuthConnection(
  db: DbClient,
  workspaceId: string,
  provider: OAuthProvider,
  subdomain?: string,
): Promise<boolean> {
  const rows = await db.query<{ metadata: Record<string, unknown> }>(
    "SELECT metadata FROM oauth_connections WHERE workspace_id = $1 AND provider = $2 AND status = 'connected'",
    [workspaceId, provider],
  );
  if (provider !== "zendesk" || !subdomain) return rows.rows.length > 0;
  const wanted = parseZendeskSubdomain(subdomain);
  return rows.rows.some((row) => String(row.metadata?.subdomain ?? "") === wanted);
}

export async function revokeOAuthConnection(config: AppConfig, connection: OAuthConnectionRow): Promise<void> {
  let accessToken = "";
  const candidates =
    connection.provider === "google"
      ? [connection.refresh_token_enc, connection.access_token_enc]
      : [connection.access_token_enc];
  for (const encrypted of candidates) {
    if (!encrypted) continue;
    try {
      accessToken = decryptSecret(config.signingSecret, encrypted);
      if (accessToken) break;
    } catch {
      accessToken = "";
    }
  }
  if (!accessToken) return;
  try {
    if (connection.provider === "google") {
      await fetch(config.googleOAuthRevokeUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: accessToken }).toString(),
        signal: AbortSignal.timeout(5_000),
      });
    } else if (connection.provider === "github" && config.githubOAuthClientId && config.githubOAuthClientSecret) {
      await fetch(
        `${trimSlash(config.githubApiUrl)}/applications/${encodeURIComponent(config.githubOAuthClientId)}/token`,
        {
          method: "DELETE",
          headers: {
            authorization: basicAuth(config.githubOAuthClientId, config.githubOAuthClientSecret),
            accept: "application/vnd.github+json",
            "content-type": "application/json",
            "user-agent": "Lume-Workspace",
          },
          body: JSON.stringify({ access_token: accessToken }),
          signal: AbortSignal.timeout(5_000),
        },
      );
    }
  } catch {
    // Provider revocation is best effort; local tokens are removed regardless.
  }
}
