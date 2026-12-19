import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - workspace Library", () => {
  test("browses pages by sections, searches, selects multiple pages and runs bulk favorite and trash actions", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const createdIds: string[] = [];
    const createPage = async (title: string) => {
      const created = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title, text: `${title} content` },
        session.csrfToken,
      );
      createdIds.push(created.page.id);
      return created.page.id;
    };
    const alphaId = await createPage("Library Alpha");
    const sharedId = await createPage("Library Shared");
    const favoriteId = await createPage("Library Favorite");
    const share = await page.request.put(`/api/pages/${sharedId}/access`, {
      headers: { "x-csrf-token": session.csrfToken },
      data: { generalAccess: "workspace" },
    });
    expect(share.ok(), await share.text()).toBeTruthy();
    const favorite = await page.request.post(`/api/pages/${favoriteId}/favorite`, {
      headers: { "x-csrf-token": session.csrfToken },
      data: {},
    });
    expect(favorite.ok(), await favorite.text()).toBeTruthy();

    try {
      const sidebarLink = page.locator(".sidebar-nav").getByRole("link", { name: "Library", exact: true });
      await expect(sidebarLink).toBeVisible();
      await sidebarLink.click();
      await expect(page).toHaveURL(/\/app\/library$/);
      await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
      const tabs = page.getByRole("tablist", { name: "Library sections" });
      await expect(tabs.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
      const list = page.locator(".library-list");
      await expect(list.getByRole("link", { name: "Library Alpha" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Shared" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Favorite" })).toBeVisible();

      await page.getByLabel("Search library").fill("Shared");
      await expect(list.getByRole("link", { name: "Library Shared" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Alpha" })).toHaveCount(0);
      await page.getByLabel("Search library").fill("");

      await tabs.getByRole("tab", { name: /^Favorites/ }).click();
      await expect(list.getByRole("link", { name: "Library Favorite" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Alpha" })).toHaveCount(0);

      await tabs.getByRole("tab", { name: /^Shared/ }).click();
      await expect(list.getByRole("link", { name: "Library Shared" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Alpha" })).toHaveCount(0);
      await expect(list.getByRole("link", { name: "Library Favorite" })).toHaveCount(0);

      await tabs.getByRole("tab", { name: /^Private/ }).click();
      await expect(list.getByRole("link", { name: "Library Alpha" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Favorite" })).toBeVisible();
      await expect(list.getByRole("link", { name: "Library Shared" })).toHaveCount(0);

      await page.goto(`/app/page/${alphaId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Library Alpha");
      await page.goto("/app/library");
      await page.getByRole("tab", { name: /^Recents/ }).click();
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Alpha" })).toBeVisible();

      await page.getByRole("tab", { name: /^All/ }).click();
      await page.getByLabel("Search library").fill("Library");
      await page.getByRole("checkbox", { name: "Select Library Alpha" }).check();
      await page.getByRole("checkbox", { name: "Select Library Shared" }).check();
      const bulk = page.getByRole("region", { name: "Bulk actions" });
      await expect(bulk).toContainText("2 selected");
      await bulk.getByRole("button", { name: "Add to favorites" }).click();
      await expect(page.getByText("2 page(s) added to favorites.")).toBeVisible();
      await expect(bulk).toHaveCount(0);

      await page.getByLabel("Search library").fill("");
      await page.getByRole("tab", { name: /^Favorites/ }).click();
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Alpha" })).toBeVisible();
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Shared" })).toBeVisible();
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Favorite" })).toBeVisible();
      await page.getByRole("checkbox", { name: "Select all visible pages" }).check();
      await page
        .getByRole("region", { name: "Bulk actions" })
        .getByRole("button", { name: "Remove from favorites" })
        .click();
      await expect(page.getByText("3 page(s) removed from favorites.")).toBeVisible();
      await expect(page.getByText("No pages in Favorites")).toBeVisible();

      await page.getByRole("tab", { name: /^All/ }).click();
      await page.getByRole("checkbox", { name: "Select Library Alpha" }).check();
      await page.getByRole("checkbox", { name: "Select Library Shared" }).check();
      await page.getByRole("region", { name: "Bulk actions" }).getByRole("button", { name: "Move to trash" }).click();
      const confirmDialog = page.getByRole("dialog", { name: "Move pages to trash" });
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: "Move to trash" }).click();
      await expect(page.getByText("Moved 2 page(s) to trash.")).toBeVisible();
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Alpha" })).toHaveCount(0);
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Shared" })).toHaveCount(0);
      await expect(page.locator(".library-list").getByRole("link", { name: "Library Favorite" })).toBeVisible();
    } finally {
      for (const id of createdIds) {
        await page.request
          .delete(`/api/pages/${id}/permanent`, { headers: { "x-csrf-token": session.csrfToken } })
          .catch(() => undefined);
      }
    }
  });
});
