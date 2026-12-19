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
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "shared-chats-secret", aiProvider: "stub" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

describe("Shared AI chats", () => {
  it("shares a conversation publicly, lists shared chats, renames and revokes access with permissions", async () => {
    const stamp = Date.now();
    const owner = await register(`shared-owner-${stamp}@example.com`, "Shared Owner");
    const member = await register(`shared-member-${stamp}@example.com`, "Shared Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Shared Chats Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);

    const chat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Plan the launch checklist" },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    const sessionId = (chat.json() as { sessionId: string }).sessionId;

    const sessionsBefore = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (
        sessionsBefore.json() as { sessions: Array<{ id: string; shared: boolean; shareUrl: string | null }> }
      ).sessions.find((item) => item.id === sessionId),
    ).toMatchObject({ shared: false, shareUrl: null });

    const memberShare = await built.app.inject({
      method: "POST",
      url: `/api/ai/sessions/${sessionId}/share`,
      headers: headers(member),
    });
    expect(memberShare.statusCode).toBe(403);
    const shared = await built.app.inject({
      method: "POST",
      url: `/api/ai/sessions/${sessionId}/share`,
      headers: headers(owner),
    });
    expect(shared.statusCode, shared.body).toBe(200);
    const shareBody = shared.json() as { shared: boolean; url: string };
    expect(shareBody.shared).toBe(true);
    expect(shareBody.url).toMatch(/^\/share\/chat\/lume_chat_/);
    const token = shareBody.url.split("/").pop()!;

    const sessionsAfter = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (
        sessionsAfter.json() as { sessions: Array<{ id: string; shared: boolean; shareUrl: string | null }> }
      ).sessions.find((item) => item.id === sessionId),
    ).toMatchObject({ shared: true, shareUrl: shareBody.url });

    const publicChat = await built.app.inject({ method: "GET", url: `/api/public/chats/${token}` });
    expect(publicChat.statusCode, publicChat.body).toBe(200);
    const publicBody = publicChat.json() as {
      chat: {
        title: string;
        ownerName: string;
        workspaceName: string;
        showPublicBadge: boolean;
        messages: Array<{ role: string; content: string; citations: string[] }>;
      };
    };
    expect(publicBody.chat).toMatchObject({
      title: "Plan the launch checklist",
      ownerName: "Shared Owner",
      workspaceName: "Shared Chats Workspace",
      showPublicBadge: true,
    });
    expect(publicBody.chat.messages.some((message) => message.role === "user")).toBe(true);
    expect(publicBody.chat.messages.some((message) => message.role === "assistant")).toBe(true);
    expect(Array.isArray(publicBody.chat.messages[1]?.citations)).toBe(true);

    const sharedList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/shared-chats`,
      headers: { cookie: member.cookie },
    });
    expect(sharedList.statusCode, sharedList.body).toBe(200);
    expect(
      (sharedList.json() as { sharedChats: Array<{ id: string; title: string; ownerName: string; url: string }> })
        .sharedChats,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: sessionId,
          title: "Plan the launch checklist",
          ownerName: "Shared Owner",
          url: shareBody.url,
        }),
      ]),
    );

    const rename = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/sessions/${sessionId}`,
      headers: headers(owner),
      payload: { title: "Launch planning shared" },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    const renamedPublic = await built.app.inject({ method: "GET", url: `/api/public/chats/${token}` });
    expect((renamedPublic.json() as { chat: { title: string } }).chat.title).toBe("Launch planning shared");

    const memberRevoke = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/sessions/${sessionId}/share`,
      headers: headers(member),
    });
    expect(memberRevoke.statusCode).toBe(403);
    const revoke = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/sessions/${sessionId}/share`,
      headers: headers(owner),
    });
    expect(revoke.statusCode, revoke.body).toBe(200);
    const publicAfterRevoke = await built.app.inject({ method: "GET", url: `/api/public/chats/${token}` });
    expect(publicAfterRevoke.statusCode).toBe(404);
    const listAfterRevoke = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/shared-chats`,
      headers: { cookie: owner.cookie },
    });
    expect((listAfterRevoke.json() as { sharedChats: unknown[] }).sharedChats).toHaveLength(0);
    const badToken = await built.app.inject({ method: "GET", url: "/api/public/chats/not-a-real-token" });
    expect(badToken.statusCode).toBe(404);
  });
});
