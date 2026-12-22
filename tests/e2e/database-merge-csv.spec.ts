import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - database merge with CSV", () => {
  test("appends mapped CSV rows, creates a new property and skips columns", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("merge-csv"), "Merge CSV User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Merge CSV Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const database = await apiPost<{
      database: {
        database: { id: string };
        dataSources: Array<{ id: string }>;
        views: Array<{ id: string }>;
      };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Merge CSV Database ${Date.now()}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
          { name: "Due", type: "date" },
          { name: "Done", type: "checkbox" },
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
      { properties: { Name: "Existing row", Score: 1 } },
      user.csrfToken,
    );
    try {
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await expect(page.getByRole("button", { name: "More database actions" })).toBeVisible();

      await page.getByRole("button", { name: "More database actions" }).click();
      const menu = page.getByRole("menu", { name: "Database actions" });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: "Merge with CSV" })).toBeVisible();
      await menu.getByRole("menuitem", { name: "Merge with CSV" }).click();
      let dialog = page.getByRole("dialog", { name: "Merge with CSV" });
      await expect(dialog).toBeVisible();

      const csv = [
        "Name,Score,Due,Done,Notes,Priority,Ignored",
        "Alpha,7.5,12/25/2026,true,First merged,High,drop",
        "Beta,9,2026-12-26,false,Second merged,Low,drop",
      ].join("\n");
      await dialog.getByLabel("CSV file").setInputFiles({
        name: "merge.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(csv),
      });
      await expect(dialog.getByText("merge.csv")).toBeVisible();
      await expect(dialog.getByText(/2 rows/)).toBeVisible();
      await expect(dialog.getByRole("combobox", { name: "Map column Name" })).toContainText("Name (Title)");
      await expect(dialog.getByRole("combobox", { name: "Map column Score" })).toContainText("Score (Number)");
      await expect(dialog.getByRole("combobox", { name: "Map column Due" })).toContainText("Due (Date)");
      await expect(dialog.getByRole("combobox", { name: "Map column Done" })).toContainText("Done (Checkbox)");
      await expect(dialog.getByRole("combobox", { name: "Map column Notes" })).toContainText("Notes (Text)");
      await expect(dialog.getByRole("combobox", { name: "Map column Priority" })).toContainText(
        'Create new property "Priority"',
      );
      await expect(dialog.getByRole("combobox", { name: "New property type for Priority" })).toContainText("Text");

      await chooseSelectMenu(page, dialog, "Map column Ignored", "Skip column");
      await expect(dialog.getByRole("combobox", { name: "Map column Ignored" })).toContainText("Skip column");
      await dialog.getByRole("button", { name: "Merge rows" }).click();
      await expect(page.getByText("Merged 2 rows into this database.")).toBeVisible();
      await expect(dialog).toBeHidden();

      const recordsResponse = await page.request.get(`/api/data-sources/${dataSourceId}/records?limit=100`);
      expect(recordsResponse.ok(), await recordsResponse.text()).toBeTruthy();
      const records = (
        (await recordsResponse.json()) as {
          records: Array<{ rawProperties: Record<string, unknown> }>;
        }
      ).records;
      expect(records).toHaveLength(3);
      expect(records.find((record) => record.rawProperties.Name === "Existing row")?.rawProperties.Score).toBe(1);
      const alpha = records.find((record) => record.rawProperties.Name === "Alpha");
      expect(alpha?.rawProperties).toMatchObject({
        Score: 7.5,
        Due: "2026-12-25",
        Done: true,
        Notes: "First merged",
        Priority: "High",
      });
      const beta = records.find((record) => record.rawProperties.Name === "Beta");
      expect(beta?.rawProperties).toMatchObject({
        Score: 9,
        Due: "2026-12-26",
        Done: false,
        Notes: "Second merged",
        Priority: "Low",
      });

      const bundleResponse = await page.request.get(`/api/databases/${databaseId}`);
      expect(bundleResponse.ok(), await bundleResponse.text()).toBeTruthy();
      const bundle = (await bundleResponse.json()) as {
        database: { dataSources: Array<{ properties: Array<{ name: string; type: string }> }> };
      };
      const properties = bundle.database.dataSources[0]!.properties;
      expect(properties.find((property) => property.name === "Priority")?.type).toBe("rich_text");
      expect(properties.some((property) => property.name === "Ignored")).toBe(false);

      const dataRows = page.locator(".db-table tbody tr").filter({ has: page.locator('input[aria-label^="Name of"]') });
      await expect(dataRows).toHaveCount(3);
      await expect(page.getByLabel("Name of Alpha")).toBeVisible();
      await expect(page.getByLabel("Name of Beta")).toBeVisible();
      await expect(page.getByRole("button", { name: "Column options Priority" })).toBeVisible();

      await page.getByRole("button", { name: "More database actions" }).click();
      await page.getByRole("menuitem", { name: "Merge with CSV" }).click();
      dialog = page.getByRole("dialog", { name: "Merge with CSV" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("CSV file").setInputFiles({
        name: "no-title.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Score\n10\n"),
      });
      await expect(dialog.getByText('Map a CSV column to the title property "Name".')).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Merge rows" })).toBeDisabled();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toBeHidden();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
