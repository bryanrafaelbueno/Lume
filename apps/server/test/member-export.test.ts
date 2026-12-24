import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "member-export-secret", mailProvider: "none", aiProvider: "none" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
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

describe("Workspace member CSV export", () => {
  it("exports members, roles and groups for managers and rejects regular members", async () => {
    const owner = await register("member-export-owner", "Export Owner");
    const member = await register("member-export-member", "Export Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Member Export WS ${Date.now()}` },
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
    const accept = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const group = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/groups`,
      headers: headers(owner),
      payload: { name: "Reviewers", memberIds: [member.userId] },
    });
    expect(group.statusCode, group.body).toBe(201);

    const memberExport = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/members/export`,
      headers: { cookie: member.cookie },
    });
    expect(memberExport.statusCode).toBe(403);

    const exported = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/members/export`,
      headers: { cookie: owner.cookie },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.headers["content-type"]).toContain("text/csv");
    expect(exported.headers["content-disposition"]).toContain("attachment");
    const lines = exported.body.trim().split(/\r?\n/);
    expect(lines[0]).toBe("Name,Email,Role,Status,Groups,User ID,Joined at");
    expect(lines).toHaveLength(3);
    expect(exported.body).toContain(`Export Owner,${owner.email},owner,active,,${owner.userId},`);
    expect(exported.body).toContain(`Export Member,${member.email},member,active,Reviewers,${member.userId},`);
  });
});
