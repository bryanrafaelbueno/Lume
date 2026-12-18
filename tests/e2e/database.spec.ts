import { expect, test } from "@playwright/test";
import { chooseSelectMenu, createViewFromPicker, listViews, openDemoApp, waitForNewView } from "./helpers";

test.describe("VFY-TC-047/048/049/050/070 - Database, views and form view", () => {
  test("opens database from sidebar, creates/edits record, switches views, board and public form", async ({
    page,
    context,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const databases = (await (await page.request.get(`/api/workspaces/${workspaceId}/databases`)).json()) as {
      databases: Array<{ id: string; name: string }>;
    };
    const projects = databases.databases.find((item) => item.name === "Projects")!;
    const initialViewIds = new Set((await listViews(page, projects.id)).map((view) => view.id));
    const cleanup = async () => {
      const database = (await (await page.request.get(`/api/databases/${projects.id}`)).json()) as {
        database: { dataSources: Array<{ id: string }> };
      };
      for (const view of await listViews(page, projects.id)) {
        if (!initialViewIds.has(view.id)) {
          await page.request.delete(`/api/views/${view.id}`, { headers: { "x-csrf-token": session.csrfToken } });
        }
      }
      const dataSourceId = database.database.dataSources[0]!.id;
      const query = (await (await page.request.get(`/api/data-sources/${dataSourceId}/records?limit=100`)).json()) as {
        records: Array<{ id: string; properties: Record<string, unknown> }>;
      };
      for (const record of query.records) {
        if (["Project E2E", "Board E2E", "E2E Response"].includes(String(record.properties.Name ?? ""))) {
          await page.request.delete(`/api/records/${record.id}`, { headers: { "x-csrf-token": session.csrfToken } });
        }
      }
    };
    try {
      await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await expect(page.getByLabel("Database name")).toHaveValue("Projects");
      await expect(page.getByRole("tab", { name: "Table", exact: true })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Board", exact: true })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Calendar", exact: true })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Chart", exact: true })).toBeVisible();
      await expect(page.getByRole("cell", { name: "Website launch", exact: true })).toBeVisible();

      // Create record
      await page.getByRole("button", { name: /New record/ }).click();
      const newDialog = page.getByRole("dialog", { name: "New record" });
      await newDialog.locator("#new-record-title").fill("Project E2E");
      await newDialog.getByRole("button", { name: "Create record" }).click();
      const peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await expect(peek.getByRole("strong").first()).toContainText("Project E2E");
      await peek.getByRole("button", { name: "Close panel" }).click();
      await expect(page.getByRole("cell", { name: "Project E2E", exact: true })).toBeVisible();

      // Edit cell inline and persist
      const budgetInput = page.getByLabel("Budget of Project E2E");
      await budgetInput.fill("1500");
      await budgetInput.blur();
      await page.waitForTimeout(500);
      await page.reload();
      await expect(page.getByLabel("Budget of Project E2E")).toHaveValue("1500");

      // Board view and group creation
      await page.getByRole("tab", { name: "Board", exact: true }).click();
      const doneColumn = page.getByRole("region", { name: "Column Done" });
      await expect(doneColumn).toBeVisible();
      await doneColumn.getByRole("button", { name: /Add/ }).click();
      const boardPeek = page.getByRole("complementary", { name: "Record details" });
      await expect(boardPeek).toBeVisible();
      await boardPeek.getByLabel("Name (title)").fill("Board E2E");
      await boardPeek.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Record saved.")).toBeVisible();
      await boardPeek.getByRole("button", { name: "Close panel" }).click();
      await expect(doneColumn.getByText("Board E2E")).toBeVisible();

      // Calendar and chart
      await page.getByRole("tab", { name: "Calendar", exact: true }).click();
      await expect(page.getByRole("grid", { name: "Database calendar" })).toBeVisible();
      await page.getByRole("tab", { name: "Chart", exact: true }).click();
      await expect(page.getByRole("img", { name: /Bar chart by Status/ })).toBeVisible();

      // Form view
      const beforeFormIds = new Set((await listViews(page, projects.id)).map((view) => view.id));
      await createViewFromPicker(page, "Form");
      const formView = await waitForNewView(page, projects.id, beforeFormIds);
      const formTab = page.getByRole("tab", { name: formView.name, exact: true });
      await expect(formTab).toBeVisible();
      await formTab.click();
      const formLink = await page.locator(".code-block", { hasText: "/f/" }).textContent();
      const formPage = await context.newPage();
      await formPage.goto(formLink!.trim());
      await expect(formPage.getByRole("heading", { name: formView.name })).toBeVisible();
      await formPage.getByLabel("Name *").fill("E2E Response");
      await formPage.getByLabel("Budget").fill("999");
      await formPage.getByRole("button", { name: "Submit" }).click();
      await expect(formPage.getByText("Response recorded.")).toBeVisible();
      await formPage.close();
    } finally {
      await cleanup();
    }
  });

  test("database view settings: saved filters, sorts, hidden properties, calculations and delete view", async ({
    page,
  }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const databases = (await (await page.request.get(`/api/workspaces/${workspaceId}/databases`)).json()) as {
      databases: Array<{ id: string; name: string }>;
    };
    const projects = databases.databases.find((item) => item.name === "Projects")!;
    const initialViewIds = new Set((await listViews(page, projects.id)).map((view) => view.id));
    const cleanup = async () => {
      for (const view of await listViews(page, projects.id)) {
        if (!initialViewIds.has(view.id)) {
          await page.request.delete(`/api/views/${view.id}`, { headers: { "x-csrf-token": session.csrfToken } });
        }
      }
    };
    try {
      await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await createViewFromPicker(page, "Table");
      const created = await waitForNewView(page, projects.id, initialViewIds);
      const tab = page.getByRole("tab", { name: created.name, exact: true });
      await expect(tab).toBeVisible();
      await tab.click();

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const settings = page.getByRole("dialog", { name: /View settings - / });
      await expect(settings).toBeVisible();
      await settings.getByLabel("View settings name").fill("Roadmap E2E");
      await settings.getByLabel("Show Owner").uncheck();

      await settings.getByRole("button", { name: "Add filter", exact: true }).click();
      await chooseSelectMenu(page, settings, "Filter property 1", "Status");
      await chooseSelectMenu(page, settings, "Filter operator 1", "contains");
      await settings.getByLabel("Filter value 1").fill("Done");

      await settings.getByRole("button", { name: "Add sort" }).click();
      await chooseSelectMenu(page, settings, "Sort property 1", "Budget");
      await chooseSelectMenu(page, settings, "Sort direction 1", "Descending");
      await chooseSelectMenu(page, settings, "Calculation for Budget", "Sum");

      await settings.getByRole("button", { name: "Save view" }).click();
      await expect(settings).toBeHidden();
      const renamedTab = page.getByRole("tab", { name: "Roadmap E2E", exact: true });
      await expect(renamedTab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("table.data-table thead")).not.toContainText("Owner");
      await expect(page.getByLabel("Name of Client onboarding")).toBeVisible();
      await expect(page.getByLabel("Name of Website launch")).toHaveCount(0);
      await expect(page.locator("table.data-table tfoot")).toContainText("Budget: 5000");

      await page.reload();
      await page.getByRole("tab", { name: "Roadmap E2E", exact: true }).click();
      await expect(page.getByLabel("Name of Client onboarding")).toBeVisible();
      await expect(page.getByLabel("Name of Website launch")).toHaveCount(0);

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "View settings" }).click();
      const savedSettings = page.getByRole("dialog", { name: /View settings - Roadmap E2E/ });
      await expect(savedSettings.getByRole("combobox", { name: "Filter property 1" })).toContainText("Status");
      await expect(savedSettings.getByLabel("Filter value 1")).toHaveValue("Done");
      await savedSettings.getByRole("button", { name: "Delete view" }).click();
      const confirm = page.getByRole("dialog", { name: "Delete view" });
      await expect(confirm).toBeVisible();
      await confirm.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(savedSettings).toBeHidden();
      await expect(page.getByRole("tab", { name: "Roadmap E2E", exact: true })).toHaveCount(0);
    } finally {
      await cleanup();
    }
  });

  test("record templates save page content, placeholders, default template and rename", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const databases = (await (await page.request.get(`/api/workspaces/${workspaceId}/databases`)).json()) as {
      databases: Array<{ id: string; name: string }>;
    };
    const projects = databases.databases.find((item) => item.name === "Projects")!;
    const bundle = (await (await page.request.get(`/api/databases/${projects.id}`)).json()) as {
      database: { dataSources: Array<{ id: string }> };
    };
    const dataSourceId = bundle.database.dataSources[0]!.id;
    let templateId: string | null = null;
    const createdRecordIds: string[] = [];
    let seedBlockId: string | null = null;
    try {
      const initialQuery = (await (
        await page.request.get(`/api/data-sources/${dataSourceId}/records?limit=100`)
      ).json()) as { records: Array<{ id: string; pageId?: string; properties: Record<string, unknown> }> };
      const seedRecord = initialQuery.records.find((item) => item.properties.Name === "Client onboarding");
      expect(seedRecord?.pageId).toBeTruthy();
      const seedBlock = await page.request.post(`/api/pages/${seedRecord!.pageId}/blocks`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { type: "paragraph", richText: [{ text: "Template step for {{title}} on {{today}}" }] },
      });
      expect(seedBlock.ok(), await seedBlock.text()).toBeTruthy();
      seedBlockId = ((await seedBlock.json()) as { block: { id: string } }).block.id;

      await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      const row = page.getByLabel("Name of Client onboarding").locator("xpath=ancestor::tr");
      await row.getByRole("button", { name: "Open" }).click();
      const peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      await peek.getByRole("button", { name: /Save as template/ }).click();
      const templateDialog = page.getByRole("dialog", { name: "Template name" });
      await expect(templateDialog).toBeVisible();
      await expect(templateDialog).toContainText("{{today}}");
      await templateDialog.getByLabel("Template name").fill("Template E2E");
      await templateDialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Template saved.")).toBeVisible();
      await peek.getByRole("button", { name: "Close panel" }).click();
      await expect(peek).toBeHidden();

      const templates = (await (await page.request.get(`/api/data-sources/${dataSourceId}/templates`)).json()) as {
        templates: Array<{ id: string; name: string; pageId: string; isDefault: boolean }>;
      };
      const savedTemplate = templates.templates.find((item) => item.name === "Template E2E");
      templateId = savedTemplate?.id ?? null;
      expect(templateId).toBeTruthy();
      expect(savedTemplate?.isDefault).toBe(false);
      const templatePage = (await (await page.request.get(`/api/pages/${savedTemplate!.pageId}`)).json()) as {
        blocks: Array<{ richText?: Array<{ text?: string }> }>;
      };
      expect(
        templatePage.blocks.some((block) =>
          (block.richText ?? []).some((span) => span.text === "Template step for {{title}} on {{today}}"),
        ),
      ).toBe(true);

      await page.getByRole("button", { name: /New record/ }).click();
      const dialog = page.getByRole("dialog", { name: "New record" });
      await dialog.locator("#new-record-title").fill("From template E2E");
      await chooseSelectMenu(page, dialog, "Use template", "Template E2E");
      await dialog.getByRole("button", { name: "Create record" }).click();
      const createdPeek = page.getByRole("complementary", { name: "Record details" });
      await expect(createdPeek).toContainText("From template E2E");
      await expect(createdPeek.getByRole("spinbutton", { name: "Budget (number)" })).toHaveValue("5000");
      const query = (await (await page.request.get(`/api/data-sources/${dataSourceId}/records?limit=100`)).json()) as {
        records: Array<{ id: string; pageId?: string; properties: Record<string, unknown> }>;
      };
      const createdRecord = query.records.find((item) => item.properties.Name === "From template E2E");
      expect(createdRecord?.id).toBeTruthy();
      createdRecordIds.push(createdRecord!.id);
      const createdPage = (await (await page.request.get(`/api/pages/${createdRecord!.pageId}`)).json()) as {
        blocks: Array<{ richText?: Array<{ text?: string }> }>;
      };
      expect(
        createdPage.blocks.some((block) =>
          (block.richText ?? []).some((span) =>
            /^Template step for From template E2E on \d{4}-\d{2}-\d{2}$/.test(span.text ?? ""),
          ),
        ),
      ).toBe(true);
      await createdPeek.getByRole("button", { name: "Close panel" }).click();

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Templates", exact: true }).click();
      const templatesDialog = page.getByRole("dialog", { name: "Record templates" });
      await expect(templatesDialog).toContainText("Template E2E");
      const templateRow = templatesDialog.locator(".item-row", { hasText: "Template E2E" });
      await templateRow.getByRole("button", { name: "Set default" }).click();
      await expect(page.getByText('"Template E2E" is now the default template.')).toBeVisible();
      await expect(templateRow).toContainText("Default");
      await templateRow.getByRole("button", { name: "Rename" }).click();
      const renameDialog = page.getByRole("dialog", { name: "Rename template" });
      await expect(renameDialog).toBeVisible();
      await renameDialog.getByLabel("Template name").fill("Renamed E2E");
      await renameDialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Template renamed.")).toBeVisible();
      await expect(templatesDialog).toContainText("Renamed E2E");
      await templatesDialog.getByRole("button", { name: "Close", exact: true }).click();

      await page.getByRole("button", { name: /New record/ }).click();
      const defaultDialog = page.getByRole("dialog", { name: "New record" });
      await expect(defaultDialog.getByRole("combobox", { name: "Use template" })).toContainText(
        "Renamed E2E (default)",
      );
      await defaultDialog.locator("#new-record-title").fill("Default template E2E");
      await defaultDialog.getByRole("button", { name: "Create record" }).click();
      const defaultPeek = page.getByRole("complementary", { name: "Record details" });
      await expect(defaultPeek).toContainText("Default template E2E");
      await expect(defaultPeek.getByRole("spinbutton", { name: "Budget (number)" })).toHaveValue("5000");
      const afterDefault = (await (
        await page.request.get(`/api/data-sources/${dataSourceId}/records?limit=100`)
      ).json()) as { records: Array<{ id: string; pageId?: string; properties: Record<string, unknown> }> };
      const defaultRecord = afterDefault.records.find((item) => item.properties.Name === "Default template E2E");
      expect(defaultRecord?.id).toBeTruthy();
      createdRecordIds.push(defaultRecord!.id);
      const defaultPage = (await (await page.request.get(`/api/pages/${defaultRecord!.pageId}`)).json()) as {
        blocks: Array<{ richText?: Array<{ text?: string }> }>;
      };
      expect(
        defaultPage.blocks.some((block) =>
          (block.richText ?? []).some((span) =>
            /^Template step for Default template E2E on \d{4}-\d{2}-\d{2}$/.test(span.text ?? ""),
          ),
        ),
      ).toBe(true);
      await defaultPeek.getByRole("button", { name: "Close panel" }).click();

      await page.getByRole("button", { name: "Filter and sort" }).click();
      await page.getByRole("button", { name: "Templates", exact: true }).click();
      await expect(templatesDialog).toContainText("Renamed E2E");
      await expect(templatesDialog).toContainText("Default");
      await templatesDialog
        .locator(".item-row", { hasText: "Renamed E2E" })
        .getByRole("button", { name: "Delete" })
        .click();
      const deleteTemplateDialog = page.getByRole("dialog", { name: "Delete template" });
      await expect(deleteTemplateDialog).toBeVisible();
      await deleteTemplateDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(page.getByText("Template deleted.")).toBeVisible();
      await expect(templatesDialog).not.toContainText("Renamed E2E");
      templateId = null;
    } finally {
      for (const recordId of createdRecordIds) {
        await page.request.delete(`/api/records/${recordId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (seedBlockId) {
        await page.request.delete(`/api/blocks/${seedBlockId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (templateId) {
        await page.request.delete(`/api/records/${templateId}/template`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });

  test("dashboard database row buttons and progress formula", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await page.request.post(`/api/workspaces/${workspaceId}/databases`, {
      headers: { "x-csrf-token": session.csrfToken },
      data: {
        name: "Study Dashboard E2E",
        properties: [
          { name: "Name", type: "title" },
          { name: "Questions", type: "number" },
          { name: "Goal", type: "number" },
          { name: "Status", type: "status", config: { options: ["Not started", "In progress", "Done"] } },
          {
            name: "Progress",
            type: "formula",
            config: { expression: 'prop("Questions") / prop("Goal") * 100', display: "progress" },
          },
          { name: "Add", type: "button", config: { action: "increment", targetProperty: "Questions", step: 1 } },
          { name: "Subtract", type: "button", config: { action: "decrement", targetProperty: "Questions", step: 1 } },
          { name: "Reset", type: "button", config: { action: "reset", targetProperty: "Questions" } },
        ],
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const createdBody = (await created.json()) as {
      database: { database: { id: string }; pageId: string | null; dataSources: Array<{ id: string }> };
    };
    const databaseId = createdBody.database.database.id;
    const dataSourceId = createdBody.database.dataSources[0]!.id;
    const pageId = createdBody.database.pageId;
    try {
      const record = await page.request.post(`/api/data-sources/${dataSourceId}/records`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { properties: { Name: "Math", Questions: 0, Goal: 10, Status: "Not started" } },
      });
      expect(record.ok(), await record.text()).toBeTruthy();
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.getByRole("cell", { name: "Math", exact: true })).toBeVisible();
      await expect(page.getByRole("progressbar", { name: "Progress of Math" })).toHaveAttribute("aria-valuenow", "0");
      await page.getByRole("button", { name: "Add of Math" }).click();
      await expect(page.getByLabel("Questions of Math")).toHaveValue("1");
      await expect(page.getByRole("progressbar", { name: "Progress of Math" })).toHaveAttribute("aria-valuenow", "10");
      await page.getByRole("button", { name: "Add of Math" }).click();
      await expect(page.getByLabel("Questions of Math")).toHaveValue("2");
      await expect(page.getByRole("progressbar", { name: "Progress of Math" })).toHaveAttribute("aria-valuenow", "20");
      await page.getByRole("button", { name: "Subtract of Math" }).click();
      await expect(page.getByLabel("Questions of Math")).toHaveValue("1");
      await page.getByRole("button", { name: "Reset of Math" }).click();
      await expect(page.getByLabel("Questions of Math")).toHaveValue("0");
      await expect(page.getByRole("progressbar", { name: "Progress of Math" })).toHaveAttribute("aria-valuenow", "0");

      // Create a row button and a progress formula from the Properties UI.
      await page.getByRole("button", { name: "Add property", exact: true }).click();
      const properties = page.getByRole("dialog", { name: /Properties - / });
      await expect(properties).toBeVisible();
      await properties.getByLabel("New property name").fill("Boost");
      await chooseSelectMenu(page, properties, "Property type", "Button");
      await chooseSelectMenu(page, properties, "Button action", "Increment");
      await chooseSelectMenu(page, properties, "Button target property", "Questions");
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(page.getByText("Property created.").first()).toBeVisible();
      await expect(properties.locator(".property-row").last()).toContainText("+1 Questions");

      await properties.getByLabel("New property name").fill("Completion");
      await chooseSelectMenu(page, properties, "Property type", "Formula");
      await properties.getByRole("button", { name: "Functions" }).click();
      const formulaSearch = properties.getByLabel("Search formula functions");
      await formulaSearch.fill("splice");
      await expect(properties.getByRole("button", { name: "splice", exact: true })).toBeVisible();
      await formulaSearch.fill("formatNumber");
      await expect(properties.getByRole("button", { name: "formatNumber", exact: true })).toBeVisible();
      await properties.getByRole("button", { name: "Functions" }).click();
      await properties.getByLabel("Formula expression").fill('prop("Questions") / prop("Goal") * 100');
      await properties.getByLabel(/Show as progress bar/).check();
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(page.getByRole("progressbar", { name: "Completion of Math" })).toBeVisible();
      await properties.getByRole("button", { name: "Close", exact: true }).click();
      await expect(properties).toBeHidden();
      await page.getByRole("button", { name: "Boost of Math" }).click();
      await expect(page.getByLabel("Questions of Math")).toHaveValue("1");
      await expect(page.getByRole("progressbar", { name: "Completion of Math" })).toHaveAttribute(
        "aria-valuenow",
        "10",
      );
    } finally {
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      await page.request.delete(`/api/databases/${databaseId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("database properties can be reordered by drag and drop", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const databases = (await (await page.request.get(`/api/workspaces/${workspaceId}/databases`)).json()) as {
      databases: Array<{ id: string; name: string }>;
    };
    const projects = databases.databases.find((item) => item.name === "Projects")!;
    const bundle = (await (await page.request.get(`/api/databases/${projects.id}`)).json()) as {
      database: { dataSources: Array<{ id: string; properties: Array<{ id: string; name: string }> }> };
    };
    const dataSource = bundle.database.dataSources[0]!;
    const originalOrder = dataSource.properties.map((property) => property.id);
    const originalNames = dataSource.properties.map((property) => property.name);
    const expectedOrder = originalNames.filter((name) => name !== "Owner");
    expectedOrder.splice(expectedOrder.indexOf("Status"), 0, "Owner");
    try {
      await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
      await expect(page).toHaveURL(/\/app\/db\//);
      await page.getByRole("button", { name: "Add property", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: /Properties - / });
      await expect(dialog).toBeVisible();
      const ownerHandle = dialog.getByLabel("Drag Owner");
      await ownerHandle.dragTo(dialog.getByLabel("Drag Status"));
      await expect(page.getByText("Properties reordered.")).toBeVisible();
      await expect
        .poll(async () => {
          const current = (await (await page.request.get(`/api/databases/${projects.id}`)).json()) as {
            database: { dataSources: Array<{ properties: Array<{ name: string }> }> };
          };
          return current.database.dataSources[0]!.properties.map((property) => property.name);
        })
        .toEqual(expectedOrder);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      const headers = await page.locator("table.data-table thead th").allInnerTexts();
      expect(headers.findIndex((text) => text.includes("Owner"))).toBeLessThan(
        headers.findIndex((text) => text.includes("Status")),
      );
    } finally {
      await page.request.post(`/api/data-sources/${dataSource.id}/properties/reorder`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { order: originalOrder },
      });
    }
  });
});
