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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "sites-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Public sites", () => {
  it("publishes pages as sites with unique slugs, edits and unpublishes, enforces managers and workspace flag", async () => {
    const stamp = Date.now();
    const owner = await register(`sites-owner-${stamp}@example.com`, "Sites Owner");
    const member = await register(`sites-member-${stamp}@example.com`, "Sites Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Sites Workspace" },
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

    const createPage = async (title: string) => {
      const created = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/pages`,
        headers: headers(owner),
        payload: { title, text: `${title} site content` },
      });
      expect(created.statusCode, created.body).toBe(201);
      return (created.json() as { page: { id: string } }).page.id;
    };
    const pageId = await createPage("My Launch Page");
    const secondPageId = await createPage("Second Launch Page");

    const memberCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(member),
      payload: { pageId, slug: "member-site" },
    });
    expect(memberCreate.statusCode).toBe(403);

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(owner),
      payload: { pageId },
    });
    expect(created.statusCode, created.body).toBe(201);
    const createdSite = (
      created.json() as {
        site: {
          id: string;
          pageId: string;
          slug: string;
          published: boolean;
          pageTitle: string;
          pagePublicSlug: string | null;
          url: string;
        };
      }
    ).site;
    expect(createdSite).toMatchObject({
      pageId,
      slug: "my-launch-page",
      published: true,
      pageTitle: "My Launch Page",
      url: "/p/my-launch-page",
    });
    expect(createdSite.pagePublicSlug).toBeTruthy();
    const siteId = createdSite.id;

    const publicBefore = await built.app.inject({ method: "GET", url: "/api/public/pages/my-launch-page" });
    expect(publicBefore.statusCode, publicBefore.body).toBe(200);
    expect((publicBefore.json() as { page: { title: string } }).page.title).toBe("My Launch Page");

    const duplicatePage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(owner),
      payload: { pageId, slug: "another-address" },
    });
    expect(duplicatePage.statusCode).toBe(409);
    const duplicateSlug = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(owner),
      payload: { pageId: secondPageId, slug: "my-launch-page" },
    });
    expect(duplicateSlug.statusCode).toBe(409);
    const invalidSlug = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(owner),
      payload: { pageId: secondPageId, slug: "Bad Slug!" },
    });
    expect(invalidSlug.statusCode).toBe(400);
    const secondSite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(owner),
      payload: { pageId: secondPageId, slug: "second-launch" },
    });
    expect(secondSite.statusCode, secondSite.body).toBe(201);
    const secondSiteId = (secondSite.json() as { site: { id: string } }).site.id;

    const memberList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: { cookie: member.cookie },
    });
    expect(memberList.statusCode, memberList.body).toBe(200);
    const listedSites = (memberList.json() as { sites: Array<{ slug: string; url: string }> }).sites;
    expect(listedSites.map((site) => site.slug).sort()).toEqual(["my-launch-page", "second-launch"]);

    const memberPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${siteId}`,
      headers: headers(member),
      payload: { slug: "member-edit" },
    });
    expect(memberPatch.statusCode).toBe(403);
    const invalidPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${siteId}`,
      headers: headers(owner),
      payload: { slug: "-bad-" },
    });
    expect(invalidPatch.statusCode).toBe(400);
    const conflictPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${siteId}`,
      headers: headers(owner),
      payload: { slug: "second-launch" },
    });
    expect(conflictPatch.statusCode).toBe(409);
    const renamed = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${siteId}`,
      headers: headers(owner),
      payload: { slug: "launch-updated" },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect((renamed.json() as { site: { slug: string; url: string } }).site).toMatchObject({
      slug: "launch-updated",
      url: "/p/launch-updated",
    });
    const oldAddress = await built.app.inject({ method: "GET", url: "/api/public/pages/my-launch-page" });
    expect(oldAddress.statusCode).toBe(404);
    const newAddress = await built.app.inject({ method: "GET", url: "/api/public/pages/launch-updated" });
    expect(newAddress.statusCode).toBe(200);

    const unpublished = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${siteId}`,
      headers: headers(owner),
      payload: { published: false },
    });
    expect(unpublished.statusCode, unpublished.body).toBe(200);
    expect((unpublished.json() as { site: { published: boolean } }).site.published).toBe(false);
    const unpublishedAddress = await built.app.inject({ method: "GET", url: "/api/public/pages/launch-updated" });
    expect(unpublishedAddress.statusCode).toBe(404);
    const republished = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${siteId}`,
      headers: headers(owner),
      payload: { published: true },
    });
    expect(republished.statusCode).toBe(200);
    expect((republished.json() as { site: { published: boolean } }).site.published).toBe(true);
    const republishedAddress = await built.app.inject({ method: "GET", url: "/api/public/pages/launch-updated" });
    expect(republishedAddress.statusCode).toBe(200);

    const memberDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/sites/${siteId}`,
      headers: headers(member),
    });
    expect(memberDelete.statusCode).toBe(403);
    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/sites/${siteId}`,
      headers: headers(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const removedAddress = await built.app.inject({ method: "GET", url: "/api/public/pages/launch-updated" });
    expect(removedAddress.statusCode).toBe(404);
    const pageStillPublic = await built.app.inject({
      method: "GET",
      url: `/api/public/pages/${createdSite.pagePublicSlug}`,
    });
    expect(pageStillPublic.statusCode, pageStillPublic.body).toBe(200);
    const sitesAfterRemove = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: { cookie: owner.cookie },
    });
    expect((sitesAfterRemove.json() as { sites: Array<{ id: string }> }).sites.map((item) => item.id)).toEqual([
      secondSiteId,
    ]);

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { disablePublicLinks: true } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const thirdPageId = await createPage("Disabled Site Page");
    const blockedCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/sites`,
      headers: headers(owner),
      payload: { pageId: thirdPageId },
    });
    expect(blockedCreate.statusCode).toBe(403);
    const blockedPublish = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${secondSiteId}`,
      headers: headers(owner),
      payload: { published: false },
    });
    expect(blockedPublish.statusCode).toBe(200);
    const blockedRepublish = await built.app.inject({
      method: "PATCH",
      url: `/api/sites/${secondSiteId}`,
      headers: headers(owner),
      payload: { published: true },
    });
    expect(blockedRepublish.statusCode).toBe(403);
  });
});
