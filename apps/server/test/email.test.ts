import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeResend: http.Server;
const deliveries: Array<{ auth?: string; body: string; url?: string }> = [];

beforeAll(async () => {
  fakeResend = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      deliveries.push({ auth: req.headers.authorization, body, url: req.url });
      if (body.includes("restricted-recipient@example.com")) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            message:
              "You can only send testing emails to your own email address (owner@example.com). To send emails to other recipients, please verify a domain at resend.com/domains.",
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "email_test_1" }));
    });
  });
  await new Promise<void>((resolve) => fakeResend.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeResend.address();
  if (!address || typeof address === "string") throw new Error("missing fake Resend port");
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "email-test-secret",
      mailProvider: "resend",
      mailFrom: "Lume Workspace <invites@lume.test>",
      resendApiKey: "re_test_key",
      resendBaseUrl: `http://127.0.0.1:${address.port}`,
      webOrigin: "https://lume.example",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeResend.close(() => resolve()));
});

describe("Invitation email delivery", () => {
  it("sends an invitation email with an absolute accept link and returns delivery status", async () => {
    const stamp = Date.now();
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: `invite-owner-${stamp}@example.com`, name: "Owner Person", password: "StrongPassword123" },
    });
    expect(reg.statusCode, reg.body).toBe(201);
    const setCookie = reg.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
    const csrf = (reg.json() as { csrfToken: string }).csrfToken;
    const headers = { cookie, "x-csrf-token": csrf };
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "Email WS" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers,
      payload: { email: `invitee-${stamp}@example.com`, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const body = invite.json() as { inviteToken: string; email: { sent: boolean; provider: string } };
    expect(body.email).toMatchObject({ sent: true, provider: "resend" });
    expect(deliveries).toHaveLength(1);
    const delivery = deliveries[0]!;
    expect(delivery.url).toBe("/emails");
    expect(delivery.auth).toBe("Bearer re_test_key");
    expect(delivery.body).toContain(`https://lume.example/invite/${body.inviteToken}`);
    expect(delivery.body).toContain(`invitee-${stamp}@example.com`);
    expect(delivery.body).toContain("Email WS");
    expect(delivery.body).toContain("Owner Person");
    const verify = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/audit/verify`,
      headers: { cookie },
    });
    expect(verify.statusCode, verify.body).toBe(200);
    expect((verify.json() as { valid: boolean }).valid).toBe(true);

    // Password recovery sends a real email with the reset code instead of leaking a token in the response.
    const forgot = await built.app.inject({
      method: "POST",
      url: "/api/auth/password/forgot",
      payload: { email: `invite-owner-${stamp}@example.com` },
    });
    expect(forgot.statusCode, forgot.body).toBe(200);
    expect(forgot.json() as Record<string, unknown>).not.toHaveProperty("resetToken");
    expect(deliveries).toHaveLength(2);
    const resetDelivery = deliveries[1]!;
    expect(resetDelivery.url).toBe("/emails");
    expect(resetDelivery.auth).toBe("Bearer re_test_key");
    expect(resetDelivery.body).toContain("Reset your Lume password");
    expect(resetDelivery.body).toContain("lume_reset_");
    expect(resetDelivery.body).toContain("/app?resetToken=");
  });

  it("explains Resend testing-mode restrictions without leaking raw provider details", async () => {
    const stamp = Date.now();
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: `resend-owner-${stamp}@example.com`, name: "Resend Owner", password: "StrongPassword123" },
    });
    expect(reg.statusCode, reg.body).toBe(201);
    const setCookie = reg.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
    const csrf = (reg.json() as { csrfToken: string }).csrfToken;
    const headers = { cookie, "x-csrf-token": csrf };
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "Resend Restriction WS" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers,
      payload: { email: "restricted-recipient@example.com", role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const body = invite.json() as { email: { sent: boolean; provider: string; error?: string } };
    expect(body.email.sent).toBe(false);
    expect(body.email.provider).toBe("resend");
    expect(body.email.error).toContain("Resend is in testing mode");
    expect(body.email.error).toContain("Share the invite link manually");
    expect(body.email.error).not.toContain("owner@example.com");
  });
});
