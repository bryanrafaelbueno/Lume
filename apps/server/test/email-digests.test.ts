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
        sentEmails.push({
          to: parsed.to ?? [],
          subject: parsed.subject ?? "",
          text: parsed.text ?? "",
        });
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
      signingSecret: "email-digests-secret",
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

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const email = `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Digest User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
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

async function inviteMember(
  owner: { cookie: string; csrf: string },
  member: { cookie: string; csrf: string; email: string },
  workspaceId: string,
) {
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
}

describe("Scheduled email digests", () => {
  it("validates digest preferences and sends page updates and workspace digests once per period", async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    const owner = await register("digest-owner");
    const member = await register("digest-member");
    const workspaceName = `Email Digests WS ${Date.now()}`;
    const workspaceId = await createWorkspace(owner, workspaceName);
    await inviteMember(owner, member, workspaceId);

    const invalidFrequency = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { digestFrequency: "monthly" } },
    });
    expect(invalidFrequency.statusCode).toBe(400);
    const invalidFlag = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { pageUpdatesEmail: "yes" } },
    });
    expect(invalidFlag.statusCode).toBe(400);

    const ownerPrefs = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: {
        notificationPreferences: {
          pageUpdatesEmail: true,
          workspaceDigestEmail: true,
          digestFrequency: "daily",
        },
      },
    });
    expect(ownerPrefs.statusCode, ownerPrefs.body).toBe(200);
    expect(
      (ownerPrefs.json() as { user: { notificationPreferences: Record<string, unknown> } }).user
        .notificationPreferences,
    ).toMatchObject({
      comments: true,
      email: false,
      pageUpdatesEmail: true,
      workspaceDigestEmail: true,
      digestFrequency: "daily",
    });
    const memberPrefs = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(member),
      payload: { notificationPreferences: { pageUpdatesEmail: true, digestFrequency: "weekly" } },
    });
    expect(memberPrefs.statusCode, memberPrefs.body).toBe(200);

    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Roadmap", text: "Initial plan" },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const shared = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(shared.statusCode, shared.body).toBe(200);
    const followed = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/follow`,
      headers: headers(member),
      payload: { mode: "all" },
    });
    expect(followed.statusCode, followed.body).toBe(200);
    const comment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Kickoff notes for the team" },
    });
    expect(comment.statusCode, comment.body).toBe(201);
    sentEmails.length = 0;

    const firstTick = await runJobTick(built.ctx, { now: new Date() });
    expect(firstTick).toMatchObject({ digestsSent: 3, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(3);
    const ownerPageEmail = sentEmails.find(
      (email) => email.to.includes(owner.email) && email.subject === `[Lume] Page updates in ${workspaceName}`,
    );
    const ownerDigestEmail = sentEmails.find(
      (email) => email.to.includes(owner.email) && email.subject === `[Lume] Workspace digest for ${workspaceName}`,
    );
    const memberPageEmail = sentEmails.find(
      (email) => email.to.includes(member.email) && email.subject === `[Lume] Page updates in ${workspaceName}`,
    );
    expect(ownerPageEmail?.text).toContain("Roadmap");
    expect(ownerPageEmail?.text).toContain(`https://lume.example/app/page/${pageId}`);
    expect(ownerPageEmail?.text).toContain("Open Lume: https://lume.example/app/inbox");
    expect(ownerDigestEmail?.text).toContain("Pages updated:");
    expect(ownerDigestEmail?.text).toContain("Roadmap");
    expect(ownerDigestEmail?.text).toContain("Recent comments:");
    expect(ownerDigestEmail?.text).toContain("Kickoff notes for the team");
    expect(memberPageEmail?.text).toContain("Roadmap");

    const duplicateTick = await runJobTick(built.ctx, { now: new Date(Date.now() + 60 * 60 * 1000) });
    expect(duplicateTick).toMatchObject({ digestsSent: 0, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(3);

    // Simulate one day passing for the owner (daily) and only one day for the member (weekly).
    await built.ctx.db.query(
      "UPDATE email_digests SET created_at = now() - interval '25 hours', window_end = now() - interval '1 minute', sent_at = now() - interval '25 hours'",
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    const updatedPage = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
      payload: { title: "Roadmap v2" },
    });
    expect(updatedPage.statusCode, updatedPage.body).toBe(200);
    const dayTwoTick = await runJobTick(built.ctx, { now: new Date() });
    expect(dayTwoTick).toMatchObject({ digestsSent: 2, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(5);
    const updatedOwnerEmails = sentEmails.slice(3);
    expect(
      updatedOwnerEmails.some((email) => email.to.includes(owner.email) && email.text.includes("Roadmap v2")),
    ).toBe(true);
    expect(updatedOwnerEmails.some((email) => email.to.includes(member.email))).toBe(false);

    // Simulate more than a week passing: the member's weekly digest is now due.
    await built.ctx.db.query(
      "UPDATE email_digests SET created_at = now() - interval '8 days', window_end = now() - interval '8 days' WHERE user_id = $1",
      [member.userId],
    );
    const weekTick = await runJobTick(built.ctx, { now: new Date() });
    expect(weekTick).toMatchObject({ digestsSent: 1, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(6);
    expect(sentEmails[5]?.to).toEqual([member.email]);
    expect(sentEmails[5]?.text).toContain("Roadmap v2");
  });

  it("records digest delivery failures and retries them after one hour", async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    const owner = await register("digest-retry-owner");
    const workspaceName = `Digest Retry WS ${Date.now()}`;
    const workspaceId = await createWorkspace(owner, workspaceName);
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Failure doc", text: "Content" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const prefs = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { workspaceDigestEmail: true, digestFrequency: "daily" } },
    });
    expect(prefs.statusCode, prefs.body).toBe(200);

    failNextEmail = true;
    const failedTick = await runJobTick(built.ctx, { now: new Date() });
    expect(failedTick).toMatchObject({ digestsSent: 0, digestsFailed: 1 });
    expect(sentEmails).toHaveLength(0);
    const failedRow = await built.ctx.db.query<{ status: string; error: string | null; item_count: number }>(
      "SELECT status, error, item_count FROM email_digests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
      [owner.userId],
    );
    expect(failedRow.rows[0]).toMatchObject({ status: "failed", item_count: 1 });
    expect(failedRow.rows[0]?.error).toContain("Test provider failure");

    const tooSoonTick = await runJobTick(built.ctx, { now: new Date() });
    expect(tooSoonTick).toMatchObject({ digestsSent: 0, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(0);

    await built.ctx.db.query(
      "UPDATE email_digests SET created_at = now() - interval '2 hours' WHERE user_id = $1 AND status = 'failed'",
      [owner.userId],
    );
    const retryTick = await runJobTick(built.ctx, { now: new Date() });
    expect(retryTick).toMatchObject({ digestsSent: 1, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.subject).toBe(`[Lume] Workspace digest for ${workspaceName}`);
    expect(sentEmails[0]?.text).toContain("Failure doc");
    const retriedRow = await built.ctx.db.query<{ status: string; error: string | null }>(
      "SELECT status, error FROM email_digests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
      [owner.userId],
    );
    expect(retriedRow.rows[0]).toMatchObject({ status: "sent", error: null });
  });

  it("respects workspace settings that disable digest emails for members", async () => {
    sentEmails.length = 0;
    failNextEmail = false;
    const owner = await register("digest-governance-owner");
    const member = await register("digest-governance-member");
    const workspaceName = `Digest Governance WS ${Date.now()}`;
    const workspaceId = await createWorkspace(owner, workspaceName);
    await inviteMember(owner, member, workspaceId);
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Governance doc", text: "Content" },
    });
    expect(page.statusCode, page.body).toBe(201);
    for (const session of [owner, member]) {
      const prefs = await built.app.inject({
        method: "PATCH",
        url: "/api/users/me",
        headers: headers(session),
        payload: {
          notificationPreferences: {
            pageUpdatesEmail: true,
            workspaceDigestEmail: true,
            digestFrequency: "daily",
          },
        },
      });
      expect(prefs.statusCode, prefs.body).toBe(200);
    }
    const invalid = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowWorkspaceDigestEmails: "yes" } },
    });
    expect(invalid.statusCode).toBe(400);

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowPageUpdateEmails: false, allowWorkspaceDigestEmails: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    expect((disabled.json() as { workspace: { settings: Record<string, unknown> } }).workspace.settings).toMatchObject({
      allowPageUpdateEmails: false,
      allowWorkspaceDigestEmails: false,
    });

    sentEmails.length = 0;
    const disabledTick = await runJobTick(built.ctx, { now: new Date() });
    expect(disabledTick).toMatchObject({ digestsSent: 0, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(0);

    const pageOnly = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowPageUpdateEmails: true, allowWorkspaceDigestEmails: false } },
    });
    expect(pageOnly.statusCode, pageOnly.body).toBe(200);
    const pageOnlyTick = await runJobTick(built.ctx, { now: new Date() });
    expect(pageOnlyTick).toMatchObject({ digestsSent: 1, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails.every((email) => email.subject.startsWith("[Lume] Page updates in"))).toBe(true);

    const allowAll = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowWorkspaceDigestEmails: true } },
    });
    expect(allowAll.statusCode, allowAll.body).toBe(200);
    const workspaceOnlyTick = await runJobTick(built.ctx, { now: new Date() });
    expect(workspaceOnlyTick).toMatchObject({ digestsSent: 1, digestsFailed: 0 });
    expect(sentEmails).toHaveLength(2);
    expect(sentEmails.slice(1).every((email) => email.subject.startsWith("[Lume] Workspace digest for"))).toBe(true);
  });
});
