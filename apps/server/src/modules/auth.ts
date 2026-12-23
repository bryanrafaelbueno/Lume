import { isAiAssistantIcon, normalizeAiAssistantIcon, normalizeDateMentionFormat } from "@lume/core";
import type { FastifyInstance } from "fastify";
import QRCode from "qrcode";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap } from "../lib/access";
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
import { domainOfEmail, parseAllowedEmailDomains } from "../lib/emailDomains";
import { AppError, errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, newToken, normalizeEmail, sha256 } from "../lib/ids";
import { normalizeNotificationPreferences } from "../lib/notificationPreferences";
import { sendEmail } from "../services/email";
import { isAllowedIconUrl } from "./icons";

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

function normalizeAvatarIcon(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 1000) throw errors.validation("Profile icon is too long");
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) throw errors.validation("Invalid profile icon");
  }
  if (value.startsWith("custom:")) {
    if (!/^custom:fil_[A-Za-z0-9]+$/.test(value)) throw errors.validation("Invalid custom profile icon");
    return value;
  }
  if (value.startsWith("brand:")) {
    const rest = value.slice("brand:".length);
    const separator = rest.lastIndexOf("|");
    const hasTint = separator > 0 && /^#[0-9a-fA-F]{6}$/.test(rest.slice(separator + 1));
    let url: string;
    try {
      url = decodeURIComponent(hasTint ? rest.slice(0, separator) : rest);
    } catch {
      throw errors.validation("Invalid brand profile icon");
    }
    if (!isAllowedIconUrl(url)) throw errors.validation("Brand profile icon host is not allowed");
    return value;
  }
  if (value.startsWith("emoji:")) {
    const emoji = value.slice("emoji:".length).trim();
    if (!emoji || Array.from(emoji).length > 8) throw errors.validation("Invalid emoji profile icon");
    return `emoji:${emoji}`;
  }
  if (!/^(?:#[0-9a-fA-F]{6}\|)?[a-z0-9-]{1,60}$/.test(value)) throw errors.validation("Invalid profile icon");
  return value;
}

export function publicUser(row: {
  id: string;
  email: string;
  name: string;
  avatar_color: string;
  avatar_icon: string | null;
  locale: string;
  theme: string;
  timezone: string;
  is_org_owner: boolean;
  mfa_enabled: boolean;
  week_starts_on?: number | string | null;
  startup_page?: string | null;
  notification_preferences?: unknown;
  enter_for_new_line?: boolean | null;
  date_format?: string | null;
  auto_timezone?: boolean | null;
  number_format?: string | null;
  profile_discoverable?: boolean | null;
  ai_follow_up?: string | null;
  show_text_direction?: boolean | null;
  ai_assistant_name?: string | null;
  ai_assistant_icon?: string | null;
  ai_assistant_instructions?: string | null;
  ai_assistant_instructions_page_id?: string | null;
  ai_assistant_instructions_page_title?: string | null;
}) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarColor: row.avatar_color,
    avatarIcon: row.avatar_icon ?? null,
    locale: row.locale,
    theme: row.theme,
    timezone: row.timezone,
    isOrgOwner: row.is_org_owner,
    mfaEnabled: row.mfa_enabled,
    weekStartsOn: Number(row.week_starts_on ?? 0) === 1 ? 1 : 0,
    startupPage: row.startup_page === "home" ? "home" : "last",
    notificationPreferences: normalizeNotificationPreferences(row.notification_preferences),
    enterForNewLine: Boolean(row.enter_for_new_line),
    dateFormat: normalizeDateMentionFormat(row.date_format),
    autoTimezone: Boolean(row.auto_timezone),
    numberFormat: row.number_format === "comma" || row.number_format === "dot" ? row.number_format : "default",
    profileDiscoverable: row.profile_discoverable !== false,
    aiFollowUp: row.ai_follow_up === "steer" || row.ai_follow_up === "queue" ? row.ai_follow_up : "automatic",
    showTextDirection: Boolean(row.show_text_direction),
    aiAssistantName: row.ai_assistant_name ?? "",
    aiAssistantIcon: normalizeAiAssistantIcon(row.ai_assistant_icon),
    aiAssistantInstructions: row.ai_assistant_instructions ?? "",
    aiAssistantInstructionsPageId: row.ai_assistant_instructions_page_id ?? null,
    aiAssistantInstructionsPageTitle: row.ai_assistant_instructions_page_title ?? null,
  };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;
  const loginLimiter = new SlidingWindowLimiter(config.loginRateLimit, 60_000);
  const registerLimiter = new SlidingWindowLimiter(config.registerRateLimit, 60_000);
  const passwordResetLimiter = new SlidingWindowLimiter(10, 60_000);

  async function autoJoinWorkspacesForEmailDomain(user: { id: string; email: string }): Promise<void> {
    const domain = domainOfEmail(user.email);
    if (!domain) return;
    const workspaces = await db.query<{ id: string; settings: Record<string, unknown> }>(
      "SELECT id, settings FROM workspaces WHERE deleted_at IS NULL",
    );
    for (const workspace of workspaces.rows) {
      const parsed = parseAllowedEmailDomains(workspace.settings?.allowedEmailDomains);
      if (!parsed.valid || !parsed.domains.includes(domain)) continue;
      const existing = await db.query("SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [
        workspace.id,
        user.id,
      ]);
      if (existing.rows[0]) continue;
      await db.transaction(async (tx) => {
        await tx.query(
          `INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at)
           VALUES ($1, $2, 'member', 'active', now())
           ON CONFLICT (workspace_id, user_id) DO NOTHING`,
          [workspace.id, user.id],
        );
        const defaultTeams = await tx.query<{ id: string }>(
          "SELECT id FROM teams WHERE workspace_id = $1 AND is_default = true AND archived_at IS NULL",
          [workspace.id],
        );
        for (const team of defaultTeams.rows) {
          await tx.query(
            "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
            [team.id, user.id],
          );
        }
      });
      await recordAudit(db, {
        workspaceId: workspace.id,
        actorId: user.id,
        action: "workspace.member_joined_domain",
        resourceType: "user",
        resourceId: user.id,
        metadata: { domain },
      });
    }
  }

  app.post("/api/auth/register", async (request, reply) => {
    const limit = registerLimiter.consume(request.ip);
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSeconds));
      throw errors.rateLimited("Too many registration attempts; try again shortly");
    }
    const input = registerSchema.parse(request.body);
    const user = await registerUser(db, input);
    await autoJoinWorkspacesForEmailDomain(user);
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
      throw errors.rateLimited("Too many login attempts; wait before trying again");
    }
    const user = await loginUser(db, input.email, input.password);
    if (!user) throw errors.unauthorized("Invalid credentials");
    if (user.mfa_enabled) {
      if (!input.mfaCode) throw new AppError(401, "mfa_required", "MFA code required");
      if (!user.mfa_secret || !verifyTotp(user.mfa_secret, input.mfaCode)) {
        throw errors.unauthorized("Invalid MFA code");
      }
    }
    await autoJoinWorkspacesForEmailDomain(user);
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
      avatar_icon: string | null;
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

  app.get("/api/users/discover", async (request) => {
    requireUserId(request);
    const { email } = z.object({ email: z.string().trim().email().max(320) }).parse(request.query);
    const result = await db.query<{
      name: string;
      avatar_color: string;
      avatar_icon: string | null;
      profile_discoverable: boolean;
    }>(
      "SELECT name, avatar_color, avatar_icon, profile_discoverable FROM users WHERE lower(email) = lower($1) AND deleted_at IS NULL",
      [email],
    );
    const row = result.rows[0];
    if (!row || row.profile_discoverable === false) return { discoverable: false };
    return {
      discoverable: true,
      profile: { name: row.name, avatarColor: row.avatar_color, avatarIcon: row.avatar_icon ?? null },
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
        avatarIcon: z.string().max(1000).nullable().optional(),
        weekStartsOn: z.number().int().min(0).max(1).optional(),
        startupPage: z.enum(["last", "home"]).optional(),
        enterForNewLine: z.boolean().optional(),
        dateFormat: z.enum(["relative", "mdy", "dmy", "ymd"]).optional(),
        autoTimezone: z.boolean().optional(),
        numberFormat: z.enum(["default", "comma", "dot"]).optional(),
        profileDiscoverable: z.boolean().optional(),
        aiFollowUp: z.enum(["automatic", "steer", "queue"]).optional(),
        showTextDirection: z.boolean().optional(),
        aiAssistantName: z.string().max(60).optional(),
        aiAssistantIcon: z.string().max(40).optional(),
        aiAssistantInstructions: z.string().max(10_000).optional(),
        aiAssistantInstructionsPageId: z.string().max(100).nullable().optional(),
        notificationPreferences: z
          .object({
            comments: z.boolean().optional(),
            sharing: z.boolean().optional(),
            reminders: z.boolean().optional(),
            invitations: z.boolean().optional(),
            email: z.boolean().optional(),
            pageUpdatesEmail: z.boolean().optional(),
            workspaceDigestEmail: z.boolean().optional(),
            productUpdateEmails: z.boolean().optional(),
            digestFrequency: z.enum(["daily", "weekly"]).optional(),
          })
          .optional(),
      })
      .parse(request.body);
    const current = await db.query<{
      id: string;
      email: string;
      name: string;
      avatar_color: string;
      avatar_icon: string | null;
      locale: string;
      theme: string;
      timezone: string;
      is_org_owner: boolean;
      mfa_enabled: boolean;
      week_starts_on: number;
      startup_page: string;
      notification_preferences: unknown;
      enter_for_new_line: boolean;
      date_format: string;
      auto_timezone: boolean;
      number_format: string;
      profile_discoverable: boolean;
      ai_follow_up: string;
      show_text_direction: boolean;
    }>("SELECT * FROM users WHERE id = $1", [userId]);
    const user = current.rows[0];
    if (!user) throw errors.unauthorized();
    if (input.timezone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: input.timezone });
      } catch {
        throw errors.validation("Invalid timezone");
      }
    }
    if (input.aiAssistantIcon !== undefined && !isAiAssistantIcon(input.aiAssistantIcon)) {
      throw errors.validation("Unsupported assistant icon");
    }
    let instructionsPageId: string | null = null;
    let instructionsPageTitle: string | null = null;
    const hasInstructionsPage = input.aiAssistantInstructionsPageId !== undefined;
    if (input.aiAssistantInstructionsPageId) {
      const pageRow = await db.query<{ id: string; workspace_id: string; title: string; in_trash: boolean }>(
        "SELECT id, workspace_id, title, in_trash FROM pages WHERE id = $1 AND deleted_at IS NULL",
        [input.aiAssistantInstructionsPageId],
      );
      const page = pageRow.rows[0];
      if (!page || page.in_trash) throw errors.validation("Instructions page not found");
      const map = await buildWorkspaceAccessMap(db, {
        workspaceId: page.workspace_id,
        auth: { kind: "session", userId, sessionId: "", csrfToken: "" },
      });
      if ((map.levels.get(page.id) ?? "none") === "none") throw errors.validation("Instructions page not found");
      instructionsPageId = page.id;
      instructionsPageTitle = page.title || "Untitled page";
    }
    const hasAvatarIcon = input.avatarIcon !== undefined;
    const avatarIcon =
      input.avatarIcon === undefined || input.avatarIcon === null ? null : normalizeAvatarIcon(input.avatarIcon);
    const nextNotificationPreferences = input.notificationPreferences
      ? normalizeNotificationPreferences({
          ...normalizeNotificationPreferences(user.notification_preferences),
          ...input.notificationPreferences,
        })
      : null;
    const updated = await db.query<typeof user>(
      `UPDATE users SET name = COALESCE($2, name), locale = COALESCE($3, locale), theme = COALESCE($4, theme),
        timezone = COALESCE($5, timezone), avatar_color = COALESCE($6, avatar_color),
        avatar_icon = CASE WHEN $7::boolean THEN $8::text ELSE avatar_icon END,
        week_starts_on = COALESCE($9, week_starts_on), startup_page = COALESCE($10, startup_page),
        notification_preferences = COALESCE($11::jsonb, notification_preferences),
        enter_for_new_line = COALESCE($12, enter_for_new_line), date_format = COALESCE($13, date_format),
        auto_timezone = COALESCE($14, auto_timezone), number_format = COALESCE($15, number_format),
        profile_discoverable = COALESCE($16, profile_discoverable), ai_follow_up = COALESCE($17, ai_follow_up),
        show_text_direction = COALESCE($18, show_text_direction),
        ai_assistant_name = COALESCE($19, ai_assistant_name),
        ai_assistant_icon = COALESCE($20, ai_assistant_icon),
        ai_assistant_instructions = COALESCE($21, ai_assistant_instructions),
        ai_assistant_instructions_page_id = CASE WHEN $22::boolean THEN $23 ELSE ai_assistant_instructions_page_id END,
        ai_assistant_instructions_page_title = CASE WHEN $22::boolean THEN $24 ELSE ai_assistant_instructions_page_title END,
        updated_at = now()
       WHERE id = $1 RETURNING *`,
      [
        userId,
        input.name ?? null,
        input.locale ?? null,
        input.theme ?? null,
        input.timezone ?? null,
        input.avatarColor ?? null,
        hasAvatarIcon,
        avatarIcon,
        input.weekStartsOn ?? null,
        input.startupPage ?? null,
        nextNotificationPreferences ? JSON.stringify(nextNotificationPreferences) : null,
        input.enterForNewLine ?? null,
        input.dateFormat ?? null,
        input.autoTimezone ?? null,
        input.numberFormat ?? null,
        input.profileDiscoverable ?? null,
        input.aiFollowUp ?? null,
        input.showTextDirection ?? null,
        input.aiAssistantName !== undefined ? input.aiAssistantName.trim() : null,
        input.aiAssistantIcon !== undefined ? input.aiAssistantIcon : null,
        input.aiAssistantInstructions !== undefined ? input.aiAssistantInstructions.trim() : null,
        hasInstructionsPage,
        instructionsPageId,
        instructionsPageTitle,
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
      throw errors.forbidden("Current password is incorrect");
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
    if (result.rowCount === 0) throw errors.notFound("Session not found");
    return { ok: true };
  });

  app.post("/api/auth/password/forgot", async (request, reply) => {
    const limit = passwordResetLimiter.consume(`forgot:${request.ip}`);
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSeconds));
      throw errors.rateLimited("Too many password reset requests; try again shortly");
    }
    const input = z.object({ email: z.string().email() }).parse(request.body);
    const email = normalizeEmail(input.email);
    const user = await db.query<{ id: string; email: string }>(
      "SELECT id, email FROM users WHERE email = $1 AND deleted_at IS NULL",
      [email],
    );
    if (user.rows[0]) {
      const token = newToken("lume_reset", 24);
      await db.query(
        "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '30 minutes')",
        [newId("prt"), user.rows[0].id, sha256(token)],
      );
      const baseUrl = (config.webOrigin || config.publicUrl || "http://localhost:5173").replace(/\/+$/, "");
      const resetUrl = `${baseUrl}/app?resetToken=${encodeURIComponent(token)}`;
      await sendEmail(config, {
        to: user.rows[0].email,
        subject: "Reset your Lume password",
        text: [
          "We received a request to reset your Lume Workspace password.",
          "",
          `Reset code: ${token}`,
          "",
          `Or open this link: ${resetUrl}`,
          "",
          "This code expires in 30 minutes. If you did not request this, ignore this email.",
        ].join("\n"),
        html: `<p>We received a request to reset your Lume Workspace password.</p><p>Reset code: <code>${token}</code></p><p><a href="${resetUrl}">Reset your password</a></p><p>This code expires in 30 minutes. If you did not request this, ignore this email.</p>`,
      });
    }
    // Always return the same response to prevent account enumeration.
    return {
      ok: true,
      message: "If the email exists, we will send password reset instructions.",
    };
  });

  app.post("/api/auth/password/reset", async (request, reply) => {
    const limit = passwordResetLimiter.consume(`reset:${request.ip}`);
    if (!limit.allowed) {
      reply.header("retry-after", String(limit.retryAfterSeconds));
      throw errors.rateLimited("Too many password reset attempts; try again shortly");
    }
    const input = z.object({ token: z.string().min(10), newPassword: z.string() }).parse(request.body);
    const policyError = validatePasswordPolicy(input.newPassword);
    if (policyError) throw errors.validation(policyError);
    const row = await db.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM password_reset_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()",
      [sha256(input.token)],
    );
    const tokenRow = row.rows[0];
    if (!tokenRow) throw errors.validation("Invalid or expired reset token");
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
    const otpauthUrl = `otpauth://totp/Lume:${encodeURIComponent(user.rows[0].email)}?secret=${secret}&issuer=Lume`;
    let qrDataUrl: string | null = null;
    try {
      const svg = await QRCode.toString(otpauthUrl, {
        type: "svg",
        margin: 1,
        width: 240,
        errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#ffffff" },
      });
      qrDataUrl = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    } catch {
      qrDataUrl = null;
    }
    return { secret, otpauthUrl, qrDataUrl };
  });

  app.post("/api/auth/mfa/verify", async (request) => {
    const userId = requireUserId(request);
    const input = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(request.body);
    const user = await db.query<{ mfa_secret: string | null }>("SELECT mfa_secret FROM users WHERE id = $1", [userId]);
    const secret = user.rows[0]?.mfa_secret;
    if (!secret || !verifyTotp(secret, input.code)) throw errors.validation("Invalid MFA code");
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
      throw errors.validation("Invalid MFA code");
    }
    await db.query("UPDATE users SET mfa_enabled = false, mfa_secret = NULL WHERE id = $1", [userId]);
    return { ok: true, mfaEnabled: false };
  });
}
