import { expect, test } from "@playwright/test";
import { chooseSelectMenu, createViewFromPicker, listViews, openDemoApp, waitForNewView } from "./helpers";

const VIEWS: Array<[type: string, label: string, selector: string]> = [
  ["table", "Table", "table.data-table"],
  ["board", "Board", ".kanban"],
  ["gallery", "Gallery", ".gallery-grid"],
  ["list", "List", ".list-view"],
  ["calendar", "Calendar", '[role="grid"][aria-label="Database calendar"]'],
  ["timeline", "Timeline", ".timeline"],
  ["chart", "Chart", '[role="img"][aria-label^="Bar chart"]'],
  ["feed", "Feed", ".feed-view"],
  ["map", "Map", ".empty-state"],
  ["dashboard", "Dashboard", ".dashboard-grid"],
  ["form", "Form", ".code-block"],
  ["custom", "Custom", ".custom-view-grid"],
];

test.describe("VFY-TC-049/070 - All database views render and switch", () => {
  test("creates and opens table, board, gallery, list, calendar, timeline, chart, feed, map, dashboard, form and custom", async ({
    page,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const databases = (await (await page.request.get(`/api/workspaces/${workspaceId}/databases`)).json()) as {
      databases: Array<{ id: string; name: string }>;
    };
    const projects = databases.databases.find((item) => item.name === "Projects")!;
    const dbId = projects.id;
    const initialViewIds = new Set((await listViews(page, dbId)).map((view) => view.id));
    const cleanup = async () => {
      for (const view of await listViews(page, dbId)) {
        if (!initialViewIds.has(view.id)) {
          await page.request.delete(`/api/views/${view.id}`, {
            headers: { "x-csrf-token": session.csrfToken },
          });
        }
      }
    };
    try {
      await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await expect(page.getByLabel("Database name")).toHaveValue("Projects");

      const createdByType: Record<string, { id: string; name: string }> = {};
      for (const [type, label, selector] of VIEWS) {
        const beforeIds = new Set((await listViews(page, dbId)).map((view) => view.id));
        await createViewFromPicker(page, label);
        await expect(page.getByRole("dialog", { name: "New view" })).toHaveCount(0);
        const created = await waitForNewView(page, dbId, beforeIds);
        expect(created.type).toBe(type);
        expect(created.name.length).toBeGreaterThan(0);
        createdByType[type] = created;
        const tab = page.getByRole("tab", { name: created.name, exact: true });
        await expect(tab).toBeVisible();
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.locator(selector).first()).toBeVisible();
        if (type === "form") {
          await expect(page.locator(".code-block", { hasText: "/f/" })).toBeVisible();
        }
        if (type === "map") {
          await expect(page.getByText("Set up map locations")).toBeVisible();
        }
        if (type === "dashboard") {
          await expect(page.getByText("No widgets yet")).toBeVisible();
        }
      }

      // Dashboard widgets can be configured from View settings without raw JSON.
      const dashboard = createdByType.dashboard!;
      await page.getByRole("tab", { name: dashboard.name, exact: true }).click();
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const settings = page.getByRole("dialog", { name: `View settings - ${dashboard.name}` });
      await expect(settings).toBeVisible();
      await expect(settings.getByText("No widgets yet. Add one to show totals, lists or charts here.")).toBeVisible();
      await settings.getByRole("button", { name: "Add widget" }).click();
      await expect(settings.getByLabel("Widget title 1")).toHaveValue("Total records");
      await chooseSelectMenu(page, settings, "Widget property 1", "Status");
      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();
      await expect(page.locator(".dashboard-grid")).toContainText("Total records");
      await expect(page.locator(".dashboard-grid")).toContainText("record(s)");
    } finally {
      await cleanup();
    }
  });
});
