import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - database page actions", () => {
  test("duplicates with and without content, moves, trashes and configures page notifications", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("db-actions"), "DB Actions User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `DB Actions Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const moveTarget = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Move Target Page", text: "Destination page" },
      user.csrfToken,
    );
    const moveTargetPageId = moveTarget.page.id;
    const databaseName = `Actions Database ${Date.now()}`;
    const database = await apiPost<{
      database: {
        database: { id: string };
        pageId: string;
        dataSources: Array<{ id: string }>;
      };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: databaseName,
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const dataSourceId = database.database.dataSources[0]!.id;
    for (const [name, score] of [
      ["Alpha", 4],
      ["Beta", 8],
    ] as const) {
      await apiPost(
        page.request,
        `/api/data-sources/${dataSourceId}/records`,
        { properties: { Name: name, Score: score } },
        user.csrfToken,
      );
    }
    try {
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Database name" })).toHaveValue(databaseName);

      const openMenu = async () => {
        await page.getByRole("button", { name: "More database actions" }).click();
        const menu = page.getByRole("menu", { name: "Database actions" });
        await expect(menu).toBeVisible();
        return menu;
      };

      let menu = await openMenu();
      for (const label of [
        "Copy link",
        "Duplicate",
        "Move to",
        "Merge with CSV",
        "All comments",
        "Replies and mentions",
        "Off",
        "Open as page",
        "Export CSV",
        "Export JSON",
        "Move to trash",
      ]) {
        await expect(
          menu
            .getByRole("menuitem", { name: label, exact: true })
            .or(menu.getByRole("menuitemradio", { name: label, exact: true })),
        ).toBeVisible();
      }
      await expect(menu.getByRole("menuitemradio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
      await menu.getByRole("menuitemradio", { name: "Replies and mentions" }).click();
      await expect(
        page.getByText("You will be notified about replies and mentions on this page.").first(),
      ).toBeVisible();
      await page.reload();
      await expect(page.locator(".db-table")).toBeVisible();
      menu = await openMenu();
      await expect(menu.getByRole("menuitemradio", { name: "Replies and mentions" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await menu.getByRole("menuitemradio", { name: "Off" }).click();
      await expect(page.getByText("Page notifications turned off.").first()).toBeVisible();
      menu = await openMenu();
      await expect(menu.getByRole("menuitemradio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");

      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Duplicate database" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("Name")).toHaveValue(/\(copy\)$/);
      await dialog.getByLabel("Name").fill("Empty copy");
      await expect(dialog.getByRole("radio", { name: "Duplicate with content" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await dialog.getByRole("radio", { name: "Duplicate without content" }).click();
      await expect(dialog.getByRole("radio", { name: "Duplicate without content" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await dialog.getByRole("button", { name: "Duplicate database" }).click();
      await expect(page.getByText("Database duplicated.").first()).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole("textbox", { name: "Database name" })).toHaveValue("Empty copy");
      const emptyCopyId = /\/app\/db\/([^/?#]+)/.exec(page.url())?.[1] ?? "";
      expect(emptyCopyId).not.toBe("");
      expect(emptyCopyId).not.toBe(databaseId);
      const emptyRecordsResponse = await page.request.get(`/api/databases/${emptyCopyId}`);
      expect(emptyRecordsResponse.ok(), await emptyRecordsResponse.text()).toBeTruthy();
      const emptyBundle = (await emptyRecordsResponse.json()) as {
        database: { database: { id: string }; dataSources: Array<{ id: string }> };
      };
      const emptyDataSourceId = emptyBundle.database.dataSources[0]!.id;
      const emptyRecords = await page.request.get(`/api/data-sources/${emptyDataSourceId}/records?limit=100`);
      expect(((await emptyRecords.json()) as { records: unknown[] }).records).toHaveLength(0);

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
      dialog = page.getByRole("dialog", { name: "Duplicate database" });
      await dialog.getByLabel("Name").fill("Full copy");
      await expect(dialog.getByRole("radio", { name: "Duplicate with content" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await dialog.getByRole("button", { name: "Duplicate database" }).click();
      await expect(page.getByText("Database duplicated.").first()).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Database name" })).toHaveValue("Full copy");
      const fullCopyId = /\/app\/db\/([^/?#]+)/.exec(page.url())?.[1] ?? "";
      expect(fullCopyId).not.toBe("");
      expect(fullCopyId).not.toBe(databaseId);
      await expect(page.locator(".db-table")).toBeVisible();
      const dataRows = page.locator(".db-table tbody tr").filter({ has: page.locator('input[aria-label^="Name of"]') });
      await expect(dataRows).toHaveCount(2);
      await expect(page.getByLabel("Name of Alpha")).toBeVisible();
      await expect(page.getByLabel("Name of Beta")).toBeVisible();
      const fullBundleResponse = await page.request.get(`/api/databases/${fullCopyId}`);
      expect(fullBundleResponse.ok(), await fullBundleResponse.text()).toBeTruthy();
      const fullBundle = (await fullBundleResponse.json()) as {
        database: { dataSources: Array<{ id: string }> };
      };
      const fullDataSourceId = fullBundle.database.dataSources[0]!.id;
      const fullRecords = await page.request.get(`/api/data-sources/${fullDataSourceId}/records?limit=100`);
      expect(((await fullRecords.json()) as { records: unknown[] }).records).toHaveLength(2);

      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Move to", exact: true }).click();
      const moveDialog = page.getByRole("dialog", { name: "Move database" });
      await expect(moveDialog).toBeVisible();
      await chooseSelectMenu(page, moveDialog, "Move destination", "Move Target Page");
      await moveDialog.getByRole("button", { name: "Move", exact: true }).click();
      await expect(page.getByText("Database moved.").first()).toBeVisible();
      await expect(moveDialog).toBeHidden();
      const movedBundle = (await (await page.request.get(`/api/databases/${fullCopyId}`)).json()) as {
        page: { parentId: string | null };
      };
      expect(movedBundle.page.parentId).toBe(moveTargetPageId);

      menu = await openMenu();
      await menu.getByRole("menuitem", { name: "Move to trash", exact: true }).click();
      const confirmDialog = page.getByRole("dialog", { name: "Move to trash" });
      await expect(confirmDialog).toBeVisible();
      await confirmDialog.getByRole("button", { name: "Move to trash", exact: true }).click();
      await expect(page.getByText("Database moved to trash.").first()).toBeVisible();
      await expect(page).toHaveURL(/\/app\/trash/);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
