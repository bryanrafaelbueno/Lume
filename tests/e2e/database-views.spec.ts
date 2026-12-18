import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

const VIEWS: Array<[type: string, label: string, selector: string]> = [
  ["table", "Table", "table"],
  ["board", "Board", 'section[aria-label^="Column"]'],
  ["gallery", "Gallery", ".gallery-grid, .gallery-card, .card"],
  ["list", "List", ".list-view"],
  ["calendar", "Calendar", '[role="grid"][aria-label="Database calendar"]'],
  ["timeline", "Timeline", ".timeline, .timeline-row"],
  ["chart", "Chart", '[role="img"][aria-label^="Bar chart"]'],
  ["map", "Map", "section, .card, .empty-state"],
  ["dashboard", "Dashboard", ".dashboard-grid"],
  ["form", "Form", "form, .form-view, .panel"],
];

test.describe("VFY-TC-049/070 - All 10 database views render and switch", () => {
  test("creates and opens table, board, gallery, list, calendar, timeline, chart, map, dashboard and form", async ({
    page,
  }) => {
    await openDemoApp(page);
    let dbId = "";
    let csrfToken = "";
    try {
      await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await expect(page.getByLabel("Database name")).toHaveValue("Projects");

      // Adds a place property to enable the map view.
      dbId = page.url().split("/").pop()!;
      csrfToken = ((await (await page.request.get("/api/auth/me")).json()) as { csrfToken: string }).csrfToken;
      const me = { csrfToken };
      const bundle = (await (await page.request.get(`/api/databases/${dbId}`)).json()) as {
        database: { dataSources: Array<{ id: string }> };
      };
      const dsId = bundle.database.dataSources[0]!.id;
      const propertyResponse = await page.request.post(`/api/data-sources/${dsId}/properties`, {
        headers: { "x-csrf-token": me.csrfToken },
        data: { name: "Location", type: "place" },
      });
      expect(propertyResponse.ok()).toBeTruthy();
      await page.reload();
      await expect(page.getByLabel("Database name")).toHaveValue("Projects");

      const configs: Record<string, string> = {
        map: JSON.stringify({ placeProperty: "Location" }),
        dashboard: JSON.stringify({ widgets: [{ id: "w1", type: "count", title: "Total", aggregate: "count" }] }),
      };

      for (const [type, label, selector] of VIEWS) {
        await page.getByRole("button", { name: "View", exact: true }).click();
        const picker = page.getByRole("dialog", { name: "Add a new view" });
        await expect(picker).toBeVisible();
        await picker.getByRole("button", { name: label, exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "New view" });
        await expect(dialog).toBeVisible();
        const name = `E2E ${label}`;
        await dialog.locator("#view-name").fill(name);
        await dialog.locator("#view-type").selectOption(type);
        if (configs[type]) await dialog.locator("#view-config").fill(configs[type]!);
        await dialog.getByRole("button", { name: "Create view" }).click();
        await expect(dialog).toBeHidden();
        const tab = page.getByRole("tab", { name: new RegExp(name) });
        await expect(tab).toBeVisible();
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.locator(selector).first()).toBeVisible();
        if (type === "form") {
          const link = page.locator(".code-block", { hasText: "/f/" }).first();
          await expect(link).toBeVisible();
        }
      }
    } finally {
      if (dbId && csrfToken) {
        const views = (await (await page.request.get(`/api/databases/${dbId}/views`)).json()) as {
          views: Array<{ id: string; name: string }>;
        };
        for (const view of views.views) {
          if (view.name.startsWith("E2E ")) {
            await page.request.delete(`/api/views/${view.id}`, { headers: { "x-csrf-token": csrfToken } });
          }
        }
        const properties = (await (await page.request.get(`/api/databases/${dbId}`)).json()) as {
          database: { dataSources: Array<{ properties: Array<{ id: string; name: string }> }> };
        };
        for (const property of properties.database.dataSources[0]?.properties ?? []) {
          if (property.name === "Location") {
            await page.request.delete(`/api/database-properties/${property.id}`, {
              headers: { "x-csrf-token": csrfToken },
            });
          }
        }
      }
    }
  });
});
