import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { createNotification } from "../src/lib/events";
import { runJobTick } from "../src/services/jobs";

let built: BuiltApp;
let fakeWebhook: http.Server;
let fakeWebhookUrl = "";
let failNextWebhookCalls = 0;
const received: Array<{ path: string; body: Record<string, unknown>; contentType: string }> = [];

beforeAll(async () => {
  fakeWebhook = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      if (failNextWebhookCalls > 0) {
        failNextWebhookCalls -= 1;
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("webhook exploded");
        return;
      }
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(body) as Record<string, unknown>;
      } catch {
        parsed = { raw: body };
      }
      received.push({
        path: req.url ?? "",
        body: parsed,
        contentType: String(req.headers["content-type"] ?? ""),
      });
      res.writeHead(204);
      res.end();
    });
  });
  await new Promise<void>((resolve) => fakeWebhook.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeWebhook.address();
  if (!address || typeof address === "string") throw new Error("missing fake webhook port");
  fakeWebhookUrl = `http://127.0.0.1:${address.port}`;
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "notification-channels-secret",
      webOrigin: "https://lume.example",
      allowPrivateWebhooks: true,
      mailProvider: "none",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeWebhook.close(() => resolve()));
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const email = `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Channel User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function createWorkspace(owner: { cookie: string; csrf: string }, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(owner),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string } }).workspace.id;
}

async function createChannel(
  owner: { cookie: string; csrf: string },
  workspaceId: string,
  payload: Record<string, unknown>,
) {
  return built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/notification-channels`,
    headers: headers(owner),
    payload,
  });
}

describe("Connected notification channels", () => {
  it("manages channels with admin access, URL validation, encrypted storage and audit", async () => {
    const owner = await register("channel-owner");
    const member = await register("channel-member");
    const workspaceId = await createWorkspace(owner, `Notification Channels WS ${Date.now()}`);
    const base = `/api/workspaces/${workspaceId}/notification-channels`;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);

    const memberList = await built.app.inject({
      method: "GET",
      url: base,
      headers: { cookie: member.cookie },
    });
    expect(memberList.statusCode).toBe(403);

    const invalidUrl = await createChannel(owner, workspaceId, {
      name: "Broken",
      provider: "discord",
      url: "ftp://example.com/hook",
    });
    expect(invalidUrl.statusCode).toBe(400);
    expect(invalidUrl.body).toContain("Webhook requires http(s)");

    const invalidProvider = await createChannel(owner, workspaceId, {
      name: "Slack attempt",
      provider: "slack",
      url: `${fakeWebhookUrl}/slack`,
    });
    expect(invalidProvider.statusCode).toBe(400);

    const commentsChannel = await createChannel(owner, workspaceId, {
      name: "Comments alerts",
      provider: "discord",
      url: `${fakeWebhookUrl}/discord-secret-token`,
      categories: ["comments"],
    });
    expect(commentsChannel.statusCode, commentsChannel.body).toBe(201);
    const first = (commentsChannel.json() as { channel: { id: string; urlHost: string; provider: string } }).channel;
    expect(first).toMatchObject({ provider: "discord", urlHost: "127.0.0.1" });
    expect(commentsChannel.body).not.toContain("discord-secret-token");
    const stored = await built.ctx.db.query<{ url_enc: string }>(
      "SELECT url_enc FROM notification_channels WHERE id = $1",
      [first.id],
    );
    expect(stored.rows[0]?.url_enc).toMatch(/^enc:v1:/);
    expect(stored.rows[0]?.url_enc).not.toContain("127.0.0.1");

    const teamsChannel = await createChannel(owner, workspaceId, {
      name: "Ops alerts",
      provider: "teams",
      url: `${fakeWebhookUrl}/teams-secret-token`,
      categories: ["sharing", "reminders"],
    });
    expect(teamsChannel.statusCode, teamsChannel.body).toBe(201);
    const second = (teamsChannel.json() as { channel: { id: string } }).channel;

    const listed = await built.app.inject({ method: "GET", url: base, headers: headers(owner) });
    expect(listed.statusCode, listed.body).toBe(200);
    const listBody = listed.json() as { channels: Array<{ id: string; name: string; urlHost: string }> };
    expect(listBody.channels).toHaveLength(2);
    expect(listed.body).not.toContain("secret-token");

    const emptyPatch = await built.app.inject({
      method: "PATCH",
      url: `${base}/${second.id}`,
      headers: headers(owner),
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);
    const missingPatch = await built.app.inject({
      method: "PATCH",
      url: `${base}/nch_missing`,
      headers: headers(owner),
      payload: { name: "Nope" },
    });
    expect(missingPatch.statusCode).toBe(404);

    const updated = await built.app.inject({
      method: "PATCH",
      url: `${base}/${second.id}`,
      headers: headers(owner),
      payload: { name: "Reminders only", active: false, categories: ["reminders"] },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(updated.json() as unknown).toMatchObject({
      channel: { id: second.id, name: "Reminders only", active: false, categories: ["reminders"] },
    });

    const tested = await built.app.inject({
      method: "POST",
      url: `${base}/${first.id}/test`,
      headers: headers(owner),
    });
    expect(tested.statusCode, tested.body).toBe(200);
    expect(tested.json() as unknown).toMatchObject({ delivered: true, error: null });
    expect(received).toHaveLength(1);
    expect(received[0]?.path).toBe("/discord-secret-token");
    expect(received[0]?.contentType).toContain("application/json");
    expect(String(received[0]?.body.content ?? "")).toContain("Test notification");

    const teamsTest = await built.app.inject({
      method: "POST",
      url: `${base}/${second.id}/test`,
      headers: headers(owner),
    });
    expect(teamsTest.statusCode, teamsTest.body).toBe(200);
    expect(teamsTest.json() as unknown).toMatchObject({ delivered: true, error: null });
    expect(received).toHaveLength(2);
    expect(received[1]?.path).toBe("/teams-secret-token");
    expect(received[1]?.body).toMatchObject({ "@type": "MessageCard", title: "Test notification" });

    failNextWebhookCalls = 1;
    const failedTest = await built.app.inject({
      method: "POST",
      url: `${base}/${second.id}/test`,
      headers: headers(owner),
    });
    expect(failedTest.statusCode, failedTest.body).toBe(200);
    const failedBody = failedTest.json() as { delivered: boolean; error: string | null };
    expect(failedBody.delivered).toBe(false);
    expect(failedBody.error).toContain("HTTP 500");
    const failedChannel = await built.ctx.db.query<{ last_error: string | null }>(
      "SELECT last_error FROM notification_channels WHERE id = $1",
      [second.id],
    );
    expect(failedChannel.rows[0]?.last_error).toContain("HTTP 500");

    const removed = await built.app.inject({
      method: "DELETE",
      url: `${base}/${second.id}`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterDelete = await built.app.inject({ method: "GET", url: base, headers: headers(owner) });
    expect((afterDelete.json() as { channels: unknown[] }).channels).toHaveLength(1);

    const audit = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE workspace_id = $1 AND action LIKE 'notification_channel.%' ORDER BY created_at ASC",
      [workspaceId],
    );
    const actions = audit.rows.map((row) => row.action);
    expect(actions).toContain("notification_channel.created");
    expect(actions).toContain("notification_channel.updated");
    expect(actions).toContain("notification_channel.tested");
    expect(actions).toContain("notification_channel.deleted");
  });

  it("blocks private webhook destinations when private webhooks are disabled", async () => {
    const publicApp = await buildApp({
      config: {
        nodeEnv: "test",
        signingSecret: "notification-channels-public-secret",
        mailProvider: "none",
        aiProvider: "none",
        allowPrivateWebhooks: false,
      },
      memoryDb: true,
    });
    try {
      const reg = await publicApp.app.inject({
        method: "POST",
        url: "/api/auth/register",
        payload: {
          email: `channel-private-${Date.now()}@example.com`,
          name: "Private Check",
          password: "StrongPassword123",
        },
      });
      const setCookie = reg.headers["set-cookie"];
      const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
      const csrf = (reg.json() as { csrfToken: string }).csrfToken;
      const ws = await publicApp.app.inject({
        method: "POST",
        url: "/api/workspaces",
        headers: { cookie, "x-csrf-token": csrf },
        payload: { name: "Private Notification WS" },
      });
      const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
      const blocked = await publicApp.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/notification-channels`,
        headers: { cookie, "x-csrf-token": csrf },
        payload: { name: "Local blocked", provider: "generic", url: "http://127.0.0.1:9999/hook" },
      });
      expect(blocked.statusCode).toBe(400);
      expect(blocked.body).toContain("Private webhook destination blocked");
      const publicUrl = await publicApp.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/notification-channels`,
        headers: { cookie, "x-csrf-token": csrf },
        payload: { name: "Public webhook", provider: "generic", url: "https://hooks.example.com/lume" },
      });
      expect(publicUrl.statusCode, publicUrl.body).toBe(201);
    } finally {
      await publicApp.close();
    }
  });

  it("delivers matching notifications with category filters, retries and error tracking", async () => {
    received.length = 0;
    failNextWebhookCalls = 0;
    const owner = await register("channel-delivery-owner");
    const member = await register("channel-delivery-member");
    const workspaceId = await createWorkspace(owner, `Notification Delivery WS ${Date.now()}`);
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Channel Discussion", text: "Discuss here" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const shared = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(shared.statusCode, shared.body).toBe(200);

    const commentsChannel = await createChannel(owner, workspaceId, {
      name: "Comment Discord",
      provider: "discord",
      url: `${fakeWebhookUrl}/comments`,
      categories: ["comments"],
    });
    expect(commentsChannel.statusCode, commentsChannel.body).toBe(201);
    const commentsChannelId = (commentsChannel.json() as { channel: { id: string } }).channel.id;
    const sharingChannel = await createChannel(owner, workspaceId, {
      name: "Sharing webhook",
      provider: "generic",
      url: `${fakeWebhookUrl}/sharing`,
      categories: ["sharing"],
    });
    expect(sharingChannel.statusCode, sharingChannel.body).toBe(201);

    // Drain setup notifications (page share) so the assertions below only see comment activity.
    await runJobTick(built.ctx);
    received.length = 0;

    const comment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Hello connected channel" },
    });
    expect(comment.statusCode, comment.body).toBe(201);
    const firstTick = await runJobTick(built.ctx);
    expect(firstTick).toMatchObject({ notificationChannelsDelivered: 1, notificationChannelsFailed: 0 });
    expect(received).toHaveLength(1);
    expect(received[0]?.path).toBe("/comments");
    expect(String(received[0]?.body.content ?? "")).toContain("Hello connected channel");
    expect(received[0]?.body).not.toHaveProperty("title");

    const secondTick = await runJobTick(built.ctx);
    expect(secondTick).toMatchObject({ notificationChannelsDelivered: 0, notificationChannelsFailed: 0 });
    expect(received).toHaveLength(1);

    const channelRow = await built.ctx.db.query<{ last_delivery_at: string | null; last_error: string | null }>(
      "SELECT last_delivery_at, last_error FROM notification_channels WHERE id = $1",
      [commentsChannelId],
    );
    expect(channelRow.rows[0]?.last_delivery_at).toBeTruthy();
    expect(channelRow.rows[0]?.last_error).toBeNull();

    // Category routing: a sharing notification reaches only the sharing webhook.
    await createNotification(built.ctx.db, {
      workspaceId,
      userId: owner.userId,
      type: "share",
      title: "Page shared",
      body: "A page was shared with you",
      pageId,
    });
    const sharingTick = await runJobTick(built.ctx);
    expect(sharingTick).toMatchObject({ notificationChannelsDelivered: 1, notificationChannelsFailed: 0 });
    expect(received).toHaveLength(2);
    expect(received[1]?.path).toBe("/sharing");
    expect(received[1]?.body).toMatchObject({
      title: "Page shared",
      body: "A page was shared with you",
      type: "share",
      pageId,
      workspaceId,
    });

    // Disabled channels receive nothing.
    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/notification-channels/${commentsChannelId}`,
      headers: headers(owner),
      payload: { active: false },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const mutedComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Comment while channel is disabled" },
    });
    expect(mutedComment.statusCode, mutedComment.body).toBe(201);
    const disabledTick = await runJobTick(built.ctx);
    expect(disabledTick).toMatchObject({ notificationChannelsDelivered: 0, notificationChannelsFailed: 0 });
    expect(received).toHaveLength(2);

    await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}/notification-channels/${commentsChannelId}`,
      headers: headers(owner),
      payload: { active: true },
    });

    // Provider failures retry up to 3 attempts, then mark the delivery as failed.
    failNextWebhookCalls = 3;
    const retryComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Comment that needs retries" },
    });
    expect(retryComment.statusCode, retryComment.body).toBe(201);
    const firstFailure = await runJobTick(built.ctx);
    expect(firstFailure).toMatchObject({ notificationChannelsDelivered: 0, notificationChannelsFailed: 1 });
    const deliveryAfterFirst = await built.ctx.db.query<{
      status: string;
      attempts: number;
      last_error: string | null;
    }>(
      "SELECT status, attempts, last_error FROM notification_deliveries WHERE channel_id = $1 ORDER BY created_at DESC LIMIT 1",
      [commentsChannelId],
    );
    expect(deliveryAfterFirst.rows[0]).toMatchObject({ status: "pending", attempts: 1 });
    expect(deliveryAfterFirst.rows[0]?.last_error).toContain("HTTP 500");
    await runJobTick(built.ctx);
    const thirdTick = await runJobTick(built.ctx);
    expect(thirdTick).toMatchObject({ notificationChannelsDelivered: 0, notificationChannelsFailed: 1 });
    const deliveryAfterThird = await built.ctx.db.query<{ status: string; attempts: number }>(
      "SELECT status, attempts FROM notification_deliveries WHERE channel_id = $1 ORDER BY created_at DESC LIMIT 1",
      [commentsChannelId],
    );
    expect(deliveryAfterThird.rows[0]).toMatchObject({ status: "failed", attempts: 3 });
    const failedChannel = await built.ctx.db.query<{ last_error: string | null }>(
      "SELECT last_error FROM notification_channels WHERE id = $1",
      [commentsChannelId],
    );
    expect(failedChannel.rows[0]?.last_error).toContain("HTTP 500");
    const afterFailureTick = await runJobTick(built.ctx);
    expect(afterFailureTick).toMatchObject({ notificationChannelsDelivered: 0, notificationChannelsFailed: 0 });

    // A later successful delivery clears the channel error.
    const recoveredComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Comment after recovery" },
    });
    expect(recoveredComment.statusCode, recoveredComment.body).toBe(201);
    const recoveredTick = await runJobTick(built.ctx);
    expect(recoveredTick).toMatchObject({ notificationChannelsDelivered: 1, notificationChannelsFailed: 0 });
    const recoveredChannel = await built.ctx.db.query<{ last_error: string | null }>(
      "SELECT last_error FROM notification_channels WHERE id = $1",
      [commentsChannelId],
    );
    expect(recoveredChannel.rows[0]?.last_error).toBeNull();

    // Users who muted the category get no notification and therefore no channel delivery.
    await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { comments: false } },
    });
    const countBefore = received.length;
    const mutedPreferenceComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Comment while owner muted comments" },
    });
    expect(mutedPreferenceComment.statusCode, mutedPreferenceComment.body).toBe(201);
    const mutedPreferenceTick = await runJobTick(built.ctx);
    expect(mutedPreferenceTick).toMatchObject({ notificationChannelsDelivered: 0, notificationChannelsFailed: 0 });
    expect(received).toHaveLength(countBefore);
  });
});
