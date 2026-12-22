import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - database layout modules, backlinks and panel", () => {
  test("reorders modules, pins header properties, shows backlinks and adds panel pages", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("db-layout-modules"), "DB Layout Modules");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `DB Layout Modules ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const panelPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Panel Guide", text: "Panel shortcut page" },
      user.csrfToken,
    );
    const panelPageId = panelPage.page.id;
    const database = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: "Modules Database",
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
    const createdRecord = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "Alpha", Status: "Open", Notes: "Module notes" } },
      user.csrfToken,
    );
    const recordId = createdRecord.record.id;
    const recordDetail = (await (await page.request.get(`/api/records/${recordId}`)).json()) as {
      page: { id: string } | null;
    };
    const recordPageId = recordDetail.page!.id;
    const backlinkSource = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      {
        title: "Backlink Source",
        content: [
          {
            type: "paragraph",
            richText: [{ text: "Alpha", mention: { type: "page", id: recordPageId } }],
          },
        ],
      },
      user.csrfToken,
    );
    const backlinkSourceId = backlinkSource.page.id;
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
      const preview = dialog.getByRole("region", { name: "Layout preview" });
      const previewModules = preview.locator("[data-module]");
      await expect(previewModules).toHaveCount(4);
      expect(
        await previewModules.evaluateAll((items) => items.map((item) => item.getAttribute("data-module"))),
      ).toEqual(["header", "properties", "discussions", "content"]);
      await dialog.getByRole("button", { name: "Move Page discussions up" }).click();
      expect(
        await previewModules.evaluateAll((items) => items.map((item) => item.getAttribute("data-module"))),
      ).toEqual(["header", "discussions", "properties", "content"]);
      await dialog.getByRole("switch", { name: "Pin Status to header" }).click();
      await dialog.getByLabel("Search pages for panel").fill("Panel Guide");
      await dialog.getByRole("switch", { name: "Add Panel Guide to panel" }).click();
      await expect(dialog.getByRole("switch", { name: "Remove Panel Guide from panel" })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await expect(preview.locator(".db-layout-panel-preview")).toContainText("Panel Guide");
      await dialog.getByRole("button", { name: "Apply to all pages" }).click();
      await expect(page.getByText("Layout applied to all pages.").first()).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(await layoutOf()).toMatchObject({
        databasePage: {
          moduleOrder: ["header", "discussions", "properties", "content"],
          headerBacklinks: true,
          panelPageIds: [panelPageId],
          headerProperties: ["Status"],
        },
      });

      await page.locator(".db-table").getByRole("button", { name: "Open", exact: true }).first().click();
      let peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      const moduleOrder = await peek
        .locator(".record-module")
        .evaluateAll((items) => items.map((item) => item.getAttribute("data-module")));
      expect(moduleOrder).toEqual(["header", "discussions", "properties", "content"]);
      const headerModule = peek.locator(".record-module-header");
      await expect(headerModule.locator(".record-pinned-property")).toContainText("Status");
      await expect(headerModule.locator(".record-pinned-property")).toContainText("Open");
      const propertiesModule = peek.locator(".record-module-properties");
      await expect(propertiesModule.getByLabel(/^Name/)).toBeVisible();
      await expect(propertiesModule.getByLabel(/^Status/)).toHaveCount(0);
      const panel = peek.getByRole("navigation", { name: "Record panel" });
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("link", { name: /Panel Guide/ })).toHaveAttribute(
        "href",
        `/app/page/${panelPageId}`,
      );
      const backlinks = peek.locator(".record-backlinks");
      await expect(backlinks).toBeVisible();
      await expect(backlinks.getByRole("link", { name: /Backlink Source/ })).toHaveAttribute(
        "href",
        `/app/page/${backlinkSourceId}`,
      );
      await peek.getByRole("button", { name: "Close panel" }).click();
      await expect(peek).toBeHidden();

      dialog = await openLayout();
      await dialog.getByRole("switch", { name: "Backlinks" }).click();
      await expect(dialog.getByRole("switch", { name: "Backlinks" })).toHaveAttribute("aria-checked", "false");
      await dialog.getByRole("button", { name: "Apply to all pages" }).click();
      await expect(dialog).toBeHidden();
      await page.locator(".db-table").getByRole("button", { name: "Open", exact: true }).first().click();
      peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await expect(peek.locator(".record-backlinks")).toHaveCount(0);
      await expect(peek.locator(".record-panel-links")).toContainText("Panel Guide");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
