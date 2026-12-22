import type { WebhookEventType } from "@lume/core/webhooks";
import { buildWebhookEnvelope } from "@lume/core/webhooks";
import type { DbClient } from "../db/client";
import { newId, sha256 } from "./ids";
import { isNotificationEnabled, notificationCategory } from "./notificationPreferences";

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
}

export function auditEventHash(input: {
  prevHash: string | null;
  workspaceId: string | null;
  actorId: string | null;
  actorType: string;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}): string {
  return sha256(
    stableStringify({
      prevHash: input.prevHash ?? "genesis",
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      actorType: input.actorType,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      metadata: input.metadata,
      createdAt: input.createdAt,
    }),
  );
}

/** Appends an audit event linked to the previous event hash (tamper-evident chain, VFY-TC-126). */
export async function recordAudit(
  db: DbClient,
  input: {
    workspaceId: string | null;
    actorId?: string | null;
    actorType?: string;
    action: string;
    resourceType?: string;
    resourceId?: string;
    metadata?: Record<string, unknown>;
    ip?: string | null;
    userAgent?: string | null;
  },
): Promise<void> {
  const createdAt = new Date().toISOString();
  const previous = input.workspaceId
    ? await db.query<{ event_hash: string | null }>(
        "SELECT event_hash FROM audit_logs WHERE workspace_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1",
        [input.workspaceId],
      )
    : { rows: [] };
  const prevHash = previous.rows[0]?.event_hash ?? null;
  const base = {
    workspaceId: input.workspaceId,
    actorId: input.actorId ?? null,
    actorType: input.actorType ?? "user",
    action: input.action,
    resourceType: input.resourceType ?? "",
    resourceId: input.resourceId ?? "",
    metadata: input.metadata ?? {},
    createdAt,
  };
  const eventHash = auditEventHash({ ...base, prevHash });
  await db.query(
    `INSERT INTO audit_logs (id, workspace_id, actor_id, actor_type, action, resource_type, resource_id, metadata, ip, user_agent, prev_hash, event_hash, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::timestamptz)`,
    [
      newId("aud"),
      input.workspaceId,
      input.actorId ?? null,
      input.actorType ?? "user",
      input.action,
      input.resourceType ?? "",
      input.resourceId ?? "",
      JSON.stringify(input.metadata ?? {}),
      input.ip ?? null,
      input.userAgent ?? null,
      prevHash,
      eventHash,
      createdAt,
    ],
  );
}

export async function createNotification(
  db: DbClient,
  input: {
    workspaceId: string;
    userId: string;
    type: string;
    title: string;
    body?: string;
    pageId?: string | null;
  },
): Promise<void> {
  const prefs = await db.query<{ notification_preferences: unknown }>(
    "SELECT notification_preferences FROM users WHERE id = $1",
    [input.userId],
  );
  if (!isNotificationEnabled(prefs.rows[0]?.notification_preferences, input.type)) return;
  const notificationId = newId("ntf");
  await db.query(
    `INSERT INTO notifications (id, workspace_id, user_id, type, title, body, page_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [notificationId, input.workspaceId, input.userId, input.type, input.title, input.body ?? "", input.pageId ?? null],
  );
  const category = notificationCategory(input.type);
  if (category) {
    try {
      const channels = await db.query<{ id: string; categories: unknown }>(
        "SELECT id, categories FROM notification_channels WHERE workspace_id = $1 AND active = true",
        [input.workspaceId],
      );
      for (const channel of channels.rows) {
        const categories = Array.isArray(channel.categories) ? channel.categories.map(String) : [];
        if (categories.length > 0 && !categories.includes(category)) continue;
        await db.query(
          "INSERT INTO notification_deliveries (id, workspace_id, notification_id, channel_id) VALUES ($1, $2, $3, $4) ON CONFLICT (notification_id, channel_id) DO NOTHING",
          [newId("ntd"), input.workspaceId, notificationId, channel.id],
        );
      }
    } catch {
      // Notification channel delivery is best-effort and must not block notification creation.
    }
  }
}

export async function upsertSearchDocument(
  db: DbClient,
  input: {
    workspaceId: string;
    objectType: string;
    objectId: string;
    title: string;
    content: string;
    parentId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO search_index (id, workspace_id, object_type, object_id, parent_id, title, content, metadata, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, now())
     ON CONFLICT (workspace_id, object_type, object_id)
     DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, parent_id = EXCLUDED.parent_id,
       metadata = EXCLUDED.metadata, updated_at = now()`,
    [
      newId("sdx"),
      input.workspaceId,
      input.objectType,
      input.objectId,
      input.parentId ?? null,
      input.title.slice(0, 500),
      input.content.slice(0, 20_000),
      JSON.stringify(input.metadata ?? {}),
    ],
  );
}

export async function removeSearchDocument(
  db: DbClient,
  workspaceId: string,
  objectType: string,
  objectId: string,
): Promise<void> {
  await db.query("DELETE FROM search_index WHERE workspace_id = $1 AND object_type = $2 AND object_id = $3", [
    workspaceId,
    objectType,
    objectId,
  ]);
}

export async function publishEvent(
  db: DbClient,
  input: {
    workspaceId: string;
    type: WebhookEventType;
    aggregateType: string;
    aggregateId: string;
    payload: Record<string, unknown>;
  },
): Promise<{ eventId: string; deliveries: number }> {
  const eventId = newId("evt");
  await db.query(
    `INSERT INTO outbox_events (id, workspace_id, type, aggregate_type, aggregate_id, payload) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [eventId, input.workspaceId, input.type, input.aggregateType, input.aggregateId, JSON.stringify(input.payload)],
  );
  const webhooks = await db.query<{ id: string; events: string[]; active: boolean }>(
    "SELECT id, events, active FROM webhooks WHERE workspace_id = $1 AND active = true",
    [input.workspaceId],
  );
  let deliveries = 0;
  for (const webhook of webhooks.rows) {
    if (!webhook.active) continue;
    if (Array.isArray(webhook.events) && webhook.events.length > 0 && !webhook.events.includes(input.type)) continue;
    const envelope = buildWebhookEnvelope({
      id: eventId,
      type: input.type,
      workspaceId: input.workspaceId,
      data: input.payload,
    });
    await db.query(
      `INSERT INTO webhook_deliveries (id, workspace_id, webhook_id, event_id, event_type, payload, status, next_attempt_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', now())`,
      [newId("whd"), input.workspaceId, webhook.id, eventId, input.type, JSON.stringify(envelope)],
    );
    deliveries += 1;
  }
  return { eventId, deliveries };
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
