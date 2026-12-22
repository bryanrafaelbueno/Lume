import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - layout property sections, configurable tabs and developer IDs", () => {
  test("creates property sections, renames and adds tabs and renders them in the record panel", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("db-layout-sections"), "DB Layout Sections");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `DB Layout Sections ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const database = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: "Sections Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "select", config: { options: ["Open", "Done"] } },
          { name: "Notes", type: "rich_text" },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const dataSourceId = database.database.dataSources[0]!.id;
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Alpha", Status: "Open", Notes: "Section notes" } },
      user.csrfToken,
    );
    const layoutOf = async () => {
      const response = await page.request.get(`/api/databases/${databaseId}`);
      expect(response.ok(), await response.text()).toBeTruthy();
      return ((await response.json()) as { page: { layout: Record<string, unknown> } }).page.layout;
    };

    try {
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      const openLayout = async () => {
        await page.getByRole("button", { name: "More database actions" }).click();
        const menu = page.getByRole("menu", { name: "Database actions" });
        await expect(menu).toBeVisible();
        await menu.getByRole("menuitem", { name: "Customize layout", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Customize layout" });
        await expect(dialog).toBeVisible();
        return dialog;
      };

      let dialog = await openLayout();
      await dialog.getByRole("button", { name: "Add section", exact: true }).click();
      const sectionName = dialog.getByLabel("Section 1 name");
      await expect(sectionName).toHaveValue("Section 1");
      await sectionName.fill("Status details");
      await chooseSelectMenu(dialog, dialog, "Section for Status", "Status details");
      await expect(dialog.getByText("1 property", { exact: true })).toBeVisible();

      await dialog.getByRole("group", { name: "Structure" }).getByRole("button", { name: "With tabs" }).click();
      await dialog.getByLabel("Tab 1 name").fill("Overview");
      await dialog.getByLabel("Tab 2 name").fill("Activity");
      await dialog.getByRole("button", { name: "Add tab", exact: true }).click();
      await dialog.getByLabel("Tab 3 name").fill("Notes tab");
      const tab3Modules = dialog.getByRole("group", { name: "Modules for tab 3" });
      await tab3Modules.getByRole("button", { name: "Property group", exact: true }).click();
      await expect(tab3Modules.getByRole("button", { name: "Property group", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(dialog.locator(".db-layout-preview-tabs")).toContainText("Overview");
      await expect(dialog.locator(".db-layout-preview-tabs")).toContainText("Notes tab");

      await dialog.getByRole("button", { name: "Apply to all pages", exact: true }).click();
      await expect(page.getByText("Layout applied to all pages.").first()).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(await layoutOf()).toMatchObject({
        databasePage: {
          structure: "tabs",
          propertySections: [{ id: "section-1", title: "Status details", propertyNames: ["Status"] }],
          tabs: [
            { id: "properties", title: "Overview", modules: ["header", "properties"] },
            { id: "details", title: "Activity", modules: ["content", "discussions"] },
            { id: "tab-3", title: "Notes tab", modules: ["properties"] },
          ],
        },
      });

      await page.locator(".db-table").getByRole("button", { name: "Open", exact: true }).first().click();
      let peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      const tabs = peek.getByRole("tablist", { name: "Record page sections" });
      await expect(tabs.getByRole("tab")).toHaveText(["Overview", "Activity", "Notes tab"]);
      await expect(tabs.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
      const section = peek.locator(".record-property-section");
      await expect(section).toHaveCount(1);
      await expect(section.locator(".record-property-section-title")).toHaveText("Status details");
      await expect(section.locator(".record-pinned-property, .field").filter({ hasText: "Status" })).toBeVisible();
      await expect(peek.locator(".record-module-properties").getByLabel(/^Name/)).toBeVisible();
      await tabs.getByRole("tab", { name: "Activity" }).click();
      await expect(peek.getByText("Dependencies", { exact: true })).toBeVisible();
      await expect(peek.getByRole("region", { name: "Record discussions" })).toBeVisible();
      await tabs.getByRole("tab", { name: "Notes tab" }).click();
      await expect(peek.locator(".record-property-section-title")).toHaveText("Status details");
      await expect(peek.locator(".record-backlinks")).toHaveCount(0);
      await expect(peek.locator(".record-module-header")).toHaveCount(0);
      await peek.getByRole("button", { name: "Close panel" }).click();
      await expect(peek).toBeHidden();

      dialog = await openLayout();
      await dialog.getByRole("button", { name: "Restore original layout", exact: true }).click();
      await expect(
        dialog.getByRole("group", { name: "Structure" }).getByRole("button", { name: "Simple" }),
      ).toHaveAttribute("aria-pressed", "true");
      await dialog.getByRole("button", { name: "Apply to all pages", exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(await layoutOf()).toMatchObject({
        databasePage: {
          structure: "simple",
          propertySections: [],
          tabs: [
            { id: "properties", title: "Properties", modules: ["header", "properties"] },
            { id: "details", title: "Details", modules: ["content", "discussions"] },
          ],
        },
      });
      await page.locator(".db-table").getByRole("button", { name: "Open", exact: true }).first().click();
      peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await expect(peek.locator(".record-property-section")).toHaveCount(0);
      await expect(peek.getByRole("tablist", { name: "Record page sections" })).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });

  test("shows copyable resource IDs on pages and databases when developer tools are enabled", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("dev-tools"), "Developer Tools User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Developer Tools ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Developer Page", text: "Developer tools page." },
      user.csrfToken,
    );
    const pageId = createdPage.page.id;
    const database = await apiPost<{ database: { database: { id: string } } }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      { name: "Developer Database", properties: [{ name: "Name", type: "title" }] },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    try {
      await page.goto("/app/settings?tab=workspace");
      const toggle = page.getByLabel("Show developer tools and resource IDs");
      await expect(toggle).not.toBeChecked();
      await toggle.check();
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Workspace updated.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/workspaces");
          const body = (await response.json()) as {
            workspaces: Array<{ id: string; settings: Record<string, unknown> }>;
          };
          return body.workspaces.find((item) => item.id === workspaceId)?.settings.showDeveloperTools;
        })
        .toBe(true);

      await page.goto(`/app/page/${pageId}`);
      const pageIdButton = page.getByRole("button", { name: `Copy page ID ${pageId}` });
      await expect(pageIdButton).toBeVisible();
      await expect(pageIdButton).toContainText(`ID: ${pageId}`);
      await pageIdButton.click();
      await expect(page.getByText("Page ID copied.").first()).toBeVisible();

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      const databaseIdButton = page.getByRole("button", { name: `Copy database ID ${databaseId}` });
      await expect(databaseIdButton).toBeVisible();
      await expect(databaseIdButton).toContainText(`ID: ${databaseId}`);
      await databaseIdButton.click();
      await expect(page.getByText("Database ID copied.").first()).toBeVisible();

      await page.goto("/app/settings?tab=workspace");
      await page.getByLabel("Show developer tools and resource IDs").uncheck();
      await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(page.getByText("Workspace updated.").first()).toBeVisible();
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Developer Page");
      await expect(page.getByRole("button", { name: `Copy page ID ${pageId}` })).toHaveCount(0);
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await expect(page.getByRole("button", { name: `Copy database ID ${databaseId}` })).toHaveCount(0);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
