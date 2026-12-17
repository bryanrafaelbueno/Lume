import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-073/132/135 - Mobile responsiveness, touch, English UI and deep link", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("mobile shell: menu drawer, editor, database with contained scroll and no horizontal overflow", async ({
    page,
  }) => {
    await openDemoApp(page);
    const menuButton = page.getByRole("button", { name: "Open menu" });
    await expect(menuButton).toBeVisible();
    await expect(page.locator(".sidebar")).not.toHaveClass(/open/);
    await menuButton.tap();
    await expect(page.locator(".sidebar")).toHaveClass(/open/);
    await page.locator(".sidebar.open .page-tree-item", { hasText: "Welcome to Lume" }).tap();
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await expect(page.locator(".sidebar")).not.toHaveClass(/open/);
    const editorOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(editorOverflow).toBe(true);
    await expect(page).toHaveScreenshot("mobile-editor-light.png", {
      animations: "disabled",
      maxDiffPixelRatio: 0.02,
      mask: [page.locator(".page-meta-row"), page.locator(".presence-stack")],
    });

    await page.goto("/app");
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await menuButton.tap();
    await page.locator(".sidebar.open .page-tree-item", { hasText: "Projects" }).tap();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.getByLabel("Database name")).toHaveValue("Projects");
    const dbOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(dbOverflow).toBe(true);
    const tableScroll = await page
      .locator(".table-scroll")
      .evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(tableScroll).toBe(true);
  });

  test("English-only UI and direct deep link to record", async ({ page }) => {
    await openDemoApp(page);
    await expect(page.locator("html")).toHaveAttribute("lang", /en-US/);
    await page.getByRole("button", { name: "Open menu" }).tap();
    await expect(page.locator(".sidebar")).toHaveClass(/open/);
    await page.getByRole("button", { name: /Demo User/ }).tap();
    await expect(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".sidebar-link", { hasText: "Calendar" })).toBeVisible();
    await page.goto("/app/db/missing");
    await expect(page.getByRole("alert")).toContainText("Database not found");
  });
});

test.describe("VFY-TC-073 - Breakpoints 480/768/1024/1280/1536 without horizontal overflow", () => {
  test("workspace, editor and database adapt to breakpoints", async ({ page }) => {
    await openDemoApp(page);
    const pageHref = await page
      .locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" })
      .getAttribute("href");
    const dbHref = await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).getAttribute("href");
    expect(pageHref).toContain("/app/");
    expect(dbHref).toContain("/app/db/");
    for (const width of [480, 768, 1024, 1280, 1536]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/app");
      await expect(page).toHaveURL(/\/app\/(page|db)\//);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `workspace ${width}`,
      ).toBe(true);
      await page.goto(pageHref!);
      await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `editor ${width}`,
      ).toBe(true);
      await page.goto(dbHref!);
      await expect(page.getByLabel("Database name")).toHaveValue("Projects");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `db ${width}`,
      ).toBe(true);
    }
  });
});
