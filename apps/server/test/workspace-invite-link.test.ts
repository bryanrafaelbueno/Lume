import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "invite-link-secret",
      mailProvider: "none",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const email = `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Invite Link User", password: "StrongPassword123" },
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

async function inviteAs(
  inviter: { cookie: string; csrf: string },
  invitee: { cookie: string; csrf: string; email: string },
  workspaceId: string,
  role: string,
) {
  const invite = await built.app.inject({
    method: "POST",
    url: `/api/workspaces/${workspaceId}/invitations`,
    headers: headers(inviter),
    payload: { email: invitee.email, role },
  });
  expect(invite.statusCode, invite.body).toBe(201);
  const accepted = await built.app.inject({
    method: "POST",
    url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
    headers: headers(invitee),
  });
  expect(accepted.statusCode, accepted.body).toBe(200);
}

describe("Workspace invite links", () => {
  it("creates, shares, rotates and accepts reusable workspace invite links", async () => {
    const owner = await register("invite-link-owner");
    const admin = await register("invite-link-admin");
    const member = await register("invite-link-member");
    const joiner = await register("invite-link-joiner");
    const secondJoiner = await register("invite-link-second");
    const workspaceName = `Invite Link WS ${Date.now()}`;
    const workspaceId = await createWorkspace(owner, workspaceName);
    await inviteAs(owner, admin, workspaceId, "admin");
    await inviteAs(owner, member, workspaceId, "member");
    const base = `/api/workspaces/${workspaceId}/invite-link`;

    const first = await built.app.inject({ method: "GET", url: base, headers: headers(owner) });
    expect(first.statusCode, first.body).toBe(200);
    const firstLink = (first.json() as { link: { token: string; path: string; role: string; createdAt: string } }).link;
    expect(firstLink.role).toBe("member");
    expect(firstLink.path).toBe(`/join/${firstLink.token}`);
    expect(firstLink.token).toMatch(/^lume_join_/);
    expect(firstLink.createdAt).toBeTruthy();

    const secondRead = await built.app.inject({ method: "GET", url: base, headers: headers(admin) });
    expect(secondRead.statusCode, secondRead.body).toBe(200);
    expect((secondRead.json() as { link: { token: string } }).link.token).toBe(firstLink.token);
    const stored = await built.ctx.db.query<{ token_hash: string; token_enc: string }>(
      "SELECT token_hash, token_enc FROM workspace_invite_links WHERE workspace_id = $1",
      [workspaceId],
    );
    expect(stored.rows[0]?.token_enc).toMatch(/^enc:v1:/);
    expect(stored.rows[0]?.token_hash).not.toContain(firstLink.token);

    const memberRead = await built.app.inject({ method: "GET", url: base, headers: headers(member) });
    expect(memberRead.statusCode).toBe(403);
    const memberRotate = await built.app.inject({ method: "POST", url: base, headers: headers(member) });
    expect(memberRotate.statusCode).toBe(403);
    const outsiderRead = await built.app.inject({ method: "GET", url: base, headers: headers(joiner) });
    expect(outsiderRead.statusCode).toBe(404);

    const preview = await built.app.inject({ method: "GET", url: `/api/join/${firstLink.token}` });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json() as unknown).toMatchObject({ workspaceName, role: "member" });
    const missingPreview = await built.app.inject({ method: "GET", url: "/api/join/lume_join_missing" });
    expect(missingPreview.statusCode).toBe(404);

    const joined = await built.app.inject({
      method: "POST",
      url: `/api/join/${firstLink.token}/accept`,
      headers: headers(joiner),
    });
    expect(joined.statusCode, joined.body).toBe(200);
    expect(joined.json() as unknown).toMatchObject({
      ok: true,
      workspaceId,
      role: "member",
      alreadyMember: false,
    });
    const workspaces = await built.app.inject({ method: "GET", url: "/api/workspaces", headers: headers(joiner) });
    expect(
      (workspaces.json() as { workspaces: Array<{ id: string }> }).workspaces.some((ws) => ws.id === workspaceId),
    ).toBe(true);
    const members = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/members`,
      headers: headers(owner),
    });
    expect(
      (members.json() as { members: Array<{ userId: string }> }).members.some((item) => item.userId === joiner.userId),
    ).toBe(true);

    const joinedAgain = await built.app.inject({
      method: "POST",
      url: `/api/join/${firstLink.token}/accept`,
      headers: headers(joiner),
    });
    expect(joinedAgain.statusCode, joinedAgain.body).toBe(200);
    expect(joinedAgain.json() as unknown).toMatchObject({ role: "member", alreadyMember: true });
    const ownerRejoin = await built.app.inject({
      method: "POST",
      url: `/api/join/${firstLink.token}/accept`,
      headers: headers(owner),
    });
    expect(ownerRejoin.statusCode, ownerRejoin.body).toBe(200);
    expect(ownerRejoin.json() as unknown).toMatchObject({ role: "owner", alreadyMember: true });

    const rotated = await built.app.inject({ method: "POST", url: base, headers: headers(admin) });
    expect(rotated.statusCode, rotated.body).toBe(200);
    const rotatedLink = (rotated.json() as { link: { token: string; path: string; rotatedAt: string } }).link;
    expect(rotatedLink.token).not.toBe(firstLink.token);
    expect(rotatedLink.rotatedAt).toBeTruthy();
    expect(rotatedLink.path).toBe(`/join/${rotatedLink.token}`);

    const oldPreview = await built.app.inject({ method: "GET", url: `/api/join/${firstLink.token}` });
    expect(oldPreview.statusCode).toBe(404);
    const oldAccept = await built.app.inject({
      method: "POST",
      url: `/api/join/${firstLink.token}/accept`,
      headers: headers(secondJoiner),
    });
    expect(oldAccept.statusCode).toBe(404);
    const newAccept = await built.app.inject({
      method: "POST",
      url: `/api/join/${rotatedLink.token}/accept`,
      headers: headers(secondJoiner),
    });
    expect(newAccept.statusCode, newAccept.body).toBe(200);
    expect(newAccept.json() as unknown).toMatchObject({ workspaceId, role: "member", alreadyMember: false });

    const audit = await built.ctx.db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE workspace_id = $1 AND action LIKE 'workspace.invite_link_%' ORDER BY created_at ASC",
      [workspaceId],
    );
    const actions = audit.rows.map((row) => row.action);
    expect(actions).toContain("workspace.invite_link_created");
    expect(actions).toContain("workspace.invite_link_accepted");
    expect(actions).toContain("workspace.invite_link_rotated");
  });
});
