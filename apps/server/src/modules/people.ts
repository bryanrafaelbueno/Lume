import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { buildWorkspaceAccessMap, requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";

interface PersonMemberRow {
  user_id: string;
  name: string;
  email: string;
  role: string;
  avatar_color: string;
  avatar_icon: string | null;
  joined_at: string | null;
}

async function recentActivity(
  ctx: AppContext,
  workspaceId: string,
  userId: string,
  levels: Map<string, string>,
  enabled: boolean,
) {
  if (!enabled) return { recentPages: [], recentComments: [] };
  const pages = await ctx.db.query<{ id: string; title: string; updated_at: string }>(
    `SELECT id, title, updated_at FROM pages
     WHERE workspace_id = $1 AND deleted_at IS NULL AND in_trash = false
       AND (created_by = $2 OR updated_by = $2)
     ORDER BY updated_at DESC LIMIT 12`,
    [workspaceId, userId],
  );
  const recentPages = pages.rows
    .filter((page) => (levels.get(page.id) ?? "none") !== "none")
    .slice(0, 4)
    .map((page) => ({
      id: page.id,
      title: page.title || "Untitled",
      updatedAt: new Date(page.updated_at).toISOString(),
    }));
  const comments = await ctx.db.query<{
    id: string;
    page_id: string;
    page_title: string | null;
    content: string;
    created_at: string;
  }>(
    `SELECT c.id, c.page_id, p.title AS page_title, c.content, c.created_at
     FROM comments c JOIN pages p ON p.id = c.page_id
     WHERE c.workspace_id = $1 AND c.author_id = $2 AND c.deleted_at IS NULL
       AND p.deleted_at IS NULL AND p.in_trash = false
     ORDER BY c.created_at DESC LIMIT 10`,
    [workspaceId, userId],
  );
  const recentComments = comments.rows
    .filter((comment) => (levels.get(comment.page_id) ?? "none") !== "none")
    .slice(0, 3)
    .map((comment) => ({
      id: comment.id,
      pageId: comment.page_id,
      pageTitle: comment.page_title || "Untitled",
      content: comment.content.slice(0, 160),
      createdAt: new Date(comment.created_at).toISOString(),
    }));
  return { recentPages, recentComments };
}

async function buildPerson(
  ctx: AppContext,
  workspaceId: string,
  member: PersonMemberRow,
  levels: Map<string, string>,
  recentActivityEnabled: boolean,
) {
  const activity = await recentActivity(ctx, workspaceId, member.user_id, levels, recentActivityEnabled);
  return {
    userId: member.user_id,
    name: member.name,
    email: member.email,
    role: member.role,
    avatarColor: member.avatar_color,
    avatarIcon: member.avatar_icon ?? null,
    joinedAt: member.joined_at ? new Date(member.joined_at).toISOString() : null,
    recentPages: activity.recentPages,
    recentComments: activity.recentComments,
  };
}

export function registerPeopleRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.get("/api/workspaces/:wid/people", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace } = await requireWorkspaceMember(db, wid, auth.userId);
    const enabled = workspace.settings.showPeopleDirectory !== false;
    const hoverCardsEnabled = workspace.settings.showPeopleHoverCards !== false;
    const recentActivityEnabled = workspace.settings.showPeopleRecentActivity !== false;
    if (!enabled) {
      return { enabled: false, hoverCardsEnabled: false, recentActivityEnabled: false, people: [] };
    }
    const members = await db.query<PersonMemberRow>(
      `SELECT wm.user_id, u.name, u.email, wm.role, u.avatar_color, u.avatar_icon, wm.joined_at
       FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1 AND wm.status = 'active'
         AND (wm.expires_at IS NULL OR wm.expires_at > now())
       ORDER BY lower(u.name) ASC, u.email ASC`,
      [wid],
    );
    const accessMap = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    const people = await Promise.all(
      members.rows.map((member) => buildPerson(ctx, wid, member, accessMap.levels, recentActivityEnabled)),
    );
    return { enabled: true, hoverCardsEnabled, recentActivityEnabled, people };
  });

  app.get("/api/workspaces/:wid/people/:userId", async (request) => {
    const { wid, userId } = z.object({ wid: z.string(), userId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace } = await requireWorkspaceMember(db, wid, auth.userId);
    if (workspace.settings.showPeopleDirectory === false) {
      throw errors.forbidden("People directory is disabled in this workspace");
    }
    if (workspace.settings.showPeopleHoverCards === false) {
      throw errors.forbidden("People profile cards are disabled in this workspace");
    }
    const member = await db.query<PersonMemberRow>(
      `SELECT wm.user_id, u.name, u.email, wm.role, u.avatar_color, u.avatar_icon, wm.joined_at
       FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = $1 AND wm.user_id = $2 AND wm.status = 'active'
         AND (wm.expires_at IS NULL OR wm.expires_at > now())`,
      [wid, userId],
    );
    if (!member.rows[0]) throw errors.notFound("Person not found");
    const accessMap = await buildWorkspaceAccessMap(db, { workspaceId: wid, auth });
    const person = await buildPerson(
      ctx,
      wid,
      member.rows[0],
      accessMap.levels,
      workspace.settings.showPeopleRecentActivity !== false,
    );
    return { person };
  });
}
