import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "calendar-visibility-test-secret" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Calendar User",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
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

async function addMember(workspaceId: string, userId: string, role: string) {
  await built.ctx.db.query(
    "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, $3, 'active', now())",
    [workspaceId, userId, role],
  );
}

const RANGE = "from=2026-12-01T00:00:00.000Z&to=2026-12-31T23:59:59.000Z";

describe("Calendar visibility and local calendars", () => {
  it("manages calendars, per-user visibility, event assignment and calendar deletion", async () => {
    const stamp = Date.now();
    const owner = await register("cal-visibility");
    const workspaceId = await createWorkspace(owner, `Cal Visibility WS ${stamp}`);
    const base = `/api/workspaces/${workspaceId}`;

    const initial = await built.app.inject({
      method: "GET",
      url: `${base}/calendars`,
      headers: { cookie: owner.cookie },
    });
    expect(initial.statusCode, initial.body).toBe(200);
    const initialBody = initial.json() as {
      calendars: Array<{
        id: string;
        name: string;
        provider: string;
        primary: boolean;
        visible: boolean;
        color: string;
      }>;
      accounts: unknown[];
    };
    expect(initialBody.accounts).toEqual([]);
    expect(initialBody.calendars).toHaveLength(1);
    expect(initialBody.calendars[0]).toMatchObject({
      name: "Lume Calendar",
      provider: "local",
      primary: true,
      visible: true,
    });
    const defaultCalendarId = initialBody.calendars[0]!.id;

    const invalidColor = await built.app.inject({
      method: "POST",
      url: `${base}/calendars`,
      headers: headers(owner),
      payload: { name: "Bad", color: "orange" },
    });
    expect(invalidColor.statusCode).toBe(400);

    const created = await built.app.inject({
      method: "POST",
      url: `${base}/calendars`,
      headers: headers(owner),
      payload: { name: "Work", color: "#E37400" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const work = (created.json() as { calendar: { id: string; name: string; visible: boolean } }).calendar;
    expect(work).toMatchObject({ name: "Work", visible: true });

    const eventBase = {
      description: "",
      startAt: "2026-12-20T10:00:00.000Z",
      endAt: "2026-12-20T11:00:00.000Z",
      timezone: "UTC",
    };
    const workEvent = await built.app.inject({
      method: "POST",
      url: `${base}/calendar/events`,
      headers: headers(owner),
      payload: { ...eventBase, title: "Work standup", calendarId: work.id },
    });
    expect(workEvent.statusCode, workEvent.body).toBe(201);
    expect((workEvent.json() as { event: { calendarId: string } }).event.calendarId).toBe(work.id);
    const defaultEvent = await built.app.inject({
      method: "POST",
      url: `${base}/calendar/events`,
      headers: headers(owner),
      payload: { ...eventBase, title: "Personal focus" },
    });
    expect(defaultEvent.statusCode, defaultEvent.body).toBe(201);
    expect((defaultEvent.json() as { event: { calendarId: string } }).event.calendarId).toBe(defaultCalendarId);
    const invalidCalendarEvent = await built.app.inject({
      method: "POST",
      url: `${base}/calendar/events`,
      headers: headers(owner),
      payload: { ...eventBase, title: "Bad calendar", calendarId: "cal_missing" },
    });
    expect(invalidCalendarEvent.statusCode).toBe(400);

    const calendarBefore = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: owner.cookie },
    });
    const beforeBody = calendarBefore.json() as {
      events: Array<{ title: string; calendarId: string | null }>;
      calendars: Array<{ id: string; visible: boolean }>;
    };
    expect(beforeBody.events.map((event) => event.title)).toEqual(["Work standup", "Personal focus"]);
    expect(beforeBody.calendars).toHaveLength(2);

    // Owner hides the Work calendar: only its events disappear for the owner.
    const hideWork = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${work.id}`,
      headers: headers(owner),
      payload: { visible: false },
    });
    expect(hideWork.statusCode, hideWork.body).toBe(200);
    expect((hideWork.json() as { calendar: { visible: boolean } }).calendar.visible).toBe(false);
    const hiddenCalendar = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: owner.cookie },
    });
    const hiddenBody = hiddenCalendar.json() as {
      events: Array<{ title: string }>;
      calendars: Array<{ id: string; visible: boolean }>;
    };
    expect(hiddenBody.events.map((event) => event.title)).toEqual(["Personal focus"]);
    expect(hiddenBody.calendars.find((calendar) => calendar.id === work.id)?.visible).toBe(false);

    // Another member has independent visibility and still sees both calendars by default.
    const member = await register("cal-visibility-member");
    await addMember(workspaceId, member.userId, "member");
    const memberCalendar = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: member.cookie },
    });
    expect((memberCalendar.json() as { events: Array<{ title: string }> }).events.map((event) => event.title)).toEqual([
      "Work standup",
      "Personal focus",
    ]);
    const memberHide = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${work.id}`,
      headers: headers(member),
      payload: { visible: false },
    });
    expect(memberHide.statusCode, memberHide.body).toBe(200);
    const memberHiddenEvents = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: member.cookie },
    });
    expect(
      (memberHiddenEvents.json() as { events: Array<{ title: string }> }).events.map((event) => event.title),
    ).toEqual(["Personal focus"]);
    // Owner's visibility is unaffected by the member's setting.
    const ownerShowWork = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${work.id}`,
      headers: headers(owner),
      payload: { visible: true },
    });
    expect(ownerShowWork.statusCode, ownerShowWork.body).toBe(200);
    const ownerEventsAgain = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (ownerEventsAgain.json() as { events: Array<{ title: string }> }).events.map((event) => event.title),
    ).toEqual(["Work standup", "Personal focus"]);

    // Only creator/owner can rename; visibility remains per user.
    const memberRename = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${work.id}`,
      headers: headers(member),
      payload: { name: "Hijacked" },
    });
    expect(memberRename.statusCode).toBe(403);
    const rename = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/${work.id}`,
      headers: headers(owner),
      payload: { name: "Work Updated", color: "#7B3FBF" },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    expect(rename.json() as unknown).toMatchObject({
      calendar: { name: "Work Updated", color: "#7B3FBF", visible: true },
    });

    // Events can be moved between local calendars.
    const defaultEventId = (defaultEvent.json() as { event: { id: string } }).event.id;
    const moved = await built.app.inject({
      method: "PATCH",
      url: `/api/calendar/events/${defaultEventId}`,
      headers: headers(owner),
      payload: { calendarId: work.id },
    });
    expect(moved.statusCode, moved.body).toBe(200);
    const eventsAfterMove = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (eventsAfterMove.json() as { events: Array<{ title: string; calendarId: string }> }).events.every(
        (event) => event.calendarId === work.id,
      ),
    ).toBe(true);

    // Members cannot delete calendars; the creator can, and its events are removed.
    const memberDelete = await built.app.inject({
      method: "DELETE",
      url: `${base}/calendars/${work.id}`,
      headers: headers(member),
    });
    expect(memberDelete.statusCode).toBe(403);
    const deleted = await built.app.inject({
      method: "DELETE",
      url: `${base}/calendars/${work.id}`,
      headers: headers(owner),
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    const afterDelete = await built.app.inject({
      method: "GET",
      url: `${base}/calendar?${RANGE}`,
      headers: { cookie: owner.cookie },
    });
    expect((afterDelete.json() as { events: unknown[] }).events).toEqual([]);
    const primaryDelete = await built.app.inject({
      method: "DELETE",
      url: `${base}/calendars/${defaultCalendarId}`,
      headers: headers(owner),
    });
    expect(primaryDelete.statusCode).toBe(400);
    const unknownPatch = await built.app.inject({
      method: "PATCH",
      url: `${base}/calendars/cal_missing`,
      headers: headers(owner),
      payload: { visible: false },
    });
    expect(unknownPatch.statusCode).toBe(404);

    const outsider = await register("cal-visibility-outsider");
    const outsiderCalendars = await built.app.inject({
      method: "GET",
      url: `${base}/calendars`,
      headers: { cookie: outsider.cookie },
    });
    expect(outsiderCalendars.statusCode).toBe(404);
  });
});
