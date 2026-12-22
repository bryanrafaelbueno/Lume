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
    req.on("data", (chunk) => (body += chunk));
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
      signingSecret: "notification-email-secret",
      webOrigin: "https://lume.example",
      mailProvider: "resend",
      resendApiKey: "re_test_key",
      resendBaseUrl,
      mailFrom: "Lume <no-reply@example.com>",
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

describe("Email notification delivery", () => {
  it("sends opted-in notification emails once, respects preferences and records failures", async () => {
    const stamp = Date.now();
    const ownerEmail = `email-owner-${stamp}@example.com`;
    const memberEmail = `email-member-${stamp}@example.com`;
    const registerWithEmail = async (email: string, name: string) => {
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
    };
    const owner = await registerWithEmail(ownerEmail, "Email Owner");
    const member = await registerWithEmail(memberEmail, "Email Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Email Notifications WS" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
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
      payload: { title: "Email Discussion", text: "Discuss here" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const shared = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(shared.statusCode, shared.body).toBe(200);

    // Opt in to email notifications.
    const enabled = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { email: true } },
    });
    expect(enabled.statusCode, enabled.body).toBe(200);
    expect(
      (enabled.json() as { user: { notificationPreferences: Record<string, boolean> } }).user.notificationPreferences,
    ).toMatchObject({ email: true });

    sentEmails.length = 0;
    const firstComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "First email comment" },
    });
    expect(firstComment.statusCode, firstComment.body).toBe(201);
    const firstTick = await runJobTick(built.ctx);
    expect(firstTick).toMatchObject({ emailsSent: 1, emailsFailed: 0 });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toEqual([owner.email]);
    expect(sentEmails[0]?.subject).toContain("Email Discussion");
    expect(sentEmails[0]?.text).toContain("First email comment");
    expect(sentEmails[0]?.text).toContain("Email Notifications WS");
    expect(sentEmails[0]?.text).toContain("https://lume.example/app/inbox");

    // A second tick does not resend the same notification.
    const secondTick = await runJobTick(built.ctx);
    expect(secondTick).toMatchObject({ emailsSent: 0, emailsFailed: 0 });
    expect(sentEmails).toHaveLength(1);

    // Disabling email notifications keeps new notifications unsent.
    await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { email: false } },
    });
    const secondComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Second comment while email is off" },
    });
    expect(secondComment.statusCode, secondComment.body).toBe(201);
    const thirdTick = await runJobTick(built.ctx);
    expect(thirdTick).toMatchObject({ emailsSent: 0, emailsFailed: 0 });
    expect(sentEmails).toHaveLength(1);
    const pending = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM notifications WHERE email_sent_at IS NULL AND user_id = $1",
      [owner.userId],
    );
    expect(Number(pending.rows[0]?.count ?? 0)).toBe(1);

    // Re-enabling sends the pending notification, and provider failures are recorded.
    await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { email: true } },
    });
    const fourthTick = await runJobTick(built.ctx);
    expect(fourthTick).toMatchObject({ emailsSent: 1, emailsFailed: 0 });
    expect(sentEmails).toHaveLength(2);
    expect(sentEmails[1]?.text).toContain("Second comment while email is off");

    failNextEmail = true;
    const thirdComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(member),
      payload: { content: "Third comment with failing provider" },
    });
    expect(thirdComment.statusCode, thirdComment.body).toBe(201);
    const fifthTick = await runJobTick(built.ctx);
    expect(fifthTick).toMatchObject({ emailsSent: 0, emailsFailed: 1 });
    const failed = await built.ctx.db.query<{ email_error: string | null; email_sent_at: string | null }>(
      "SELECT email_error, email_sent_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
      [owner.userId],
    );
    expect(failed.rows[0]?.email_sent_at).toBeTruthy();
    expect(failed.rows[0]?.email_error).toContain("Test provider failure");
  });
});
