import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { runJobTick } from "../src/services/jobs";

let built: BuiltApp;
let fakeResend: http.Server;
let resendBaseUrl = "";
let failNextEmail = false;
const sentEmails: Array<{ to: string[]; subject: string; text: string }> = [];

beforeAll(async () => {
  fakeResend = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      if (req.method === "POST" && req.url === "/emails") {
        const parsed = JSON.parse(body) as { to?: string[]; subject?: string; text?: string };
        if (failNextEmail) {
          failNextEmail = false;
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "Test provider failure" }));
          return;
        }
        sentEmails.push({ to: parsed.to ?? [], subject: parsed.subject ?? "", text: parsed.text ?? "" });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: `email_${sentEmails.length}` }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => fakeResend.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeResend.address();
  if (!address || typeof address === "string") throw new Error("missing fake resend port");
  resendBaseUrl = `http://127.0.0.1:${address.port}`;
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "product-update-emails-secret",
      webOrigin: "https://lume.example",
      mailProvider: "resend",
      resendApiKey: "re_test_key",
      resendBaseUrl,
      mailFrom: "Lume <no-reply@example.com>",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeResend.close(() => resolve()));
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(app: BuiltApp, prefix: string, name = "Product Update User") {
  const stamp = Date.now();
  const email = `${prefix}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await app.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

async function createWorkspace(app: BuiltApp, owner: { cookie: string; csrf: string }, name: string) {
  const response = await app.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(owner),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string } }).workspace.id;
}

async function inviteMember(
  app: BuiltApp,
  owner: { cookie: string; csrf: string },
  member: { cookie: string; csrf: string; email: string },
  workspaceId: string,
) {
  const invite = await app.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/invitations`,
    headers: headers(owner),
    payload: { email: member.email, role: "member" },
  });
  expect(invite.statusCode, invite.body).toBe(201);
  const accepted = await app.app.inject({
    method: "POST",
    url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
    headers: headers(member),
  });
  expect(accepted.statusCode, accepted.body).toBe(200);
}

async function setProductUpdateEmails(app: BuiltApp, user: { cookie: string; csrf: string }, enabled: boolean) {
  const response = await app.app.inject({
    method: "PATCH",
    url: "/api/users/me",
    headers: headers(user),
    payload: { notificationPreferences: { productUpdateEmails: enabled } },
  });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as { user: { notificationPreferences: { productUpdateEmails: boolean } } }).user
    .notificationPreferences.productUpdateEmails;
}

describe("Product update emails", () => {
  it("queues campaigns only for opted-in members and sends them through the job tick with real delivery results", async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    const owner = await register(built, "product-update-owner", "Product Update Owner");
    const optIn = await register(built, "product-update-in", "Product Update Opt In");
    const optOut = await register(built, "product-update-out", "Product Update Opt Out");
    const workspaceId = await createWorkspace(built, owner, `Product Updates WS ${Date.now()}`);
    await inviteMember(built, owner, optIn, workspaceId);
    await inviteMember(built, owner, optOut, workspaceId);

    const invalidFlag = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { productUpdateEmails: "yes" } },
    });
    expect(invalidFlag.statusCode).toBe(400);
    expect(await setProductUpdateEmails(built, optIn, true)).toBe(true);
    expect(await setProductUpdateEmails(built, optOut, false)).toBe(false);

    const memberList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(optIn),
    });
    expect(memberList.statusCode).toBe(403);
    const memberSend = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(optIn),
      payload: { subject: "Member attempt", body: "Should not send." },
    });
    expect(memberSend.statusCode).toBe(403);

    const invalidInput = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: { subject: " ", body: "Body" },
    });
    expect(invalidInput.statusCode).toBe(400);

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: {
        subject: "New image attachments",
        body: "Lume now supports image attachments in AI chat.",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const campaign = (
      created.json() as {
        campaign: { id: string; recipientCount: number; pendingCount: number; sentCount: number; failedCount: number };
      }
    ).campaign;
    expect(campaign).toMatchObject({ recipientCount: 1, pendingCount: 1, sentCount: 0, failedCount: 0 });

    const listed = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json()).toMatchObject({
      emailConfigured: true,
      campaigns: [{ id: campaign.id, recipientCount: 1, pendingCount: 1, sentCount: 0, failedCount: 0 }],
    });

    sentEmails.length = 0;
    const tick = await runJobTick(built.ctx);
    expect(tick.productUpdatesSent).toBe(1);
    expect(tick.productUpdatesFailed).toBe(0);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toEqual([optIn.email]);
    expect(sentEmails[0]?.subject).toBe("[Lume] New image attachments");
    expect(sentEmails[0]?.text).toContain("Lume now supports image attachments in AI chat.");
    expect(sentEmails[0]?.text).toContain("https://lume.example/app/settings?tab=notifications");
    expect(sentEmails.some((email) => email.to.includes(optOut.email))).toBe(false);

    const secondTick = await runJobTick(built.ctx);
    expect(secondTick.productUpdatesSent).toBe(0);
    expect(sentEmails).toHaveLength(1);

    const afterSend = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
    });
    expect(
      (
        afterSend.json() as { campaigns: Array<{ id: string; sentCount: number; pendingCount: number }> }
      ).campaigns.find((item) => item.id === campaign.id),
    ).toMatchObject({ sentCount: 1, pendingCount: 0, failedCount: 0 });

    await setProductUpdateEmails(built, owner, true);
    failNextEmail = true;
    const failureCampaignResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: { subject: "Reliability update", body: "We improved background jobs." },
    });
    expect(failureCampaignResponse.statusCode, failureCampaignResponse.body).toBe(201);
    const failureCampaign = (failureCampaignResponse.json() as { campaign: { id: string; recipientCount: number } })
      .campaign;
    expect(failureCampaign.recipientCount).toBe(2);
    const failureTick = await runJobTick(built.ctx);
    expect(failureTick.productUpdatesSent).toBe(1);
    expect(failureTick.productUpdatesFailed).toBe(1);
    const failedRows = await built.ctx.db.query<{ status: string; error: string | null; attempts: number }>(
      "SELECT status, error, attempts FROM product_update_deliveries WHERE campaign_id = $1 ORDER BY status",
      [failureCampaign.id],
    );
    expect(failedRows.rows.map((row) => row.status).sort()).toEqual(["failed", "sent"]);
    expect(failedRows.rows.every((row) => row.attempts === 1)).toBe(true);
    expect(failedRows.rows.find((row) => row.status === "failed")?.error).toContain("Resend error (500)");

    const retryTick = await runJobTick(built.ctx);
    expect(retryTick.productUpdatesSent).toBe(0);
    expect(retryTick.productUpdatesFailed).toBe(0);

    await setProductUpdateEmails(built, owner, false);
    await setProductUpdateEmails(built, optIn, false);
    const noRecipients = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: { subject: "Nobody opted in", body: "Should be rejected." },
    });
    expect(noRecipients.statusCode).toBe(400);
    expect(noRecipients.body).toContain("No workspace members have enabled product update emails");
  });

  it("reports email configuration status and refuses to queue when email delivery is not configured", async () => {
    const local = await buildApp({
      config: { nodeEnv: "test", signingSecret: "product-update-no-mail", mailProvider: "none", aiProvider: "none" },
      memoryDb: true,
    });
    try {
      const owner = await register(local, "product-update-nomail", "No Mail Owner");
      const workspaceId = await createWorkspace(local, owner, `Product Updates No Mail ${Date.now()}`);
      const listed = await local.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/product-updates`,
        headers: { cookie: owner.cookie },
      });
      expect(listed.statusCode, listed.body).toBe(200);
      expect(listed.json()).toEqual({ emailConfigured: false, campaigns: [] });
      const send = await local.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/product-updates`,
        headers: headers(owner),
        payload: { subject: "No transport", body: "Cannot be sent." },
      });
      expect(send.statusCode).toBe(400);
      expect(send.body).toContain("Email delivery is not configured on this server.");
    } finally {
      await local.close();
    }
  });

  it("lists delivery details and retries failed deliveries back through the job tick", async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    const owner = await register(built, "product-update-retry-owner", "Retry Owner");
    const member = await register(built, "product-update-retry-member", "Retry Member");
    const workspaceId = await createWorkspace(built, owner, `Product Update Retry WS ${Date.now()}`);
    await inviteMember(built, owner, member, workspaceId);
    await setProductUpdateEmails(built, owner, true);
    await setProductUpdateEmails(built, member, true);
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: { subject: "Retry campaign", body: "Delivery retry body." },
    });
    expect(created.statusCode, created.body).toBe(201);
    const campaignId = (created.json() as { campaign: { id: string } }).campaign.id;

    const otherWorkspaceId = await createWorkspace(built, owner, `Product Update Other WS ${Date.now()}`);
    const crossDeliveries = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${otherWorkspaceId}/product-updates/${campaignId}/deliveries`,
      headers: headers(owner),
    });
    expect(crossDeliveries.statusCode).toBe(404);
    const memberDeliveries = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/deliveries`,
      headers: headers(member),
    });
    expect(memberDeliveries.statusCode).toBe(403);

    failNextEmail = true;
    sentEmails.length = 0;
    const firstTick = await runJobTick(built.ctx);
    expect(firstTick.productUpdatesSent).toBe(1);
    expect(firstTick.productUpdatesFailed).toBe(1);
    expect(sentEmails).toHaveLength(1);

    const details = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/deliveries`,
      headers: headers(owner),
    });
    expect(details.statusCode, details.body).toBe(200);
    const detailsBody = details.json() as {
      campaign: { recipientCount: number; sentCount: number; failedCount: number; pendingCount: number };
      deliveries: Array<{ id: string; email: string; status: string; error: string | null; attempts: number }>;
    };
    expect(detailsBody.campaign).toMatchObject({
      recipientCount: 2,
      sentCount: 1,
      failedCount: 1,
      pendingCount: 0,
    });
    expect(detailsBody.deliveries).toHaveLength(2);
    const failedDelivery = detailsBody.deliveries.find((delivery) => delivery.status === "failed");
    expect(failedDelivery?.error).toContain("Resend error (500)");
    expect(failedDelivery?.attempts).toBe(1);

    const memberRetry = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/retry`,
      headers: headers(member),
      payload: {},
    });
    expect(memberRetry.statusCode).toBe(403);
    const retry = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/retry`,
      headers: headers(owner),
      payload: {},
    });
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json()).toEqual({ retried: 1 });
    const audit = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE workspace_id = $1 AND action = 'product_update.retry_queued'",
      [workspaceId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);

    const retriedDetails = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/deliveries`,
      headers: headers(owner),
    });
    const retriedBody = retriedDetails.json() as {
      campaign: { sentCount: number; failedCount: number; pendingCount: number };
      deliveries: Array<{ email: string; status: string; attempts: number; error: string | null }>;
    };
    expect(retriedBody.campaign).toMatchObject({ sentCount: 1, failedCount: 0, pendingCount: 1 });
    expect(retriedBody.deliveries.filter((delivery) => delivery.status === "pending")).toHaveLength(1);
    expect(retriedBody.deliveries.every((delivery) => delivery.error === null)).toBe(true);

    const secondTick = await runJobTick(built.ctx);
    expect(secondTick.productUpdatesSent).toBe(1);
    expect(secondTick.productUpdatesFailed).toBe(0);
    expect(sentEmails).toHaveLength(2);
    const finalDetails = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/deliveries`,
      headers: headers(owner),
    });
    const finalBody = finalDetails.json() as {
      campaign: { sentCount: number; failedCount: number; pendingCount: number };
      deliveries: Array<{ status: string; attempts: number }>;
    };
    expect(finalBody.campaign).toMatchObject({ sentCount: 2, failedCount: 0, pendingCount: 0 });
    expect(finalBody.deliveries.every((delivery) => delivery.status === "sent")).toBe(true);
    expect(finalBody.deliveries.some((delivery) => delivery.attempts === 2)).toBe(true);

    const noMoreRetry = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${campaignId}/retry`,
      headers: headers(owner),
      payload: {},
    });
    expect(noMoreRetry.statusCode).toBe(400);
    expect(noMoreRetry.body).toContain("No failed deliveries to retry");
  });

  it("holds scheduled campaigns until the scheduled time and cancels pending deliveries", async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    const owner = await register(built, "product-update-schedule-owner", "Schedule Owner");
    const member = await register(built, "product-update-schedule-member", "Schedule Member");
    const workspaceId = await createWorkspace(built, owner, `Product Update Schedule WS ${Date.now()}`);
    await inviteMember(built, owner, member, workspaceId);
    await setProductUpdateEmails(built, owner, true);
    await setProductUpdateEmails(built, member, true);
    sentEmails.length = 0;

    const past = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: {
        subject: "Past campaign",
        body: "Cannot schedule in the past.",
        scheduledAt: new Date(Date.now() - 60_000).toISOString(),
      },
    });
    expect(past.statusCode).toBe(400);
    expect(past.body).toContain("Scheduled time must be in the future");
    const invalidDate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: { subject: "Bad date", body: "Invalid date.", scheduledAt: "not-a-date" },
    });
    expect(invalidDate.statusCode).toBe(400);
    expect(invalidDate.body).toContain("Invalid scheduled time");

    const scheduledIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const scheduledResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: {
        subject: "Scheduled campaign",
        body: "Held until the scheduled time.",
        scheduledAt: scheduledIso,
      },
    });
    expect(scheduledResponse.statusCode, scheduledResponse.body).toBe(201);
    const scheduledCampaign = (
      scheduledResponse.json() as {
        campaign: { id: string; scheduledAt: string | null; recipientCount: number; pendingCount: number };
      }
    ).campaign;
    expect(scheduledCampaign.scheduledAt).toBe(scheduledIso);
    expect(scheduledCampaign.recipientCount).toBe(2);
    expect(scheduledCampaign.pendingCount).toBe(2);

    const earlyTick = await runJobTick(built.ctx);
    expect(earlyTick.productUpdatesSent).toBe(0);
    expect(sentEmails).toHaveLength(0);

    const dueTick = await runJobTick(built.ctx, { now: new Date(Date.now() + 2 * 60 * 60 * 1000) });
    expect(dueTick.productUpdatesSent).toBe(2);
    expect(sentEmails).toHaveLength(2);

    const cancelScheduled = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates`,
      headers: headers(owner),
      payload: {
        subject: "Campaign to cancel",
        body: "Will be canceled before sending.",
        scheduledAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
      },
    });
    expect(cancelScheduled.statusCode, cancelScheduled.body).toBe(201);
    const cancelCampaignId = (cancelScheduled.json() as { campaign: { id: string } }).campaign.id;
    const memberCancel = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${cancelCampaignId}/cancel`,
      headers: headers(member),
      payload: {},
    });
    expect(memberCancel.statusCode).toBe(403);
    const canceled = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${cancelCampaignId}/cancel`,
      headers: headers(owner),
      payload: {},
    });
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.json()).toEqual({ canceled: 2 });
    const audit = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM audit_logs WHERE workspace_id = $1 AND action = 'product_update.canceled'",
      [workspaceId],
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);

    const canceledDetails = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/product-updates/${cancelCampaignId}/deliveries`,
      headers: headers(owner),
    });
    const canceledBody = canceledDetails.json() as {
      campaign: {
        canceledAt: string | null;
        recipientCount: number;
        sentCount: number;
        failedCount: number;
        pendingCount: number;
        canceledCount: number;
      };
      deliveries: Array<{ status: string }>;
    };
    expect(canceledBody.campaign).toMatchObject({
      recipientCount: 2,
      sentCount: 0,
      failedCount: 0,
      pendingCount: 0,
      canceledCount: 2,
    });
    expect(canceledBody.campaign.canceledAt).toBeTruthy();
    expect(canceledBody.deliveries.map((delivery) => delivery.status)).toEqual(["canceled", "canceled"]);

    const canceledTick = await runJobTick(built.ctx, { now: new Date(Date.now() + 4 * 60 * 60 * 1000) });
    expect(canceledTick.productUpdatesSent).toBe(0);
    expect(canceledTick.productUpdatesFailed).toBe(0);
    expect(sentEmails).toHaveLength(2);

    const retryCanceled = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${cancelCampaignId}/retry`,
      headers: headers(owner),
      payload: {},
    });
    expect(retryCanceled.statusCode).toBe(400);
    expect(retryCanceled.body).toContain("Canceled product updates cannot be retried");
    const cancelAgain = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/${cancelCampaignId}/cancel`,
      headers: headers(owner),
      payload: {},
    });
    expect(cancelAgain.statusCode).toBe(400);
    expect(cancelAgain.body).toContain("already canceled");
    const missingCancel = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/product-updates/pup_missing/cancel`,
      headers: headers(owner),
      payload: {},
    });
    expect(missingCancel.statusCode).toBe(404);
  });
});
