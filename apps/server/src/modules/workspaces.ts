import {
  getPlanLimits,
  guestLimitForPlan,
  normalizeSidebarPreferences,
  SIDEBAR_APP_IDS,
  SIDEBAR_BUILTIN_LINKS,
  SIDEBAR_BUILTIN_SECTIONS,
  toCsv,
  type WorkspaceRole,
} from "@lume/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertWorkspaceAction, getMembership, getWorkspace, requireWorkspaceMember } from "../lib/access";
import { type AuthContext, requireAuth, requireUserId } from "../lib/auth";
import { parseAllowedEmailDomains } from "../lib/emailDomains";
import { errors } from "../lib/errors";
import { createNotification, recordAudit } from "../lib/events";
import { newId, newToken, normalizeEmail, sha256, slugify } from "../lib/ids";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import { sendEmail } from "../services/email";

const workspaceCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  icon: z.string().max(2048).optional(),
});

const invitationSchema = z.object({
  email: z.string().email(),
  role: z.enum(["owner", "admin", "member", "restricted", "guest"]).default("member"),
  pageId: z.string().optional(),
  level: z.enum(["view", "comment", "edit", "full"]).optional(),
  teamspaceId: z.string().optional(),
});

interface InviteLinkRow {
  workspace_id: string;
  token_hash: string;
  token_enc: string;
  token_prefix: string;
  role: string;
  created_by: string | null;
  rotated_by: string | null;
  created_at: string;
  rotated_at: string | null;
}

function inviteLinkJson(row: InviteLinkRow, signingSecret: string) {
  const token = decryptSecret(signingSecret, row.token_enc);
  return {
    token,
    path: `/join/${token}`,
    role: row.role,
    createdAt: row.created_at,
    rotatedAt: row.rotated_at,
  };
}

const ALLOWED_SETTINGS = new Set([
  "denyOverrides",
  "disableGuests",
  "disablePublicLinks",
  "disableExport",
  "limitTeamspaceCreationToOwners",
  "allowMembersInviteGuests",
  "allowPageAccessRequests",
  "aiEnabled",
  "aiPiiRedaction",
  "aiRequireConsent",
  "aiAgentIntersectionPolicy",
  "aiWebSearch",
  "aiBrowserEnabled",
  "aiSkipApprovals",
  "aiMemories",
  "aiAgentMemories",
  "allowPrivatePages",
  "allowedEmailDomains",
  "breakGlassUserIds",
  "defaultPageVisibility",
  "showPublicBadge",
  "collectPageViews",
  "defaultPageId",
  "showPeopleDirectory",
  "showPeopleHoverCards",
  "showPeopleRecentActivity",
  "restrictCustomEmojiCreation",
  "meetingInstructions",
  "disableSkills",
  "allowSkillDownloads",
  "defaultSkillDatabaseId",
  "showDeveloperTools",
  "allowWorkspaceDigestEmails",
  "allowPageUpdateEmails",
  "meetingsEnabled",
  "defaultMeetingDatabaseId",
]);

const sidebarPreferencesSchema = z.object({
  appOrder: z
    .array(z.enum(SIDEBAR_APP_IDS))
    .max(8)
    .default([...SIDEBAR_APP_IDS]),
  hiddenApps: z.array(z.enum(SIDEBAR_APP_IDS)).max(8).default([]),
  shortcuts: z
    .array(
      z.object({
        pageId: z.string().trim().min(1).max(100),
        label: z.string().trim().max(120).optional(),
      }),
    )
    .max(30)
    .default([]),
  sectionOrder: z
    .array(z.string().trim().min(1).max(80))
    .max(30)
    .default([...SIDEBAR_BUILTIN_SECTIONS]),
  hiddenSections: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  hiddenLinks: z.array(z.enum(SIDEBAR_BUILTIN_LINKS)).max(12).default([]),
  customSections: z
    .array(
      z.object({
        id: z
          .string()
          .trim()
          .regex(/^[a-z0-9_-]{1,80}$/),
        name: z.string().trim().min(1).max(80),
        pageIds: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
      }),
    )
    .max(20)
    .default([]),
});

async function uniqueWorkspaceSlug(db: AppContext["db"], name: string): Promise<string> {
  const base = slugify(name);
  let slug = base;
  for (let suffix = 2; suffix < 500; suffix += 1) {
    const existing = await db.query("SELECT 1 FROM workspaces WHERE slug = $1", [slug]);
    if (!existing.rows[0]) return slug;
    slug = `${base}-${suffix}`;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export function workspaceSummary(workspace: {
  id: string;
  name: string;
  slug: string;
  icon: string;
  plan: string;
  settings: Record<string, unknown>;
  created_at: string;
}) {
  return {
    id: workspace.id,
    name: workspace.name,
    slug: workspace.slug,
    icon: workspace.icon,
    plan: workspace.plan,
    settings: workspace.settings,
    createdAt: workspace.created_at,
    limits: getPlanLimits(workspace.plan),
  };
}

export function registerWorkspaceRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  // -------------------------------------------------------------------------
  // Workspaces
  // -------------------------------------------------------------------------
  app.post("/api/workspaces", async (request, reply) => {
    const userId = requireUserId(request);
    if (request.auth?.kind === "token" && request.auth.workspaceId) {
      throw errors.forbidden("Workspace-pinned tokens cannot create new workspaces");
    }
    const input = workspaceCreateSchema.parse(request.body);
    const slug = await uniqueWorkspaceSlug(db, input.name);
    const workspaceId = newId("ws");
    const workspace = await db.transaction(async (tx) => {
      const inserted = await tx.query<{
        id: string;
        name: string;
        slug: string;
        icon: string;
        plan: string;
        settings: Record<string, unknown>;
        created_at: string;
      }>(
        `INSERT INTO workspaces (id, name, slug, icon, created_by, settings)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING id, name, slug, icon, plan, settings, created_at`,
        [
          workspaceId,
          input.name,
          slug,
          input.icon ?? "✦",
          userId,
          JSON.stringify({
            allowPageAccessRequests: true,
            allowMembersInviteGuests: true,
            aiEnabled: true,
          }),
        ],
      );
      await tx.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, 'owner', 'active', now())`,
        [workspaceId, userId],
      );
      await tx.query(
        `INSERT INTO subscriptions (id, workspace_id, plan, status, provider, seats) VALUES ($1, $2, 'free', 'active', 'none', 1)`,
        [newId("sub"), workspaceId],
      );
      await tx.query(`INSERT INTO retention_policies (workspace_id) VALUES ($1)`, [workspaceId]);
      await tx.query(`INSERT INTO ai_policies (workspace_id, settings) VALUES ($1, $2::jsonb)`, [
        workspaceId,
        JSON.stringify({
          enabled: true,
          allowConnectedSearch: true,
          requireConsentForMeetingNotes: true,
          redactPii: true,
        }),
      ]);
      const teamId = newId("team");
      await tx.query(
        `INSERT INTO teams (id, workspace_id, name, description, privacy, is_default, default_level, created_by) VALUES ($1, $2, 'General', 'Default workspace teamspace', 'open', true, 'edit', $3)`,
        [teamId, workspaceId, userId],
      );
      await tx.query(`INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')`, [teamId, userId]);
      return inserted.rows[0]!;
    });
    await recordAudit(db, {
      workspaceId,
      actorId: userId,
      action: "workspace.created",
      resourceType: "workspace",
      resourceId: workspaceId,
      ip: request.ip,
    });
    reply.code(201);
    return { workspace: workspaceSummary(workspace), role: "owner" };
  });

  app.get("/api/workspaces", async (request) => {
    const userId = requireUserId(request);
    const rows = await db.query<{
      id: string;
      name: string;
      slug: string;
      icon: string;
      plan: string;
      settings: Record<string, unknown>;
      created_at: string;
      role: WorkspaceRole;
    }>(
      `SELECT w.id, w.name, w.slug, w.icon, w.plan, w.settings, w.created_at, wm.role
       FROM workspaces w JOIN workspace_members wm ON wm.workspace_id = w.id
       WHERE wm.user_id = $1 AND wm.status = 'active' AND w.deleted_at IS NULL
         AND (wm.expires_at IS NULL OR wm.expires_at > now())
       ORDER BY w.created_at ASC`,
      [userId],
    );
    const workspaces = await Promise.all(
      rows.rows.map(async (row) => {
        const unread = await db.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM notifications WHERE user_id = $1 AND workspace_id = $2 AND read_at IS NULL",
          [userId, row.id],
        );
        return {
          ...workspaceSummary(row),
          role: row.role,
          unreadNotifications: Number(unread.rows[0]?.count ?? 0),
        };
      }),
    );
    return { workspaces };
  });

  app.get("/api/workspaces/:wid", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (auth.kind === "token" && auth.workspaceId && auth.workspaceId !== wid)
      throw errors.notFound("Workspace not found");
    const workspace = await getWorkspace(db, wid);
    const membership = await getMembership(db, wid, auth.userId);
    if (!membership) throw errors.notFound("Workspace not found");
    const counts = await db.query<{ members: string; pages: string; blocks: string }>(
      `SELECT
         (SELECT count(*) FROM workspace_members WHERE workspace_id = $1 AND status = 'active')::text AS members,
         (SELECT count(*) FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL AND in_trash = false)::text AS pages,
         (SELECT count(*) FROM blocks WHERE workspace_id = $1 AND archived = false)::text AS blocks`,
      [wid],
    );
    return {
      workspace: workspaceSummary(workspace),
      membership: { role: membership.role, status: membership.status },
      usage: {
        members: Number(counts.rows[0]?.members ?? 0),
        pages: Number(counts.rows[0]?.pages ?? 0),
        blocks: Number(counts.rows[0]?.blocks ?? 0),
      },
    };
  });

  app.patch("/api/workspaces/:wid", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "edit_workspace_settings");
    const input = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        icon: z.string().max(2048).optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(request.body);
    const nextSettings: Record<string, unknown> = { ...workspace.settings };
    if (input.settings) {
      for (const [key, value] of Object.entries(input.settings)) {
        if (!ALLOWED_SETTINGS.has(key)) throw errors.validation(`Setting not allowed: ${key}`);
        if (
          [
            "aiWebSearch",
            "aiBrowserEnabled",
            "aiSkipApprovals",
            "aiMemories",
            "aiAgentMemories",
            "allowWorkspaceDigestEmails",
            "allowPageUpdateEmails",
            "meetingsEnabled",
          ].includes(key) &&
          typeof value !== "boolean"
        ) {
          throw errors.validation(`${key} must be a boolean`);
        }
        if (key === "breakGlassUserIds" && membership.role !== "owner")
          throw errors.forbidden("Only owners can change break-glass");
        if (key === "allowedEmailDomains") {
          const parsed = parseAllowedEmailDomains(value);
          if (!parsed.valid) {
            throw errors.validation("Allowed email domains must be a list of valid domain names");
          }
          nextSettings[key] = parsed.domains;
          continue;
        }
        if (key === "meetingInstructions") {
          if (value === null) {
            nextSettings[key] = null;
            continue;
          }
          const parsed = z
            .object({
              pageId: z.string().trim().min(1).max(100),
              pageTitle: z.string().max(300).default("Untitled"),
              text: z.string().trim().min(1).max(20_000),
            })
            .safeParse(value);
          if (!parsed.success) {
            throw errors.validation("Meeting instructions must include a page and text up to 20,000 characters");
          }
          const page = await db.query<{ id: string; title: string }>(
            "SELECT id, title FROM pages WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND in_trash = false",
            [parsed.data.pageId, wid],
          );
          if (!page.rows[0]) throw errors.validation("Meeting instructions page not found");
          nextSettings[key] = {
            pageId: parsed.data.pageId,
            pageTitle: parsed.data.pageTitle.trim() || page.rows[0].title || "Untitled",
            text: parsed.data.text,
          };
          continue;
        }
        if (key === "defaultMeetingDatabaseId") {
          if (value === null || value === "") {
            nextSettings[key] = null;
            continue;
          }
          if (typeof value !== "string") throw errors.validation("Default meetings database must be a database id");
          const database = await db.query<{ id: string }>(
            "SELECT id FROM databases WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
            [value, wid],
          );
          if (!database.rows[0]) throw errors.validation("Default meetings database not found");
          nextSettings[key] = value;
          continue;
        }
        if (key === "defaultSkillDatabaseId") {
          if (value === null || value === "") {
            nextSettings[key] = null;
            continue;
          }
          if (typeof value !== "string") throw errors.validation("Default skills database must be a database id");
          const database = await db.query<{ id: string }>(
            "SELECT id FROM databases WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
            [value, wid],
          );
          if (!database.rows[0]) throw errors.validation("Default skills database not found");
          nextSettings[key] = value;
          continue;
        }
        if (key === "defaultPageId") {
          if (value === null || value === "") {
            nextSettings[key] = null;
            continue;
          }
          if (typeof value !== "string") throw errors.validation("Default page must be a page id");
          const page = await db.query<{ id: string }>(
            "SELECT id FROM pages WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND in_trash = false",
            [value, wid],
          );
          if (!page.rows[0]) throw errors.validation("Default page not found");
          nextSettings[key] = value;
          continue;
        }
        nextSettings[key] = value;
      }
    }
    const updated = await db.query(
      `UPDATE workspaces SET name = COALESCE($2, name), icon = COALESCE($3, icon), settings = $4::jsonb, updated_at = now()
       WHERE id = $1 RETURNING id, name, slug, icon, plan, settings, created_at`,
      [wid, input.name ?? null, input.icon ?? null, JSON.stringify(nextSettings)],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.settings_updated",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { changed: Object.keys(input.settings ?? {}), name: input.name },
    });
    return {
      workspace: workspaceSummary(updated.rows[0] as Parameters<typeof workspaceSummary>[0]),
    };
  });

  app.delete("/api/workspaces/:wid/leave", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    if (membership.role === "owner") {
      const owners = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM workspace_members WHERE workspace_id = $1 AND role = 'owner' AND status = 'active'",
        [wid],
      );
      if (Number(owners.rows[0]?.count ?? 0) <= 1) {
        throw errors.validation("You are the last owner. Promote another member to owner before leaving.");
      }
    }
    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [wid, userId]);
      await tx.query(
        "DELETE FROM team_members WHERE user_id = $2 AND team_id IN (SELECT id FROM teams WHERE workspace_id = $1)",
        [wid, userId],
      );
      await tx.query(
        "DELETE FROM group_members WHERE user_id = $2 AND group_id IN (SELECT id FROM groups WHERE workspace_id = $1)",
        [wid, userId],
      );
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.member_left",
      resourceType: "user",
      resourceId: userId,
      metadata: { role: membership.role },
    });
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "edit_workspace_settings");
    await db.query("UPDATE workspaces SET deleted_at = now(), updated_at = now() WHERE id = $1", [wid]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.deleted",
      resourceType: "workspace",
      resourceId: wid,
    });
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Members & invitations
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/members", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    const rows = await db.query<{
      user_id: string;
      role: WorkspaceRole;
      status: string;
      joined_at: string | null;
      expires_at: string | null;
      name: string;
      email: string;
      avatar_color: string;
      avatar_icon: string | null;
    }>(
      `SELECT wm.user_id, wm.role, wm.status, wm.joined_at, wm.expires_at, u.name, u.email, u.avatar_color, u.avatar_icon
       FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1 ORDER BY wm.created_at ASC`,
      [wid],
    );
    const pending = await db.query<{
      id: string;
      email: string;
      role: string;
      expires_at: string;
      resource_id: string | null;
      level: string | null;
    }>(
      `SELECT id, email, role, expires_at, resource_id, level FROM invitations
       WHERE workspace_id = $1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
      [wid],
    );
    return {
      members: rows.rows.map((row) => ({
        userId: row.user_id,
        role: row.role,
        status: row.status,
        joinedAt: row.joined_at,
        expiresAt: row.expires_at,
        name: row.name,
        email: row.email,
        avatarColor: row.avatar_color,
        avatarIcon: row.avatar_icon ?? null,
      })),
      invitations: pending.rows.map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role,
        expiresAt: row.expires_at,
        pageId: row.resource_id,
        level: row.level,
      })),
    };
  });

  app.get("/api/workspaces/:wid/members/export", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "manage_members");
    const rows = await db.query<{
      user_id: string;
      name: string;
      email: string;
      role: string;
      status: string;
      joined_at: string | null;
      groups: string;
    }>(
      `SELECT wm.user_id, u.name, u.email, wm.role, wm.status, wm.joined_at,
         COALESCE((SELECT string_agg(g.name, '; ' ORDER BY g.name)
                   FROM group_members gm JOIN groups g ON g.id = gm.group_id
                   WHERE gm.user_id = u.id AND g.workspace_id = $1), '') AS groups
       FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1
       ORDER BY wm.created_at ASC, u.email ASC`,
      [wid],
    );
    const csv = toCsv(
      rows.rows.map((row) => ({
        Name: row.name,
        Email: row.email,
        Role: row.role,
        Status: row.status,
        Groups: row.groups,
        "User ID": row.user_id,
        "Joined at": row.joined_at ? new Date(row.joined_at).toISOString() : "",
      })),
      ["Name", "Email", "Role", "Status", "Groups", "User ID", "Joined at"],
    );
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="${slugify(workspace.name)}-members.csv"`);
    return reply.send(csv);
  });

  app.post("/api/workspaces/:wid/invitations", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, userId);
    const input = invitationSchema.parse(request.body);
    if (membership.role === "member") assertWorkspaceAction(membership.role, "manage_members");
    if (membership.role === "admin" && (input.role === "owner" || input.role === "admin")) {
      throw errors.forbidden("Admins cannot invite owners or other admins");
    }
    if (membership.role === "restricted") throw errors.forbidden();
    const email = normalizeEmail(input.email);

    // Organization domain always joins as member, never guest (blueprint §3.2).
    const domain = email.split("@")[1] ?? "";
    const claimed = await db.query<{ id: string; verified_at: string | null }>(
      "SELECT id, verified_at FROM domain_claims WHERE domain = $1 AND verified_at IS NOT NULL",
      [domain],
    );
    const claimedByWorkspace = claimed.rows[0]
      ? await db.query(
          "SELECT 1 FROM domain_claims WHERE domain = $1 AND workspace_id = $2 AND verified_at IS NOT NULL",
          [domain, wid],
        )
      : { rows: [] };
    let effectiveRole = input.role;
    if (claimedByWorkspace.rows[0] && effectiveRole === "guest") effectiveRole = "member";
    if (effectiveRole === "guest") {
      if (!input.pageId || !input.level) throw errors.validation("Guest invitation requires pageId and level");
      if (workspace.settings.allowMembersInviteGuests === false && membership.role !== "owner") {
        throw errors.forbidden("Only owners can invite guests in this workspace");
      }
      const guestCount = await db.query<{ count: string }>(
        `SELECT ((SELECT count(*) FROM workspace_members WHERE workspace_id = $1 AND role = 'guest' AND status = 'active')
               + (SELECT count(*) FROM invitations WHERE workspace_id = $1 AND role = 'guest' AND accepted_at IS NULL AND expires_at > now()))::text AS count`,
        [wid],
      );
      const limit = guestLimitForPlan(workspace.plan as "free" | "plus" | "business" | "enterprise");
      if (Number(guestCount.rows[0]?.count ?? 0) >= limit)
        throw errors.forbidden(`Guest limit for plan ${workspace.plan} reached`);
      const page = await db.query("SELECT id FROM pages WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL", [
        input.pageId,
        wid,
      ]);
      if (!page.rows[0]) throw errors.notFound("Invitation page not found");
    } else if (input.role === "guest" && input.pageId && !input.level) {
      throw errors.validation("Guest invitation requires level");
    }
    if (input.teamspaceId) {
      const team = await db.query("SELECT id FROM teams WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL", [
        input.teamspaceId,
        wid,
      ]);
      if (!team.rows[0]) throw errors.notFound("Teamspace not found");
    }
    const existingMember = await db.query<{ role: string }>(
      "SELECT role FROM workspace_members wm JOIN users u ON u.id = wm.user_id WHERE wm.workspace_id = $1 AND u.email = $2",
      [wid, email],
    );
    if (existingMember.rows[0]) throw errors.conflict("User is already a workspace member");

    const token = newToken("lume_inv", 24);
    const invitationId = newId("inv");
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await db.query(
      `INSERT INTO invitations (id, workspace_id, email, role, resource_type, resource_id, level, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        invitationId,
        wid,
        email,
        effectiveRole,
        input.pageId ? "page" : null,
        input.pageId ?? null,
        input.level ?? null,
        sha256(token),
        userId,
        expiresAt,
      ],
    );
    const invitee = await db.query<{ id: string }>("SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL", [
      email,
    ]);
    if (invitee.rows[0]) {
      await createNotification(db, {
        workspaceId: wid,
        userId: invitee.rows[0].id,
        type: "invitation",
        title: `Invitation to ${workspace.name}`,
        body: `You have been invited as ${effectiveRole}.`,
        pageId: input.pageId ?? null,
      });
    }
    const inviter = await db.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [userId]);
    const inviterName = inviter.rows[0]?.name?.trim() || "A teammate";
    const baseUrl = (config.webOrigin || config.publicUrl || "http://localhost:8080").replace(/\/+$/, "");
    const acceptUrl = `${baseUrl}/invite/${token}`;
    const expiresLabel = expiresAt.slice(0, 10);
    const escapeHtml = (value: string) =>
      value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const roleLabel = effectiveRole === "restricted" ? "restricted member" : effectiveRole;
    const emailSubject = `${inviterName} invited you to ${workspace.name} on Lume`;
    const emailText = [
      `Hi,`,
      ``,
      `${inviterName} invited you to join "${workspace.name}" on Lume Workspace as ${roleLabel}.`,
      ``,
      `Accept the invitation: ${acceptUrl}`,
      ``,
      `This invitation expires on ${expiresLabel}.`,
      ``,
      `If you were not expecting this invitation, you can ignore this email.`,
    ].join("\n");
    const emailHtml = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f5f6f8;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#191c21">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e5ea;border-radius:12px;padding:28px">
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3">You are invited to ${escapeHtml(workspace.name)}</h1>
    <p style="margin:0 0 16px;font-size:15px;line-height:1.6">${escapeHtml(inviterName)} invited you to join <strong>${escapeHtml(workspace.name)}</strong> on Lume Workspace as <strong>${escapeHtml(roleLabel)}</strong>.</p>
    <p style="margin:0 0 20px"><a href="${escapeHtml(acceptUrl)}" style="display:inline-block;background:#2f6fed;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:600">Accept invitation</a></p>
    <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#555b66">Or copy this link into your browser:<br/><a href="${escapeHtml(acceptUrl)}" style="color:#2f6fed;word-break:break-all">${escapeHtml(acceptUrl)}</a></p>
    <p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#555b66">This invitation expires on ${escapeHtml(expiresLabel)}. If you were not expecting it, you can ignore this email.</p>
  </div>
</body></html>`;
    const delivery = await sendEmail(config, {
      to: email,
      subject: emailSubject,
      text: emailText,
      html: emailHtml,
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.invitation_created",
      resourceType: "invitation",
      resourceId: invitationId,
      metadata: {
        email,
        role: effectiveRole,
        pageId: input.pageId ?? null,
        emailSent: delivery.sent,
        emailProvider: delivery.provider,
        ...(delivery.error ? { emailError: delivery.error.slice(0, 200) } : {}),
      },
    });
    reply.code(201);
    return {
      invitation: {
        id: invitationId,
        email,
        role: effectiveRole,
        expiresAt,
        pageId: input.pageId ?? null,
        level: input.level ?? null,
      },
      inviteToken: token,
      inviteUrl: `/invite/${token}`,
      email: {
        sent: delivery.sent,
        provider: delivery.provider,
        ...(delivery.error ? { error: delivery.error } : {}),
      },
    };
  });

  app.get("/api/invitations/:token", async (request) => {
    const { token } = z.object({ token: z.string() }).parse(request.params);
    const row = await db.query<{
      id: string;
      workspace_id: string;
      email: string;
      role: string;
      resource_id: string | null;
      level: string | null;
      expires_at: string;
      accepted_at: string | null;
      workspace_name: string;
      page_title: string | null;
    }>(
      `SELECT i.id, i.workspace_id, i.email, i.role, i.resource_id, i.level, i.expires_at, i.accepted_at, w.name AS workspace_name, p.title AS page_title
       FROM invitations i JOIN workspaces w ON w.id = i.workspace_id LEFT JOIN pages p ON p.id = i.resource_id
       WHERE i.token_hash = $1`,
      [sha256(token)],
    );
    const invitation = row.rows[0];
    if (!invitation) throw errors.notFound("Invitation not found");
    if (invitation.accepted_at) throw errors.conflict("Invitation already used");
    if (new Date(invitation.expires_at).getTime() < Date.now()) throw errors.validation("Invitation expired");
    return {
      workspaceName: invitation.workspace_name,
      email: invitation.email.replace(/^(.{2}).*@/, "$1***@"),
      role: invitation.role,
      pageTitle: invitation.page_title,
      level: invitation.level,
      expiresAt: invitation.expires_at,
    };
  });

  app.post("/api/invitations/:token/accept", async (request) => {
    const { token } = z.object({ token: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const user = await db.query<{ id: string; email: string; name: string }>(
      "SELECT id, email, name FROM users WHERE id = $1",
      [auth.userId],
    );
    const userRow = user.rows[0];
    if (!userRow) throw errors.unauthorized();
    const result = await db.transaction(async (tx) => {
      const row = await tx.query<{
        id: string;
        workspace_id: string;
        email: string;
        role: WorkspaceRole;
        resource_type: string | null;
        resource_id: string | null;
        level: string | null;
        expires_at: string;
        accepted_at: string | null;
      }>("SELECT * FROM invitations WHERE token_hash = $1 FOR UPDATE", [sha256(token)]);
      const invitation = row.rows[0];
      if (!invitation) throw errors.notFound("Invitation not found");
      if (invitation.accepted_at) throw errors.conflict("Invitation already used");
      if (new Date(invitation.expires_at).getTime() < Date.now()) throw errors.validation("Invitation expired");
      if (normalizeEmail(invitation.email) !== normalizeEmail(userRow.email)) {
        throw errors.forbidden("This invitation belongs to another email");
      }
      await tx.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, status, invited_by, joined_at)
         VALUES ($1, $2, $3, 'active', $4, now())
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active', joined_at = now()`,
        [invitation.workspace_id, userRow.id, invitation.role, null],
      );
      if (invitation.resource_type === "page" && invitation.resource_id && invitation.level) {
        await tx.query(
          `INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, created_by)
           VALUES ($1, $2, 'page', $3, 'user', $4, $5, $4)
           ON CONFLICT (resource_type, resource_id, principal_kind, principal_id)
           DO UPDATE SET level = EXCLUDED.level, denied = false`,
          [newId("acl"), invitation.workspace_id, invitation.resource_id, userRow.id, invitation.level],
        );
      }
      if (invitation.role !== "guest" && invitation.role !== "restricted") {
        const defaultTeams = await tx.query<{ id: string }>(
          "SELECT id FROM teams WHERE workspace_id = $1 AND is_default = true AND archived_at IS NULL",
          [invitation.workspace_id],
        );
        for (const team of defaultTeams.rows) {
          await tx.query(
            "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
            [team.id, userRow.id],
          );
        }
      }
      await tx.query("UPDATE invitations SET accepted_at = now() WHERE id = $1", [invitation.id]);
      return invitation;
    });
    await recordAudit(db, {
      workspaceId: result.workspace_id,
      actorId: userRow.id,
      action: "workspace.invitation_accepted",
      resourceType: "invitation",
      resourceId: result.id,
    });
    return { ok: true, workspaceId: result.workspace_id, role: result.role };
  });

  app.get("/api/workspaces/:wid/invite-link", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "manage_members");
    const existing = await db.query<InviteLinkRow>("SELECT * FROM workspace_invite_links WHERE workspace_id = $1", [
      wid,
    ]);
    if (existing.rows[0]) return { link: inviteLinkJson(existing.rows[0], config.signingSecret) };
    const token = newToken("lume_join", 24);
    await db.query(
      `INSERT INTO workspace_invite_links (workspace_id, token_hash, token_enc, token_prefix, role, created_by)
       VALUES ($1, $2, $3, $4, 'member', $5)
       ON CONFLICT (workspace_id) DO NOTHING`,
      [wid, sha256(token), encryptSecret(config.signingSecret, token), token.slice(0, 14), userId],
    );
    const row = await db.query<InviteLinkRow>("SELECT * FROM workspace_invite_links WHERE workspace_id = $1", [wid]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.invite_link_created",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { role: "member" },
    });
    return { link: inviteLinkJson(row.rows[0]!, config.signingSecret) };
  });

  app.post("/api/workspaces/:wid/invite-link", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "manage_members");
    const token = newToken("lume_join", 24);
    await db.query(
      `INSERT INTO workspace_invite_links (workspace_id, token_hash, token_enc, token_prefix, role, created_by, rotated_by, rotated_at)
       VALUES ($1, $2, $3, $4, 'member', $5, $5, now())
       ON CONFLICT (workspace_id) DO UPDATE
       SET token_hash = EXCLUDED.token_hash, token_enc = EXCLUDED.token_enc, token_prefix = EXCLUDED.token_prefix,
           role = 'member', created_by = EXCLUDED.created_by, rotated_by = EXCLUDED.rotated_by,
           rotated_at = now(), created_at = now()`,
      [wid, sha256(token), encryptSecret(config.signingSecret, token), token.slice(0, 14), userId],
    );
    const row = await db.query<InviteLinkRow>("SELECT * FROM workspace_invite_links WHERE workspace_id = $1", [wid]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.invite_link_rotated",
      resourceType: "workspace",
      resourceId: wid,
      metadata: { role: "member" },
    });
    return { link: inviteLinkJson(row.rows[0]!, config.signingSecret) };
  });

  app.get("/api/join/:token", async (request) => {
    const { token } = z.object({ token: z.string() }).parse(request.params);
    const row = await db.query<{ workspace_name: string; workspace_icon: string; role: string }>(
      `SELECT w.name AS workspace_name, w.icon AS workspace_icon, l.role
       FROM workspace_invite_links l JOIN workspaces w ON w.id = l.workspace_id
       WHERE l.token_hash = $1`,
      [sha256(token)],
    );
    const link = row.rows[0];
    if (!link) throw errors.notFound("Invite link not found or no longer active");
    return { workspaceName: link.workspace_name, workspaceIcon: link.workspace_icon, role: link.role };
  });

  app.post("/api/join/:token/accept", async (request) => {
    const { token } = z.object({ token: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    const user = await db.query<{ id: string }>("SELECT id FROM users WHERE id = $1", [auth.userId]);
    if (!user.rows[0]) throw errors.unauthorized();
    const result = await db.transaction(async (tx) => {
      const linkRow = await tx.query<{ workspace_id: string; role: WorkspaceRole; created_by: string | null }>(
        "SELECT workspace_id, role, created_by FROM workspace_invite_links WHERE token_hash = $1 FOR UPDATE",
        [sha256(token)],
      );
      const link = linkRow.rows[0];
      if (!link) throw errors.notFound("Invite link not found or no longer active");
      const existing = await tx.query<{ role: WorkspaceRole; status: string }>(
        "SELECT role, status FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
        [link.workspace_id, auth.userId],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].status !== "active") {
          throw errors.forbidden("Your membership in this workspace is not active");
        }
        return { workspaceId: link.workspace_id, role: existing.rows[0].role, alreadyMember: true };
      }
      await tx.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, status, invited_by, joined_at)
         VALUES ($1, $2, $3, 'active', $4, now())`,
        [link.workspace_id, auth.userId, link.role, link.created_by],
      );
      if (link.role !== "guest" && link.role !== "restricted") {
        const defaultTeams = await tx.query<{ id: string }>(
          "SELECT id FROM teams WHERE workspace_id = $1 AND is_default = true AND archived_at IS NULL",
          [link.workspace_id],
        );
        for (const team of defaultTeams.rows) {
          await tx.query(
            "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
            [team.id, auth.userId],
          );
        }
      }
      return { workspaceId: link.workspace_id, role: link.role, alreadyMember: false };
    });
    if (!result.alreadyMember) {
      await recordAudit(db, {
        workspaceId: result.workspaceId,
        actorId: auth.userId,
        action: "workspace.invite_link_accepted",
        resourceType: "workspace",
        resourceId: result.workspaceId,
        metadata: { role: result.role },
      });
    }
    return { ok: true, workspaceId: result.workspaceId, role: result.role, alreadyMember: result.alreadyMember };
  });

  app.patch("/api/workspaces/:wid/members/:memberId", async (request) => {
    const { wid, memberId } = z.object({ wid: z.string(), memberId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "manage_members");
    const input = z.object({ role: z.enum(["owner", "admin", "member", "restricted", "guest"]) }).parse(request.body);
    if (input.role === "owner" && membership.role !== "owner") throw errors.forbidden("Only owners can promote owners");
    const target = await db.query<{ role: WorkspaceRole }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
      [wid, memberId],
    );
    if (!target.rows[0]) throw errors.notFound("Member not found");
    if (target.rows[0].role === "owner" && input.role !== "owner") {
      const owners = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM workspace_members WHERE workspace_id = $1 AND role = 'owner' AND status = 'active'",
        [wid],
      );
      if (Number(owners.rows[0]?.count ?? 0) <= 1) throw errors.validation("The workspace needs at least one owner");
      if (membership.role !== "owner") throw errors.forbidden();
    }
    await db.query("UPDATE workspace_members SET role = $3 WHERE workspace_id = $1 AND user_id = $2", [
      wid,
      memberId,
      input.role,
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.member_role_updated",
      resourceType: "user",
      resourceId: memberId,
      metadata: { role: input.role },
    });
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid/members/:memberId", async (request) => {
    const { wid, memberId } = z.object({ wid: z.string(), memberId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    assertWorkspaceAction(membership.role, "manage_members");
    if (memberId === userId) throw errors.validation("You cannot remove yourself; transfer ownership first");
    const target = await db.query<{ role: WorkspaceRole }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2",
      [wid, memberId],
    );
    if (!target.rows[0]) throw errors.notFound("Member not found");
    if (target.rows[0].role === "owner" && membership.role !== "owner") throw errors.forbidden();
    if (target.rows[0].role === "owner") {
      const owners = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM workspace_members WHERE workspace_id = $1 AND role = 'owner' AND status = 'active'",
        [wid],
      );
      if (Number(owners.rows[0]?.count ?? 0) <= 1) throw errors.validation("The workspace needs at least one owner");
    }
    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2", [wid, memberId]);
      await tx.query(
        "DELETE FROM team_members WHERE user_id = $2 AND team_id IN (SELECT id FROM teams WHERE workspace_id = $1)",
        [wid, memberId],
      );
      await tx.query(
        "DELETE FROM group_members WHERE user_id = $2 AND group_id IN (SELECT id FROM groups WHERE workspace_id = $1)",
        [wid, memberId],
      );
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "workspace.member_removed",
      resourceType: "user",
      resourceId: memberId,
    });
    ctx.realtime.kickWorkspaceMember(wid, memberId);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Teamspaces (FUN-004, FUN-080)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/teamspaces", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    const rows = await db.query<{
      id: string;
      name: string;
      description: string;
      privacy: string;
      is_default: boolean;
      default_level: string;
      archived_at: string | null;
      created_by: string | null;
      created_at: string;
    }>("SELECT * FROM teams WHERE workspace_id = $1 ORDER BY created_at ASC", [wid]);
    const visible: typeof rows.rows = [];
    for (const team of rows.rows) {
      if (team.privacy === "open") {
        visible.push(team);
        continue;
      }
      const member = await db.query("SELECT 1 FROM team_members WHERE team_id = $1 AND user_id = $2", [
        team.id,
        userId,
      ]);
      if (member.rows[0] || membership.role === "owner" || team.privacy !== "private") visible.push(team);
      if (team.privacy === "private" && (member.rows[0] || membership.role === "owner")) {
        if (!visible.includes(team)) visible.push(team);
      }
    }
    const result = [];
    for (const team of visible) {
      const members = await db.query<{
        user_id: string;
        role: string;
        name: string;
        email: string;
      }>(
        `SELECT tm.user_id, tm.role, u.name, u.email FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = $1`,
        [team.id],
      );
      const myMember = members.rows.find((row) => row.user_id === userId);
      result.push({
        id: team.id,
        name: team.name,
        description: team.description,
        privacy: team.privacy,
        isDefault: team.is_default,
        defaultLevel: team.default_level,
        archivedAt: team.archived_at,
        createdAt: team.created_at,
        myRole: myMember?.role ?? null,
        canManage: membership.role === "owner" || myMember?.role === "owner",
        members: members.rows.map((row) => ({
          userId: row.user_id,
          role: row.role,
          name: row.name,
          email: row.email,
        })),
      });
    }
    return { teamspaces: result };
  });

  app.post("/api/workspaces/:wid/teamspaces", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { workspace, membership } = await requireWorkspaceMember(db, wid, userId);
    if (workspace.settings.limitTeamspaceCreationToOwners === true && membership.role !== "owner") {
      throw errors.forbidden("Only owners can create teamspaces in this workspace");
    }
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().max(500).default(""),
        privacy: z.enum(["open", "closed", "private"]).default("open"),
        isDefault: z.boolean().default(false),
        defaultLevel: z.enum(["none", "view", "comment", "edit", "full"]).default("view"),
      })
      .parse(request.body);
    if (input.privacy === "private" && membership.role !== "owner" && !input.isDefault) {
      // Private teamspaces are allowed for creators; creation itself is the membership.
    }
    const teamId = newId("team");
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO teams (id, workspace_id, name, description, privacy, is_default, default_level, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [teamId, wid, input.name, input.description, input.privacy, input.isDefault, input.defaultLevel, userId],
      );
      await tx.query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')", [teamId, userId]);
      if (input.isDefault) {
        const members = await tx.query<{ user_id: string }>(
          "SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND status = 'active' AND role NOT IN ('restricted','guest')",
          [wid],
        );
        for (const member of members.rows) {
          if (member.user_id === userId) continue;
          await tx.query(
            "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
            [teamId, member.user_id],
          );
        }
      }
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "teamspace.created",
      resourceType: "teamspace",
      resourceId: teamId,
      metadata: { name: input.name, privacy: input.privacy },
    });
    reply.code(201);
    return { teamspace: { id: teamId, ...input, archivedAt: null } };
  });

  app.patch("/api/workspaces/:wid/teamspaces/:teamId", async (request) => {
    const { wid, teamId } = z.object({ wid: z.string(), teamId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    const team = await db.query<{ id: string; is_default: boolean }>(
      "SELECT id, is_default FROM teams WHERE id = $1 AND workspace_id = $2",
      [teamId, wid],
    );
    if (!team.rows[0]) throw errors.notFound("Teamspace not found");
    const teamRole = await db.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, userId],
    );
    if (membership.role !== "owner" && teamRole.rows[0]?.role !== "owner")
      throw errors.forbidden("Only teamspace or workspace owners can change settings");
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().max(500).optional(),
        privacy: z.enum(["open", "closed", "private"]).optional(),
        isDefault: z.boolean().optional(),
        defaultLevel: z.enum(["none", "view", "comment", "edit", "full"]).optional(),
        archive: z.boolean().optional(),
      })
      .parse(request.body);
    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE teams SET
           name = COALESCE($2, name), description = COALESCE($3, description), privacy = COALESCE($4, privacy),
           is_default = COALESCE($5, is_default), default_level = COALESCE($6, default_level),
           archived_at = CASE WHEN $7 = true THEN now() WHEN $7 = false THEN NULL ELSE archived_at END
         WHERE id = $1`,
        [
          teamId,
          input.name ?? null,
          input.description ?? null,
          input.privacy ?? null,
          input.isDefault ?? null,
          input.defaultLevel ?? null,
          input.archive ?? null,
        ],
      );
      if (input.isDefault === true) {
        const members = await tx.query<{ user_id: string }>(
          "SELECT user_id FROM workspace_members WHERE workspace_id = $1 AND status = 'active' AND role NOT IN ('restricted','guest')",
          [wid],
        );
        for (const member of members.rows) {
          await tx.query(
            "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING",
            [teamId, member.user_id],
          );
        }
      }
      if (input.isDefault === false) {
        await tx.query("DELETE FROM team_members WHERE team_id = $1", [teamId]);
        await tx.query(
          "INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING",
          [teamId, userId],
        );
      }
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "teamspace.updated",
      resourceType: "teamspace",
      resourceId: teamId,
      metadata: { ...input },
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/teamspaces/:teamId/duplicate", async (request, reply) => {
    const { wid, teamId } = z.object({ wid: z.string(), teamId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    const teamResult = await db.query<{
      id: string;
      name: string;
      description: string;
      privacy: string;
      is_default: boolean;
      default_level: string;
    }>(
      "SELECT id, name, description, privacy, is_default, default_level FROM teams WHERE id = $1 AND workspace_id = $2",
      [teamId, wid],
    );
    const team = teamResult.rows[0];
    if (!team) throw errors.notFound("Teamspace not found");
    const teamRole = await db.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, userId],
    );
    if (membership.role !== "owner" && teamRole.rows[0]?.role !== "owner") {
      throw errors.forbidden("Only workspace or teamspace owners can duplicate this teamspace");
    }
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
      })
      .parse(request.body ?? {});
    const defaultName = `${team.name} copy`.slice(0, 80);
    const name = input.name?.trim() || defaultName;
    const newTeamId = newId("team");
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO teams (id, workspace_id, name, description, privacy, is_default, default_level, created_by)
         VALUES ($1, $2, $3, $4, $5, false, $6, $7)`,
        [newTeamId, wid, name, team.description, team.privacy, team.default_level, userId],
      );
      await tx.query("INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')", [newTeamId, userId]);
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "teamspace.duplicated",
      resourceType: "teamspace",
      resourceId: newTeamId,
      metadata: { sourceTeamId: teamId, name, privacy: team.privacy, defaultLevel: team.default_level },
    });
    reply.code(201);
    return {
      teamspace: {
        id: newTeamId,
        name,
        description: team.description,
        privacy: team.privacy,
        isDefault: false,
        defaultLevel: team.default_level,
        archivedAt: null,
        myRole: "owner",
        canManage: true,
      },
    };
  });

  app.delete("/api/workspaces/:wid/teamspaces/:teamId/leave", async (request) => {
    const { wid, teamId } = z.object({ wid: z.string(), teamId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    const team = await db.query<{ id: string; name: string; is_default: boolean }>(
      "SELECT id, name, is_default FROM teams WHERE id = $1 AND workspace_id = $2",
      [teamId, wid],
    );
    if (!team.rows[0]) throw errors.notFound("Teamspace not found");
    if (team.rows[0].is_default) {
      throw errors.validation("The default teamspace includes all workspace members and cannot be left.");
    }
    const teamRole = await db.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, userId],
    );
    if (!teamRole.rows[0]) throw errors.validation("You are not a member of this teamspace");
    await db.transaction(async (tx) => {
      if (teamRole.rows[0]?.role === "owner") {
        const owners = await tx.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM team_members WHERE team_id = $1 AND role = 'owner'",
          [teamId],
        );
        if (Number(owners.rows[0]?.count ?? 0) <= 1) {
          const next = await tx.query<{ user_id: string }>(
            "SELECT user_id FROM team_members WHERE team_id = $1 AND user_id <> $2 ORDER BY created_at ASC LIMIT 1",
            [teamId, userId],
          );
          if (next.rows[0]) {
            await tx.query("UPDATE team_members SET role = 'owner' WHERE team_id = $1 AND user_id = $2", [
              teamId,
              next.rows[0].user_id,
            ]);
          }
        }
      }
      await tx.query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2", [teamId, userId]);
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "teamspace.left",
      resourceType: "teamspace",
      resourceId: teamId,
      metadata: { name: team.rows[0].name },
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/teamspaces/:teamId/members", async (request, reply) => {
    const { wid, teamId } = z.object({ wid: z.string(), teamId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    const teamRole = await db.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, userId],
    );
    const team = await db.query<{ privacy: string }>(
      "SELECT privacy FROM teams WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL",
      [teamId, wid],
    );
    if (!team.rows[0]) throw errors.notFound("Teamspace not found");
    const isTeamOwner = teamRole.rows[0]?.role === "owner";
    const isOpenSelfJoin =
      team.rows[0].privacy === "open" && membership.role !== "guest" && membership.role !== "restricted";
    const input = z
      .object({
        userId: z.string().optional(),
        role: z.enum(["owner", "member"]).default("member"),
      })
      .parse(request.body);
    const targetUserId = input.userId ?? userId;
    if (!isTeamOwner && membership.role !== "owner") {
      if (!(isOpenSelfJoin && targetUserId === userId && input.role === "member")) throw errors.forbidden();
    }
    if (input.role === "owner" && membership.role !== "owner") throw errors.forbidden();
    const targetMember = await db.query<{ role: string }>(
      "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
      [wid, targetUserId],
    );
    if (!targetMember.rows[0]) throw errors.notFound("User is not a workspace member");
    if (targetMember.rows[0].role === "guest") throw errors.validation("Guests cannot participate in teamspaces");
    await db.query(
      `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (team_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [teamId, targetUserId, input.role],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "teamspace.member_added",
      resourceType: "teamspace",
      resourceId: teamId,
      metadata: { targetUserId, role: input.role },
    });
    reply.code(201);
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid/teamspaces/:teamId/members/:memberId", async (request) => {
    const { wid, teamId, memberId } = z
      .object({ wid: z.string(), teamId: z.string(), memberId: z.string() })
      .parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    const teamRole = await db.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, userId],
    );
    if (membership.role !== "owner" && teamRole.rows[0]?.role !== "owner" && userId !== memberId)
      throw errors.forbidden();
    const targetRole = await db.query<{ role: string }>(
      "SELECT role FROM team_members WHERE team_id = $1 AND user_id = $2",
      [teamId, memberId],
    );
    if (targetRole.rows[0]?.role === "owner") {
      const owners = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM team_members WHERE team_id = $1 AND role = 'owner'",
        [teamId],
      );
      if (Number(owners.rows[0]?.count ?? 0) <= 1) throw errors.validation("Teamspace needs at least one owner");
    }
    await db.query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2", [teamId, memberId]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Groups (FUN-079)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/groups", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    const rows = await db.query<{
      id: string;
      name: string;
      description: string;
      created_at: string;
    }>("SELECT id, name, description, created_at FROM groups WHERE workspace_id = $1 ORDER BY name", [wid]);
    const groups = [];
    for (const group of rows.rows) {
      const members = await db.query<{ user_id: string; name: string; email: string }>(
        "SELECT gm.user_id, u.name, u.email FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1",
        [group.id],
      );
      groups.push({
        id: group.id,
        name: group.name,
        description: group.description,
        createdAt: group.created_at,
        members: members.rows.map((row) => ({
          userId: row.user_id,
          name: row.name,
          email: row.email,
        })),
      });
    }
    return { groups };
  });

  app.post("/api/workspaces/:wid/groups", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    if (membership.role === "guest" || membership.role === "restricted") throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().max(300).default(""),
        memberIds: z.array(z.string()).default([]),
      })
      .parse(request.body);
    const groupId = newId("grp");
    await db.transaction(async (tx) => {
      await tx.query(
        "INSERT INTO groups (id, workspace_id, name, description, created_by) VALUES ($1, $2, $3, $4, $5)",
        [groupId, wid, input.name, input.description, userId],
      );
      for (const memberId of input.memberIds) {
        const member = await tx.query<{ role: string }>(
          "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
          [wid, memberId],
        );
        if (!member.rows[0]) throw errors.validation(`User ${memberId} is not a workspace member`);
        if (member.rows[0].role === "guest") throw errors.validation("Guests cannot join groups");
        await tx.query("INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
          groupId,
          memberId,
        ]);
      }
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: userId,
      action: "group.created",
      resourceType: "group",
      resourceId: groupId,
      metadata: { name: input.name },
    });
    reply.code(201);
    return { group: { id: groupId, name: input.name, description: input.description } };
  });

  app.patch("/api/workspaces/:wid/groups/:groupId", async (request) => {
    const { wid, groupId } = z.object({ wid: z.string(), groupId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().max(300).optional(),
        memberIds: z.array(z.string()).optional(),
      })
      .parse(request.body);
    const group = await db.query("SELECT id FROM groups WHERE id = $1 AND workspace_id = $2", [groupId, wid]);
    if (!group.rows[0]) throw errors.notFound("Group not found");
    await db.transaction(async (tx) => {
      await tx.query(
        "UPDATE groups SET name = COALESCE($2, name), description = COALESCE($3, description) WHERE id = $1",
        [groupId, input.name ?? null, input.description ?? null],
      );
      if (input.memberIds) {
        await tx.query("DELETE FROM group_members WHERE group_id = $1", [groupId]);
        for (const memberId of input.memberIds) {
          const member = await tx.query<{ role: string }>(
            "SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'",
            [wid, memberId],
          );
          if (!member.rows[0] || member.rows[0].role === "guest")
            throw errors.validation("Group only accepts workspace members");
          await tx.query("INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
            groupId,
            memberId,
          ]);
        }
      }
    });
    return { ok: true };
  });

  app.delete("/api/workspaces/:wid/groups/:groupId", async (request) => {
    const { wid, groupId } = z.object({ wid: z.string(), groupId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const { membership } = await requireWorkspaceMember(db, wid, userId);
    if (!["owner", "admin"].includes(membership.role)) throw errors.forbidden();
    await db.query("DELETE FROM acl WHERE workspace_id = $1 AND principal_kind = 'group' AND principal_id = $2", [
      wid,
      groupId,
    ]);
    await db.query("DELETE FROM groups WHERE id = $1 AND workspace_id = $2", [groupId, wid]);
    return { ok: true };
  });

  // -------------------------------------------------------------------------
  // Notifications (FUN-006, FUN-069)
  // -------------------------------------------------------------------------
  app.get("/api/workspaces/:wid/sidebar", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const result = await db.query<{ sidebar: unknown }>(
      "SELECT sidebar FROM user_workspace_preferences WHERE user_id = $1 AND workspace_id = $2",
      [auth.userId, wid],
    );
    return { preferences: normalizeSidebarPreferences(result.rows[0]?.sidebar ?? {}) };
  });

  app.put("/api/workspaces/:wid/sidebar", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireWorkspaceMember(db, wid, auth.userId);
    const parsed = sidebarPreferencesSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      throw errors.validation(
        "Invalid sidebar preferences",
        parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      );
    }
    const preferences = normalizeSidebarPreferences(parsed.data);
    const pageIds = [
      ...new Set([
        ...preferences.shortcuts.map((item) => item.pageId),
        ...preferences.customSections.flatMap((section) => section.pageIds),
      ]),
    ];
    if (pageIds.length > 0) {
      const pages = await db.query<{ id: string }>(
        "SELECT id FROM pages WHERE workspace_id = $1 AND deleted_at IS NULL AND id = ANY($2::text[])",
        [wid, pageIds],
      );
      const found = new Set(pages.rows.map((row) => row.id));
      if (pageIds.some((pageId) => !found.has(pageId))) {
        throw errors.validation("Sidebar shortcut references an unavailable page");
      }
    }
    await db.query(
      `INSERT INTO user_workspace_preferences (user_id, workspace_id, sidebar, updated_at)
       VALUES ($1, $2, $3::jsonb, now())
       ON CONFLICT (user_id, workspace_id)
       DO UPDATE SET sidebar = EXCLUDED.sidebar, updated_at = now()`,
      [auth.userId, wid, JSON.stringify(preferences)],
    );
    return { preferences };
  });

  app.get("/api/workspaces/:wid/notifications", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    const rows = await db.query<{
      id: string;
      type: string;
      title: string;
      body: string;
      page_id: string | null;
      read_at: string | null;
      created_at: string;
    }>(
      "SELECT id, type, title, body, page_id, read_at, created_at FROM notifications WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 100",
      [wid, userId],
    );
    return {
      notifications: rows.rows.map((row) => ({
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        pageId: row.page_id,
        readAt: row.read_at,
        createdAt: row.created_at,
      })),
      unread: rows.rows.filter((row) => !row.read_at).length,
    };
  });

  app.post("/api/workspaces/:wid/notifications/:notificationId/read", async (request) => {
    const { wid, notificationId } = z.object({ wid: z.string(), notificationId: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    const result = await db.query(
      "UPDATE notifications SET read_at = now() WHERE id = $1 AND workspace_id = $2 AND user_id = $3 AND read_at IS NULL",
      [notificationId, wid, userId],
    );
    if (result.rowCount === 0) {
      const exists = await db.query(
        "SELECT 1 FROM notifications WHERE id = $1 AND workspace_id = $2 AND user_id = $3",
        [notificationId, wid, userId],
      );
      if (!exists.rows[0]) throw errors.notFound("Notification not found");
    }
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/notifications/read-all", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const userId = requireUserId(request);
    await requireWorkspaceMember(db, wid, userId);
    await db.query(
      "UPDATE notifications SET read_at = now() WHERE workspace_id = $1 AND user_id = $2 AND read_at IS NULL",
      [wid, userId],
    );
    return { ok: true };
  });

  // Expose config-friendly helper for modules needing current auth
  app.get("/api/auth/capabilities", async (request) => {
    const auth = requireAuth(request);
    return {
      authKind: auth.kind,
      ...(auth.kind === "token" ? { capabilities: auth.capabilities, workspaceId: auth.workspaceId } : {}),
    };
  });

  // Avoid unused import warning for AuthContext type in strict builds.
  void (null as unknown as AuthContext);
  void config;
}
