import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - database sub-items", () => {
  test("nests sub-items, collapses them and persists sub-item view settings in full and inline tables", async ({
    page,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let databaseId = "";
    try {
      const pageCreated = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Sub-items E2E" },
        session.csrfToken,
      );
      pageId = pageCreated.page.id;
      const created = await apiPost<{
        database: {
          database: { id: string };
          dataSources: Array<{ id: string }>;
          views: Array<{ id: string; type: string }>;
        };
      }>(
        page.request,
        `/api/workspaces/${workspaceId}/databases`,
        {
          name: "Sub-items E2E",
          parentPageId: pageId,
          properties: [
            { name: "Name", type: "title" },
            { name: "Score", type: "number" },
          ],
        },
        session.csrfToken,
      );
      databaseId = created.database.database.id;
      const dataSourceId = created.database.dataSources[0]!.id;
      const bundle = (await (await page.request.get(`/api/databases/${databaseId}`)).json()) as {
        database: { views: Array<{ id: string; type: string; dataSourceId?: string }> };
      };
      const tableView = bundle.database.views.find(
        (view) => view.type === "table" && (!view.dataSourceId || view.dataSourceId === dataSourceId),
      )!;
      const createRecord = async (properties: Record<string, unknown>, parentRecordId?: string) =>
        apiPost<{ record: { id: string } }>(
          page.request,
          `/api/data-sources/${dataSourceId}/records`,
          { properties, ...(parentRecordId ? { parentRecordId } : {}) },
          session.csrfToken,
        );
      const parent = await createRecord({ Name: "Parent A", Score: 10 });
      await createRecord({ Name: "Child A1", Score: 2 }, parent.record.id);
      await createRecord({ Name: "Child A2", Score: 3 }, parent.record.id);
      await createRecord({ Name: "Top-level B", Score: 20 });
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        {
          type: "child_database",
          content: {
            databaseId,
            dataSourceId,
            viewId: tableView.id,
            title: "Sub-items E2E",
          },
        },
        session.csrfToken,
      );

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator("table.data-table")).toBeVisible();
      const titleValues = async () =>
        page
          .locator("table.data-table tbody tr:not(.db-new-page-row) input.cell-title-input")
          .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
      await expect(page.getByLabel("Name of Parent A")).toBeVisible();
      await expect(page.getByLabel("Name of Child A2")).toBeVisible();
      expect(await titleValues()).toEqual(["Parent A", "Child A1", "Child A2", "Top-level B"]);
      const indent = await page
        .getByLabel("Name of Child A1")
        .evaluate((element) => getComputedStyle(element.parentElement as HTMLElement).paddingLeft);
      expect(indent).toBe("18px");

      const collapse = page.getByRole("button", { name: "Collapse sub-items of Parent A" });
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
      await collapse.click();
      await expect(page.getByLabel("Name of Child A1")).toHaveCount(0);
      expect(await titleValues()).toEqual(["Parent A", "Top-level B"]);
      await page.getByRole("button", { name: "Expand sub-items of Parent A" }).click();
      await expect(page.getByLabel("Name of Child A1")).toBeVisible();
      expect(await titleValues()).toEqual(["Parent A", "Child A1", "Child A2", "Top-level B"]);

      const parentRow = page.locator("tr", { has: page.getByLabel("Name of Parent A") });
      await parentRow.getByRole("button", { name: "Open", exact: true }).click();
      const peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek.getByText("Sub-items", { exact: true })).toBeVisible();
      await peek.getByRole("button", { name: "Child A1", exact: true }).click();
      await expect(peek.getByRole("button", { name: "Parent: Parent A", exact: true })).toBeVisible();
      await peek.getByRole("button", { name: "Parent: Parent A", exact: true }).click();
      await expect(peek.getByRole("button", { name: "Child A2", exact: true })).toBeVisible();
      await peek.getByRole("button", { name: "Close panel" }).click();

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      let settings = page.getByRole("dialog", { name: /View settings - / });
      await expect(settings).toBeVisible();
      await expect(settings.getByRole("heading", { name: "Sub-items" })).toBeVisible();
      await expect(settings.getByRole("combobox", { name: "Sub-item scope" })).toContainText("Parents and sub-items");
      await expect(settings.getByRole("combobox", { name: "Sub-item display" })).toContainText("Nested under parent");
      await chooseSelectMenu(page, settings, "Sub-item scope", "Top-level only");
      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();
      await expect(page.getByLabel("Name of Parent A")).toBeVisible();
      await expect(page.getByLabel("Name of Top-level B")).toBeVisible();
      await expect(page.getByLabel("Name of Child A1")).toHaveCount(0);
      await expect(page.getByLabel("Name of Child A2")).toHaveCount(0);

      await page.reload();
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      settings = page.getByRole("dialog", { name: /View settings - / });
      await expect(settings.getByRole("combobox", { name: "Sub-item scope" })).toContainText("Top-level only");
      await chooseSelectMenu(page, settings, "Sub-item scope", "Sub-items only");
      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();
      await expect(page.getByLabel("Name of Child A1")).toBeVisible();
      await expect(page.getByLabel("Name of Child A2")).toBeVisible();
      await expect(page.getByLabel("Name of Parent A")).toHaveCount(0);
      expect(await titleValues()).toEqual(["Child A1", "Child A2"]);

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      settings = page.getByRole("dialog", { name: /View settings - / });
      await chooseSelectMenu(page, settings, "Sub-item scope", "Parents and sub-items");
      await chooseSelectMenu(page, settings, "Sub-item display", "Flat list");
      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();
      await expect(page.locator(".db-subitem-toggle")).toHaveCount(0);
      await expect(page.getByLabel("Name of Parent A")).toBeVisible();
      expect(await titleValues()).toEqual(["Parent A", "Child A1", "Child A2", "Top-level B"]);
      await page.reload();
      await expect(page.locator(".db-subitem-toggle")).toHaveCount(0);
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      settings = page.getByRole("dialog", { name: /View settings - / });
      await expect(settings.getByRole("combobox", { name: "Sub-item display" })).toContainText("Flat list");
      await chooseSelectMenu(page, settings, "Sub-item display", "Nested under parent");
      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();
      await expect(page.locator(".db-subitem-toggle")).toHaveCount(1);

      await page.goto(`/app/page/${pageId}`);
      const inline = page.locator(".inline-database");
      await expect(inline).toBeVisible();
      const inlineTitles = async () =>
        inline
          .locator("tbody input.cell-title-input")
          .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
      await expect(inline.locator("tbody input.cell-title-input").first()).toBeVisible();
      await expect(inline.getByRole("button", { name: "Collapse sub-items of Parent A" })).toBeVisible();
      expect(await inlineTitles()).toEqual(["Parent A", "Child A1", "Child A2", "Top-level B"]);
      const inlineCollapse = inline.getByRole("button", { name: "Collapse sub-items of Parent A" });
      await expect(inlineCollapse).toBeVisible();
      await inlineCollapse.click();
      expect(await inlineTitles()).toEqual(["Parent A", "Top-level B"]);
      await inline.getByRole("button", { name: "Expand sub-items of Parent A" }).click();
      expect(await inlineTitles()).toEqual(["Parent A", "Child A1", "Child A2", "Top-level B"]);
      await inline.hover();
      await inline.getByRole("button", { name: "View settings", exact: true }).click();
      const inlineSettings = page.getByRole("dialog", { name: /View settings - / });
      await expect(inlineSettings).toBeVisible();
      await expect(inlineSettings.getByRole("combobox", { name: "Sub-item scope" })).toContainText(
        "Parents and sub-items",
      );
      await inlineSettings.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(inlineSettings).toBeHidden();
    } finally {
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
