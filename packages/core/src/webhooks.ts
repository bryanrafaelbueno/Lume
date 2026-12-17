/** Webhook signing, verification and delivery policy (FUN-116, VFY-TC-019, VFY-TC-037). */

import { createHmac, timingSafeEqual } from "node:crypto";

export const WEBHOOK_EVENTS = [
  "page.created",
  "page.updated",
  "page.moved",
  "page.locked",
  "page.unlocked",
  "page.deleted",
  "page.restored",
  "page.content_updated",
  "database.created",
  "database.updated",
  "database.deleted",
  "data_source.created",
  "data_source.updated",
  "data_source.deleted",
  "data_source.content_updated",
  "view.created",
  "view.updated",
  "view.deleted",
  "comment.created",
  "comment.updated",
  "comment.deleted",
  "file.uploaded",
  "block.updated",
  "block.deleted",
  "permission.granted",
  "permission.revoked",
  "workspace.member_added",
  "workspace.member_removed",
  "automation.executed",
  "ai.session_completed",
  "webhook.test",
  "export.completed",
  "import.completed",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

export interface WebhookEnvelope<T = unknown> {
  id: string;
  type: WebhookEventType;
  workspace_id: string;
  created_at: string;
  attempt: number;
  data: T;
}

export interface WebhookHeaders {
  [key: string]: string | string[] | undefined;
}

export const WEBHOOK_TOLERANCE_SECONDS = 300;

export function buildWebhookEnvelope<T>(input: {
  id: string;
  type: WebhookEventType;
  workspaceId: string;
  data: T;
  attempt?: number;
  createdAt?: string;
}): WebhookEnvelope<T> {
  return {
    id: input.id,
    type: input.type,
    workspace_id: input.workspaceId,
    created_at: input.createdAt ?? new Date().toISOString(),
    attempt: input.attempt ?? 0,
    data: input.data,
  };
}

/** Signature scheme: `sha256=<hex(HMAC-SHA256(secret, `${timestamp}.${rawBody}`))>` (blueprint DEF-002). */
export function signWebhookPayload(secret: string, timestamp: string | number, rawBody: string): string {
  const message = `${timestamp}.${rawBody}`;
  return `sha256=${createHmac("sha256", secret).update(message).digest("hex")}`;
}

export interface VerifyWebhookOptions {
  now?: number;
  toleranceSeconds?: number;
  seenDeliveryIds?: Set<string>;
}

export interface WebhookVerification {
  valid: boolean;
  reason?: "missing_headers" | "invalid_timestamp" | "timestamp_out_of_tolerance" | "invalid_signature" | "replay";
  deliveryId?: string;
}

export function verifyWebhookSignature(
  headers: WebhookHeaders,
  rawBody: string,
  secret: string,
  options: VerifyWebhookOptions = {},
): WebhookVerification {
  const headerValue = (name: string): string | undefined => {
    const value = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  };
  const signature = headerValue("x-lume-signature");
  const timestamp = headerValue("x-lume-timestamp");
  const deliveryId = headerValue("x-lume-delivery");
  if (!signature || !timestamp) return { valid: false, reason: "missing_headers" };
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) return { valid: false, reason: "invalid_timestamp" };
  const now = options.now ?? Date.now();
  const tolerance = options.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (Math.abs(now / 1000 - timestampNumber) > tolerance) {
    return { valid: false, reason: "timestamp_out_of_tolerance" };
  }
  const expected = signWebhookPayload(secret, timestamp, rawBody);
  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(signature, "utf8");
  if (expectedBuffer.length !== actualBuffer.length || !timingSafeEqual(expectedBuffer, actualBuffer)) {
    return { valid: false, reason: "invalid_signature" };
  }
  if (deliveryId && options.seenDeliveryIds) {
    if (options.seenDeliveryIds.has(deliveryId)) return { valid: false, reason: "replay" };
    options.seenDeliveryIds.add(deliveryId);
  }
  return { valid: true, ...(deliveryId ? { deliveryId } : {}) };
}

export function validateWebhookUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "Invalid webhook URL";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "Webhook requires http(s)";
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === "169.254.169.254"
  ) {
    // SSRF protection: sandbox/test double endpoints may opt in explicitly via allowPrivate=true.
    return "Private webhook destination blocked (SSRF protection)";
  }
  return null;
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 8,
  baseDelayMs: 5_000,
  maxDelayMs: 3_600_000,
};

export function retryDelayMs(attempt: number, policy: RetryPolicy = DEFAULT_RETRY_POLICY): number {
  const exponent = Math.max(0, attempt - 1);
  const jitterFactor = 1 + ((attempt * 37) % 17) / 100;
  return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** exponent) * jitterFactor;
}

export function shouldRetry(attempt: number, policy: RetryPolicy = DEFAULT_RETRY_POLICY): boolean {
  return attempt < policy.maxAttempts;
}

export function nextAttemptAt(
  attempt: number,
  from: Date = new Date(),
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): string {
  return new Date(from.getTime() + retryDelayMs(attempt, policy)).toISOString();
}
