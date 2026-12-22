import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeGoogle: http.Server;
let baseUrl = "";
const primaryItems: Array<Record<string, unknown>> = [
  {
    id: "ev-primary",
    summary: "Primary Event",
    start: { dateTime: "2026-12-20T10:00:00.000Z", timeZone: "UTC" },
    end: { dateTime: "2026-12-20T11:00:00.000Z" },
  },
];
let teamItems: Array<Record<string, unknown>> = [
  {
    id: "ev-team",
    summary: "Team Event",
    start: { dateTime: "2026-12-21T14:00:00.000Z", timeZone: "UTC" },
    end: { dateTime: "2026-12-21T15:00:00.000Z" },
  },
];

beforeAll(async () => {
  fakeGoogle = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = decodeURIComponent(url.pathname);
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (pathname === "/token") {
        const params = new URLSearchParams(body);
        const refreshed = params.get("grant_type") === "refresh_token";
        res.end(
          JSON.stringify({
            access_token: refreshed ? "ya29.refreshed" : "ya29.calendar-access",
            refresh_token: refreshed ? undefined : "1//calendar-refresh",
            expires_in: 3600,
            scope: "openid email https://www.googleapis.com/auth/calendar.readonly",
          }),
        );
        return;
      }
      if (pathname === "/userinfo") {
        res.end(JSON.stringify({ email: "calendar-user@example.com" }));
        return;
      }
      if (pathname === "/calendar/v3/users/me/calendarList") {
        res.end(
          JSON.stringify({
            items: [
              {
                id: "calendar-user@example.com",
                summary: "Google Calendar (calendar-user@example.com)",
                primary: true,
                backgroundColor: "#0F9D58",
              },
              {
                id: "team@group.calendar.google.com",
                summary: "Team",
                backgroundColor: "#E37400",
              },
            ],
          }),
        );
        return;
      }
      if (pathname === "/calendar/v3/calendars/primary/events") {
        res.end(JSON.stringify({ items: primaryItems }));
        return;
      }
      if (pathname === "/calendar/v3/calendars/team@group.calendar.google.com/events") {
        res.end(JSON.stringify({ items: teamItems }));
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
      signingSecret: "calendar-google-sync-test-secret",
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

const RANGE = "from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.000Z";

describe("Google Calendar multi-calendar sync and visibility", () => {
  it("syncs every Google calendar, keeps per-user visibility across syncs and exposes the account", async () => {
    const stamp = Date.now();
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: {
        email: `calendar-sync-${stamp}@example.com`,
        name: "Calendar Sync Owner",
        password: "StrongPassword123",
      },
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
      payload: { name: `Calendar Sync WS ${stamp}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const base = `/api/workspaces/${workspaceId}`;

    const start = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/start?workspaceId=${workspaceId}&returnTo=/app/calendar`,
      headers: { cookie },
    });
    expect(start.statusCode, start.body).toBe(302);
    const state = new URL(String(start.headers.location)).searchParams.get("state") ?? "";
    const callback = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/callback?code=test-code&state=${encodeURIComponent(state)}`,
    });
    expect(callback.statusCode, callback.body).toBe(302);

    const sync = await built.app.inject({
      method: "POST",
      url: `${base}/calendar/google/sync`,
      headers,
      payload: {},
    });
    expect(sync.statusCode, sync.body).toBe(200);
    expect(sync.json() as unknown).toMatchObject({ ok: true, synced: 2, removed: 0, calendars: 2 });

    const calendarsResponse = await built.app.inject({
      method: "GET",
      url: `${base}/calendars`,
      headers: { cookie },
    });
    expect(calendarsResponse.statusCode, calendarsResponse.body).toBe(200);
    const calendarsBody = calendarsResponse.json() as {
      calendars: Array<{ id: string; provider: string; externalId: string; name: string; visible: boolean }>;
      accounts: Array<{ provider: string; email: string; status: string }>;
    };
    expect(calendarsBody.accounts).toEqual([
      expect.objectContaining({ provider: "google", email: "calendar-user@example.com", status: "connected" }),
    ]);
    const googleCalendars = calendarsBody.calendars.filter((calendar) => calendar.provider === "google");
    expect(googleCalendars).toHaveLength(2);
    expect(googleCalendars).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          externalId: "primary",
          name: "Google Calendar (calendar-user@example.com)",
          visible: true,
        }),
        expect.objectContaining({ externalId: "team@group.calendar.google.com", name: "Team", visible: true }),
      ]),
    );
    const teamCalendar = googleCalendars.find((calendar) => calendar.externalId === "team@group.calendar.google.com")!;

    const calendar = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie },
    });
    expect(calendar.statusCode, calendar.body).toBe(200);
    const calendarBody = calendar.json() as {
      events: Array<{ title: string; calendarId: string | null; provider: string }>;
      calendars: Array<{ id: string; visible: boolean }>;
      accounts: Array<{ email: string }>;
    };
    expect(calendarBody.events.map((event) => event.title)).toEqual(["Primary Event", "Team Event"]);
    expect(calendarBody.events.every((event) => event.provider === "google")).toBe(true);
    expect(calendarBody.accounts[0]?.email).toBe("calendar-user@example.com");

    // Hide the Team calendar; resync must preserve the visibility choice.
    const hideTeam = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${teamCalendar.id}`,
      headers,
      payload: { visible: false },
    });
    expect(hideTeam.statusCode, hideTeam.body).toBe(200);
    const resync = await built.app.inject({
      method: "POST",
      url: `${base}/calendar/google/sync`,
      headers,
      payload: {},
    });
    expect(resync.statusCode, resync.body).toBe(200);
    expect(resync.json() as unknown).toMatchObject({ synced: 2, removed: 0, calendars: 2 });
    const afterResync = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie },
    });
    const afterResyncBody = afterResync.json() as {
      events: Array<{ title: string }>;
      calendars: Array<{ id: string; visible: boolean }>;
    };
    expect(afterResyncBody.events.map((event) => event.title)).toEqual(["Primary Event"]);
    expect(afterResyncBody.calendars.find((calendarItem) => calendarItem.id === teamCalendar.id)?.visible).toBe(false);

    // Removing an event from Google removes the stale local copy on the next sync.
    teamItems = [];
    const deleteSync = await built.app.inject({
      method: "POST",
      url: `${base}/calendar/google/sync`,
      headers,
      payload: {},
    });
    expect(deleteSync.statusCode, deleteSync.body).toBe(200);
    expect(deleteSync.json() as unknown).toMatchObject({ synced: 1, removed: 1 });
    const showTeam = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${teamCalendar.id}`,
      headers,
      payload: { visible: true },
    });
    expect(showTeam.statusCode, showTeam.body).toBe(200);
    const afterDelete = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie },
    });
    expect((afterDelete.json() as { events: Array<{ title: string }> }).events.map((event) => event.title)).toEqual([
      "Primary Event",
    ]);
  });
});
