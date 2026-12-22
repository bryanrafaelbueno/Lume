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
      await inline.hover();
      await inline.getByRole("button", { name: "Filter and sort" }).click();
      const inlineFilter = page.getByRole("dialog", { name: "Filter and sort" });
      await expect(inlineFilter).toBeVisible();
      await inlineFilter.getByLabel("Search rows").fill("Matemática");
      await expect(inline.locator(".inline-database-table tbody tr")).toHaveCount(1);
      await inlineFilter.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(inline.locator(".inline-database-table tbody tr")).toHaveCount(2);
      await inline.getByRole("button", { name: "Filter and sort" }).click();

      await inline.hover();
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
      await page.getByRole("button", { name: "Properties", exact: true }).click();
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

      await page.locator(".inline-database").hover();
      await page
        .locator(".inline-database")
        .getByRole("link", { name: /Open full database/ })
        .click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Properties", exact: true }).click();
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

  test("supports nested filter groups and frozen resizable columns in inline and full tables", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let databaseId = "";
    try {
      const pageCreate = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Filter and column studio" },
        session.csrfToken,
      );
      pageId = pageCreate.page.id;
      const created = await createDatabase(page, workspaceId, session.csrfToken, {
        name: "Study Plan",
        parentPageId: pageId,
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
        ],
      });
      databaseId = created.database.id;
      const sourceId = created.dataSources[0]!.id;
      const tableView = created.views.find((view) => view.type === "table") ?? created.views[0]!;
      await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Matemática", Score: 10 } },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Química", Score: 0 } },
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
            title: "Study Plan",
          },
        },
        session.csrfToken,
      );
      await page.goto(`/app/page/${pageId}`);
      const inline = page.locator(".inline-database");
      const inlineTable = inline.locator(".inline-database-table");
      await expect(inlineTable).toBeVisible();

      await inline.getByRole("button", { name: "Column options Name", exact: true }).click();
      const inlineMenu = page.getByRole("menu", { name: "Options for Name" });
      await inlineMenu.getByRole("menuitem", { name: "Freeze column" }).click();
      await expect(inlineTable).toHaveClass(/has-frozen-columns/);
      await expect(inlineTable).toHaveClass(/freeze-cols-1/);
      await expect(inline.locator("thead th").first()).toHaveCSS("position", "sticky");

      const inlineResizeHandle = inline.getByRole("separator", { name: "Resize column Name" });
      const measuredWidth = Number(await inlineResizeHandle.getAttribute("aria-valuenow"));
      expect(measuredWidth).toBeGreaterThanOrEqual(80);
      await inlineResizeHandle.focus();
      await page.keyboard.press("ArrowRight");
      const keyResizedWidth = measuredWidth + 10;
      await expect(inlineResizeHandle).toHaveAttribute("aria-valuenow", String(keyResizedWidth));
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/databases/${databaseId}`);
          const body = (await response.json()) as {
            database: {
              views: Array<{ id: string; config: { columnWidths?: Record<string, number>; frozenColumn?: string } }>;
            };
          };
          const view = body.database.views.find((item) => item.id === tableView.id);
          return `${view?.config.frozenColumn}:${view?.config.columnWidths?.Name}`;
        })
        .toBe(`Name:${keyResizedWidth}`);

      await page.reload();
      const reloadedInline = page.locator(".inline-database");
      const reloadedInlineTable = reloadedInline.locator(".inline-database-table");
      await expect(reloadedInlineTable).toHaveClass(/freeze-cols-1/);
      await expect(reloadedInline.locator("thead th").first()).toHaveCSS("width", `${keyResizedWidth}px`);

      await reloadedInline.hover();
      await reloadedInline.getByRole("link", { name: /Open full database/ }).click();
      await expect(page).toHaveURL(new RegExp(`/app/db/${databaseId}`));
      const fullTable = page.locator(".db-table");
      await expect(fullTable).toHaveClass(/freeze-cols-1/);
      await expect(page.locator(".db-table thead th").first()).toHaveCSS("position", "sticky");
      await page.getByRole("button", { name: "Column options Score", exact: true }).click();
      await page
        .getByRole("menu", { name: "Options for Score" })
        .getByRole("menuitem", { name: "Freeze column" })
        .click();
      await expect(fullTable).toHaveClass(/freeze-cols-2/);
      const nameHeader = page.locator(".db-table thead th").first();
      const beforeDrag = (await nameHeader.boundingBox())!.width;
      const dragHandle = page.getByRole("separator", { name: "Resize column Name" });
      const handleBox = (await dragHandle.boundingBox())!;
      await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(handleBox.x + handleBox.width / 2 + 40, handleBox.y + handleBox.height / 2, { steps: 5 });
      await page.mouse.up();
      await expect.poll(async () => (await nameHeader.boundingBox())!.width).toBeGreaterThan(beforeDrag + 25);
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/databases/${databaseId}`);
          const body = (await response.json()) as {
            database: {
              views: Array<{ id: string; config: { frozenColumn?: string; columnWidths?: Record<string, number> } }>;
            };
          };
          const view = body.database.views.find((item) => item.id === tableView.id);
          return view?.config.frozenColumn ?? "";
        })
        .toBe("Score");
      const persistedNameWidth = await (async () => {
        const response = await page.request.get(`/api/databases/${databaseId}`);
        const body = (await response.json()) as {
          database: {
            views: Array<{ id: string; config: { columnWidths?: Record<string, number> } }>;
          };
        };
        return body.database.views.find((item) => item.id === tableView.id)?.config.columnWidths?.Name ?? 0;
      })();
      expect(persistedNameWidth).toBeGreaterThan(Math.round(beforeDrag) + 25);

      await page.reload();
      await expect(page.locator(".db-table")).toHaveClass(/freeze-cols-2/);
      await expect(page.locator(".db-table thead th").first()).toHaveCSS("width", `${persistedNameWidth}px`);
      const frozenScoreHeader = page.locator(".db-table thead th").nth(1);
      await expect(frozenScoreHeader).toHaveCSS("position", "sticky");
      await expect(frozenScoreHeader).toHaveCSS("left", `${persistedNameWidth}px`);
      const firstScoreCell = page
        .locator(".db-table tbody tr:not(.db-new-page-row):not(.db-empty-row):not(.db-group-row)")
        .first()
        .locator("td")
        .nth(1);
      await expect(firstScoreCell).toHaveCSS("position", "sticky");
      await expect(firstScoreCell).toHaveCSS("left", `${persistedNameWidth}px`);
      await page.getByRole("button", { name: "Column options Name", exact: true }).click();
      await page.getByRole("menu", { name: "Options for Name" }).getByRole("menuitem", { name: "Wrap text" }).click();
      await expect(page.locator(".db-table")).toHaveClass(/wrap-text/);
      await expect(page.locator(".db-table textarea.cell-title-input").first()).toBeVisible();

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const viewSettings = page.getByRole("dialog", { name: /View settings - / });
      await expect(viewSettings).toBeVisible();
      const filters = viewSettings.getByRole("group", { name: "Filters" });
      await filters.getByRole("button", { name: "Add filter", exact: true }).click();
      await chooseSelectMenu(page, viewSettings, "Filter property 1", "Score");
      await chooseSelectMenu(page, viewSettings, "Filter operator 1", ">=");
      await viewSettings.getByLabel("Filter value 1").fill("5");
      await filters.getByRole("button", { name: "Add filter group" }).click();
      await chooseSelectMenu(page, viewSettings, "Match filters group 2", "Any filter (OR)");
      await viewSettings.getByLabel("Filter value 2-1").fill("Matemática");
      const nestedGroup = viewSettings.getByRole("group", { name: "Filter group 2" });
      await nestedGroup.getByRole("button", { name: "Add filter", exact: true }).click();
      await chooseSelectMenu(page, viewSettings, "Filter property 2-2", "Score");
      await chooseSelectMenu(page, viewSettings, "Filter operator 2-2", "<");
      await viewSettings.getByLabel("Filter value 2-2").fill("1");
      await viewSettings.getByRole("button", { name: "Save view" }).click();
      await expect(viewSettings).toBeHidden();
      const recordRows = page.locator(".db-table tbody tr:not(.db-new-page-row):not(.db-empty-row):not(.db-group-row)");
      await expect(recordRows).toHaveCount(1);
      await expect(recordRows.first().getByLabel("Name of Matemática")).toHaveValue("Matemática");
      await expect(page.getByLabel("Name of Química")).toHaveCount(0);

      await page.reload();
      await expect(recordRows).toHaveCount(1);
      await expect(recordRows.first().getByLabel("Name of Matemática")).toHaveValue("Matemática");
      await expect(page.getByLabel("Name of Química")).toHaveCount(0);
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const reopenedSettings = page.getByRole("dialog", { name: /View settings - / });
      await expect(reopenedSettings.getByRole("group", { name: "Filter group 2" })).toBeVisible();
      await expect(reopenedSettings.getByRole("combobox", { name: "Match filters group 2" })).toContainText(
        "Any filter (OR)",
      );
      await expect(reopenedSettings.getByLabel("Filter operator 1")).toContainText(">=");
      await expect(reopenedSettings.getByLabel("Filter value 1")).toHaveValue("5");
      await expect(reopenedSettings.getByLabel("Filter value 2-1")).toHaveValue("Matemática");
      await expect(reopenedSettings.getByLabel("Filter operator 2-2")).toContainText("<");
      await expect(reopenedSettings.getByLabel("Filter value 2-2")).toHaveValue("1");
    } finally {
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } });
      }
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });

  test("edits select and status options visually, creates system properties and wraps table text", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let databaseId = "";
    try {
      const pageCreate = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Visual options and system properties" },
        session.csrfToken,
      );
      pageId = pageCreate.page.id;
      const created = await createDatabase(page, workspaceId, session.csrfToken, {
        name: "Properties Lab",
        parentPageId: pageId,
        properties: [
          { name: "Name", type: "title" },
          { name: "Notes", type: "rich_text" },
        ],
      });
      databaseId = created.database.id;
      const sourceId = created.dataSources[0]!.id;
      const tableView = created.views.find((view) => view.type === "table") ?? created.views[0]!;
      await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Alpha", Notes: "Long note text" } },
        session.csrfToken,
      );
      await apiPost(
        page.request,
        `/api/pages/${pageId}/blocks`,
        {
          type: "child_database",
          content: { databaseId, dataSourceId: sourceId, viewId: tableView.id, title: "Properties Lab" },
        },
        session.csrfToken,
      );

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await expect(
        page.locator(".db-view-actions").getByRole("link", { name: "Automations", exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Search records", exact: true }).click();
      await expect(page.locator("#db-search-records")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Filter and sort" })).toBeHidden();
      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Properties", exact: true }).click();
      const properties = page.getByRole("dialog", { name: /Properties - / });
      await expect(properties).toBeVisible();

      await properties.getByLabel("New property name").fill("Progress");
      await chooseSelectMenu(page, properties, "Property type", "Status");
      const optionEditor = properties.getByRole("group", { name: "Property options" });
      for (const name of ["To do", "In progress", "Finished"]) {
        await optionEditor.getByRole("button", { name: "Add option" }).click();
        const index = ["To do", "In progress", "Finished"].indexOf(name) + 1;
        await optionEditor.getByLabel(`Option ${index} name`).fill(name);
      }
      await chooseSelectMenu(page, optionEditor, "Option 1 color", "Red");
      await chooseSelectMenu(page, optionEditor, "Option 1 group", "To do");
      await chooseSelectMenu(page, optionEditor, "Option 2 color", "Blue");
      await chooseSelectMenu(page, optionEditor, "Option 2 group", "In progress");
      await chooseSelectMenu(page, optionEditor, "Option 3 color", "Green");
      await chooseSelectMenu(page, optionEditor, "Option 3 group", "Complete");
      await chooseSelectMenu(page, properties, "Default option", "To do");
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(properties.getByLabel("Rename Progress")).toBeVisible();
      await expect(properties.getByRole("button", { name: "Edit options Progress" })).toBeVisible();
      await expect(properties.locator(".option-summary").first().locator(".status-pill")).toHaveCount(3);

      await properties.getByRole("button", { name: "Edit options Progress" }).click();
      const editGroup = properties.getByRole("group", { name: "Options for Progress" });
      await expect(editGroup).toBeVisible();
      await editGroup.getByLabel("Option 2 name").fill("Doing");
      await editGroup.getByRole("button", { name: "Add option" }).click();
      await editGroup.getByLabel("Option 4 name").fill("Blocked");
      await chooseSelectMenu(page, editGroup, "Option 4 color", "Orange");
      await chooseSelectMenu(page, editGroup, "Option 4 group", "To do");
      await chooseSelectMenu(page, properties, "Default option for Progress", "Doing");
      await properties.locator(".option-edit-panel").getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Options updated.")).toBeVisible();
      await expect(properties.locator(".option-summary").first().locator(".status-pill")).toHaveCount(4);
      await expect(properties.locator(".option-summary").first()).toContainText("Blocked");

      const systemProperties: Array<[string, string]> = [
        ["Created time", "Created time"],
        ["Creator", "Created by"],
        ["Edited time", "Last edited time"],
        ["Editor", "Last edited by"],
        ["Record ID", "Unique ID"],
      ];
      for (const [propertyName, typeLabel] of systemProperties) {
        await properties.getByLabel("New property name").fill(propertyName);
        await chooseSelectMenu(page, properties, "Property type", typeLabel);
        await properties.getByRole("button", { name: "Add property" }).click();
        await expect(properties.getByLabel(`Rename ${propertyName}`)).toBeVisible();
      }
      await properties.getByRole("button", { name: "Close", exact: true }).click();
      await expect(properties).toBeHidden();

      const beta = await apiPost<{ record: { id: string } }>(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Beta" } },
        session.csrfToken,
      );
      const betaDetail = (await (await page.request.get(`/api/records/${beta.record.id}`)).json()) as {
        record?: { properties?: Record<string, unknown> };
        properties?: Record<string, unknown>;
      };
      const betaProperties = betaDetail.record?.properties ?? betaDetail.properties ?? {};
      expect(betaProperties.Progress).toBe("Doing");

      await page.getByRole("combobox", { name: "Progress of Alpha" }).click();
      const progressMenu = page.getByRole("listbox", { name: "Progress of Alpha" });
      await expect(progressMenu.getByRole("group", { name: "To do" })).toContainText("Blocked");
      await expect(progressMenu.getByRole("group", { name: "In progress" })).toContainText("Doing");
      await expect(progressMenu.getByRole("group", { name: "Complete" })).toContainText("Finished");
      await page.keyboard.press("Escape");
      await expect(progressMenu).toBeHidden();

      await apiPost(
        page.request,
        `/api/databases/${databaseId}/views`,
        { name: "Progress Board", type: "board", config: { boardGroupProperty: "Progress" } },
        session.csrfToken,
      );
      await page.goto(`/app/db/${databaseId}`);
      await page.getByRole("tab", { name: "Progress Board", exact: true }).click();
      await expect(page.locator('.kanban-column[aria-label="Column To do"]')).toBeVisible();
      await expect(page.locator('.kanban-column[aria-label="Column Doing"]')).toContainText("Beta");
      await expect(page.locator('.kanban-column[aria-label="Column Finished"]')).toBeVisible();
      await expect(page.locator('.kanban-column[aria-label="Column Blocked"]')).toBeVisible();
      await expect(page.locator('.kanban-column[aria-label="Column "]')).toHaveCount(0);
      await expect(page.locator('.kanban-column[aria-label="Column No value"]')).toContainText("Alpha");
      await page.getByRole("tab", { name: "Table", exact: true }).click();
      await expect(page.locator(".db-table")).toBeVisible();

      await expect(page.locator(".db-table thead")).toContainText("Created time");
      await expect(page.locator(".db-table thead")).toContainText("Creator");
      await expect(page.locator(".db-table thead")).toContainText("Record ID");
      await expect(page.locator(".db-table tbody tr").first()).toBeVisible();

      await page.getByRole("button", { name: "Column options Name", exact: true }).click();
      await page.getByRole("menu", { name: "Options for Name" }).getByRole("menuitem", { name: "Wrap text" }).click();
      await expect(page.locator(".db-table")).toHaveClass(/wrap-text/);
      await expect(page.locator(".db-table textarea.cell-title-input").first()).toHaveValue("Alpha");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/databases/${databaseId}`);
          const body = (await response.json()) as {
            database: { views: Array<{ id: string; config: { wrapText?: boolean } }> };
          };
          return body.database.views.find((view) => view.id === tableView.id)?.config.wrapText;
        })
        .toBe(true);

      await page.goto(`/app/page/${pageId}`);
      const inline = page.locator(".inline-database");
      const inlineTable = inline.locator(".inline-database-table");
      await expect(inlineTable).toHaveClass(/wrap-text/);
      await expect(inlineTable.locator("textarea.cell-title-input").first()).toHaveValue("Alpha");
      await inline.getByRole("button", { name: "Column options Notes", exact: true }).click();
      await inline
        .getByRole("menu", { name: "Options for Notes" })
        .getByRole("menuitem", { name: "Wrap text" })
        .click();
      await expect(inlineTable).not.toHaveClass(/wrap-text/);
      await page.reload();
      await expect(page.locator(".inline-database-table")).not.toHaveClass(/wrap-text/);
      await expect(page.locator(".inline-database-table textarea.cell-title-input")).toHaveCount(0);
    } finally {
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, { headers: { "x-csrf-token": session.csrfToken } });
      }
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
  test("applies conditional row colors and opens batch AI autofill", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let databaseId = "";
    try {
      const created = await createDatabase(page, workspaceId, session.csrfToken, {
        name: "Color and AI Lab",
        properties: [
          { name: "Name", type: "title" },
          { name: "Score", type: "number" },
          { name: "Status", type: "status", config: { options: ["Done", "Doing"] } },
        ],
      });
      databaseId = created.database.id;
      const sourceId = created.dataSources[0]!.id;
      const tableView = created.views.find((view) => view.type === "table") ?? created.views[0]!;
      for (const properties of [
        { Name: "Alpha", Score: 8, Status: "Done" },
        { Name: "Beta", Score: 4, Status: "Doing" },
      ]) {
        await apiPost(page.request, `/api/data-sources/${sourceId}/records`, { properties }, session.csrfToken);
      }
      await apiPost(
        page.request,
        `/api/databases/${databaseId}/views`,
        {
          name: "Status Board",
          type: "board",
          config: {
            boardGroupProperty: "Status",
            colorRules: [{ property: "Score", operator: "greater_than_or_equal_to", value: "8", color: "green" }],
          },
        },
        session.csrfToken,
      );

      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await expect(page.getByRole("button", { name: "Lock database", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "AI autofill", exact: true }).click();
      const aiDialog = page.getByRole("dialog", { name: "AI autofill" });
      await expect(aiDialog).toBeVisible();
      await chooseSelectMenu(page, aiDialog, "AI autofill property", "Score");
      await aiDialog.getByLabel("Instruction (optional)").fill("Round the score to the nearest integer");
      await aiDialog.getByRole("button", { name: "Fill 2 record(s)" }).click();
      await expect(aiDialog.getByRole("alert")).toContainText(/AI is not configured|not configured/i);
      await aiDialog.getByRole("button", { name: "Cancel" }).click();
      await expect(aiDialog).toBeHidden();

      await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const settings = page.getByRole("dialog", { name: /View settings - / });
      await settings.getByRole("button", { name: "Copy view link", exact: true }).click();
      await expect(page.getByText("View link copied.")).toBeVisible();
      await settings.getByRole("button", { name: "Add color rule" }).click();
      await chooseSelectMenu(page, settings, "Color rule property 1", "Score");
      await chooseSelectMenu(page, settings, "Color rule operator 1", ">=");
      await settings.getByLabel("Color rule value 1").fill("8");
      await chooseSelectMenu(page, settings, "Color rule color 1", "Green");
      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();

      const recordRows = page.locator(".db-table tbody tr:not(.db-new-page-row):not(.db-empty-row):not(.db-group-row)");
      await expect(recordRows).toHaveCount(2);
      const alphaRow = recordRows.filter({ has: page.locator('input[aria-label="Name of Alpha"]') });
      const betaRow = recordRows.filter({ has: page.locator('input[aria-label="Name of Beta"]') });
      await expect(alphaRow).toHaveClass(/db-row-color/);
      await expect(alphaRow).toHaveClass(/status-tone-green/);
      await expect(betaRow).not.toHaveClass(/db-row-color/);
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/databases/${databaseId}`);
          const body = (await response.json()) as {
            database: {
              views: Array<{ id: string; config: { colorRules?: Array<{ property: string; color: string }> } }>;
            };
          };
          const view = body.database.views.find((item) => item.id === tableView.id);
          return `${view?.config.colorRules?.[0]?.property}:${view?.config.colorRules?.[0]?.color}`;
        })
        .toBe("Score:green");

      await page.reload();
      await expect(
        page
          .locator(".db-table tbody tr:not(.db-new-page-row):not(.db-empty-row):not(.db-group-row)")
          .filter({ has: page.locator('input[aria-label="Name of Alpha"]') }),
      ).toHaveClass(/status-tone-green/);

      await page.goto(`/app/db/${databaseId}?view=${tableView.id}`);
      await expect(page.getByRole("tab", { name: "Table", exact: true })).toHaveAttribute("aria-selected", "true");
      await page.getByRole("tab", { name: "Status Board", exact: true }).click();
      await expect(page.locator(".kanban-card", { hasText: "Alpha" })).toHaveClass(/status-tone-green/);
      await expect(page.locator(".kanban-card", { hasText: "Beta" })).not.toHaveClass(/db-row-color/);

      await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const transformDialog = page.getByRole("dialog", { name: /View settings - / });
      await chooseSelectMenu(page, transformDialog, "View type", "Gallery");
      await transformDialog.getByRole("button", { name: "Save view" }).click();
      await expect(transformDialog).toBeHidden();
      await expect(page.locator(".gallery-card").first()).toBeVisible();

      await page.locator(".db-view-actions").getByRole("link", { name: "Automations", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/automations\?databaseId=/);
      const automationDialog = page.getByRole("dialog", { name: "New automation" });
      await expect(automationDialog).toBeVisible();
      await expect(automationDialog.getByRole("combobox", { name: "Database", exact: true })).toContainText(
        "Color and AI Lab",
      );
    } finally {
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
