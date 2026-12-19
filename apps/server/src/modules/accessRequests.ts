import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { getMembership, requireWorkspaceMember, resolvePageAccess } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { createNotification, recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { getPageRow } from "../services/pageService";

interface AccessRequestRow {
  id: string;
  workspace_id: string;
  page_id: string;
  user_id: string | null;
  email: string | null;
  message: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  resolved_at: string | null;
}

const LEVEL_LABELS: Record<string, string> = {
  view: "view",
  comment: "comment",
  edit: "edit",
};

async function requireRequestManager(ctx: AppContext, request: FastifyRequest, requestId: string) {
  const auth = requireAuth(request);
  const result = await ctx.db.query<AccessRequestRow & { page_title: string | null }>(
    `SELECT r.*, p.title AS page_title FROM page_access_requests r
     JOIN pages p ON p.id = r.page_id
     WHERE r.id = $1`,
    [requestId],
  );
  const accessRequest = result.rows[0];
  if (!accessRequest) throw errors.notFound("Access request not found");
  const { workspace, membership } = await requireWorkspaceMember(ctx.db, accessRequest.workspace_id, auth.userId);
  if (!["owner", "admin"].includes(membership.role)) {
    throw errors.forbidden("Only workspace owners and admins can review access requests");
  }
  return { accessRequest, workspace, userId: auth.userId };
}

export function registerAccessRequestRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.post("/api/pages/:pageId/access-requests", async (request, reply) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const input = z.object({ message: z.string().trim().max(1000).default("") }).parse(request.body ?? {});
    const page = await getPageRow(db, pageId);
    if (page.deleted_at || page.in_trash) throw errors.notFound("Page not found");
    const { workspace } = await requireWorkspaceMember(db, page.workspace_id, auth.userId);
    if (workspace.settings.allowPageAccessRequests === false) {
      throw errors.forbidden("Access requests are disabled in this workspace");
    }
    const access = await resolvePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
    });
    if (access && access.level !== "none") {
      throw errors.validation("You already have access to this page");
    }
    const pending = await db.query<{ id: string }>(
      "SELECT id FROM page_access_requests WHERE page_id = $1 AND user_id = $2 AND status = 'pending' LIMIT 1",
      [pageId, auth.userId],
    );
    if (pending.rows[0]) throw errors.conflict("You already have a pending access request for this page");
    const requester = await db.query<{ name: string; email: string }>("SELECT name, email FROM users WHERE id = $1", [
      auth.userId,
    ]);
    const requesterRow = requester.rows[0];
    const id = newId("par");
    await db.query(
      `INSERT INTO page_access_requests (id, workspace_id, page_id, user_id, email, message)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, page.workspace_id, pageId, auth.userId, requesterRow?.email ?? null, input.message],
    );
    if (page.created_by && page.created_by !== auth.userId) {
      await createNotification(db, {
        workspaceId: page.workspace_id,
        userId: page.created_by,
        type: "access_request",
        title: `Access request for "${page.title || "Untitled"}"`,
        body: `${requesterRow?.name || requesterRow?.email || "A workspace member"} requested access${
          input.message ? `: ${input.message}` : "."
        }`,
        pageId,
      });
    }
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: auth.userId,
      action: "page.access_requested",
      resourceType: "page",
      resourceId: pageId,
      metadata: { requestId: id, message: input.message },
    });
    reply.code(201);
    return {
      accessRequest: {
        id,
        pageId,
        status: "pending",
        message: input.message,
        createdAt: new Date().toISOString(),
      },
    };
  });

  app.get("/api/workspaces/:wid/access-requests", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    if (!["owner", "admin"].includes(membership.role)) {
      throw errors.forbidden("Only workspace owners and admins can review access requests");
    }
    const query = z
      .object({ status: z.enum(["pending", "approved", "rejected", "all"]).default("all") })
      .parse(request.query);
    const params: unknown[] = [wid];
    let where = "r.workspace_id = $1";
    if (query.status !== "all") {
      params.push(query.status);
      where += ` AND r.status = $${params.length}`;
    }
    const rows = await db.query<{
      id: string;
      page_id: string;
      page_title: string | null;
      page_icon: string | null;
      user_id: string | null;
      email: string | null;
      user_name: string | null;
      user_email: string | null;
      message: string;
      status: string;
      created_at: string;
      resolved_at: string | null;
    }>(
      `SELECT r.id, r.page_id, p.title AS page_title, p.icon AS page_icon,
              r.user_id, r.email, u.name AS user_name, u.email AS user_email,
              r.message, r.status, r.created_at, r.resolved_at
       FROM page_access_requests r
       JOIN pages p ON p.id = r.page_id
       LEFT JOIN users u ON u.id = r.user_id
       WHERE ${where}
       ORDER BY r.created_at DESC
       LIMIT 200`,
      params,
    );
    const requests = rows.rows
      .map((row) => ({
        id: row.id,
        pageId: row.page_id,
        pageTitle: row.page_title || "Untitled",
        pageIcon: row.page_icon,
        userId: row.user_id,
        userName: row.user_name || row.email || row.user_email || "Workspace member",
        userEmail: row.user_email || row.email || "",
        message: row.message,
        status: row.status,
        createdAt: new Date(row.created_at).toISOString(),
        resolvedAt: row.resolved_at ? new Date(row.resolved_at).toISOString() : null,
      }))
      .sort((left, right) => {
        const leftPending = left.status === "pending" ? 0 : 1;
        const rightPending = right.status === "pending" ? 0 : 1;
        return leftPending - rightPending || right.createdAt.localeCompare(left.createdAt);
      });
    return { requests };
  });

  app.post("/api/access-requests/:requestId/approve", async (request) => {
    const { requestId } = z.object({ requestId: z.string() }).parse(request.params);
    const { accessRequest, userId } = await requireRequestManager(ctx, request, requestId);
    const input = z.object({ level: z.enum(["view", "comment", "edit"]).default("view") }).parse(request.body ?? {});
    if (accessRequest.status !== "pending") {
      throw errors.conflict("This access request was already resolved");
    }
    if (!accessRequest.user_id) throw errors.validation("This access request has no matching workspace account");
    const requesterMembership = await getMembership(db, accessRequest.workspace_id, accessRequest.user_id);
    if (!requesterMembership) {
      throw errors.validation("The requester is no longer an active workspace member");
    }
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO acl (id, workspace_id, resource_type, resource_id, principal_kind, principal_id, level, denied, created_by)
         VALUES ($1, $2, 'page', $3, 'user', $4, $5, false, $6)
         ON CONFLICT (resource_type, resource_id, principal_kind, principal_id)
         DO UPDATE SET level = EXCLUDED.level, denied = false`,
        [newId("acl"), accessRequest.workspace_id, accessRequest.page_id, accessRequest.user_id, input.level, userId],
      );
      await tx.query("UPDATE page_access_requests SET status = 'approved', resolved_at = now() WHERE id = $1", [
        requestId,
      ]);
    });
    await createNotification(db, {
      workspaceId: accessRequest.workspace_id,
      userId: accessRequest.user_id,
      type: "access_request_approved",
      title: `Access granted to "${accessRequest.page_title || "Untitled"}"`,
      body: `You can now open this page with ${LEVEL_LABELS[input.level]} permission.`,
      pageId: accessRequest.page_id,
    });
    await recordAudit(db, {
      workspaceId: accessRequest.workspace_id,
      actorId: userId,
      action: "page.access_request_approved",
      resourceType: "page",
      resourceId: accessRequest.page_id,
      metadata: { requestId, userId: accessRequest.user_id, level: input.level },
    });
    return { ok: true, status: "approved", level: input.level };
  });

  app.post("/api/access-requests/:requestId/reject", async (request) => {
    const { requestId } = z.object({ requestId: z.string() }).parse(request.params);
    const { accessRequest, userId } = await requireRequestManager(ctx, request, requestId);
    if (accessRequest.status !== "pending") {
      throw errors.conflict("This access request was already resolved");
    }
    await db.query("UPDATE page_access_requests SET status = 'rejected', resolved_at = now() WHERE id = $1", [
      requestId,
    ]);
    if (accessRequest.user_id) {
      await createNotification(db, {
        workspaceId: accessRequest.workspace_id,
        userId: accessRequest.user_id,
        type: "access_request_rejected",
        title: `Access request declined for "${accessRequest.page_title || "Untitled"}"`,
        body: "A workspace admin declined your request. You can ask again with more context.",
        pageId: accessRequest.page_id,
      });
    }
    await recordAudit(db, {
      workspaceId: accessRequest.workspace_id,
      actorId: userId,
      action: "page.access_request_rejected",
      resourceType: "page",
      resourceId: accessRequest.page_id,
      metadata: { requestId, userId: accessRequest.user_id },
    });
    return { ok: true, status: "rejected" };
  });
}
