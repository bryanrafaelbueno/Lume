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
    await page.getByRole("button", { name: /View/ }).click();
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
});
