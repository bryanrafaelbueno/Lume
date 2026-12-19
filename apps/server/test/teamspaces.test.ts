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
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "teamspace-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Teamspaces - duplicate settings and leave", () => {
  it("duplicates privacy/settings without members, blocks non-owners and supports leaving with ownership handoff", async () => {
    const stamp = Date.now();
    const owner = await register(`team-owner-${stamp}@example.com`, "Team Owner");
    const member = await register(`team-member-${stamp}@example.com`, "Team Member");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Teamspaces WS" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: `team-member-${stamp}@example.com`, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const inviteToken = (invite.json() as { inviteToken: string }).inviteToken;
    const accept = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accept.statusCode, accept.body).toBe(200);

    const create = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/teamspaces`,
      headers: headers(owner),
      payload: {
        name: "Operations",
        description: "Run the day to day",
        privacy: "open",
        defaultLevel: "edit",
      },
    });
    expect(create.statusCode, create.body).toBe(201);
    const teamspaceId = (create.json() as { teamspace: { id: string } }).teamspace.id;
    const join = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/members`,
      headers: headers(member),
      payload: { role: "member" },
    });
    expect(join.statusCode, join.body).toBe(201);
    const memberView = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/teamspaces`,
      headers: { cookie: member.cookie },
    });
    const memberTeams = (
      memberView.json() as {
        teamspaces: Array<{ id: string; myRole: string | null; canManage: boolean; isDefault: boolean }>;
      }
    ).teamspaces;
    const opsForMember = memberTeams.find((team) => team.id === teamspaceId);
    expect(opsForMember).toMatchObject({ myRole: "member", canManage: false });
    const generalForMember = memberTeams.find((team) => team.isDefault);
    expect(generalForMember?.myRole).toBe("member");

    const memberDuplicate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/duplicate`,
      headers: headers(member),
      payload: { name: "Member Copy" },
    });
    expect(memberDuplicate.statusCode, memberDuplicate.body).toBe(403);

    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/duplicate`,
      headers: headers(owner),
      payload: { name: "Operations Copy" },
    });
    expect(duplicate.statusCode, duplicate.body).toBe(201);
    const duplicateBody = (
      duplicate.json() as {
        teamspace: {
          id: string;
          name: string;
          description: string;
          privacy: string;
          isDefault: boolean;
          defaultLevel: string;
          myRole: string;
        };
      }
    ).teamspace;
    expect(duplicateBody).toMatchObject({
      name: "Operations Copy",
      description: "Run the day to day",
      privacy: "open",
      isDefault: false,
      defaultLevel: "edit",
      myRole: "owner",
    });
    const ownerList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/teamspaces`,
      headers: { cookie: owner.cookie },
    });
    const allTeams = (
      ownerList.json() as {
        teamspaces: Array<{
          id: string;
          name: string;
          canManage: boolean;
          members: Array<{ userId: string; role: string }>;
        }>;
      }
    ).teamspaces;
    const duplicated = allTeams.find((team) => team.id === duplicateBody.id);
    expect(duplicated?.canManage).toBe(true);
    expect(duplicated?.members).toEqual([
      { userId: owner.userId, role: "owner", name: "Team Owner", email: `team-owner-${stamp}@example.com` },
    ]);
    const memberAfterDuplicate = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/teamspaces`,
      headers: { cookie: member.cookie },
    });
    const duplicateForMember = (
      memberAfterDuplicate.json() as {
        teamspaces: Array<{ id: string; myRole: string | null }>;
      }
    ).teamspaces.find((team) => team.id === duplicateBody.id);
    expect(duplicateForMember?.myRole).toBeNull();

    const defaultLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/teamspaces/${generalForMember!.id}/leave`,
      headers: headers(owner),
    });
    expect(defaultLeave.statusCode, defaultLeave.body).toBe(400);
    expect(defaultLeave.body).toContain("default teamspace");

    const memberLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/leave`,
      headers: headers(member),
    });
    expect(memberLeave.statusCode, memberLeave.body).toBe(200);
    const memberLeaveAgain = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/leave`,
      headers: headers(member),
    });
    expect(memberLeaveAgain.statusCode).toBe(400);

    // Rejoin and promote the member, then owner leaves: ownership transfers to the member.
    const joinAgain = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/members`,
      headers: headers(member),
      payload: { role: "member" },
    });
    expect(joinAgain.statusCode, joinAgain.body).toBe(201);
    const ownerLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/teamspaces/${teamspaceId}/leave`,
      headers: headers(owner),
    });
    expect(ownerLeave.statusCode, ownerLeave.body).toBe(200);
    const memberNowOwner = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/teamspaces`,
      headers: { cookie: member.cookie },
    });
    const opsNow = (
      memberNowOwner.json() as {
        teamspaces: Array<{ id: string; myRole: string | null; canManage: boolean }>;
      }
    ).teamspaces.find((team) => team.id === teamspaceId);
    expect(opsNow).toMatchObject({ myRole: "owner", canManage: true });

    // The sole owner of the duplicated teamspace can leave; the teamspace remains accessible to the workspace owner.
    const duplicateLeave = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/teamspaces/${duplicateBody.id}/leave`,
      headers: headers(owner),
    });
    expect(duplicateLeave.statusCode, duplicateLeave.body).toBe(200);
    const ownerListAfter = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/teamspaces`,
      headers: { cookie: owner.cookie },
    });
    const duplicateAfterLeave = (
      ownerListAfter.json() as {
        teamspaces: Array<{ id: string; myRole: string | null }>;
      }
    ).teamspaces.find((team) => team.id === duplicateBody.id);
    expect(duplicateAfterLeave?.myRole).toBeNull();
  });
});
