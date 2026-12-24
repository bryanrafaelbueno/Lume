import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("Notion parity - settings icons, grouped navigation and search", () => {
  test("settings tabs, section headings and menu shortcuts use icons and search jumps to a section", async ({
    page,
  }) => {
    await openDemoApp(page);
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    const nav = page.locator(".settings-nav");
    for (const group of ["Account", "Workspace", "Features", "About"]) {
      await expect(nav.getByRole("group", { name: group })).toBeVisible();
    }
    const labels = [
      "Profile and account",
      "Notifications",
      "Workspace",
      "Emoji",
      "Members and invitations",
      "Access requests",
      "Teamspaces",
      "Groups",
      "Import and export",
      "AI",
      "Connections",
      "Public pages",
      "About",
    ];
    for (const label of labels) {
      const button = nav.getByRole("button", { name: label, exact: true });
      await expect(button).toBeVisible();
      await expect(button.locator("svg.lume-icon")).toHaveCount(1);
    }
    const profileHeading = page.getByRole("heading", { name: "Profile", exact: true });
    await expect(profileHeading).toBeVisible();
    await expect(profileHeading.locator("svg.lume-icon")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Change profile icon" }).locator("svg.lume-icon")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Set up MFA" }).locator("svg.lume-icon")).toHaveCount(1);

    const search = nav.getByLabel("Search settings");
    await search.fill("emoji");
    await expect(nav.getByRole("button", { name: "Emoji", exact: true })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Notifications", exact: true })).toHaveCount(0);
    await search.press("Enter");
    await expect(page).toHaveURL(/\/app\/settings\?tab=emojis$/);
    await expect(page.getByRole("heading", { name: "Emoji", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Emoji", exact: true }).locator("svg.lume-icon")).toHaveCount(1);
    await expect(search).toHaveValue("");
    await expect(nav.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();

    await search.fill("no-such-setting");
    await expect(nav.getByText('No settings match "no-such-setting".')).toBeVisible();
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await expect(nav.getByRole("button", { name: "Workspace", exact: true })).toBeVisible();

    await page.locator(".sidebar-header .workspace-switcher").click();
    const workspaceMenu = page.getByRole("menu").first();
    await expect(
      workspaceMenu.getByRole("menuitem", { name: "Workspace settings" }).locator("svg.lume-icon"),
    ).toHaveCount(1);
    await workspaceMenu.getByRole("menuitem", { name: "Invite members" }).click();
    await expect(page).toHaveURL(/\/app\/settings\?tab=members$/);
    await expect(page.getByRole("heading", { name: "Invite person", exact: true })).toBeVisible();

    await page
      .locator(".sidebar-footer")
      .getByRole("button", { name: /Lume User/ })
      .click();
    const userMenu = page.locator(".sidebar-footer .menu");
    for (const label of ["Preferences", "Notifications", "Settings"]) {
      await expect(userMenu.getByRole("menuitem", { name: label, exact: true }).locator("svg.lume-icon")).toHaveCount(
        1,
      );
    }
    await userMenu.getByRole("menuitem", { name: "Preferences", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/settings\?tab=profile$/);

    await page.goto("/app/search");
    await expect(page.getByRole("heading", { name: "Search and Command Search" })).toBeVisible();
    const command = page.getByRole("button", { name: /Open Preferences/ });
    await expect(command.locator("svg.lume-icon")).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: /Open Settings profile members/ }).locator("svg.lume-icon"),
    ).toHaveCount(1);
    await command.click();
    await expect(page).toHaveURL(/\/app\/settings\?tab=profile$/);
  });

  test("mobile settings groups, search and headings stay inside the viewport", async ({ page }) => {
    await openDemoApp(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    const nav = page.locator(".settings-nav");
    await expect(nav.getByRole("button", { name: "Emoji", exact: true })).toBeVisible();
    const search = nav.getByLabel("Search settings");
    await search.fill("public");
    await nav.getByRole("button", { name: "Public pages", exact: true }).waitFor({ state: "visible" });
    await expect(nav.getByRole("button", { name: "About", exact: true })).toHaveCount(0);
    await search.press("Enter");
    await expect(page).toHaveURL(/\/app\/settings\?tab=public-pages$/);
    await expect(page.getByRole("heading", { name: "Public pages", exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(overflow).toBe(true);
  });

  test("workspace feature and library tabs expose matching icons", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/ai");
    await expect(page.getByRole("heading", { name: "Lume AI", exact: true })).toBeVisible();
    const aiTabs = page.getByRole("tablist", { name: "AI features" }).getByRole("tab");
    await expect(aiTabs).toHaveCount(8);
    for (let index = 0; index < 8; index += 1) {
      await expect(aiTabs.nth(index).locator("svg.lume-icon")).toHaveCount(1);
    }
    await page.goto("/app/library");
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    const libraryTabs = page.getByRole("tablist", { name: "Library sections" }).getByRole("tab");
    await expect(libraryTabs).toHaveCount(10);
    for (let index = 0; index < 10; index += 1) {
      await expect(libraryTabs.nth(index).locator("svg.lume-icon")).toHaveCount(1);
    }
    await page.goto("/app/tasks");
    await expect(page.getByRole("heading", { name: "My tasks", exact: true })).toBeVisible();
    const taskTabs = page.getByRole("tablist", { name: "Task filters" }).getByRole("tab");
    await expect(taskTabs).toHaveCount(3);
    for (let index = 0; index < 3; index += 1) {
      await expect(taskTabs.nth(index).locator("svg.lume-icon")).toHaveCount(1);
    }
  });
});
