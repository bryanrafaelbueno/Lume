import { expect, test } from "@playwright/test";
import { apiPatch, openDemoApp } from "./helpers";

test.describe("VFY-TC-043/044/045/050/075/077 - Editor, navigation, workspace and database UI", () => {
  test("TOC, contextual toolbar, block menu and block duplication", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    const toc = page.locator(".page-toc-rail").getByRole("button").first();
    await expect(toc).toBeVisible();
    await toc.click();
    const firstBlock = page.locator(".block-row").first();
    await firstBlock.hover();
    await firstBlock.locator('[aria-label="Block options"]').click();
    await expect(page.getByRole("button", { name: /Duplicate block/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Delete block/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".block-editable").first().click();
    const toolbar = page.getByRole("toolbar", { name: "Text formatting" });
    await expect(toolbar).toBeVisible();
    await toolbar.locator('button[title="Bold"]').click();
    await expect(page.getByText(/Select text in the block/)).toBeVisible();
    await page.locator(".page-title-input").click();
    await expect(page.getByLabel("Page title")).toBeFocused();
    await expect(page.getByRole("toolbar", { name: "Text formatting" })).toBeHidden();
  });

  test("workspace switcher, history, deep links and AI tab in settings", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar-header .workspace-switcher").click();
    await expect(page.getByRole("menu").getByText("Workspaces")).toBeVisible();
    await expect(page.getByLabel("New workspace name")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: /Lume Design System/ })).toBeVisible();
    await page.goto("/app/settings");
    await page.locator(".settings-nav").getByRole("button", { name: "AI (optional)" }).click();
    await expect(page.getByRole("heading", { name: "AI provider (optional)" })).toBeVisible();
    await expect(page.locator("#ai-provider")).toHaveValue("none");
    await page.locator("#ai-provider").selectOption("ollama");
    await expect(page.getByLabel(/API base URL/)).toBeVisible();
    await page.locator("#ai-base-url").fill("http://127.0.0.1:11434");
    await page.getByRole("button", { name: "Save AI configuration" }).click();
    await expect(page.getByText("AI configuration saved.")).toBeVisible();
    // reset so it does not interfere with other tests
    await page.locator("#ai-provider").selectOption("none");
    await page.getByRole("button", { name: "Save AI configuration" }).click();
    await expect(page.getByText(/not configured/).first()).toBeVisible();
  });

  test("database UI: filter, sort and database creation from the sidebar menu", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
    await expect(page.getByLabel("Database name")).toHaveValue("Projects");
    await page.getByLabel("Filter by property").selectOption("Status");
    const filterInput = page.locator('input[placeholder*="Contains"], input[aria-label*="Filter value"]').first();
    if (await filterInput.count()) {
      await filterInput.fill("Done");
    }
    await page.getByLabel("Sort by").selectOption("Budget");
    await expect(page.locator("table.data-table tbody tr").first()).toBeVisible();
    if (await filterInput.count()) await filterInput.fill("");
    await page
      .locator(".sidebar-section")
      .filter({ hasText: "Private" })
      .getByRole("button", { name: "Create page or database" })
      .click();
    await page.getByRole("menuitem", { name: "New database" }).click();
    const dialog = page.getByRole("dialog", { name: "New database" });
    await dialog.getByLabel("Database name").fill("Inline Database E2E");
    await dialog.getByRole("button", { name: "Create database" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.locator("#main-content").getByLabel("Database name")).toHaveValue("Inline Database E2E");
  });

  test("page visibility: private, workspace and public", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    const trigger = page.getByRole("button", { name: /Page visibility/ });
    await expect(trigger).toContainText("Private");
    await trigger.click();
    await page.getByRole("menuitemradio", { name: /Public/ }).click();
    await expect(trigger).toContainText("Public");
    await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(page.locator(".visibility-link")).toContainText("/p/");
    await page.reload();
    await expect(page.getByRole("button", { name: /Page visibility/ })).toContainText("Public");
    await page.getByRole("button", { name: /Page visibility/ }).click();
    await page.getByRole("menuitemradio", { name: /Workspace/ }).click();
    await expect(page.getByRole("button", { name: /Page visibility/ })).toContainText("Workspace");
    await page.getByRole("button", { name: /Page visibility/ }).click();
    await page.getByRole("menuitemradio", { name: /Private/ }).click();
    await expect(page.getByRole("button", { name: /Page visibility/ })).toContainText("Private");
  });

  test("icon picker: search, color, emojis and persistence", async ({ page }) => {
    const session = await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    const pageId = new URL(page.url()).pathname.split("/").pop()!;
    try {
      await page.getByRole("button", { name: "Change page icon" }).click();
      let dialog = page.getByRole("dialog", { name: "Choose an icon" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: /^Lume/ }).click();
      await dialog.getByLabel("Search icons").fill("rocket");
      await dialog.getByRole("button", { name: "Select rocket" }).click();
      await dialog.getByRole("button", { name: "Indigo" }).click();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator(".page-icon-btn svg")).toHaveCSS("color", "rgb(129, 140, 248)");
      await page.reload();
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
      await expect(page.locator(".page-icon-btn svg")).toHaveCSS("color", "rgb(129, 140, 248)");

      await page.getByRole("button", { name: "Change page icon" }).click();
      dialog = page.getByRole("dialog", { name: "Choose an icon" });
      await dialog.getByRole("button", { name: /Emojis/ }).click();
      await dialog.getByLabel("Search icons").fill("party");
      await dialog.getByRole("button", { name: "Select emoji partying face" }).click();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");
      await page.reload();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");
    } finally {
      await apiPatch(page.request, `/api/pages/${pageId}`, { icon: "\u{1F44B}" }, session.csrfToken);
    }
  });

  test("Inbox: readable, grouped activity without technical identifiers", async ({ page }) => {
    const session = await openDemoApp(page);
    const createdResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/workspaces/") &&
        response.url().endsWith("/pages") &&
        response.request().method() === "POST",
    );
    await page
      .locator(".topbar")
      .getByRole("button", { name: /New page/ })
      .click();
    const createdBody = (await (await createdResponse).json()) as { page: { id: string } };
    const pageId = createdBody.page.id;
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    try {
      const title = page.getByLabel("Page title");
      const titlePatch = page.waitForResponse(
        (response) => response.url().endsWith(`/api/pages/${pageId}`) && response.request().method() === "PATCH",
      );
      await title.fill("Activity Project");
      await title.blur();
      await titlePatch;
      await page.getByRole("button", { name: "Change page icon" }).click();
      const dialog = page.getByRole("dialog", { name: "Choose an icon" });
      await dialog.getByRole("button", { name: /^Lume/ }).click();
      await dialog.getByLabel("Search icons").fill("rocket");
      await dialog.getByRole("button", { name: "Select rocket" }).click();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();

      await page.locator(".sidebar-link", { hasText: "Inbox" }).click();
      await expect(page.getByRole("heading", { name: "Inbox and activity" })).toBeVisible();
      const activitySection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Activity" }) });
      await expect(activitySection.getByText(/created the page/).first()).toBeVisible();
      await expect(activitySection.getByText(/Activity Project/).first()).toBeVisible();
      await expect(activitySection.getByText(/made updates to page/).first()).toBeVisible();
      await expect(activitySection.getByText(/grouped updates/).first()).toBeVisible();
      await expect(activitySection).not.toContainText("page.");
      await expect(activitySection).not.toContainText("workspace.");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
