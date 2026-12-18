import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

interface DatabaseResponse {
  database: {
    database: { id: string };
    dataSources: Array<{
      id: string;
      properties: Array<{ id: string; name: string; type: string; config: Record<string, unknown> }>;
    }>;
    views: Array<{ id: string; name: string; type: string }>;
  };
}

async function createDatabase(
  page: import("@playwright/test").Page,
  workspaceId: string,
  csrf: string,
  payload: Record<string, unknown>,
): Promise<DatabaseResponse["database"]> {
  const created = await apiPost<DatabaseResponse>(
    page.request,
    `/api/workspaces/${workspaceId}/databases`,
    payload,
    csrf,
  );
  return created.database;
}

test.describe("Notion dashboard parity - inline views, colored statuses, progress config, relations and rollups", () => {
  test("renders inline charts, colored status pills, progress bars and formula settings", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let databaseId = "";
    try {
      const pageCreate = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Notion Parity Dashboard" },
        session.csrfToken,
      );
      pageId = pageCreate.page.id;
      const created = await createDatabase(page, workspaceId, session.csrfToken, {
        name: "Questões",
        parentPageId: pageId,
        properties: [
          { name: "Name", type: "title" },
          { name: "Questions", type: "number" },
          { name: "Goal", type: "number" },
          {
            name: "Status",
            type: "status",
            config: {
              options: [
                { value: "Não Iniciou", color: "red" },
                { value: "Em Progresso", color: "blue" },
                { value: "Atingiu a Meta", color: "green" },
              ],
            },
          },
          {
            name: "Add",
            type: "button",
            config: { action: "increment", targetProperty: "Questions", step: 1, label: "+1" },
          },
          {
            name: "Progress",
            type: "formula",
            config: {
              expression: 'prop("Questions") / prop("Goal")',
              display: "progress",
              numberFormat: "percent",
              precision: 0,
              maxValue: 1,
              showValue: true,
              color: "green",
            },
          },
          { name: "Due", type: "date" },
          {
            name: "Tags",
            type: "multi_select",
            config: {
              options: [
                { name: "urgent", color: "red" },
                { name: "study", color: "blue" },
              ],
            },
          },
          { name: "Owner", type: "people" },
        ],
      });
      databaseId = created.database.id;
      const sourceId = created.dataSources[0]!.id;
      const tableView = created.views.find((view) => view.type === "table") ?? created.views[0]!;
      await apiPost(
        page.request,
        `/api/databases/${databaseId}/views`,
        {
          name: "Chart View",
          type: "chart",
          dataSourceId: sourceId,
          config: { chartType: "line", xAxis: "Name", yAxis: "Progress" },
        },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Matemática", Questions: 10, Goal: 20, Status: "Em Progresso", Tags: ["urgent"] } },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Química", Questions: 0, Goal: 8, Status: "Não Iniciou" } },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        {
          type: "child_database",
          content: {
            databaseId,
            dataSourceId: sourceId,
            viewId: tableView.id,
            title: "Questões",
          },
        },
        session.csrfToken,
      );
      await page.goto(`/app/page/${pageId}`);
      await page.getByLabel("Page description").fill("Study control center");
      await page.getByLabel("Page description").blur();
      const inline = page.locator(".inline-database");
      await expect(inline).toBeVisible();
      await expect(inline.getByRole("tab", { name: tableView.name, exact: true })).toBeVisible();
      await expect(inline.getByRole("tab", { name: "Chart View", exact: true })).toBeVisible();
      await expect(inline.locator(".status-pill.status-tone-blue", { hasText: "Em Progresso" })).toBeVisible();
      await expect(inline.locator(".status-pill.status-tone-red", { hasText: "Não Iniciou" })).toBeVisible();
      const firstRow = inline.locator(".inline-database-table tbody tr").first();
      await expect(firstRow.locator('[role="progressbar"]')).toHaveAttribute("aria-valuenow", "50");
      await expect(firstRow.locator(".cell-progress-value")).toHaveText("50%");
      const statusTrigger = firstRow.getByRole("combobox", { name: /^Status row / });
      await statusTrigger.click();
      await page
        .getByRole("listbox", { name: /^Status row / })
        .getByRole("option", { name: "Atingiu a Meta" })
        .click();
      await expect(firstRow.locator(".status-pill.status-tone-green", { hasText: "Atingiu a Meta" })).toBeVisible();
      const dueTrigger = firstRow.getByRole("button", { name: /^Due row / });
      await dueTrigger.click();
      const calendar = page.getByRole("dialog", { name: /^Due row .* calendar$/ });
      await expect(calendar).toBeVisible();
      await calendar.getByRole("button", { name: "Today", exact: true }).click();
      await expect(calendar).toBeHidden();
      await expect(dueTrigger).not.toContainText("Select date");
      await firstRow.getByRole("button", { name: /^Edit Tags row / }).click();
      const tagsDialog = page.getByRole("dialog", { name: "Edit Tags" });
      await tagsDialog.getByRole("option", { name: "study" }).click();
      await tagsDialog.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(tagsDialog).toBeHidden();
      await expect(firstRow.getByText("study", { exact: true })).toBeVisible();
      await firstRow.getByRole("button", { name: /^Edit Owner row / }).click();
      const ownerDialog = page.getByRole("dialog", { name: "Edit Owner" });
      const ownerList = ownerDialog.getByRole("listbox", { name: "Owner options" });
      await expect(ownerList.getByRole("option", { name: /Lume User/ })).toBeVisible();
      await ownerList.getByRole("option", { name: /Lume User/ }).click();
      await ownerDialog.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(ownerDialog).toBeHidden();
      await expect(firstRow.locator(".cell-chip", { hasText: "Lume User" })).toBeVisible();

      await firstRow.locator(".cell-action-btn").click();
      await expect(firstRow.locator('[role="progressbar"]')).toHaveAttribute("aria-valuenow", "55");
      await expect(firstRow.locator(".cell-progress-value")).toHaveText("55%");

      await inline.getByRole("tab", { name: "Chart View", exact: true }).click();
      await expect(inline.getByRole("img", { name: "Line chart by Name" })).toBeVisible();
      await expect(inline.locator(".chart-line-svg .chart-line-point")).toHaveCount(2);
      await expect(inline.getByRole("tab", { name: "Chart View", exact: true })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await inline.getByRole("tab", { name: tableView.name, exact: true }).click();
      await expect(inline.locator(".inline-database-table")).toBeVisible();
      await inline.getByRole("button", { name: "Filter and sort" }).click();
      const inlineFilter = page.getByRole("dialog", { name: "Filter and sort" });
      await expect(inlineFilter).toBeVisible();
      await inlineFilter.getByLabel("Search rows").fill("Matemática");
      await expect(inline.locator(".inline-database-table tbody tr")).toHaveCount(1);
      await inlineFilter.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(inline.locator(".inline-database-table tbody tr")).toHaveCount(2);
      await inline.getByRole("button", { name: "Filter and sort" }).click();

      await inline.getByRole("link", { name: /Open full database/ }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const viewSettings = page.getByRole("dialog", { name: /View settings - / });
      await expect(viewSettings).toBeVisible();
      await chooseSelectMenu(page, viewSettings, "Group by", "Status");
      await viewSettings.getByRole("button", { name: "Save view" }).click();
      await expect(viewSettings).toBeHidden();
      await expect(page.locator(".db-group-row")).toHaveCount(2);
      await expect(page.locator(".db-group-row", { hasText: "Atingiu a Meta" })).toBeVisible();
      await expect(page.locator(".db-group-row", { hasText: "Não Iniciou" })).toBeVisible();
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Properties" }).click();
      const properties = page.getByRole("dialog", { name: /Properties - / });
      await expect(properties).toBeVisible();
      await properties.getByRole("button", { name: "Edit formula Progress" }).click();
      await expect(properties.getByRole("combobox", { name: "Formula display for Progress" })).toBeVisible();
      await expect(properties.getByRole("combobox", { name: "Formula number format for Progress" })).toBeVisible();
      await expect(properties.getByRole("combobox", { name: "Formula precision for Progress" })).toBeVisible();
      await expect(properties.getByRole("combobox", { name: "Progress color for Progress" })).toBeVisible();
      await properties.getByRole("button", { name: "Functions" }).click();
      await expect(properties.getByRole("button", { name: "Questions", exact: true })).toBeVisible();
      await properties.getByLabel("Progress maximum for Progress").fill("2");
      await properties.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Formula updated.")).toBeVisible();
      await properties.getByRole("button", { name: "Close", exact: true }).click();

      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page description")).toHaveValue("Study control center");
      const reloadedInline = page.locator(".inline-database");
      await expect(reloadedInline).toBeVisible();
      await reloadedInline.getByRole("tab", { name: tableView.name, exact: true }).click();
      await expect(reloadedInline.locator(".inline-database-table")).toBeVisible();
      const reloadedProgress = reloadedInline.getByRole("progressbar", { name: /^Progress row / }).first();
      await expect(reloadedProgress).toHaveAttribute("aria-valuenow", "28");
      await expect(reloadedInline.locator(".cell-progress-value").first()).toHaveText("55%");
    } finally {
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } });
      }
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, { headers: { "x-csrf-token": session.csrfToken } });
      }
    }
  });

  test("edits relation cells and rolls up values across databases with the visual property builder", async ({
    page,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let provasDbId = "";
    let desempenhoDbId = "";
    try {
      const pageCreate = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Relation and Rollup E2E" },
        session.csrfToken,
      );
      pageId = pageCreate.page.id;
      const provas = await createDatabase(page, workspaceId, session.csrfToken, {
        name: "Provas",
        parentPageId: pageId,
        properties: [
          { name: "Prova", type: "title" },
          { name: "CH", type: "rich_text" },
        ],
      });
      provasDbId = provas.database.id;
      const provasSource = provas.dataSources[0]!.id;
      await apiPost(
        page.request,
        `/api/data-sources/${provasSource}/records`,
        { properties: { Prova: "ENEM 2025", CH: "600" } },
        session.csrfToken,
      );
      const desempenho = await createDatabase(page, workspaceId, session.csrfToken, {
        name: "Desempenho",
        parentPageId: pageId,
        properties: [
          { name: "Área", type: "title" },
          { name: "Máx", type: "number" },
        ],
      });
      desempenhoDbId = desempenho.database.id;
      const desempenhoSource = desempenho.dataSources[0]!.id;
      await apiPost(
        page.request,
        `/api/data-sources/${desempenhoSource}/properties`,
        {
          name: "Prova",
          type: "relation",
          config: { dataSourceId: provasSource, type: "single_property" },
        },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/data-sources/${desempenhoSource}/properties`,
        {
          name: "Nota CH",
          type: "rollup",
          config: { relationPropertyId: "Prova", targetPropertyId: "CH", function: "show_original" },
        },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/data-sources/${desempenhoSource}/properties`,
        {
          name: "Meu Desempenho",
          type: "formula",
          config: {
            expression: 'toNumber(first(prop("Nota CH")))',
            display: "progress",
            maxValue: 1000,
            showValue: true,
            color: "green",
            precision: 0,
          },
        },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/data-sources/${desempenhoSource}/records`,
        { properties: { Área: "Ciências Humanas", Máx: 1000 } },
        session.csrfToken,
      );
      const tableView = desempenho.views.find((view) => view.type === "table") ?? desempenho.views[0]!;
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        {
          type: "child_database",
          content: {
            databaseId: desempenhoDbId,
            dataSourceId: desempenhoSource,
            viewId: tableView.id,
            title: "Desempenho",
          },
        },
        session.csrfToken,
      );
      await page.goto(`/app/page/${pageId}`);
      const inline = page.locator(".inline-database");
      await expect(inline).toBeVisible();
      await inline.getByRole("button", { name: /Edit Prova row/ }).click();
      const relationDialog = page.getByRole("dialog", { name: "Edit Prova" });
      await expect(relationDialog).toBeVisible();
      const listbox = relationDialog.getByRole("listbox", { name: "Prova records" });
      await expect(listbox.getByRole("option", { name: "ENEM 2025" })).toBeVisible();
      await listbox.getByRole("option", { name: "ENEM 2025" }).click();
      await relationDialog.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(relationDialog).toBeHidden();
      await expect(inline.locator(".relation-cell .cell-chip", { hasText: "ENEM 2025" })).toBeVisible();
      const row = inline.locator(".inline-database-table tbody tr").first();
      await expect(row).toContainText("600");
      await expect(row.locator('[role="progressbar"]')).toHaveAttribute("aria-valuenow", "60");
      await expect(row.locator(".cell-progress-value")).toHaveText("600");

      await page.reload();
      await expect(page.locator(".inline-database .relation-cell .cell-chip")).toContainText("ENEM 2025");
      await expect(
        page.locator(".inline-database .inline-database-table tbody tr").first().locator('[role="progressbar"]'),
      ).toHaveAttribute("aria-valuenow", "60");

      await page
        .locator(".inline-database")
        .getByRole("link", { name: /Open full database/ })
        .click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Properties" }).click();
      const properties = page.getByRole("dialog", { name: /Properties - / });
      await expect(properties).toBeVisible();
      await properties.getByLabel("New property name").fill("Outra");
      await chooseSelectMenu(page, properties, "Property type", "Rollup");
      await chooseSelectMenu(page, properties, "Relation property", "Prova");
      await chooseSelectMenu(page, properties, "Rollup target property", "CH");
      await chooseSelectMenu(page, properties, "Rollup function", "Show original values");
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(page.getByText("Property created.").first()).toBeVisible();
      await expect(properties.getByLabel("Rename Outra")).toBeVisible();

      await properties.getByLabel("New property name").fill("Outra Relação");
      await chooseSelectMenu(page, properties, "Property type", "Relation");
      await page.waitForTimeout(200);
      await chooseSelectMenu(page, properties, "Target data source", "Provas: Principal");
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(properties.getByLabel("Rename Outra Relação")).toBeVisible();
    } finally {
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } });
      }
      if (desempenhoDbId) {
        await page.request.delete(`/api/databases/${desempenhoDbId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (provasDbId) {
        await page.request.delete(`/api/databases/${provasDbId}`, { headers: { "x-csrf-token": session.csrfToken } });
      }
    }
  });
});
