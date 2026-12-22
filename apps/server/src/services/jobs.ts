import { expandRecurringReminder } from "@lume/core";
import { nextAttemptAt, shouldRetry, signWebhookPayload, validateWebhookUrl } from "@lume/core/webhooks";
import type { AppContext } from "../context";
import { createNotification } from "../lib/events";
import { newId } from "../lib/ids";
import { decryptSecret } from "../lib/secrets";
import { applyRetentionPolicies } from "../modules/admin";
import { rebuildSearchIndex } from "../modules/search";
import { runAutomationsForEvent } from "./automationRunner";
import { sendEmail } from "./email";
import {
  NOTIFICATION_CHANNEL_MAX_ATTEMPTS,
  type NotificationChannelProvider,
  sendNotificationChannelMessage,
} from "./notificationChannels";
import { type AgentRoutineRow, executeAgentRoutine } from "./routineRunner";

export interface JobTickResult {
  processedOutbox: number;
  webhooksDelivered: number;
  webhooksFailed: number;
  webhooksDlq: number;
  remindersSent: number;
  jobsProcessed: number;
  uploadsExpired: number;
  retentionWorkspaces: number;
  scheduledAutomations: number;
  routineRuns: number;
  emailsSent: number;
  emailsFailed: number;
  notificationChannelsDelivered: number;
  notificationChannelsFailed: number;
  skipped?: boolean;
}

/**
 * Processes one batch of background work: outbox events, webhook deliveries (with retry/backoff/DLQ),
 * due reminders, queued jobs, expired upload sessions and retention policies.
 * Invoked periodically by the server and directly by tests for determinism.
 */
export async function runJobTick(
  ctx: AppContext,
  options: { fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<JobTickResult> {
  const { db, config } = ctx;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? new Date();
  const result: JobTickResult = {
    processedOutbox: 0,
    webhooksDelivered: 0,
    webhooksFailed: 0,
    webhooksDlq: 0,
    remindersSent: 0,
    jobsProcessed: 0,
    uploadsExpired: 0,
    retentionWorkspaces: 0,
    scheduledAutomations: 0,
    routineRuns: 0,
    emailsSent: 0,
    emailsFailed: 0,
    notificationChannelsDelivered: 0,
    notificationChannelsFailed: 0,
  };

  // 1. Outbox events: mark delivered to internal consumers (search index already updated synchronously).
  const outbox = await db.query<{ id: string }>(
    "UPDATE outbox_events SET status = 'processed', processed_at = now(), attempts = attempts + 1 WHERE id IN (SELECT id FROM outbox_events WHERE status = 'pending' AND available_at <= now() ORDER BY created_at ASC LIMIT 100) RETURNING id",
  );
  result.processedOutbox = outbox.rowCount;

  // 2. Webhook deliveries.
  const deliveries = await db.query<{
    id: string;
    workspace_id: string;
    webhook_id: string;
    event_id: string;
    event_type: string;
    payload: unknown;
    attempts: number;
    url: string;
    secret: string;
    active: boolean;
  }>(
    `SELECT d.id, d.workspace_id, d.webhook_id, d.event_id, d.event_type, d.payload, d.attempts, w.url, w.secret, w.active
     FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
     WHERE d.status = 'pending' AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= $1)
     ORDER BY d.created_at ASC LIMIT 25`,
    [now.toISOString()],
  );
  for (const delivery of deliveries.rows) {
    const attemptNumber = delivery.attempts + 1;
    const rawBody = JSON.stringify(delivery.payload);
    const timestamp = Math.floor(now.getTime() / 1000);
    let statusCode: number | null = null;
    let errorMessage: string | null = null;
    let responseBody: string | null = null;
    const urlError = validateWebhookUrl(delivery.url);
    if (urlError && !config.allowPrivateWebhooks) {
      errorMessage = urlError;
    } else if (!delivery.active) {
      errorMessage = "Webhook inativo";
    } else {
      try {
        let secret = delivery.secret;
        try {
          secret = decryptSecret(config.signingSecret, delivery.secret);
        } catch {
          // Legacy/plain secret fallback is only used if decryption fails.
        }
        const signature = signWebhookPayload(secret, timestamp, rawBody);
        const response = await fetchImpl(delivery.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "Lume-Webhooks/1.0",
            "x-lume-signature": signature,
            "x-lume-timestamp": String(timestamp),
            "x-lume-delivery": delivery.event_id,
            "x-lume-event": delivery.event_type,
          },
          body: rawBody,
          signal: AbortSignal.timeout(5_000),
        });
        statusCode = response.status;
        responseBody = (await response.text()).slice(0, 2000);
        if (!response.ok) errorMessage = `HTTP ${response.status}`;
      } catch (error) {
        errorMessage = error instanceof Error ? error.message : "Network error";
      }
    }
    if (statusCode !== null && statusCode >= 200 && statusCode < 300) {
      await db.query(
        "UPDATE webhook_deliveries SET status = 'delivered', attempts = $2, delivered_at = now(), last_status_code = $3, last_error = NULL, response_body = $4 WHERE id = $1",
        [delivery.id, attemptNumber, statusCode, responseBody],
      );
      await db.query("UPDATE webhooks SET last_triggered_at = now() WHERE id = $1", [delivery.webhook_id]);
      result.webhooksDelivered += 1;
    } else {
      const retry = shouldRetry(attemptNumber);
      await db.query(
        "UPDATE webhook_deliveries SET status = $2, attempts = $3, last_status_code = $4, last_error = $5, response_body = $6, next_attempt_at = $7 WHERE id = $1",
        [
          delivery.id,
          retry ? "pending" : "dlq",
          attemptNumber,
          statusCode,
          errorMessage,
          responseBody,
          retry ? nextAttemptAt(attemptNumber, now) : null,
        ],
      );
      if (retry) result.webhooksFailed += 1;
      else result.webhooksDlq += 1;
    }
  }

  // 3. Due reminders -> notifications; recurring reminders schedule next occurrence.
  const dueReminders = await db.query<{
    id: string;
    workspace_id: string;
    user_id: string | null;
    page_id: string | null;
    record_id: string | null;
    title: string;
    remind_at: string;
    channel: string;
    recurrence: string | null;
    timezone: string;
  }>("SELECT * FROM reminders WHERE sent_at IS NULL AND remind_at <= $1 ORDER BY remind_at ASC LIMIT 50", [
    now.toISOString(),
  ]);
  for (const reminder of dueReminders.rows) {
    if (reminder.user_id) {
      await createNotification(db, {
        workspaceId: reminder.workspace_id,
        userId: reminder.user_id,
        type: "reminder",
        title: `Lembrete: ${reminder.title}`,
        body: `Scheduled for ${new Date(reminder.remind_at).toISOString()}`,
        pageId: reminder.page_id,
      });
    }
    await db.query("UPDATE reminders SET sent_at = now() WHERE id = $1", [reminder.id]);
    result.remindersSent += 1;
    if (reminder.recurrence === "daily" || reminder.recurrence === "weekly" || reminder.recurrence === "monthly") {
      const nextAt = expandRecurringReminder(reminder.remind_at, reminder.recurrence, 2)[1]!;
      await db.query(
        "INSERT INTO reminders (id, workspace_id, page_id, record_id, user_id, title, remind_at, timezone, channel, recurrence) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [
          newId("rem"),
          reminder.workspace_id,
          reminder.page_id,
          reminder.record_id,
          reminder.user_id,
          reminder.title,
          nextAt,
          reminder.timezone,
          reminder.channel,
          reminder.recurrence,
        ],
      );
    }
  }

  // 4. Queued background jobs.
  const jobs = await db.query<{
    id: string;
    workspace_id: string | null;
    type: string;
    payload: Record<string, unknown>;
  }>(
    "SELECT id, workspace_id, type, payload FROM jobs WHERE status = 'queued' AND available_at <= now() ORDER BY created_at ASC LIMIT 20",
  );
  for (const job of jobs.rows) {
    await db.query(
      "UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_at = now(), updated_at = now() WHERE id = $1",
      [job.id],
    );
    try {
      let jobResult: Record<string, unknown> = {};
      if (job.type === "search.reindex" && job.workspace_id) {
        jobResult = await rebuildSearchIndex(db, job.workspace_id);
      } else if (job.type === "retention.run" && job.workspace_id) {
        jobResult = await applyRetentionPolicies(db, job.workspace_id);
      } else {
        throw new Error(`Unsupported job type: ${job.type}`);
      }
      await db.query("UPDATE jobs SET status = 'done', result = $2::jsonb, updated_at = now() WHERE id = $1", [
        job.id,
        JSON.stringify(jobResult),
      ]);
    } catch (error) {
      await db.query("UPDATE jobs SET status = 'failed', error = $2, updated_at = now() WHERE id = $1", [
        job.id,
        error instanceof Error ? error.message : "Unknown error",
      ]);
    }
    result.jobsProcessed += 1;
  }

  // 5. Expire abandoned upload sessions and pending files older than 1 hour.
  const expiredUploads = await db.query(
    "UPDATE upload_sessions SET status = 'expired' WHERE status = 'pending' AND expires_at < now() RETURNING file_id",
  );
  for (const row of expiredUploads.rows) {
    await db.query("UPDATE files SET status = 'deleted', deleted_at = now() WHERE id = $1 AND status = 'pending'", [
      row.file_id,
    ]);
  }
  await db.query("UPDATE upload_sessions SET status = 'expired' WHERE status = 'pending' AND expires_at < now()");
  result.uploadsExpired = expiredUploads.rowCount;

  // 6. Retention policies for workspaces with active policies.
  const policies = await db.query<{ workspace_id: string }>("SELECT workspace_id FROM retention_policies LIMIT 50");
  for (const policy of policies.rows) {
    await applyRetentionPolicies(db, policy.workspace_id).catch(() => null);
    result.retentionWorkspaces += 1;
  }

  // 7. Daily scheduled automations (UTC trigger time in config.time, default 09:00).
  const dailyAutomations = await db.query<{
    id: string;
    workspace_id: string;
    database_id: string | null;
    page_id: string | null;
    definition: {
      trigger?: { type?: string; config?: { time?: unknown } };
      [key: string]: unknown;
    };
  }>(
    "SELECT id, workspace_id, database_id, page_id, definition FROM automations WHERE enabled = true AND definition->'trigger'->>'type' = 'schedule.daily'",
  );
  const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  for (const automation of dailyAutomations.rows) {
    const rawTime = automation.definition.trigger?.config?.time;
    const match = typeof rawTime === "string" ? /^(\d{2}):(\d{2})$/.exec(rawTime) : null;
    const scheduledMinutes = match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
    if (nowMinutes < scheduledMinutes) continue;
    const alreadyRan = await db.query(
      "SELECT 1 FROM automation_runs WHERE automation_id = $1 AND started_at >= $2::timestamptz LIMIT 1",
      [automation.id, dayStart],
    );
    if (alreadyRan.rows[0]) continue;
    await runAutomationsForEvent(db, config, {
      workspaceId: automation.workspace_id,
      triggerType: "schedule.daily",
      databaseId: automation.database_id,
      pageId: automation.page_id,
      actorId: null,
    });
    result.scheduledAutomations += 1;
  }

  // 8. Due scheduled agent routines.
  const dueRoutines = await db.query<AgentRoutineRow>(
    `SELECT * FROM agent_routines
     WHERE enabled = true AND (next_run_at IS NULL OR next_run_at <= $1::timestamptz)
     ORDER BY next_run_at ASC NULLS FIRST LIMIT 20`,
    [now.toISOString()],
  );
  for (const routine of dueRoutines.rows) {
    try {
      await executeAgentRoutine(ctx, routine, { now });
      result.routineRuns += 1;
    } catch {
      // A routine failure is stored on the run when possible; keep the tick alive for other work.
    }
  }

  // 9. Email notifications for users who opted in.
  const pendingEmails = await db.query<{
    id: string;
    title: string;
    body: string;
    email: string;
    workspace_name: string;
  }>(
    `SELECT n.id, n.title, n.body, u.email, w.name AS workspace_name
     FROM notifications n
     JOIN users u ON u.id = n.user_id
     JOIN workspaces w ON w.id = n.workspace_id
     WHERE n.email_sent_at IS NULL
       AND COALESCE((u.notification_preferences->>'email')::boolean, false) = true
     ORDER BY n.created_at ASC LIMIT 20`,
  );
  const baseUrl = (config.webOrigin || config.publicUrl || "").replace(/\/+$/, "");
  for (const item of pendingEmails.rows) {
    const link = baseUrl ? `${baseUrl}/app/inbox` : "/app/inbox";
    const delivery = await sendEmail(config, {
      to: item.email,
      subject: `[Lume] ${item.title}`,
      text: `${item.title}\n\n${item.body || "You have a new notification in Lume Workspace."}\n\nWorkspace: ${item.workspace_name}\nOpen Lume: ${link}`,
    });
    await db.query("UPDATE notifications SET email_sent_at = now(), email_error = $2 WHERE id = $1", [
      item.id,
      delivery.sent ? null : (delivery.error ?? "Email delivery failed"),
    ]);
    if (delivery.sent) result.emailsSent += 1;
    else result.emailsFailed += 1;
  }

  // 10. Connected notification channels (Discord, Microsoft Teams, custom webhooks).
  const pendingChannelDeliveries = await db.query<{
    id: string;
    workspace_id: string;
    channel_id: string;
    attempts: number;
    provider: NotificationChannelProvider;
    url_enc: string;
    active: boolean;
    title: string;
    body: string;
    type: string;
    page_id: string | null;
    created_at: string;
  }>(
    `SELECT d.id, d.workspace_id, d.channel_id, d.attempts, c.provider, c.url_enc, c.active,
            n.title, n.body, n.type, n.page_id, n.created_at
     FROM notification_deliveries d
     JOIN notifications n ON n.id = d.notification_id
     JOIN notification_channels c ON c.id = d.channel_id
     WHERE d.status = 'pending'
     ORDER BY d.created_at ASC LIMIT 20`,
  );
  for (const delivery of pendingChannelDeliveries.rows) {
    if (!delivery.active) {
      await db.query("UPDATE notification_deliveries SET status = 'failed', last_error = $2 WHERE id = $1", [
        delivery.id,
        "Channel is disabled",
      ]);
      result.notificationChannelsFailed += 1;
      continue;
    }
    let sent = false;
    let error: string | null = null;
    try {
      const url = decryptSecret(config.signingSecret, delivery.url_enc);
      const deliveryResult = await sendNotificationChannelMessage(url, delivery.provider, {
        title: delivery.title,
        body: delivery.body,
        type: delivery.type,
        pageId: delivery.page_id,
        workspaceId: delivery.workspace_id,
        createdAt: new Date(delivery.created_at).toISOString(),
      });
      sent = deliveryResult.sent;
      error = deliveryResult.sent ? null : (deliveryResult.error ?? "Delivery failed");
    } catch (caught) {
      error = (caught as Error).message.slice(0, 200);
    }
    const attempts = delivery.attempts + 1;
    if (sent) {
      await db.query(
        "UPDATE notification_deliveries SET status = 'delivered', attempts = $2, delivered_at = now(), last_error = NULL WHERE id = $1",
        [delivery.id, attempts],
      );
      await db.query(
        "UPDATE notification_channels SET last_delivery_at = now(), last_error = NULL, updated_at = now() WHERE id = $1",
        [delivery.channel_id],
      );
      result.notificationChannelsDelivered += 1;
    } else {
      const finalAttempt = attempts >= NOTIFICATION_CHANNEL_MAX_ATTEMPTS;
      await db.query("UPDATE notification_deliveries SET status = $2, attempts = $3, last_error = $4 WHERE id = $1", [
        delivery.id,
        finalAttempt ? "failed" : "pending",
        attempts,
        error,
      ]);
      await db.query("UPDATE notification_channels SET last_error = $2, updated_at = now() WHERE id = $1", [
        delivery.channel_id,
        error,
      ]);
      result.notificationChannelsFailed += 1;
    }
  }

  return result;
}

let exclusiveTickQueue: Promise<unknown> = Promise.resolve();
const lastThrottledTick = new WeakMap<AppContext, number>();

/**
 * Runs a job tick exclusively across serverless instances using a PostgreSQL advisory lock.
 * Returns a skipped result if another instance is already running a tick.
 */
export async function runJobTickExclusive(
  ctx: AppContext,
  options: { fetchImpl?: typeof fetch; now?: Date } = {},
): Promise<JobTickResult> {
  const { db } = ctx;
  let locked = true;
  try {
    const lock = await db.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(918273645) AS locked");
    locked = Boolean(lock.rows[0]?.locked);
  } catch {
    // PGlite or a driver without advisory locks: the local queue below still serializes ticks per process.
  }
  if (!locked) {
    return {
      processedOutbox: 0,
      webhooksDelivered: 0,
      webhooksFailed: 0,
      webhooksDlq: 0,
      remindersSent: 0,
      jobsProcessed: 0,
      uploadsExpired: 0,
      retentionWorkspaces: 0,
      scheduledAutomations: 0,
      routineRuns: 0,
      emailsSent: 0,
      emailsFailed: 0,
      notificationChannelsDelivered: 0,
      notificationChannelsFailed: 0,
      skipped: true,
    };
  }
  try {
    return await runJobTick(ctx, options);
  } finally {
    if (locked) {
      await db.query("SELECT pg_advisory_unlock(918273645)").catch(() => undefined);
    }
  }
}

/** Throttled tick used by serverless heartbeats and cron so concurrent callers share one run. */
export async function runJobTickThrottled(ctx: AppContext, minIntervalMs = 10_000): Promise<JobTickResult> {
  const last = lastThrottledTick.get(ctx) ?? 0;
  if (Date.now() - last < minIntervalMs) {
    return {
      processedOutbox: 0,
      webhooksDelivered: 0,
      webhooksFailed: 0,
      webhooksDlq: 0,
      remindersSent: 0,
      jobsProcessed: 0,
      uploadsExpired: 0,
      retentionWorkspaces: 0,
      scheduledAutomations: 0,
      routineRuns: 0,
      emailsSent: 0,
      emailsFailed: 0,
      notificationChannelsDelivered: 0,
      notificationChannelsFailed: 0,
      skipped: true,
    };
  }
  lastThrottledTick.set(ctx, Date.now());
  const run = exclusiveTickQueue.then(() => runJobTickExclusive(ctx));
  exclusiveTickQueue = run.catch(() => undefined);
  return run;
}
