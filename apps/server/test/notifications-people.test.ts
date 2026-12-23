import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string, name: string) {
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

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "notifications-people-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("In-app notification preferences and people directory", () => {
  it("filters notifications by category and exposes people profiles with hover-card settings", async () => {
    const stamp = Date.now();
    const owner = await register(`np-owner-${stamp}@example.com`, "People Owner");
    const member = await register(`np-member-${stamp}@example.com`, "People Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Notifications People WS" },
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

    const ownerPage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Owner Discussion", text: "Discuss here" },
    });
    const ownerPageId = (ownerPage.json() as { page: { id: string } }).page.id;
    const shareForComment = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${ownerPageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }] },
    });
    expect(shareForComment.statusCode, shareForComment.body).toBe(200);

    const disabledComments = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { comments: false, sharing: true, reminders: true, invitations: true } },
    });
    expect(disabledComments.statusCode, disabledComments.body).toBe(200);
    expect(
      (disabledComments.json() as { user: { notificationPreferences: Record<string, boolean> } }).user
        .notificationPreferences,
    ).toEqual({
      comments: false,
      sharing: true,
      reminders: true,
      invitations: true,
      email: false,
      pageUpdatesEmail: false,
      workspaceDigestEmail: false,
      productUpdateEmails: false,
      digestFrequency: "weekly",
    });
    const invalidPrefs = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { comments: "no" } },
    });
    expect(invalidPrefs.statusCode).toBe(400);

    const firstComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${ownerPageId}/comments`,
      headers: headers(member),
      payload: { content: "A comment while comments are muted" },
    });
    expect(firstComment.statusCode, firstComment.body).toBe(201);
    const ownerNotificationsMuted = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/notifications`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (ownerNotificationsMuted.json() as { notifications: Array<{ type: string; title: string }> }).notifications.some(
        (item) => item.type === "comment",
      ),
    ).toBe(false);
    const enabledComments = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { notificationPreferences: { comments: true } },
    });
    expect(enabledComments.statusCode, enabledComments.body).toBe(200);
    expect(
      (enabledComments.json() as { user: { notificationPreferences: Record<string, boolean> } }).user
        .notificationPreferences,
    ).toEqual({
      comments: true,
      sharing: true,
      reminders: true,
      invitations: true,
      email: false,
      pageUpdatesEmail: false,
      workspaceDigestEmail: false,
      productUpdateEmails: false,
      digestFrequency: "weekly",
    });
    const secondComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${ownerPageId}/comments`,
      headers: headers(member),
      payload: { content: "A comment after enabling" },
    });
    expect(secondComment.statusCode, secondComment.body).toBe(201);
    const ownerNotificationsEnabled = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/notifications`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (
        ownerNotificationsEnabled.json() as { notifications: Array<{ type: string; title: string }> }
      ).notifications.some((item) => item.type === "comment"),
    ).toBe(true);

    const sharingOff = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(member),
      payload: { notificationPreferences: { sharing: false } },
    });
    expect(sharingOff.statusCode, sharingOff.body).toBe(200);
    const mutedSharePage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Muted Share Page", text: "Share content" },
    });
    const mutedSharePageId = (mutedSharePage.json() as { page: { id: string } }).page.id;
    const shareMuted = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${mutedSharePageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    expect(shareMuted.statusCode, shareMuted.body).toBe(200);
    const memberNotifications = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/notifications`,
      headers: { cookie: member.cookie },
    });
    expect(
      (
        memberNotifications.json() as { notifications: Array<{ type: string; title: string; body: string }> }
      ).notifications.some((item) => item.type === "share" && item.body.includes("Muted Share Page")),
    ).toBe(false);

    const memberPage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(member),
      payload: { title: "Member Profile Work", text: "Work by member" },
    });
    const memberPageId = (memberPage.json() as { page: { id: string } }).page.id;
    const shared = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${memberPageId}/access`,
      headers: headers(member),
      payload: { generalAccess: "workspace" },
    });
    expect(shared.statusCode, shared.body).toBe(200);
    const memberComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${memberPageId}/comments`,
      headers: headers(member),
      payload: { content: "Member recent comment" },
    });
    expect(memberComment.statusCode, memberComment.body).toBe(201);

    const people = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people`,
      headers: { cookie: owner.cookie },
    });
    expect(people.statusCode, people.body).toBe(200);
    const peopleBody = people.json() as {
      enabled: boolean;
      hoverCardsEnabled: boolean;
      recentActivityEnabled: boolean;
      people: Array<{
        name: string;
        email: string;
        role: string;
        recentPages: Array<{ id: string; title: string }>;
        recentComments: Array<{ content: string }>;
      }>;
    };
    expect(peopleBody).toMatchObject({ enabled: true, hoverCardsEnabled: true, recentActivityEnabled: true });
    const memberPerson = peopleBody.people.find((person) => person.email === member.email);
    expect(memberPerson).toMatchObject({ name: "People Member", role: "member" });
    expect(memberPerson?.recentPages.some((page) => page.id === memberPageId)).toBe(true);
    expect(memberPerson?.recentComments.some((comment) => comment.content.includes("Member recent comment"))).toBe(
      true,
    );

    const single = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people/${member.userId}`,
      headers: { cookie: owner.cookie },
    });
    expect(single.statusCode, single.body).toBe(200);
    expect((single.json() as { person: { name: string } }).person.name).toBe("People Member");
    const missingPerson = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people/usr_missing`,
      headers: { cookie: owner.cookie },
    });
    expect(missingPerson.statusCode).toBe(404);

    const disableHover = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { showPeopleHoverCards: false } },
    });
    expect(disableHover.statusCode, disableHover.body).toBe(200);
    const hoverDisabled = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people/${member.userId}`,
      headers: { cookie: owner.cookie },
    });
    expect(hoverDisabled.statusCode).toBe(403);
    const listHoverDisabled = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people`,
      headers: { cookie: owner.cookie },
    });
    expect(listHoverDisabled.json()).toMatchObject({ enabled: true, hoverCardsEnabled: false });

    const disableActivity = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { showPeopleRecentActivity: false } },
    });
    expect(disableActivity.statusCode, disableActivity.body).toBe(200);
    const noActivity = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people`,
      headers: { cookie: owner.cookie },
    });
    const noActivityMembers = (
      noActivity.json() as { people: Array<{ recentPages: unknown[]; recentComments: unknown[] }> }
    ).people;
    expect(
      noActivityMembers.every((person) => person.recentPages.length === 0 && person.recentComments.length === 0),
    ).toBe(true);

    const disableDirectory = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { showPeopleDirectory: false } },
    });
    expect(disableDirectory.statusCode, disableDirectory.body).toBe(200);
    const directoryOff = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people`,
      headers: { cookie: owner.cookie },
    });
    expect(directoryOff.json()).toMatchObject({ enabled: false, people: [] });
    const personOff = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/people/${member.userId}`,
      headers: { cookie: owner.cookie },
    });
    expect(personOff.statusCode).toBe(403);
  });
});
