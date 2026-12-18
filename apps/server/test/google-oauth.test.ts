import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeGoogle: http.Server;
let baseUrl = "";
let sentGmailRaw = "";
let revokedToken = "";
let googleCalendarItems: Array<Record<string, unknown>> = [
  {
    id: "ev1",
    summary: "Google Event",
    description: "Synced from Google",
    location: "Room 1",
    start: { dateTime: "2026-12-20T10:00:00.000Z", timeZone: "UTC" },
    end: { dateTime: "2026-12-20T11:00:00.000Z" },
  },
];

beforeAll(async () => {
  fakeGoogle = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (url.pathname === "/token") {
        const params = new URLSearchParams(body);
        const refreshed = params.get("grant_type") === "refresh_token";
        res.end(
          JSON.stringify({
            access_token: refreshed ? "ya29.refreshed" : "ya29.test-access",
            refresh_token: refreshed ? undefined : "1//test-refresh",
            expires_in: 3600,
            scope: "openid email https://www.googleapis.com/auth/gmail.modify",
          }),
        );
        return;
      }
      if (url.pathname === "/userinfo") {
        res.end(JSON.stringify({ email: "google-user@example.com" }));
        return;
      }
      if (url.pathname === "/calendar/v3/calendars/primary/events") {
        res.end(JSON.stringify({ items: googleCalendarItems }));
        return;
      }
      if (url.pathname === "/gmail/v1/users/me/messages") {
        res.end(JSON.stringify({ messages: [{ id: "m1" }] }));
        return;
      }
      if (url.pathname === "/gmail/v1/users/me/messages/m1") {
        res.end(
          JSON.stringify({
            id: "m1",
            threadId: "t1",
            snippet: "Hello from Gmail",
            labelIds: ["INBOX"],
            payload: {
              headers: [
                { name: "From", value: "Sender <sender@example.com>" },
                { name: "To", value: "google-user@example.com" },
                { name: "Subject", value: "Gmail Subject" },
                { name: "Date", value: "Sat, 19 Dec 2026 12:00:00 +0000" },
              ],
              mimeType: "multipart/alternative",
              parts: [
                {
                  mimeType: "text/plain",
                  body: { data: Buffer.from("Hello from Gmail body", "utf8").toString("base64url") },
                },
                {
                  mimeType: "text/html",
                  body: {
                    data: Buffer.from(
                      '<p>Hello from <strong>Gmail</strong> <a href="https://example.test">body</a></p>',
                      "utf8",
                    ).toString("base64url"),
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      if (url.pathname === "/gmail/v1/users/me/messages/send") {
        sentGmailRaw = (JSON.parse(body) as { raw?: string }).raw ?? "";
        res.end(JSON.stringify({ id: "sent1", threadId: "t1" }));
        return;
      }
      if (url.pathname === "/revoke") {
        revokedToken = new URLSearchParams(body).get("token") ?? "";
        res.end("{}");
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "not found" }));
    });
  });
  await new Promise<void>((resolve) => fakeGoogle.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeGoogle.address();
  if (!address || typeof address === "string") throw new Error("missing fake Google port");
  baseUrl = `http://127.0.0.1:${address.port}`;
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "oauth-test-secret",
      webOrigin: "https://lume.example",
      googleClientId: "google-client-id",
      googleClientSecret: "google-client-secret",
      googleOAuthAuthUrl: `${baseUrl}/auth`,
      googleOAuthTokenUrl: `${baseUrl}/token`,
      googleOAuthUserinfoUrl: `${baseUrl}/userinfo`,
      googleOAuthRevokeUrl: `${baseUrl}/revoke`,
      googleGmailApiUrl: `${baseUrl}/gmail/v1`,
      googleCalendarApiUrl: `${baseUrl}/calendar/v3`,
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeGoogle.close(() => resolve()));
});

describe("Google OAuth, Gmail and Calendar integration", () => {
  it("connects Google, syncs calendar/Gmail and sends email through Gmail", async () => {
    const stamp = Date.now();
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: `oauth-owner-${stamp}@example.com`, name: "OAuth Owner", password: "StrongPassword123" },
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
      payload: { name: "Google WS" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;

    const start = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/start?workspaceId=${workspaceId}&returnTo=/app/mail`,
      headers: { cookie },
    });
    expect(start.statusCode, start.body).toBe(302);
    const location = new URL(String(start.headers.location));
    expect(location.origin + location.pathname).toBe(`${baseUrl}/auth`);
    expect(location.searchParams.get("client_id")).toBe("google-client-id");
    expect(location.searchParams.get("redirect_uri")).toBe("https://lume.example/api/oauth/google/callback");
    expect(location.searchParams.get("scope")).toContain("gmail.modify");
    const state = location.searchParams.get("state") ?? "";
    expect(state).toContain(".");

    const callback = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/callback?code=test-code&state=${encodeURIComponent(state)}`,
    });
    expect(callback.statusCode, callback.body).toBe(302);
    expect(callback.headers.location).toBe("https://lume.example/app/mail?oauth=connected&provider=google");
    const connectionRows = await built.ctx.db.query<{
      id: string;
      account_email: string;
      access_token_enc: string;
      provider: string;
    }>("SELECT id, account_email, access_token_enc, provider FROM oauth_connections WHERE workspace_id = $1", [
      workspaceId,
    ]);
    expect(connectionRows.rows).toHaveLength(1);
    expect(connectionRows.rows[0]?.account_email).toBe("google-user@example.com");
    expect(connectionRows.rows[0]?.access_token_enc).not.toContain("ya29.test-access");

    const listed = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/oauth-connections`,
      headers: { cookie },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json()).toMatchObject({
      googleConfigured: true,
      connections: [{ provider: "google", email: "google-user@example.com", status: "connected" }],
    });

    const calendarSync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/calendar/google/sync`,
      headers,
      payload: {},
    });
    expect(calendarSync.statusCode, calendarSync.body).toBe(200);
    expect((calendarSync.json() as { synced: number }).synced).toBe(1);
    const calendar = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/calendar?from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.000Z`,
      headers: { cookie },
    });
    expect(calendar.statusCode, calendar.body).toBe(200);
    expect(JSON.stringify(calendar.json())).toContain("Google Event");
    expect(JSON.stringify(calendar.json())).toContain("Google Calendar (google-user@example.com)");
    googleCalendarItems = [];
    const deleteSync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/calendar/google/sync`,
      headers,
      payload: {},
    });
    expect(deleteSync.statusCode, deleteSync.body).toBe(200);
    expect(deleteSync.json()).toMatchObject({ synced: 0, removed: 1 });
    const calendarAfterDelete = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/calendar?from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.000Z`,
      headers: { cookie },
    });
    expect(calendarAfterDelete.statusCode, calendarAfterDelete.body).toBe(200);
    expect((calendarAfterDelete.json() as { events: unknown[] }).events).toHaveLength(0);
    googleCalendarItems = [
      {
        id: "ev1",
        summary: "Google Event",
        description: "Synced from Google",
        location: "Room 1",
        start: { dateTime: "2026-12-20T10:00:00.000Z", timeZone: "UTC" },
        end: { dateTime: "2026-12-20T11:00:00.000Z" },
      },
    ];
    const resync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/calendar/google/sync`,
      headers,
      payload: {},
    });
    expect(resync.statusCode, resync.body).toBe(200);
    expect(resync.json()).toMatchObject({ synced: 1, removed: 0 });

    const accounts = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mail/accounts`,
      headers: { cookie },
    });
    const mailAccount = (
      accounts.json() as { accounts: Array<{ id: string; email: string; status: string }> }
    ).accounts.find((account) => account.email === "google-user@example.com");
    expect(mailAccount).toBeTruthy();
    expect(mailAccount?.status).toBe("connected");
    const mailSync = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mail/accounts/${mailAccount!.id}/sync`,
      headers,
      payload: {},
    });
    expect(mailSync.statusCode, mailSync.body).toBe(200);
    expect(mailSync.json()).toMatchObject({ synced: 1, provider: "gmail" });
    const inbox = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mail/messages?folder=inbox`,
      headers: { cookie },
    });
    expect(inbox.statusCode, inbox.body).toBe(200);
    expect(JSON.stringify(inbox.json())).toContain("Gmail Subject");
    expect(JSON.stringify(inbox.json())).toContain("Hello from Gmail body");
    expect(JSON.stringify(inbox.json())).toContain("bodyHtml");
    expect(JSON.stringify(inbox.json())).toContain("<strong>Gmail</strong>");

    // Older Gmail messages stored as plain text can be upgraded on demand to the real HTML body.
    await built.ctx.db.query("UPDATE mail_messages SET body = $1 WHERE id = $2", ["Hello from Gmail body", "gml_m1"]);
    const refresh = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mail/messages/gml_m1/refresh`,
      headers,
      payload: {},
    });
    expect(refresh.statusCode, refresh.body).toBe(200);
    const refreshed = refresh.json() as { message: { body: string; bodyHtml: string | null } };
    expect(refreshed.message.bodyHtml).toContain("<strong>Gmail</strong>");
    expect(refreshed.message.bodyHtml).toContain('href="https://example.test"');

    const sent = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/mail/messages`,
      headers,
      payload: {
        accountId: mailAccount!.id,
        to: ["destination@example.com"],
        subject: "Sent via Gmail",
        body: "Message body",
        folder: "sent",
      },
    });
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sentGmailRaw.length).toBeGreaterThan(10);

    // Disconnecting Gmail from the Mail screen also revokes the Google connection.
    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/mail/accounts/${mailAccount!.id}`,
      headers,
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json()).toMatchObject({ ok: true, oauthRevoked: true });
    expect(revokedToken).toBe("1//test-refresh");
    const accountsAfter = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mail/accounts`,
      headers: { cookie },
    });
    expect((accountsAfter.json() as { accounts: unknown[] }).accounts).toHaveLength(0);
    const oauthAfter = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/oauth-connections`,
      headers: { cookie },
    });
    expect((oauthAfter.json() as { connections: unknown[] }).connections).toHaveLength(0);

    // Reconnect and disconnect from Settings to cover the OAuth connections endpoint.
    revokedToken = "";
    const startAgain = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/start?workspaceId=${workspaceId}&returnTo=/app/settings`,
      headers: { cookie },
    });
    expect(startAgain.statusCode, startAgain.body).toBe(302);
    const stateAgain = new URL(String(startAgain.headers.location)).searchParams.get("state") ?? "";
    const callbackAgain = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/callback?code=test-code&state=${encodeURIComponent(stateAgain)}`,
    });
    expect(callbackAgain.statusCode, callbackAgain.body).toBe(302);
    const listedAgain = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/oauth-connections`,
      headers: { cookie },
    });
    const connectionId = (listedAgain.json() as { connections: Array<{ id: string }> }).connections[0]!.id;
    const removedSettings = await built.app.inject({
      method: "DELETE",
      url: `/api/oauth-connections/${connectionId}`,
      headers,
    });
    expect(removedSettings.statusCode, removedSettings.body).toBe(200);
    expect(revokedToken).toBe("1//test-refresh");
    const accountsAfterSettings = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/mail/accounts`,
      headers: { cookie },
    });
    expect((accountsAfterSettings.json() as { accounts: unknown[] }).accounts).toHaveLength(0);
  });
});
