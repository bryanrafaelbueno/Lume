import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Capability } from "@lume/core";
import type { FastifyRequest } from "fastify";
import type { DbClient } from "../db/client";
import { AppError, errors } from "./errors";
import { newId, newToken, normalizeEmail, nowIso, sha256 } from "./ids";

export interface SessionAuth {
  kind: "session";
  userId: string;
  sessionId: string;
  csrfToken: string;
}

export interface TokenAuth {
  kind: "token";
  userId: string;
  tokenId: string;
  tokenKind: "pat" | "internal" | "service" | "mcp" | "oauth";
  workspaceId: string | null;
  capabilities: Capability[];
  clientId?: string;
}

export type AuthContext = SessionAuth | TokenAuth | null;

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthContext;
  }
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  avatar_color: string;
  avatar_icon: string | null;
  locale: string;
  theme: string;
  timezone: string;
  is_org_owner: boolean;
  mfa_enabled: boolean;
  mfa_secret: string | null;
}

const COMMON_PASSWORDS = new Set([
  "password123",
  "1234567890",
  "qwerty12345",
  "password12345",
  "admin12345",
  "lume12345",
]);

export function validatePasswordPolicy(password: string): string | null {
  if (password.length < 10) return "Password must be at least 10 characters long";
  if (password.length > 200) return "Password exceeds the 200 character limit";
  if (!/\p{L}/u.test(password) || !/[0-9]/.test(password)) return "Password must combine letters and numbers";
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return "Password is too common; choose another one";
  return null;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = parts[1]!;
  const expected = Buffer.from(parts[2]!, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function createSession(
  db: DbClient,
  userId: string,
  options: { ip?: string; userAgent?: string; ttlDays?: number } = {},
): Promise<{ token: string; csrfToken: string; sessionId: string; expiresAt: string }> {
  const token = newToken("lume_sess", 32);
  const csrfToken = newToken("csrf", 24);
  const sessionId = newId("ses");
  const ttlDays = options.ttlDays ?? 30;
  const expiresAt = new Date(Date.now() + ttlDays * 86_400_000).toISOString();
  await db.query(
    `INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at, ip, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sessionId, userId, sha256(token), csrfToken, expiresAt, options.ip ?? null, options.userAgent ?? null],
  );
  return { token, csrfToken, sessionId, expiresAt };
}

export async function resolveAuth(db: DbClient, request: FastifyRequest): Promise<AuthContext> {
  const authorization = request.headers.authorization;
  if (authorization?.startsWith("Bearer ")) {
    const token = authorization.slice("Bearer ".length).trim();
    if (!token) return null;
    const tokenHash = sha256(token);
    const tokenRow = await db.query<TokenRow>(
      `SELECT * FROM api_tokens WHERE token_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
      [tokenHash],
    );
    const row = tokenRow.rows[0];
    if (row) {
      await db.query("UPDATE api_tokens SET last_used_at = now() WHERE id = $1", [row.id]).catch(() => undefined);
      return {
        kind: "token",
        userId: row.user_id,
        tokenId: row.id,
        tokenKind: row.kind,
        workspaceId: row.workspace_id,
        capabilities: row.capabilities,
      };
    }
    const oauth = await db.query<OauthTokenRow>(
      `SELECT * FROM oauth_tokens WHERE access_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
      [tokenHash],
    );
    const oauthRow = oauth.rows[0];
    if (oauthRow) {
      return {
        kind: "token",
        userId: oauthRow.user_id,
        tokenId: oauthRow.id,
        tokenKind: "oauth",
        workspaceId: oauthRow.workspace_id,
        capabilities: oauthRow.scopes as Capability[],
        clientId: oauthRow.client_id,
      };
    }
    return null;
  }
  const rawCookie = request.cookies?.lume_session;
  if (!rawCookie) return null;
  const sessionRow = await db.query<{ id: string; user_id: string; csrf_token: string }>(
    `SELECT s.id, s.user_id, s.csrf_token
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.deleted_at IS NULL`,
    [sha256(rawCookie)],
  );
  const session = sessionRow.rows[0];
  if (!session) return null;
  return {
    kind: "session",
    userId: session.user_id,
    sessionId: session.id,
    csrfToken: session.csrf_token,
  };
}

interface TokenRow {
  id: string;
  user_id: string;
  workspace_id: string | null;
  kind: "pat" | "internal" | "service" | "mcp";
  capabilities: Capability[];
}

interface OauthTokenRow {
  id: string;
  client_id: string;
  user_id: string;
  workspace_id: string | null;
  scopes: string[];
}

export function requireAuth(request: FastifyRequest): NonNullable<AuthContext> {
  if (!request.auth) throw errors.unauthorized();
  return request.auth;
}

export function requireUserId(request: FastifyRequest): string {
  return requireAuth(request)!.userId;
}

export function assertCsrf(request: FastifyRequest): void {
  const auth = request.auth;
  if (auth?.kind !== "session") return;
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const header = request.headers["x-csrf-token"];
  const candidate = Array.isArray(header) ? header[0] : header;
  if (!candidate || candidate !== auth.csrfToken) {
    throw new AppError(403, "csrf_invalid", "Missing or invalid CSRF token");
  }
}

export async function createApiToken(
  db: DbClient,
  input: {
    userId: string;
    workspaceId: string | null;
    name: string;
    kind: TokenAuth["tokenKind"] & ("pat" | "internal" | "service" | "mcp");
    capabilities: Capability[];
    expiresAt?: string | null;
  },
): Promise<{ id: string; token: string; prefix: string }> {
  const id = newId("tok");
  const token = newToken(`lume_${input.kind}`, 32);
  const prefix = token.slice(0, 16);
  await db.query(
    `INSERT INTO api_tokens (id, user_id, workspace_id, name, kind, token_prefix, token_hash, capabilities, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
    [
      id,
      input.userId,
      input.workspaceId,
      input.name,
      input.kind,
      prefix,
      sha256(token),
      JSON.stringify(input.capabilities),
      input.expiresAt ?? null,
    ],
  );
  return { id, token, prefix };
}

export async function registerUser(
  db: DbClient,
  input: { email: string; name: string; password: string },
): Promise<UserRow> {
  const email = normalizeEmail(input.email);
  const passwordError = validatePasswordPolicy(input.password);
  if (passwordError) throw errors.validation(passwordError);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw errors.validation("Invalid email");
  if (!input.name || input.name.trim().length === 0) throw errors.validation("Name is required");
  const exists = await db.query("SELECT 1 FROM users WHERE email = $1", [email]);
  if (exists.rows[0]) throw errors.conflict("Email already registered");
  const id = newId("usr");
  const colors = ["#2352D8", "#0E8A7D", "#C2600B", "#8B3FBF", "#B8346A", "#5B7A00", "#1E88C7", "#8A5A2B"];
  const color = colors[Math.floor(Math.random() * colors.length)]!;
  const result = await db.query<UserRow>(
    `INSERT INTO users (id, email, name, password_hash, avatar_color, locale) VALUES ($1, $2, $3, $4, $5, 'en-US') RETURNING *`,
    [id, email, input.name.trim().slice(0, 120), hashPassword(input.password), color],
  );
  return result.rows[0]!;
}

export async function loginUser(db: DbClient, emailRaw: string, password: string): Promise<UserRow | null> {
  const email = normalizeEmail(emailRaw);
  const result = await db.query<UserRow>("SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL", [email]);
  const user = result.rows[0];
  if (!user) {
    // Equalize timing to mitigate account enumeration (VFY-TC-098).
    scryptSync(password.slice(0, 128), "invalid-salt", 64);
    return null;
  }
  if (!verifyPassword(password, user.password_hash)) return null;
  return user;
}

// ---------------------------------------------------------------------------
// TOTP (RFC 6238) for MFA - FUN-007 / VFY-TC-024, VFY-TC-097
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateBase32Secret(length = 32): string {
  const bytes = randomBytes(length);
  let output = "";
  for (const byte of bytes) output += BASE32_ALPHABET[byte % 32]!;
  return output;
}

function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/=+$/g, "").replace(/\s+/g, "");
  let bits = "";
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 secret");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

export function generateTotp(secret: string, timestampMs = Date.now(), stepSeconds = 30, digits = 6): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(code % 10 ** digits).padStart(digits, "0");
}

export function verifyTotp(secret: string, code: string, timestampMs = Date.now(), window = 1): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  for (let offset = -window; offset <= window; offset += 1) {
    const expected = generateTotp(secret, timestampMs + offset * 30_000);
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(code))) return true;
  }
  return false;
}

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  consume(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const windowStart = now - this.windowMs;
    const existing = (this.buckets.get(key) ?? []).filter((timestamp) => timestamp > windowStart);
    if (existing.length >= this.limit) {
      this.buckets.set(key, existing);
      const retry = Math.ceil((existing[0]! + this.windowMs - now) / 1000);
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(1, retry) };
    }
    existing.push(now);
    this.buckets.set(key, existing);
    return { allowed: true, remaining: this.limit - existing.length, retryAfterSeconds: 0 };
  }
}

export function sessionCookieOptions(production: boolean) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: production,
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  };
}

export { nowIso };
