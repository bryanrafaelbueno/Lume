import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertPageUnlocked, requirePageAccess } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { getPageRow } from "../services/pageService";

export interface PageVerificationOwner {
  userId: string;
  name: string;
  email: string;
}

export interface PageVerification {
  state: "verified" | "unverified";
  verifiedAt: string | null;
  expiresAt: string | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  expired: boolean;
  owners: PageVerificationOwner[];
}

export async function pageVerificationJson(db: AppContext["db"], pageId: string): Promise<PageVerification> {
  const pageRow = await db.query<{
    verified_at: string | null;
    verification_expires_at: string | null;
    verified_by: string | null;
    verifier_name: string | null;
  }>(
    `SELECT p.verified_at, p.verification_expires_at, p.verified_by, u.name AS verifier_name
     FROM pages p LEFT JOIN users u ON u.id = p.verified_by
     WHERE p.id = $1`,
    [pageId],
  );
  const row = pageRow.rows[0];
  const ownerRows = await db.query<{ user_id: string; name: string; email: string }>(
    `SELECT po.user_id, u.name, u.email
     FROM page_owners po JOIN users u ON u.id = po.user_id
     WHERE po.page_id = $1
     ORDER BY po.created_at ASC, u.name ASC`,
    [pageId],
  );
  const expiresAt = row?.verification_expires_at ? new Date(row.verification_expires_at) : null;
  const expired = Boolean(row?.verified_at && expiresAt && expiresAt.getTime() <= Date.now());
  const active = Boolean(row?.verified_at && (!expiresAt || expiresAt.getTime() > Date.now()));
  return {
    state: active ? "verified" : "unverified",
    verifiedAt: row?.verified_at ? new Date(row.verified_at).toISOString() : null,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    verifiedBy: row?.verified_by ?? null,
    verifiedByName: row?.verifier_name ?? null,
    expired,
    owners: ownerRows.rows.map((owner) => ({ userId: owner.user_id, name: owner.name, email: owner.email })),
  };
}

export function registerPageVerificationRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  app.patch("/api/pages/:pageId/verification", async (request) => {
    const { pageId } = z.object({ pageId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const page = await getPageRow(db, pageId);
    const access = await requirePageAccess(db, {
      workspaceId: page.workspace_id,
      auth,
      pageId,
      action: "edit_content",
    });
    assertPageUnlocked(access);
    const input = z
      .object({
        state: z.enum(["verified", "unverified"]),
        expiresAt: z.string().trim().max(80).nullable().optional(),
        ownerIds: z.array(z.string().trim().min(1)).max(20).optional(),
      })
      .parse(request.body);

    if (input.state === "unverified") {
      await db.query(
        `UPDATE pages
         SET verified_at = NULL, verification_expires_at = NULL, verified_by = NULL,
             verification_expiry_notified_at = NULL
         WHERE id = $1`,
        [pageId],
      );
      await recordAudit(db, {
        workspaceId: page.workspace_id,
        actorId: auth.userId,
        action: "page.unverified",
        resourceType: "page",
        resourceId: pageId,
      });
      return { verification: await pageVerificationJson(db, pageId) };
    }

    let expiresAt: Date | null = null;
    if (input.expiresAt) {
      expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) throw errors.validation("Invalid verification expiration");
      if (expiresAt.getTime() <= Date.now()) {
        throw errors.validation("Verification expiration must be in the future");
      }
    }
    let ownerIds: string[];
    if (input.ownerIds !== undefined) {
      ownerIds = [...new Set(input.ownerIds)];
    } else {
      const existing = await db.query<{ user_id: string }>("SELECT user_id FROM page_owners WHERE page_id = $1", [
        pageId,
      ]);
      ownerIds = existing.rows.map((row) => row.user_id);
      if (ownerIds.length === 0 && page.created_by) ownerIds = [page.created_by];
    }
    if (ownerIds.length === 0) throw errors.validation("Verified pages need at least one owner");
    const validOwners = await db.query<{ user_id: string }>(
      `SELECT wm.user_id FROM workspace_members wm
       WHERE wm.workspace_id = $1 AND wm.status = 'active' AND wm.user_id = ANY($2::text[])`,
      [page.workspace_id, ownerIds],
    );
    if (validOwners.rows.length !== ownerIds.length) {
      throw errors.validation("Verification owners must be active workspace members");
    }

    await db.transaction(async (tx) => {
      await tx.query(
        `UPDATE pages
         SET verified_at = now(), verification_expires_at = $2, verified_by = $3,
             verification_expiry_notified_at = NULL
         WHERE id = $1`,
        [pageId, expiresAt ? expiresAt.toISOString() : null, auth.userId],
      );
      await tx.query("DELETE FROM page_owners WHERE page_id = $1 AND NOT (user_id = ANY($2::text[]))", [
        pageId,
        ownerIds,
      ]);
      for (const userId of ownerIds) {
        await tx.query(
          `INSERT INTO page_owners (page_id, workspace_id, user_id)
           VALUES ($1, $2, $3) ON CONFLICT (page_id, user_id) DO NOTHING`,
          [pageId, page.workspace_id, userId],
        );
      }
    });
    await recordAudit(db, {
      workspaceId: page.workspace_id,
      actorId: auth.userId,
      action: "page.verified",
      resourceType: "page",
      resourceId: pageId,
      metadata: {
        expiresAt: expiresAt ? expiresAt.toISOString() : null,
        owners: ownerIds.length,
      },
    });
    return { verification: await pageVerificationJson(db, pageId) };
  });
}
