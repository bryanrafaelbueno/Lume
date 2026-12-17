import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import {
  createSession,
  generateBase32Secret,
  hashPassword,
  loginUser,
  registerUser,
  requireAuth,
  requireUserId,
  SlidingWindowLimiter,
  sessionCookieOptions,
  validatePasswordPolicy,
  verifyPassword,
  verifyTotp,
} from "../lib/auth";
import { AppError, errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, newToken, normalizeEmail, sha256 } from "../lib/ids";

const registerSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(120),
  password: z.string().min(1).max(200),
});

const loginSchema = z.object({
  email: z.string().min(3).max(320),
  password: z.string().min(1).max(200),
  mfaCode: z.string().optional(),
});

export function publicUser(row: {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  locale: string;
  theme: string;
  timezone: string;
  is_org_owner: boolean;
  mfa_enabled: boolean;
}) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    locale: row.locale,
    theme: row.theme,
    timezone: row.timezone,
    isOrgOwner: row.is_org_owner,
    mfaEnabled: row.mfa_enabled,
  };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const loginLimiter = new SlidingWindowLimiter(config.loginRateLimit, 60_000);
  const registerLimiter = new SlidingWindowLimiter(config.registerRateLimit, 60_000);

  app.post("/api/auth/register", async (request, reply) => {
    const limit = registerLimiter.consume(request.ip);
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSeconds));
      throw errors.rateLimited("Muitas tentativas de cadastro; tente novamente em instantes");
    }
    const input = registerSchema.parse(request.body);
    const user = await registerUser(db, input);
    const session = await createSession(db, user.id, {
      ip: request.ip,
      userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : undefined,
      ttlDays: config.sessionTtlDays,
    });
    await recordAudit(db, {
      workspaceId: null,
      actorId: user.id,
      action: "user.registered",
      resourceType: "user",
      resourceId: user.id,
      ip: request.ip,
    });
    reply.setCookie("lume_session", session.token, sessionCookieOptions(config.nodeEnv === "production"));
    reply.code(201);
    return { user: publicUser(user), csrfToken: session.csrfToken };
  });

  app.post("/api/auth/login", async (request, reply) => {
    const input = loginSchema.parse(request.body);
    const key = `${request.ip}:${normalizeEmail(input.email)}`;
    const limit = loginLimiter.consume(key);
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSeconds));
      throw errors.rateLimited("Muitas tentativas de login; aguarde antes de tentar novamente");
    }
    const user = await loginUser(db, input.email, input.password);
    if (!user) throw errors.unauthorized("Credenciais inválidas");
    if (user.mfa_enabled) {
      if (!input.mfaCode) throw new AppError(401, "mfa_required", "Código MFA obrigatório");
      if (!user.mfa_secret || !verifyTotp(user.mfa_secret, input.mfaCode)) {
        throw errors.unauthorized("Código MFA inválido");
      }
    }
    const session = await createSession(db, user.id, {
      ip: request.ip,
      userAgent: typeof request.headers["user-agent"] === "string" ? request.headers["user-agent"] : undefined,
      ttlDays: config.sessionTtlDays,
    });
    await recordAudit(db, {
      workspaceId: null,
      actorId: user.id,
      action: "user.logged_in",
      resourceType: "user",
      resourceId: user.id,
      ip: request.ip,
    });
    reply.setCookie("lume_session", session.token, sessionCookieOptions(config.nodeEnv === "production"));
    return { user: publicUser(user), csrfToken: session.csrfToken };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const auth = request.auth;
    if (auth?.kind === "session") {
      await db.query("UPDATE sessions SET revoked_at = now() WHERE id = $1", [auth.sessionId]);
    }
    reply.clearCookie("lume_session", { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/me", async (request) => {
    const auth = requireAuth(request);
    const userRow = await db.query<{
      id: string;
      email: string;
      name: string;
      avatar_color: string;
      locale: string;
      theme: string;
      timezone: string;
      is_org_owner: boolean;
      mfa_enabled: boolean;
    }>("SELECT * FROM users WHERE id = $1 AND deleted_at IS NULL", [auth.userId]);
    const user = userRow.rows[0];
    if (!user) throw errors.unauthorized();
    return {
      user: publicUser(user),
      ...(auth.kind === "session" ? { csrfToken: auth.csrfToken } : {}),
      authKind: auth.kind,
      ...(auth.kind === "token" ? { capabilities: auth.capabilities, workspaceId: auth.workspaceId } : {}),
    };
  });

  app.patch("/api/users/me", async (request) => {
    const userId = requireUserId(request);
    const input = z
      .object({
        name: z.string().min(1).max(120).optional(),
        locale: z.enum(["pt-BR", "en-US", "es-ES"]).optional(),
        theme: z.enum(["light", "dark", "system"]).optional(),
        timezone: z.string().max(64).optional(),
        avatarColor: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
      })
      .parse(request.body);
    const current = await db.query<{
      id: string;
      email: string;
      name: string;
      avatar_color: string;
      locale: string;
      theme: string;
      timezone: string;
      is_org_owner: boolean;
      mfa_enabled: boolean;
    }>("SELECT * FROM users WHERE id = $1", [userId]);
    const user = current.rows[0];
    if (!user) throw errors.unauthorized();
    if (input.timezone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: input.timezone });
      } catch {
        throw errors.validation("Fuso horário inválido");
      }
    }
    const updated = await db.query<typeof user>(
      `UPDATE users SET name = COALESCE($2, name), locale = COALESCE($3, locale), theme = COALESCE($4, theme),
        timezone = COALESCE($5, timezone), avatar_color = COALESCE($6, avatar_color), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        userId,
        input.name ?? null,
        input.locale ?? null,
        input.theme ?? null,
        input.timezone ?? null,
        input.avatarColor ?? null,
      ],
    );
    return { user: publicUser(updated.rows[0]!) };
  });

  app.post("/api/users/me/password", async (request) => {
    const userId = requireUserId(request);
    const input = z.object({ currentPassword: z.string(), newPassword: z.string() }).parse(request.body);
    const current = await db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [
      userId,
    ]);
    if (!current.rows[0] || !verifyPassword(input.currentPassword, current.rows[0].password_hash)) {
      throw errors.forbidden("Senha atual incorreta");
    }
    const policyError = validatePasswordPolicy(input.newPassword);
    if (policyError) throw errors.validation(policyError);
    await db.transaction(async (tx) => {
      await tx.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [
        userId,
        hashPassword(input.newPassword),
      ]);
      if (request.auth?.kind === "session") {
        await tx.query(
          "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL",
          [userId, request.auth.sessionId],
        );
      }
    });
    return { ok: true };
  });

  app.get("/api/auth/sessions", async (request) => {
    const auth = requireAuth(request);
    const rows = await db.query<{
      id: string;
      created_at: string;
      ip: string | null;
      user_agent: string | null;
      expires_at: string;
    }>(
      "SELECT id, created_at, ip, user_agent, expires_at FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC",
      [auth.userId],
    );
    return {
      sessions: rows.rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        ip: row.ip,
        userAgent: row.user_agent,
        expiresAt: row.expires_at,
        current: auth.kind === "session" && auth.sessionId === row.id,
      })),
    };
  });

  app.delete("/api/auth/sessions/:sessionId", async (request) => {
    const userId = requireUserId(request);
    const { sessionId } = z.object({ sessionId: z.string() }).parse(request.params);
    const result = await db.query(
      "UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
      [sessionId, userId],
    );
    if (result.rowCount === 0) throw errors.notFound("Sessão não encontrada");
    return { ok: true };
  });

  app.post("/api/auth/password/forgot", async (request) => {
    const input = z.object({ email: z.string().email() }).parse(request.body);
    const email = normalizeEmail(input.email);
    const user = await db.query<{ id: string }>("SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL", [
      email,
    ]);
    let resetToken: string | undefined;
    if (user.rows[0]) {
      const token = newToken("lume_reset", 24);
      resetToken = config.mailProvider === "sandbox" ? token : undefined;
      await db.query(
        "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '30 minutes')",
        [newId("prt"), user.rows[0].id, sha256(token)],
      );
    }
    // Always same response to prevent enumeration; sandbox exposes token for local flows.
    return {
      ok: true,
      message: "Se o e-mail existir, enviaremos instruções de redefinição.",
      ...(resetToken ? { sandboxResetToken: resetToken } : {}),
    };
  });

  app.post("/api/auth/password/reset", async (request) => {
    const input = z.object({ token: z.string().min(10), newPassword: z.string() }).parse(request.body);
    const policyError = validatePasswordPolicy(input.newPassword);
    if (policyError) throw errors.validation(policyError);
    const row = await db.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM password_reset_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()",
      [sha256(input.token)],
    );
    const tokenRow = row.rows[0];
    if (!tokenRow) throw errors.validation("Token de redefinição inválido ou expirado");
    await db.transaction(async (tx) => {
      await tx.query("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [
        tokenRow.user_id,
        hashPassword(input.newPassword),
      ]);
      await tx.query("UPDATE password_reset_tokens SET used_at = now() WHERE id = $1", [tokenRow.id]);
      await tx.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [
        tokenRow.user_id,
      ]);
    });
    return { ok: true };
  });

  app.post("/api/auth/mfa/setup", async (request) => {
    const userId = requireUserId(request);
    const user = await db.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [userId]);
    if (!user.rows[0]) throw errors.unauthorized();
    const secret = generateBase32Secret();
    await db.query("UPDATE users SET mfa_secret = $2 WHERE id = $1", [userId, secret]);
    return {
      secret,
      otpauthUrl: `otpauth://totp/Lume:${encodeURIComponent(user.rows[0].email)}?secret=${secret}&issuer=Lume`,
    };
  });

  app.post("/api/auth/mfa/verify", async (request) => {
    const userId = requireUserId(request);
    const input = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(request.body);
    const user = await db.query<{ mfa_secret: string | null }>("SELECT mfa_secret FROM users WHERE id = $1", [userId]);
    const secret = user.rows[0]?.mfa_secret;
    if (!secret || !verifyTotp(secret, input.code)) throw errors.validation("Código MFA inválido");
    await db.query("UPDATE users SET mfa_enabled = true WHERE id = $1", [userId]);
    return { ok: true, mfaEnabled: true };
  });

  app.post("/api/auth/mfa/disable", async (request) => {
    const userId = requireUserId(request);
    const input = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(request.body);
    const user = await db.query<{ mfa_secret: string | null; mfa_enabled: boolean }>(
      "SELECT mfa_secret, mfa_enabled FROM users WHERE id = $1",
      [userId],
    );
    const row = user.rows[0];
    if (!row?.mfa_enabled || !row.mfa_secret || !verifyTotp(row.mfa_secret, input.code)) {
      throw errors.validation("Código MFA inválido");
    }
    await db.query("UPDATE users SET mfa_enabled = false, mfa_secret = NULL WHERE id = $1", [userId]);
    return { ok: true, mfaEnabled: false };
  });
}
