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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "skills-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("AI Skills management", () => {
  it("returns owner metadata, lets creators edit/delete their skills and blocks other members", async () => {
    const stamp = Date.now();
    const owner = await register(`skills-owner-${stamp}@example.com`, "Skills Owner");
    const member = await register(`skills-member-${stamp}@example.com`, "Skills Member");
    const other = await register(`skills-other-${stamp}@example.com`, "Skills Other");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Skills WS" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    for (const user of [member, other]) {
      const invite = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/invitations`,
        headers: headers(owner),
        payload: { email: user.email, role: "member" },
      });
      expect(invite.statusCode, invite.body).toBe(201);
      const token = (invite.json() as { inviteToken: string }).inviteToken;
      const accept = await built.app.inject({
        method: "POST",
        url: `/api/invitations/${token}/accept`,
        headers: headers(user),
      });
      expect(accept.statusCode, accept.body).toBe(200);
    }

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: headers(member),
      payload: {
        name: "Release notes",
        description: "Draft release notes from merged changes.",
        instructions: "Summarize merged work into friendly release notes.",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const skillId = (created.json() as { skill: { id: string } }).skill.id;

    const listForMember = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: { cookie: member.cookie },
    });
    expect(listForMember.statusCode, listForMember.body).toBe(200);
    const memberSkill = (
      listForMember.json() as {
        skills: Array<{
          id: string;
          name: string;
          description: string;
          createdBy: string;
          ownerName: string;
          isOwner: boolean;
          updatedAt: string;
        }>;
      }
    ).skills.find((skill) => skill.id === skillId);
    expect(memberSkill).toMatchObject({
      name: "Release notes",
      description: "Draft release notes from merged changes.",
      createdBy: member.userId,
      ownerName: "Skills Member",
      isOwner: true,
    });
    expect(memberSkill?.updatedAt).toBeTruthy();

    const listForOther = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: { cookie: other.cookie },
    });
    const otherView = (
      listForOther.json() as { skills: Array<{ id: string; ownerName: string; isOwner: boolean }> }
    ).skills.find((skill) => skill.id === skillId);
    expect(otherView).toMatchObject({ ownerName: "Skills Member", isOwner: false });

    const patchOwn = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(member),
      payload: { description: "Updated description", instructions: "Write concise release notes." },
    });
    expect(patchOwn.statusCode, patchOwn.body).toBe(200);
    const patchOther = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(other),
      payload: { description: "Should not apply" },
    });
    expect(patchOther.statusCode, patchOther.body).toBe(403);
    const deleteOther = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(other),
    });
    expect(deleteOther.statusCode, deleteOther.body).toBe(403);
    const ownerList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (ownerList.json() as { skills: Array<{ id: string; description: string; instructions: string }> }).skills.find(
        (skill) => skill.id === skillId,
      ),
    ).toMatchObject({
      description: "Updated description",
      instructions: "Write concise release notes.",
    });

    const ownerSkillResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: headers(owner),
      payload: { name: "Owner skill", instructions: "Owner managed instructions." },
    });
    expect(ownerSkillResponse.statusCode, ownerSkillResponse.body).toBe(201);
    const ownerSkillId = (ownerSkillResponse.json() as { skill: { id: string } }).skill.id;
    const memberDeletesOwnerSkill = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/skills/${ownerSkillId}`,
      headers: headers(member),
    });
    expect(memberDeletesOwnerSkill.statusCode, memberDeletesOwnerSkill.body).toBe(403);
    const ownerDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/skills/${ownerSkillId}`,
      headers: headers(owner),
    });
    expect(ownerDelete.statusCode, ownerDelete.body).toBe(200);
    const creatorDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(member),
    });
    expect(creatorDelete.statusCode, creatorDelete.body).toBe(200);
    const afterDelete = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: { cookie: member.cookie },
    });
    expect((afterDelete.json() as { skills: unknown[] }).skills).toHaveLength(0);
  });

  it("enforces workspace AI skill controls and exposes download settings", async () => {
    const stamp = Date.now();
    const owner = await register(`skills-controls-${stamp}@example.com`, "Skills Controls");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Skills Controls WS" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: headers(owner),
      payload: { name: "Workspace recap", instructions: "Summarize workspace updates." },
    });
    expect(created.statusCode, created.body).toBe(201);
    const skillId = (created.json() as { skill: { id: string } }).skill.id;

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { disableSkills: true, allowSkillDownloads: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const listDisabled = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: { cookie: owner.cookie },
    });
    expect(listDisabled.statusCode, listDisabled.body).toBe(200);
    expect(listDisabled.json()).toMatchObject({ disabled: true, allowDownloads: false });
    expect((listDisabled.json() as { skills: unknown[] }).skills).toHaveLength(1);

    const blockedCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: headers(owner),
      payload: { name: "Blocked skill", instructions: "Should not be created." },
    });
    expect(blockedCreate.statusCode, blockedCreate.body).toBe(403);
    expect(blockedCreate.body).toContain("Skills are disabled for this workspace.");
    const blockedPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(owner),
      payload: { description: "Should not apply" },
    });
    expect(blockedPatch.statusCode, blockedPatch.body).toBe(403);
    const blockedRun = await built.app.inject({
      method: "POST",
      url: `/api/ai/skills/${skillId}/run`,
      headers: headers(owner),
      payload: { input: "Run while disabled" },
    });
    expect(blockedRun.statusCode, blockedRun.body).toBe(403);
    const blockedDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(owner),
    });
    expect(blockedDelete.statusCode, blockedDelete.body).toBe(403);

    const enabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { disableSkills: false, allowSkillDownloads: true } },
    });
    expect(enabled.statusCode, enabled.body).toBe(200);
    const listEnabled = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/skills`,
      headers: { cookie: owner.cookie },
    });
    expect(listEnabled.json()).toMatchObject({ disabled: false, allowDownloads: true });
    const patched = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(owner),
      payload: { description: "Enabled again" },
    });
    expect(patched.statusCode, patched.body).toBe(200);
  });
});
