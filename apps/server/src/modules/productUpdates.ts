import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertWorkspaceAction, requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { emailConfigured } from "../services/email";

interface CampaignSegment {
  roles?: string[];
  groupIds?: string[];
  emailDomains?: string[];
  excludeUserIds?: string[];
}

interface CampaignRow {
  id: string;
  subject: string;
  body: string;
  created_by: string | null;
  creator_name: string | null;
  created_at: string;
  scheduled_at: string | null;
  canceled_at: string | null;
  segment: CampaignSegment | null;
  recipient_count: number;
  sent_count: number;
  failed_count: number;
  pending_count: number;
  canceled_count: number;
}

function campaignJson(row: CampaignRow) {
  return {
    id: row.id,
    subject: row.subject,
    body: row.body,
    createdBy: row.created_by,
    creatorName: row.creator_name,
    createdAt: new Date(row.created_at).toISOString(),
    scheduledAt: row.scheduled_at ? new Date(row.scheduled_at).toISOString() : null,
    canceledAt: row.canceled_at ? new Date(row.canceled_at).toISOString() : null,
    segment: row.segment ?? null,
    recipientCount: row.recipient_count,
    sentCount: row.sent_count,
    failedCount: row.failed_count,
    pendingCount: row.pending_count,
    canceledCount: row.canceled_count,
  };
}

const CAMPAIGN_SELECT = `SELECT c.id, c.subject, c.body, c.created_by, u.name AS creator_name, c.created_at,
    c.scheduled_at, c.canceled_at, c.segment,
    COUNT(d.id)::int AS recipient_count,
    COUNT(d.id) FILTER (WHERE d.status = 'sent')::int AS sent_count,
    COUNT(d.id) FILTER (WHERE d.status = 'failed')::int AS failed_count,
    COUNT(d.id) FILTER (WHERE d.status = 'pending')::int AS pending_count,
    COUNT(d.id) FILTER (WHERE d.status = 'canceled')::int AS canceled_count
  FROM product_update_campaigns c
  LEFT JOIN product_update_deliveries d ON d.campaign_id = c.id
  LEFT JOIN users u ON u.id = c.created_by`;

export function registerProductUpdateRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  async function requireUpdateManager(request: Parameters<typeof requireAuth>[0], wid: string) {
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    assertWorkspaceAction(membership.role, "manage_members");
    return auth;
  }

  app.get("/api/workspaces/:wid/product-updates", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireUpdateManager(request, wid);
    const rows = await db.query<CampaignRow>(
      `${CAMPAIGN_SELECT}
       WHERE c.workspace_id = $1
       GROUP BY c.id, u.name, c.scheduled_at, c.canceled_at, c.segment
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT 50`,
      [wid],
    );
    return {
      emailConfigured: emailConfigured(config),
      campaigns: rows.rows.map(campaignJson),
    };
  });

  app.post("/api/workspaces/:wid/product-updates", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = await requireUpdateManager(request, wid);
    if (!emailConfigured(config)) {
      throw errors.validation("Email delivery is not configured on this server.");
    }
    const input = z
      .object({
        subject: z.string().trim().min(1).max(150),
        body: z.string().trim().min(1).max(4000),
        scheduledAt: z.string().trim().max(80).nullable().optional(),
        segment: z
          .object({
            roles: z
              .array(z.enum(["owner", "admin", "member", "restricted", "guest"]))
              .max(5)
              .optional(),
            groupIds: z.array(z.string().min(1)).max(50).optional(),
            emailDomains: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
            excludeUserIds: z.array(z.string().min(1)).max(200).optional(),
          })
          .optional(),
      })
      .parse(request.body);
    const rawSegment = input.segment;
    const segment: CampaignSegment | null = rawSegment
      ? {
          ...(rawSegment.roles && rawSegment.roles.length > 0 ? { roles: [...new Set(rawSegment.roles)] } : {}),
          ...(rawSegment.groupIds && rawSegment.groupIds.length > 0
            ? { groupIds: [...new Set(rawSegment.groupIds)] }
            : {}),
          ...(rawSegment.emailDomains && rawSegment.emailDomains.length > 0
            ? {
                emailDomains: [
                  ...new Set(rawSegment.emailDomains.map((domain) => domain.toLowerCase().replace(/^@+/, ""))),
                ],
              }
            : {}),
          ...(rawSegment.excludeUserIds && rawSegment.excludeUserIds.length > 0
            ? { excludeUserIds: [...new Set(rawSegment.excludeUserIds)] }
            : {}),
        }
      : null;
    const hasSegment = Boolean(
      segment &&
        ((segment.roles?.length ?? 0) > 0 ||
          (segment.groupIds?.length ?? 0) > 0 ||
          (segment.emailDomains?.length ?? 0) > 0 ||
          (segment.excludeUserIds?.length ?? 0) > 0),
    );
    const normalizedSegment = hasSegment ? segment : null;
    if (normalizedSegment?.groupIds) {
      const found = await db.query<{ id: string }>(
        "SELECT id FROM groups WHERE workspace_id = $1 AND id = ANY($2::text[])",
        [wid, normalizedSegment.groupIds],
      );
      if (found.rows.length !== normalizedSegment.groupIds.length) {
        throw errors.validation("Segment references a group outside this workspace");
      }
    }
    if (normalizedSegment?.emailDomains) {
      for (const domain of normalizedSegment.emailDomains) {
        if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(domain) || domain.includes("..")) {
          throw errors.validation(`Invalid email domain in segment: ${domain}`);
        }
      }
    }
    let scheduledAt: Date | null = null;
    if (input.scheduledAt) {
      const parsed = new Date(input.scheduledAt);
      if (Number.isNaN(parsed.getTime())) throw errors.validation("Invalid scheduled time");
      if (parsed.getTime() <= Date.now()) throw errors.validation("Scheduled time must be in the future");
      scheduledAt = parsed;
    }
    const recipientParams: unknown[] = [wid];
    let recipientWhere = `wm.workspace_id = $1 AND wm.status = 'active'
         AND COALESCE((u.notification_preferences->>'productUpdateEmails')::boolean, false) = true`;
    if (normalizedSegment?.roles && normalizedSegment.roles.length > 0) {
      recipientParams.push(normalizedSegment.roles);
      recipientWhere += ` AND wm.role = ANY($${recipientParams.length}::text[])`;
    }
    if (normalizedSegment?.groupIds && normalizedSegment.groupIds.length > 0) {
      recipientParams.push(normalizedSegment.groupIds);
      recipientWhere += ` AND EXISTS (
        SELECT 1 FROM group_members gm
        WHERE gm.user_id = u.id AND gm.group_id = ANY($${recipientParams.length}::text[])
      )`;
    }
    if (normalizedSegment?.emailDomains && normalizedSegment.emailDomains.length > 0) {
      recipientParams.push(normalizedSegment.emailDomains);
      recipientWhere += ` AND lower(split_part(u.email, '@', 2)) = ANY($${recipientParams.length}::text[])`;
    }
    if (normalizedSegment?.excludeUserIds && normalizedSegment.excludeUserIds.length > 0) {
      recipientParams.push(normalizedSegment.excludeUserIds);
      recipientWhere += ` AND NOT (u.id = ANY($${recipientParams.length}::text[]))`;
    }
    const recipients = await db.query<{ user_id: string; email: string }>(
      `SELECT u.id AS user_id, u.email
       FROM users u
       JOIN workspace_members wm ON wm.user_id = u.id
       WHERE ${recipientWhere}
       ORDER BY u.id`,
      recipientParams,
    );
    if (recipients.rows.length === 0) {
      throw errors.validation(
        normalizedSegment
          ? "No workspace members match this audience segment."
          : "No workspace members have enabled product update emails.",
      );
    }
    const campaignId = newId("pup");
    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO product_update_campaigns (id, workspace_id, subject, body, created_by, scheduled_at, segment)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          campaignId,
          wid,
          input.subject,
          input.body,
          auth.userId,
          scheduledAt ? scheduledAt.toISOString() : null,
          normalizedSegment ? JSON.stringify(normalizedSegment) : null,
        ],
      );
      for (const recipient of recipients.rows) {
        await tx.query(
          `INSERT INTO product_update_deliveries (id, campaign_id, workspace_id, user_id, email)
           VALUES ($1, $2, $3, $4, $5)`,
          [newId("pud"), campaignId, wid, recipient.user_id, recipient.email],
        );
      }
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "product_update.queued",
      resourceType: "product_update",
      resourceId: campaignId,
      metadata: {
        subject: input.subject,
        recipients: recipients.rows.length,
        scheduledAt: scheduledAt ? scheduledAt.toISOString() : null,
        segment: normalizedSegment,
      },
    });
    reply.code(201);
    return {
      campaign: {
        id: campaignId,
        subject: input.subject,
        body: input.body,
        createdBy: auth.userId,
        creatorName: null,
        createdAt: new Date().toISOString(),
        scheduledAt: scheduledAt ? scheduledAt.toISOString() : null,
        canceledAt: null,
        segment: normalizedSegment,
        recipientCount: recipients.rows.length,
        sentCount: 0,
        failedCount: 0,
        pendingCount: recipients.rows.length,
        canceledCount: 0,
      },
    };
  });

  app.get("/api/workspaces/:wid/product-updates/:campaignId/deliveries", async (request) => {
    const { wid, campaignId } = z.object({ wid: z.string(), campaignId: z.string() }).parse(request.params);
    await requireUpdateManager(request, wid);
    const campaign = await db.query<CampaignRow>(
      `${CAMPAIGN_SELECT}
       WHERE c.workspace_id = $1 AND c.id = $2
       GROUP BY c.id, u.name, c.scheduled_at, c.canceled_at, c.segment`,
      [wid, campaignId],
    );
    if (!campaign.rows[0]) throw errors.notFound("Product update not found");
    const deliveries = await db.query<{
      id: string;
      email: string;
      user_name: string | null;
      status: string;
      attempts: number;
      error: string | null;
      sent_at: string | null;
      created_at: string;
    }>(
      `SELECT d.id, d.email, u.name AS user_name, d.status, d.attempts, d.error, d.sent_at, d.created_at
       FROM product_update_deliveries d LEFT JOIN users u ON u.id = d.user_id
       WHERE d.campaign_id = $1 AND d.workspace_id = $2
       ORDER BY d.email ASC, d.id ASC`,
      [campaignId, wid],
    );
    return {
      campaign: campaignJson(campaign.rows[0]),
      deliveries: deliveries.rows.map((row) => ({
        id: row.id,
        email: row.email,
        userName: row.user_name,
        status: row.status,
        attempts: row.attempts,
        error: row.error,
        sentAt: row.sent_at ? new Date(row.sent_at).toISOString() : null,
        createdAt: new Date(row.created_at).toISOString(),
      })),
    };
  });

  app.post("/api/workspaces/:wid/product-updates/:campaignId/retry", async (request) => {
    const { wid, campaignId } = z.object({ wid: z.string(), campaignId: z.string() }).parse(request.params);
    const auth = await requireUpdateManager(request, wid);
    if (!emailConfigured(config)) {
      throw errors.validation("Email delivery is not configured on this server.");
    }
    const campaign = await db.query<{ id: string; canceled_at: string | null }>(
      "SELECT id, canceled_at FROM product_update_campaigns WHERE id = $1 AND workspace_id = $2",
      [campaignId, wid],
    );
    if (!campaign.rows[0]) throw errors.notFound("Product update not found");
    if (campaign.rows[0].canceled_at) throw errors.validation("Canceled product updates cannot be retried");
    const retried = await db.query<{ id: string }>(
      `UPDATE product_update_deliveries
       SET status = 'pending', error = NULL
       WHERE campaign_id = $1 AND workspace_id = $2 AND status = 'failed'
       RETURNING id`,
      [campaignId, wid],
    );
    if (retried.rows.length === 0) throw errors.validation("No failed deliveries to retry");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "product_update.retry_queued",
      resourceType: "product_update",
      resourceId: campaignId,
      metadata: { retried: retried.rows.length },
    });
    return { retried: retried.rows.length };
  });

  app.post("/api/workspaces/:wid/product-updates/:campaignId/cancel", async (request) => {
    const { wid, campaignId } = z.object({ wid: z.string(), campaignId: z.string() }).parse(request.params);
    const auth = await requireUpdateManager(request, wid);
    const campaign = await db.query<{ id: string; canceled_at: string | null }>(
      "SELECT id, canceled_at FROM product_update_campaigns WHERE id = $1 AND workspace_id = $2",
      [campaignId, wid],
    );
    if (!campaign.rows[0]) throw errors.notFound("Product update not found");
    if (campaign.rows[0].canceled_at) throw errors.validation("Product update is already canceled");
    const canceled = await db.query<{ id: string }>(
      `UPDATE product_update_deliveries
       SET status = 'canceled', error = NULL
       WHERE campaign_id = $1 AND workspace_id = $2 AND status = 'pending'
       RETURNING id`,
      [campaignId, wid],
    );
    if (canceled.rows.length === 0) throw errors.validation("No pending deliveries to cancel");
    await db.query("UPDATE product_update_campaigns SET canceled_at = now() WHERE id = $1 AND workspace_id = $2", [
      campaignId,
      wid,
    ]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "product_update.canceled",
      resourceType: "product_update",
      resourceId: campaignId,
      metadata: { canceled: canceled.rows.length },
    });
    return { canceled: canceled.rows.length };
  });
}
