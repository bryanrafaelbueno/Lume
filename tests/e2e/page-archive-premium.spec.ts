import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - archive pages separate from trash", () => {
  test("archives a parent with subpages, hides it from search by default and unarchives from page and library", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const owner = await registerViaApi(page.request, uniqueEmail("page-archive-e2e"), "Page Archive E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Page Archive E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const suffix = Date.now();
    const parentTitle = `ArchiveParent${suffix}`;
    const childTitle = `ArchiveChild${suffix}`;
    try {
      const parent = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: parentTitle, text: "Parent content." },
        owner.csrfToken,
      );
      const child = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: childTitle, parentType: "page", parentId: parent.page.id },
        owner.csrfToken,
      );

      await page.goto(`/app/page/${parent.page.id}`);
      await expect(page.getByLabel("Page title")).toHaveValue(parentTitle);
      await page.getByRole("button", { name: "More actions", exact: true }).click();
      await page.getByRole("menuitem", { name: "Archive page", exact: true }).click();
      await expect(page.getByText("Page archived.").first()).toBeVisible();
      const archivedBanner = page.locator(".archived-banner");
      await expect(archivedBanner).toBeVisible();
      await expect(archivedBanner).toContainText("Archived by Page Archive E2E");
      await expect(archivedBanner.getByRole("button", { name: "Unarchive", exact: true })).toBeVisible();

      await page.goto("/app/search");
      const searchInput = page.locator("#search-input");
      await searchInput.fill(parentTitle);
      await expect(page.getByText("No results", { exact: true })).toBeVisible();
      await page.getByLabel("Include archived").check();
      const results = page.locator("section", {
        has: page.getByRole("heading", { name: "Results", exact: true }),
      });
      const resultLink = results.getByRole("link", { name: new RegExp(parentTitle) });
      await expect(resultLink).toBeVisible();
      await expect(results.getByText("Archived", { exact: true })).toBeVisible();
      await resultLink.click();
      await expect(page).toHaveURL(new RegExp(`/app/page/${parent.page.id}`));
      await expect(page.locator(".archived-banner")).toBeVisible();
      await page.locator(".archived-banner").getByRole("button", { name: "Unarchive", exact: true }).click();
      await expect(page.getByText("Page unarchived.").first()).toBeVisible();
      await expect(page.locator(".archived-banner")).toHaveCount(0);

      await page.goto("/app/library");
      await page.getByRole("tab", { name: /^Archived/ }).click();
      const libraryList = page.getByRole("list", { name: "Library pages" });
      const childLink = libraryList.getByRole("link", { name: childTitle, exact: true });
      await expect(childLink).toBeVisible();
      await page.getByRole("button", { name: `Unarchive ${childTitle}`, exact: true }).click();
      await expect(page.getByText("Page unarchived.").first()).toBeVisible();
      await expect(libraryList.getByRole("link", { name: childTitle, exact: true })).toHaveCount(0);

      const childDetail = await page.request.get(`/api/pages/${child.page.id}`);
      expect(childDetail.ok(), await childDetail.text()).toBeTruthy();
      expect((await childDetail.json()) as { page: { isArchived: boolean } }).toMatchObject({
        page: { isArchived: false },
      });
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
