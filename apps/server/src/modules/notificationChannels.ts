import { validateWebhookUrl } from "@lume/core/webhooks";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config";
import type { AppContext } from "../context";
import { requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId } from "../lib/ids";
import { NOTIFICATION_CATEGORIES } from "../lib/notificationPreferences";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import {
  NOTIFICATION_CHANNEL_PROVIDERS,
  type NotificationChannelProvider,
  sendNotificationChannelMessage,
} from "../services/notificationChannels";

interface NotificationChannelRow {
  id: string;
  workspace_id: string;
  name: string;
  provider: NotificationChannelProvider;
  url_enc: string;
  categories: unknown;
  active: boolean;
  created_by: string | null;
  last_delivery_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

const categoriesSchema = z.array(z.enum(NOTIFICATION_CATEGORIES)).min(1).max(NOTIFICATION_CATEGORIES.length);

function normalizeCategories(input: readonly string[]): string[] {
  const wanted = new Set(input);
  return NOTIFICATION_CATEGORIES.filter((category) => wanted.has(category));
}

function channelHost(config: AppConfig, urlEnc: string): string {
  try {
    return new URL(decryptSecret(config.signingSecret, urlEnc)).hostname;
  } catch {
    return "unknown";
  }
}

function channelJson(row: NotificationChannelRow, config: AppConfig) {
  const categories = Array.isArray(row.categories) ? normalizeCategories(row.categories.map(String)) : [];
  return {
    id: row.id,
    name: row.name,
    provider: row.provider,
    categories,
    active: Boolean(row.active),
    urlHost: channelHost(config, row.url_enc),
    createdBy: row.created_by,
    lastDeliveryAt: row.last_delivery_at ? new Date(row.last_delivery_at).toISOString() : null,
    lastError: row.last_error,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function assertValidChannelUrl(config: AppConfig, rawUrl: string): string {
  const url = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw errors.validation("Invalid webhook URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw errors.validation("Webhook requires http(s)");
  }
  const urlError = validateWebhookUrl(url);
  if (urlError && !config.allowPrivateWebhooks) throw errors.validation(urlError);
  return url;
}

async function requireChannelManager(ctx: AppContext, wid: string, userId: string) {
  const membership = await requireWorkspaceMember(ctx.db, wid, userId);
  if (membership.membership.role !== "owner" && membership.membership.role !== "admin") {
    throw errors.forbidden("Only workspace owners and admins can manage notification channels");
  }
  return membership;
}

async function getChannelRow(ctx: AppContext, wid: string, channelId: string): Promise<NotificationChannelRow> {
  const result = await ctx.db.query<NotificationChannelRow>(
    "SELECT * FROM notification_channels WHERE workspace_id = $1 AND id = $2",
    [wid, channelId],
  );
  const channel = result.rows[0];
  if (!channel) throw errors.notFound("Notification channel not found");
  return channel;
}

export function registerNotificationChannelRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db, config } = ctx;

  app.get("/api/workspaces/:wid/notification-channels", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireChannelManager(ctx, wid, auth.userId);
    const rows = await db.query<NotificationChannelRow>(
      "SELECT * FROM notification_channels WHERE workspace_id = $1 ORDER BY created_at ASC",
      [wid],
    );
    return { channels: rows.rows.map((row) => channelJson(row, config)) };
  });

  app.post("/api/workspaces/:wid/notification-channels", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireChannelManager(ctx, wid, auth.userId);
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        provider: z.enum(NOTIFICATION_CHANNEL_PROVIDERS),
        url: z.string().trim().min(1).max(2048),
        categories: categoriesSchema.optional(),
        active: z.boolean().optional(),
      })
      .parse(request.body ?? {});
    const url = assertValidChannelUrl(config, input.url);
    const categories = normalizeCategories(input.categories ?? NOTIFICATION_CATEGORIES);
    const id = newId("nch");
    await db.query(
      `INSERT INTO notification_channels (id, workspace_id, name, provider, url_enc, categories, active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
      [
        id,
        wid,
        input.name,
        input.provider,
        encryptSecret(config.signingSecret, url),
        JSON.stringify(categories),
        input.active ?? true,
        auth.userId,
      ],
    );
    const row = await getChannelRow(ctx, wid, id);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "notification_channel.created",
      resourceType: "notification_channel",
      resourceId: id,
      metadata: { provider: row.provider, categories, active: row.active, name: row.name },
    });
    reply.code(201);
    return { channel: channelJson(row, config) };
  });

  app.patch("/api/workspaces/:wid/notification-channels/:channelId", async (request) => {
    const { wid, channelId } = z.object({ wid: z.string(), channelId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireChannelManager(ctx, wid, auth.userId);
    const existing = await getChannelRow(ctx, wid, channelId);
    const input = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        provider: z.enum(NOTIFICATION_CHANNEL_PROVIDERS).optional(),
        url: z.string().trim().min(1).max(2048).optional(),
        categories: categoriesSchema.optional(),
        active: z.boolean().optional(),
      })
      .parse(request.body ?? {});
    if (
      input.name === undefined &&
      input.provider === undefined &&
      input.url === undefined &&
      input.categories === undefined &&
      input.active === undefined
    ) {
      throw errors.validation("Provide at least one field to update");
    }
    const urlEnc =
      input.url !== undefined
        ? encryptSecret(config.signingSecret, assertValidChannelUrl(config, input.url))
        : existing.url_enc;
    const categories =
      input.categories !== undefined
        ? normalizeCategories(input.categories)
        : Array.isArray(existing.categories)
          ? normalizeCategories(existing.categories.map(String))
          : [...NOTIFICATION_CATEGORIES];
    const next = {
      name: input.name ?? existing.name,
      provider: input.provider ?? existing.provider,
      urlEnc,
      categories,
      active: input.active ?? Boolean(existing.active),
    };
    await db.query(
      `UPDATE notification_channels
       SET name = $3, provider = $4, url_enc = $5, categories = $6::jsonb, active = $7, updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [wid, channelId, next.name, next.provider, next.urlEnc, JSON.stringify(next.categories), next.active],
    );
    const row = await getChannelRow(ctx, wid, channelId);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "notification_channel.updated",
      resourceType: "notification_channel",
      resourceId: channelId,
      metadata: {
        provider: row.provider,
        categories: next.categories,
        active: row.active,
        name: row.name,
        urlChanged: input.url !== undefined,
      },
    });
    return { channel: channelJson(row, config) };
  });

  app.delete("/api/workspaces/:wid/notification-channels/:channelId", async (request) => {
    const { wid, channelId } = z.object({ wid: z.string(), channelId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    await requireChannelManager(ctx, wid, auth.userId);
    const existing = await getChannelRow(ctx, wid, channelId);
    await db.query("DELETE FROM notification_channels WHERE workspace_id = $1 AND id = $2", [wid, channelId]);
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "notification_channel.deleted",
      resourceType: "notification_channel",
      resourceId: channelId,
      metadata: { provider: existing.provider, name: existing.name },
    });
    return { ok: true };
  });

  app.post("/api/workspaces/:wid/notification-channels/:channelId/test", async (request) => {
    const { wid, channelId } = z.object({ wid: z.string(), channelId: z.string() }).parse(request.params);
    const auth = requireAuth(request);
    const { workspace } = await requireChannelManager(ctx, wid, auth.userId);
    const channel = await getChannelRow(ctx, wid, channelId);
    let delivered = false;
    let error: string | null = null;
    try {
      const url = decryptSecret(config.signingSecret, channel.url_enc);
      const result = await sendNotificationChannelMessage(url, channel.provider, {
        title: "Test notification",
        body: `This is a test notification from ${workspace.name}.`,
        type: "test",
        workspaceId: wid,
      });
      delivered = result.sent;
      error = result.sent ? null : (result.error ?? "Delivery failed");
    } catch (caught) {
      error = (caught as Error).message.slice(0, 200);
    }
    await db.query(
      `UPDATE notification_channels
       SET last_delivery_at = CASE WHEN $3 THEN now() ELSE last_delivery_at END,
           last_error = $4,
           updated_at = now()
       WHERE workspace_id = $1 AND id = $2`,
      [wid, channelId, delivered, error],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "notification_channel.tested",
      resourceType: "notification_channel",
      resourceId: channelId,
      metadata: { provider: channel.provider, delivered },
    });
    return { delivered, error };
  });
}
