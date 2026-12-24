import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { runJobTick } from "../src/services/jobs";

let built: BuiltApp;
let fakeResend: http.Server;
let resendBaseUrl = "";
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
      signingSecret: "page-verification-secret",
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

async function register(prefix: string, name: string) {
  const stamp = Date.now();
  const email = `${prefix}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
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

async function createWorkspace(owner: { cookie: string; csrf: string }, name: string) {
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(owner),
    payload: { name },
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return (ws.json() as { workspace: { id: string } }).workspace.id;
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

async function createPage(owner: { cookie: string; csrf: string }, workspaceId: string, title: string) {
  const page = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/pages`,
    headers: headers(owner),
    payload: { title, text: "Verification test page content." },
  });
  expect(page.statusCode, page.body).toBe(201);
  return (page.json() as { page: { id: string } }).page.id;
}

describe("Page verification outside wikis", () => {
  it("verifies, changes owners/expiry, shows the badge in page detail/search and unverifies", async () => {
    const stamp = Date.now();
    const owner = await register("page-verify-owner", "Verify Owner");
    const member = await register("page-verify-member", "Verify Member");
    const workspaceId = await createWorkspace(owner, `Page Verify WS ${stamp}`);
    await inviteMember(owner, member, workspaceId);
    const pageId = await createPage(owner, workspaceId, `Verification Handbook ${stamp}`);
    const shared = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    expect(shared.statusCode, shared.body).toBe(200);

    const memberAttempt = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(member),
      payload: { state: "verified" },
    });
    expect(memberAttempt.statusCode).toBe(403);
    const invalidOwner = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: { state: "verified", ownerIds: ["usr_missing"] },
    });
    expect(invalidOwner.statusCode).toBe(400);
    const emptyOwners = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: { state: "verified", ownerIds: [] },
    });
    expect(emptyOwners.statusCode).toBe(400);
    expect(emptyOwners.body).toContain("at least one owner");
    const pastExpiry = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: { state: "verified", expiresAt: new Date(Date.now() - 60_000).toISOString() },
    });
    expect(pastExpiry.statusCode).toBe(400);
    expect(pastExpiry.body).toContain("must be in the future");

    const verified = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: { state: "verified", ownerIds: [owner.userId, member.userId] },
    });
    expect(verified.statusCode, verified.body).toBe(200);
    const verifiedBody = (
      verified.json() as {
        verification: {
          state: string;
          expiresAt: string | null;
          owners: Array<{ userId: string; name: string; email: string }>;
        };
      }
    ).verification;
    expect(verifiedBody.state).toBe("verified");
    expect(verifiedBody.expiresAt).toBeNull();
    expect(verifiedBody.owners.map((item) => item.userId).sort()).toEqual([owner.userId, member.userId].sort());

    const detail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: headers(member),
    });
    expect(detail.statusCode, detail.body).toBe(200);
    const detailBody = detail.json() as {
      page: { verified: boolean; verification: { state: string; owners: Array<{ userId: string }> } };
    };
    expect(detailBody.page.verified).toBe(true);
    expect(detailBody.page.verification.state).toBe("verified");
    expect(detailBody.page.verification.owners.map((item) => item.userId).sort()).toEqual(
      [owner.userId, member.userId].sort(),
    );

    const search = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Verification Handbook ${stamp}`)}`,
      headers: headers(owner),
    });
    expect(search.statusCode, search.body).toBe(200);
    const hit = (
      search.json() as { results: Array<{ id: string; verified?: boolean; verificationExpiresAt?: string | null }> }
    ).results.find((item) => item.id === pageId);
    expect(hit).toMatchObject({ verified: true, verificationExpiresAt: null });

    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const reverified = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: { state: "verified", expiresAt, ownerIds: [owner.userId] },
    });
    expect(reverified.statusCode, reverified.body).toBe(200);
    expect(reverified.json()).toMatchObject({
      verification: { state: "verified", expiresAt, owners: [{ userId: owner.userId }] },
    });
    const searchExpiring = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Verification Handbook ${stamp}`)}`,
      headers: headers(owner),
    });
    expect(
      (searchExpiring.json() as { results: Array<{ id: string; verified?: boolean }> }).results.find(
        (item) => item.id === pageId,
      )?.verified,
    ).toBe(true);

    const unverified = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: { state: "unverified" },
    });
    expect(unverified.statusCode, unverified.body).toBe(200);
    expect(unverified.json()).toMatchObject({ verification: { state: "unverified", verifiedAt: null } });
    const detailAfter = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
    });
    expect(detailAfter.json()).toMatchObject({ page: { verified: false } });
    const searchAfter = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(`Verification Handbook ${stamp}`)}`,
      headers: headers(owner),
    });
    expect(
      (searchAfter.json() as { results: Array<{ id: string; verified?: boolean }> }).results.find(
        (item) => item.id === pageId,
      )?.verified,
    ).toBe(false);
    const audits = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE resource_type = 'page' AND resource_id = $1 ORDER BY created_at ASC",
      [pageId],
    );
    expect(audits.rows.map((row) => row.action)).toContain("page.verified");
    expect(audits.rows.map((row) => row.action)).toContain("page.unverified");
  });

  it("notifies owners once by inbox and email when verification expires", async () => {
    sentEmails.length = 0;
    const stamp = Date.now();
    const owner = await register("page-expire-owner", "Expire Owner");
    const member = await register("page-expire-member", "Expire Member");
    const workspaceId = await createWorkspace(owner, `Page Expire WS ${stamp}`);
    await inviteMember(owner, member, workspaceId);
    for (const user of [owner, member]) {
      const prefs = await built.app.inject({
        method: "PATCH",
        url: "/api/users/me",
        headers: headers(user),
        payload: { notificationPreferences: { email: true } },
      });
      expect(prefs.statusCode, prefs.body).toBe(200);
    }
    const pageId = await createPage(owner, workspaceId, "Policy Handbook");
    const verified = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/verification`,
      headers: headers(owner),
      payload: {
        state: "verified",
        ownerIds: [owner.userId, member.userId],
        expiresAt: new Date(Date.now() + 60).toISOString(),
      },
    });
    expect(verified.statusCode, verified.body).toBe(200);
    sentEmails.length = 0;
    await new Promise((resolve) => setTimeout(resolve, 120));

    const expiredTick = await runJobTick(built.ctx);
    expect(expiredTick.verificationsExpired).toBe(1);
    const notifications = await built.ctx.db.query<{ user_id: string; type: string; title: string; body: string }>(
      "SELECT user_id, type, title, body FROM notifications WHERE workspace_id = $1 AND page_id = $2 ORDER BY user_id",
      [workspaceId, pageId],
    );
    expect(notifications.rows).toHaveLength(2);
    expect(notifications.rows.every((row) => row.type === "verification_expired")).toBe(true);
    expect(notifications.rows[0]?.title).toBe("Page verification expired");
    expect(notifications.rows[0]?.body).toContain("Policy Handbook");
    expect(new Set(notifications.rows.map((row) => row.user_id)).size).toBe(2);
    const verificationEmails = sentEmails.filter((email) => email.subject === "[Lume] Page verification expired");
    expect(verificationEmails).toHaveLength(2);
    expect(verificationEmails.map((email) => email.to[0]).sort()).toEqual([owner.email, member.email].sort());
    expect(verificationEmails[0]?.text).toContain("Policy Handbook");

    const secondTick = await runJobTick(built.ctx, { now: new Date(Date.now() + 3 * 60 * 60 * 1000) });
    expect(secondTick.verificationsExpired).toBe(0);
    expect(sentEmails.filter((email) => email.subject === "[Lume] Page verification expired")).toHaveLength(2);
    const detail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
    });
    expect(detail.json()).toMatchObject({
      page: { verified: false, verification: { state: "unverified", expired: true } },
    });
    const search = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent("Policy Handbook")}`,
      headers: headers(owner),
    });
    expect(
      (search.json() as { results: Array<{ id: string; verified?: boolean }> }).results.find(
        (item) => item.id === pageId,
      )?.verified,
    ).toBe(false);
  });
});
