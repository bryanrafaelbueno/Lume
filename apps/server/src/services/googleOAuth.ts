import { createHmac, timingSafeEqual } from "node:crypto";
import type { AppConfig } from "../config";
import type { DbClient } from "../db/client";
import { errors } from "../lib/errors";
import { decryptSecret, encryptSecret } from "../lib/secrets";

export const GOOGLE_OAUTH_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/drive.readonly",
];

export interface GoogleConnectionRow {
  id: string;
  workspace_id: string;
  user_id: string;
  provider: string;
  account_email: string;
  access_token_enc: string;
  refresh_token_enc: string | null;
  expires_at: Date | string | null;
  scopes: string[];
  status: string;
  created_at: string;
  updated_at: string;
}

export function googleOAuthConfigured(config: AppConfig): boolean {
  return Boolean(config.googleClientId && config.googleClientSecret);
}

export function googleRedirectUri(config: AppConfig): string {
  return `${config.webOrigin.replace(/\/+$/, "")}/api/oauth/google/callback`;
}

export function buildGoogleAuthUrl(config: AppConfig, state: string, redirectUri: string): string {
  if (!config.googleClientId) throw errors.validation("Google OAuth is not configured");
  const url = new URL(config.googleOAuthAuthUrl);
  url.searchParams.set("client_id", config.googleClientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_OAUTH_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return url.toString();
}

export function signOAuthState(config: AppConfig, payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", config.signingSecret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifyOAuthState(config: AppConfig, state: string): Record<string, unknown> | null {
  const [body, signature] = state.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", config.signingSecret).update(body).digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (typeof parsed.exp === "number" && parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function exchangeGoogleCode(
  config: AppConfig,
  code: string,
  redirectUri: string,
): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: string | null; scope: string }> {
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
  const text = await response.text();
  if (!response.ok) {
    throw errors.validation(`Google token exchange failed (${response.status}): ${text.slice(0, 300)}`);
  }
  const data = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) throw errors.validation("Google did not return an access token");
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresAt: data.expires_in ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null,
    scope: data.scope ?? GOOGLE_OAUTH_SCOPES.join(" "),
  };
}

export async function fetchGoogleAccountEmail(config: AppConfig, accessToken: string): Promise<string> {
  const response = await fetch(config.googleOAuthUserinfoUrl, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw errors.validation(`Google userinfo failed (${response.status})`);
  const data = (await response.json()) as { email?: string };
  return data.email ?? "";
}

export async function refreshGoogleAccessToken(
  db: DbClient,
  config: AppConfig,
  connection: GoogleConnectionRow,
): Promise<string> {
  const refreshToken = connection.refresh_token_enc
    ? decryptSecret(config.signingSecret, connection.refresh_token_enc)
    : null;
  if (!refreshToken) throw errors.validation("Google connection has no refresh token; reconnect your account.");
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
  const text = await response.text();
  if (!response.ok) {
    throw errors.validation(`Google token refresh failed (${response.status}): ${text.slice(0, 300)}`);
  }
  const data = JSON.parse(text) as { access_token?: string; expires_in?: number; refresh_token?: string };
  if (!data.access_token) throw errors.validation("Google token refresh returned no access token");
  const expiresAt = data.expires_in ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null;
  const accessEnc = encryptSecret(config.signingSecret, data.access_token);
  const refreshEnc = data.refresh_token
    ? encryptSecret(config.signingSecret, data.refresh_token)
    : connection.refresh_token_enc;
  await db.query(
    "UPDATE oauth_connections SET access_token_enc = $2, refresh_token_enc = $3, expires_at = $4, updated_at = now() WHERE id = $1",
    [connection.id, accessEnc, refreshEnc, expiresAt],
  );
  return data.access_token;
}

export async function googleAccessTokenForUser(
  db: DbClient,
  config: AppConfig,
  workspaceId: string,
  userId: string,
): Promise<string | null> {
  const result = await db.query<GoogleConnectionRow>(
    "SELECT * FROM oauth_connections WHERE workspace_id = $1 AND user_id = $2 AND provider = 'google' AND status = 'connected' LIMIT 1",
    [workspaceId, userId],
  );
  const connection = result.rows[0];
  if (!connection) return null;
  const expiresAt = connection.expires_at ? new Date(connection.expires_at).getTime() : 0;
  if (connection.access_token_enc && expiresAt > Date.now() + 60_000) {
    return decryptSecret(config.signingSecret, connection.access_token_enc);
  }
  return refreshGoogleAccessToken(db, config, connection);
}

export async function revokeGoogleTokens(
  config: AppConfig,
  tokens: { accessTokenEnc?: string | null; refreshTokenEnc?: string | null },
): Promise<void> {
  let token: string | null = null;
  for (const encrypted of [tokens.refreshTokenEnc, tokens.accessTokenEnc]) {
    if (!encrypted) continue;
    try {
      token = decryptSecret(config.signingSecret, encrypted);
      if (token) break;
    } catch {
      token = null;
    }
  }
  if (!token) return;
  try {
    await fetch(config.googleOAuthRevokeUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // Token revocation is best effort; local tokens are removed regardless.
  }
}
