import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { rebuildSearchIndex } from "../src/modules/search";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "search-filters-secret",
      mailProvider: "none",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const email = `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Search Filter User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

describe("Search filters", () => {
  it("filters by title only, creator and in-page scope", async () => {
    const owner = await register("search-owner");
    const member = await register("search-member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Search Filters WS ${Date.now()}` },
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
      payload: { title: "Alpha roadmap", text: "Confidential budget details." },
    });
    expect(ownerPage.statusCode, ownerPage.body).toBe(201);
    const ownerPageId = (ownerPage.json() as { page: { id: string } }).page.id;
    const memberPage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(member),
      payload: { title: "Beta roadmap", text: "Design notes for launch." },
    });
    expect(memberPage.statusCode, memberPage.body).toBe(201);
    const memberPageId = (memberPage.json() as { page: { id: string } }).page.id;
    const shared = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${memberPageId}/access`,
      headers: headers(member),
      payload: { entries: [{ principalKind: "user", principalId: owner.userId, level: "edit" }] },
    });
    expect(shared.statusCode, shared.body).toBe(200);
    await rebuildSearchIndex(built.ctx.db, workspaceId);

    const search = async (params: string) => {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/search?${params}`,
        headers: headers(owner),
      });
      return response;
    };
    const ids = (response: { json: () => unknown }) =>
      ((response.json() as { results: Array<{ id: string }> }).results ?? []).map((result) => result.id).sort();

    const all = await search("q=roadmap");
    expect(all.statusCode, all.body).toBe(200);
    expect(ids(all)).toEqual([ownerPageId, memberPageId].sort());

    const titleOnly = await search("q=roadmap&titleOnly=true");
    expect(titleOnly.statusCode, titleOnly.body).toBe(200);
    expect(ids(titleOnly)).toEqual([ownerPageId, memberPageId].sort());

    const contentOnlyMatch = await search("q=budget");
    expect(ids(contentOnlyMatch)).toEqual([ownerPageId]);
    const hiddenByTitleOnly = await search("q=budget&titleOnly=true");
    expect(ids(hiddenByTitleOnly)).toEqual([]);
    const notesHiddenByTitleOnly = await search("q=notes&titleOnly=true");
    expect(ids(notesHiddenByTitleOnly)).toEqual([]);

    const ownerCreated = await search(`q=roadmap&createdBy=${owner.userId}`);
    expect(ownerCreated.statusCode, ownerCreated.body).toBe(200);
    expect(ids(ownerCreated)).toEqual([ownerPageId]);
    const memberCreated = await search(`q=roadmap&createdBy=${member.userId}`);
    expect(memberCreated.statusCode, memberCreated.body).toBe(200);
    expect(ids(memberCreated)).toEqual([memberPageId]);

    const inPage = await search(`q=roadmap&scope=page&pageId=${ownerPageId}`);
    expect(inPage.statusCode, inPage.body).toBe(200);
    expect(ids(inPage)).toEqual([ownerPageId]);
    const inMemberPage = await search(`q=roadmap&scope=page&pageId=${memberPageId}`);
    expect(ids(inMemberPage)).toEqual([memberPageId]);

    const invalidFlag = await search("q=roadmap&titleOnly=maybe");
    expect(invalidFlag.statusCode).toBe(400);
  });
});
