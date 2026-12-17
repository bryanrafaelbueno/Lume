import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-047/048/049/050/070 - Database, views and form view", () => {
  test("opens database from sidebar, creates/edits record, switches views, board and public form", async ({
    page,
    context,
  }) => {
    await openDemoApp(page);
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
    await page.getByRole("button", { name: "View", exact: true }).click();
    const viewDialog = page.getByRole("dialog", { name: "New view" });
    await viewDialog.locator("#view-name").fill("Form E2E");
    await viewDialog.locator("#view-type").selectOption("form");
    await viewDialog.getByRole("button", { name: "Create view" }).click();
    await expect(page.getByRole("tab", { name: /Form E2E/ })).toBeVisible();
    const formLink = await page.locator(".code-block", { hasText: "/f/" }).textContent();
    const formPage = await context.newPage();
    await formPage.goto(formLink!.trim());
    await expect(formPage.getByRole("heading", { name: "Form E2E" })).toBeVisible();
    await formPage.getByLabel("Name *").fill("E2E Response");
    await formPage.getByLabel("Budget").fill("999");
    await formPage.getByRole("button", { name: "Submit" }).click();
    await expect(formPage.getByText("Response recorded.")).toBeVisible();
    await formPage.close();
  });

  test("database view settings: saved filters, sorts, hidden properties, calculations and delete view", async ({
    page,
  }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
    await expect(page).toHaveURL(/\/app\/db\//);
    await page.getByRole("button", { name: "View", exact: true }).click();
    const creator = page.getByRole("dialog", { name: "New view" });
    await creator.locator("#view-name").fill("Settings E2E");
    await creator.locator("#view-type").selectOption("table");
    await creator.getByRole("button", { name: "Create view" }).click();
    await expect(creator).toBeHidden();
    const tab = page.getByRole("tab", { name: /Settings E2E/ });
    await expect(tab).toBeVisible();
    await tab.click();

    await page.getByRole("button", { name: "View settings" }).click();
    const settings = page.getByRole("dialog", { name: /View settings - Settings E2E/ });
    await expect(settings).toBeVisible();
    await settings.getByLabel("View settings name").fill("Roadmap E2E");
    await settings.getByLabel("Show Owner").uncheck();

    await settings.getByRole("button", { name: "Add filter" }).click();
    await settings.getByLabel("Filter property 1").selectOption("Status");
    await settings.getByLabel("Filter operator 1").selectOption("contains");
    await settings.getByLabel("Filter value 1").fill("Done");

    await settings.getByRole("button", { name: "Add sort" }).click();
    await settings.getByLabel("Sort property 1").selectOption("Budget");
    await settings.getByLabel("Sort direction 1").selectOption("descending");
    await settings.getByLabel("Calculation for Budget").selectOption("sum");

    await settings.getByRole("button", { name: "Save view" }).click();
    await expect(settings).toBeHidden();
    const renamedTab = page.getByRole("tab", { name: /Roadmap E2E/ });
    await expect(renamedTab).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("table.data-table thead")).not.toContainText("Owner");
    await expect(page.getByLabel("Name of Client onboarding")).toBeVisible();
    await expect(page.getByLabel("Name of Website launch")).toHaveCount(0);
    await expect(page.locator("table.data-table tfoot")).toContainText("Budget: 5000");

    await page.reload();
    await page.getByRole("tab", { name: /Roadmap E2E/ }).click();
    await expect(page.getByLabel("Name of Client onboarding")).toBeVisible();
    await expect(page.getByLabel("Name of Website launch")).toHaveCount(0);

    await page.getByRole("button", { name: "View settings" }).click();
    const savedSettings = page.getByRole("dialog", { name: /View settings - Roadmap E2E/ });
    await expect(savedSettings.getByLabel("Filter property 1")).toHaveValue("Status");
    await expect(savedSettings.getByLabel("Filter value 1")).toHaveValue("Done");
    page.once("dialog", (dialog) => void dialog.accept());
    await savedSettings.getByRole("button", { name: "Delete view" }).click();
    await expect(savedSettings).toBeHidden();
    await expect(page.getByRole("tab", { name: /Roadmap E2E/ })).toHaveCount(0);
  });
});
