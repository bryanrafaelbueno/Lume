import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "chat-history-search-secret", aiProvider: "stub" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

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

describe("AI chat history search", () => {
  it("searches only the caller's conversations by title and message content", async () => {
    const stamp = Date.now();
    const owner = await register(`chat-history-owner-${stamp}@example.com`, "Chat History Owner");
    const member = await register(`chat-history-member-${stamp}@example.com`, "Chat History Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Chat History Search WS" },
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

    const firstMessage = `Alpha planning kickoff ${"x".repeat(70)} zebra-unique-body`;
    const firstChat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: headers(owner),
      payload: { message: firstMessage },
    });
    expect(firstChat.statusCode, firstChat.body).toBe(201);
    const firstSessionId = (firstChat.json() as { sessionId: string }).sessionId;
    const secondChat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Quarterly budget review" },
    });
    expect(secondChat.statusCode, secondChat.body).toBe(201);
    const secondSessionId = (secondChat.json() as { sessionId: string }).sessionId;
    const renamed = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${firstSessionId}`,
      headers: headers(owner),
      payload: { title: "Renamed planning thread" },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);

    const memberChat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: headers(member),
      payload: { message: "Member private notes" },
    });
    expect(memberChat.statusCode, memberChat.body).toBe(201);
    const memberSessionId = (memberChat.json() as { sessionId: string }).sessionId;

    const search = (session: { cookie: string }, query: string) =>
      built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/sessions?q=${encodeURIComponent(query)}`,
        headers: { cookie: session.cookie },
      });
    const sessionsOf = (response: { json: () => unknown }) =>
      (response.json() as { sessions: Array<{ id: string; title: string; snippet?: string }> }).sessions;

    const recent = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect(recent.statusCode, recent.body).toBe(200);
    expect(
      sessionsOf(recent)
        .map((session) => session.id)
        .sort(),
    ).toEqual([firstSessionId, secondSessionId].sort());

    const byTitle = await search(owner, "renamed planning");
    expect(byTitle.statusCode, byTitle.body).toBe(200);
    expect(sessionsOf(byTitle).map((session) => session.id)).toEqual([firstSessionId]);
    expect(sessionsOf(byTitle)[0]?.snippet).toBeUndefined();

    const byMessage = await search(owner, "ZEBRA-UNIQUE-BODY");
    expect(byMessage.statusCode, byMessage.body).toBe(200);
    expect(sessionsOf(byMessage).map((session) => session.id)).toEqual([firstSessionId]);
    expect(sessionsOf(byMessage)[0]?.snippet).toContain("zebra-unique-body");

    const byOtherMessage = await search(owner, "budget");
    expect(sessionsOf(byOtherMessage).map((session) => session.id)).toEqual([secondSessionId]);
    expect(sessionsOf(byOtherMessage)[0]?.snippet).toContain("budget");

    const none = await search(owner, "nothing-matches-this");
    expect(sessionsOf(none)).toEqual([]);
    const wildcard = await search(owner, "%");
    expect(sessionsOf(wildcard)).toEqual([]);

    const memberSearch = await search(member, "planning");
    expect(memberSearch.statusCode, memberSearch.body).toBe(200);
    expect(sessionsOf(memberSearch)).toEqual([]);
    const memberOwn = await search(member, "member private");
    expect(sessionsOf(memberOwn).map((session) => session.id)).toEqual([memberSessionId]);

    const tooLong = await search(owner, "a".repeat(201));
    expect(tooLong.statusCode).toBe(400);

    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/sessions/${secondSessionId}`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterDelete = await search(owner, "budget");
    expect(sessionsOf(afterDelete)).toEqual([]);
  });

  it("searches shared workspace chats for members without exposing unshared ones", async () => {
    const stamp = Date.now();
    const owner = await register(`shared-chat-owner-${stamp}@example.com`, "Chat History Owner");
    const member = await register(`shared-chat-member-${stamp}@example.com`, "Chat History Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Shared Chat Search WS" },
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

    const createChat = async (sessionUser: { cookie: string; csrf: string }, message: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers: headers(sessionUser),
        payload: { message },
      });
      expect(response.statusCode, response.body).toBe(201);
      return (response.json() as { sessionId: string }).sessionId;
    };
    const ownerSharedId = await createChat(owner, `Roadmap discussion ${"x".repeat(70)} shared-zebra-phrase`);
    const ownerPrivateId = await createChat(owner, "Private unicorn-plan secret notes");
    const memberSharedId = await createChat(member, "Member retrospective notes");
    const rename = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${ownerSharedId}`,
      headers: headers(owner),
      payload: { title: "Public shared roadmap" },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    const shareOwner = await built.app.inject({
      method: "POST",
      url: `/api/ai/sessions/${ownerSharedId}/share`,
      headers: headers(owner),
      payload: {},
    });
    expect(shareOwner.statusCode, shareOwner.body).toBe(200);
    expect((shareOwner.json() as { url: string }).url).toMatch(/^\/share\/chat\//);
    const shareMember = await built.app.inject({
      method: "POST",
      url: `/api/ai/sessions/${memberSharedId}/share`,
      headers: headers(member),
      payload: {},
    });
    expect(shareMember.statusCode, shareMember.body).toBe(200);

    const search = (session: { cookie: string }, params: string) =>
      built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/sessions?${params}`,
        headers: { cookie: session.cookie },
      });
    type SharedChat = {
      id: string;
      title: string;
      ownerId: string | null;
      ownerName: string;
      sharedAt: string | null;
      url: string;
      snippet?: string;
    };
    const sharedOf = (response: { json: () => unknown }) =>
      (response.json() as { sharedChats?: SharedChat[] }).sharedChats ?? [];
    const sessionsOf = (response: { json: () => unknown }) =>
      (response.json() as { sessions: Array<{ id: string }> }).sessions;

    const ownerAll = await search(owner, "includeShared=true");
    expect(ownerAll.statusCode, ownerAll.body).toBe(200);
    expect(
      sharedOf(ownerAll)
        .map((chat) => chat.id)
        .sort(),
    ).toEqual([ownerSharedId, memberSharedId].sort());
    expect(sharedOf(ownerAll).some((chat) => chat.id === ownerPrivateId)).toBeFalsy();

    const memberByTitle = await search(member, "q=public%20shared&includeShared=true");
    expect(memberByTitle.statusCode, memberByTitle.body).toBe(200);
    expect(sessionsOf(memberByTitle)).toEqual([]);
    expect(sharedOf(memberByTitle)).toHaveLength(1);
    expect(sharedOf(memberByTitle)[0]).toMatchObject({
      id: ownerSharedId,
      title: "Public shared roadmap",
      ownerId: owner.userId,
      ownerName: "Chat History Owner",
    });
    expect(sharedOf(memberByTitle)[0]?.url).toMatch(/^\/share\/chat\//);
    expect(sharedOf(memberByTitle)[0]?.snippet).toBeUndefined();

    const memberByContent = await search(member, "q=shared-zebra-phrase&includeShared=true");
    expect(memberByContent.statusCode, memberByContent.body).toBe(200);
    expect(sharedOf(memberByContent)).toHaveLength(1);
    expect(sharedOf(memberByContent)[0]?.snippet).toContain("shared-zebra-phrase");

    const privateSearch = await search(member, "q=unicorn-plan&includeShared=true");
    expect(sharedOf(privateSearch)).toEqual([]);

    const withoutShared = await search(member, "q=public%20shared");
    expect(withoutShared.statusCode, withoutShared.body).toBe(200);
    expect((withoutShared.json() as { sharedChats?: unknown }).sharedChats).toBeUndefined();
    expect(sessionsOf(withoutShared)).toEqual([]);

    const ownerSearch = await search(owner, "q=roadmap&includeShared=true");
    expect(sessionsOf(ownerSearch).map((session) => session.id)).toEqual([ownerSharedId]);
    expect(sharedOf(ownerSearch).map((chat) => chat.id)).toEqual([ownerSharedId]);

    const unshare = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/sessions/${ownerSharedId}/share`,
      headers: headers(owner),
    });
    expect(unshare.statusCode, unshare.body).toBe(200);
    const afterUnshare = await search(member, "q=shared-zebra-phrase&includeShared=true");
    expect(sharedOf(afterUnshare)).toEqual([]);
    const memberOwnShared = await search(member, "q=retrospective&includeShared=true");
    expect(sharedOf(memberOwnShared).map((chat) => chat.id)).toEqual([memberSharedId]);

    const invalid = await search(member, "includeShared=maybe");
    expect(invalid.statusCode).toBe(400);
    const wildcard = await search(owner, "q=%25&includeShared=true");
    expect(sharedOf(wildcard)).toEqual([]);
  });
});
