import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace search filters", () => {
  test("filters results by creator, in-page scope and title only", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("search-filter-owner"), "Search Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: `Search Filters E2E ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      const memberEmail = uniqueEmail("search-filter-member");
      const member = await registerViaApi(memberPage.request, memberEmail, "Search Member");
      const invite = await apiPost<{ inviteToken: string }>(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/invitations`,
        { email: memberEmail, role: "member" },
        owner.csrfToken,
      );
      const accepted = await memberPage.request.post(`/api/invitations/${invite.inviteToken}/accept`, {
        data: {},
        headers: { "x-csrf-token": member.csrfToken },
      });
      expect(accepted.ok(), await accepted.text()).toBeTruthy();

      await apiPost(
        ownerPage.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Alpha roadmap", text: "Confidential budget details." },
        owner.csrfToken,
      );
      const memberPageResponse = await apiPost<{ page: { id: string } }>(
        memberPage.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Beta roadmap", text: "Design notes for launch." },
        member.csrfToken,
      );
      const memberPageId = memberPageResponse.page.id;
      const shared = await memberPage.request.put(`/api/pages/${memberPageId}/access`, {
        data: { entries: [{ principalKind: "user", principalId: owner.userId, level: "edit" }] },
        headers: { "x-csrf-token": member.csrfToken },
      });
      expect(shared.ok(), await shared.text()).toBeTruthy();

      await ownerPage.goto("/app/search");
      const searchInput = ownerPage.locator("#search-input");
      const results = ownerPage.locator("section", {
        has: ownerPage.getByRole("heading", { name: "Results", exact: true }),
      });
      await expect(searchInput).toBeVisible();
      await searchInput.fill("roadmap");
      await expect(results.getByText("Alpha roadmap", { exact: true })).toBeVisible();
      await expect(results.getByText("Beta roadmap", { exact: true })).toBeVisible();

      await chooseSelectMenu(ownerPage, ownerPage, "Created by", "Search Member");
      await expect(results.getByText("Beta roadmap", { exact: true })).toBeVisible();
      await expect(results.getByText("Alpha roadmap", { exact: true })).toHaveCount(0);
      await chooseSelectMenu(ownerPage, ownerPage, "Created by", "Created by anyone");
      await expect(results.getByText("Alpha roadmap", { exact: true })).toBeVisible();

      await chooseSelectMenu(ownerPage, ownerPage, "Search scope", "In a page");
      await chooseSelectMenu(ownerPage, ownerPage, "In page", "Alpha roadmap");
      await expect(results.getByText("Alpha roadmap", { exact: true })).toBeVisible();
      await expect(results.getByText("Beta roadmap", { exact: true })).toHaveCount(0);
      await searchInput.fill("notes");
      await expect(results.getByText("Beta roadmap", { exact: true })).toHaveCount(0);
      await expect(results.getByText("Alpha roadmap", { exact: true })).toHaveCount(0);

      await chooseSelectMenu(ownerPage, ownerPage, "Search scope", "Entire workspace");
      await searchInput.fill("budget");
      await expect(results.getByText("Alpha roadmap", { exact: true })).toBeVisible();
      await ownerPage.getByLabel("Title only").check();
      await expect(results.getByText("Alpha roadmap", { exact: true })).toHaveCount(0);
      await expect(results.getByText("No results", { exact: true })).toBeVisible();
      await ownerPage.getByLabel("Title only").uncheck();
      await expect(results.getByText("Alpha roadmap", { exact: true })).toBeVisible();
    } finally {
      await ownerPage.request
        .delete(`${new URL(ownerPage.url()).origin}/api/workspaces/${workspaceId}`, {
          headers: { "x-csrf-token": owner.csrfToken },
        })
        .catch(() => undefined);
      await ownerContext.close();
      await memberContext.close();
    }
  });
});
