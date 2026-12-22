import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - database page panels", () => {
  test("opens comments, version history and updates and metrics for a database page", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("db-panels"), "DB Panels User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `DB Panels Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const database = await apiPost<{
      database: { database: { id: string }; pageId: string; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Panels Database ${Date.now()}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const pageId = database.database.pageId;
    const dataSourceId = database.database.dataSources[0]!.id;
    await apiPost(
      page.request,
      `/api/pages/${pageId}/blocks`,
      { type: "paragraph", richText: [{ text: "Database page intro" }] },
      user.csrfToken,
    );
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Panel row", Score: 2 } },
      user.csrfToken,
    );
    await apiPost(page.request, `/api/pages/${pageId}/versions`, { label: "Baseline" }, user.csrfToken);
    await page.request.get(`/api/pages/${pageId}`);
    try {
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();

      const openMenu = async () => {
        await page.getByRole("button", { name: "More database actions" }).click();
        const menu = page.getByRole("menu", { name: "Database actions" });
        await expect(menu).toBeVisible();
        return menu;
      };

      let menu = await openMenu();
      for (const label of ["Comments", "Version history", "Updates and metrics"]) {
        await expect(menu.getByRole("menuitem", { name: label, exact: true })).toBeVisible();
      }
      await menu.getByRole("menuitem", { name: "Comments", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Comments" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("New comment").fill("Database page discussion");
      await dialog.getByRole("button", { name: "Comment", exact: true }).click();
      await expect(dialog.getByText("Database page discussion")).toBeVisible();
      const commentsResponse = await page.request.get(`/api/pages/${pageId}/comments`);
      expect(commentsResponse.ok(), await commentsResponse.text()).toBeTruthy();
      const comments = (
        (await commentsResponse.json()) as { comments: Array<{ content: string; blockId: string | null }> }
      ).comments;
      expect(comments.find((comment) => comment.content === "Database page discussion")?.blockId).toBeNull();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();

      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Version history", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Version history" });
      await expect(dialog).toBeVisible();
      const baselineRow = dialog.locator(".version-row", { hasText: "Baseline" }).first();
      await expect(baselineRow).toBeVisible();
      await baselineRow.getByRole("button", { name: "Preview", exact: true }).click();
      const preview = dialog.getByRole("region", { name: /Preview version/ });
      await expect(preview).toBeVisible();
      await expect(preview.getByText("Database page intro")).toBeVisible();
      await dialog.getByLabel("Version label").fill("After edit");
      await dialog.getByRole("button", { name: "Save version", exact: true }).click();
      await expect(page.getByText("Version saved.").first()).toBeVisible();
      await expect(dialog.locator(".version-row", { hasText: "After edit" }).first()).toBeVisible();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();

      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Updates and metrics", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Updates and metrics" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("tab", { name: "Updates" })).toBeVisible();
      await dialog.getByRole("tab", { name: "Metrics" }).click();
      await expect(dialog.getByText("Total views")).toBeVisible();
      await expect(dialog.getByText("DB Panels User").first()).toBeVisible();
      await expect(dialog.getByRole("switch", { name: "Share my viewing history with page editors" })).toBeVisible();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
