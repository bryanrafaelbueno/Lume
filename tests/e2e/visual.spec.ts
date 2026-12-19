import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

const MASK = [".topbar-left .small", ".page-meta-row", ".presence-stack", ".toast-container"];

test.describe("VFY-TC-067/071/078 - Lume visual baseline (light, dark, high contrast)", () => {
  test("login light and dark", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("lume_theme", "light"));
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page).toHaveScreenshot("login-light.png", { animations: "disabled", maxDiffPixelRatio: 0.01 });
    await page.evaluate(() => window.localStorage.setItem("lume_theme", "dark"));
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page).toHaveScreenshot("login-dark.png", { animations: "disabled", maxDiffPixelRatio: 0.01 });
  });

  test("styleguide light, dark and high contrast", async ({ page }) => {
    await openDemoApp(page);
    for (const [theme, name] of [
      ["light", "styleguide-light"],
      ["dark", "styleguide-dark"],
      ["high", "styleguide-high-contrast"],
    ] as const) {
      await page.evaluate((value) => window.localStorage.setItem("lume_theme", value), theme);
      await page.goto("/app/styleguide");
      await expect(page.getByRole("heading", { name: /Lume Design System/ })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme === "light" ? "light" : "dark");
      if (theme === "high") await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
      await expect(page).toHaveScreenshot(`${name}.png`, {
        animations: "disabled",
        maxDiffPixelRatio: 0.01,
        mask: MASK.map((selector) => page.locator(selector)),
      });
    }
    await page.evaluate(() => window.localStorage.setItem("lume_theme", "light"));
  });

  test("editor and database in light/dark", async ({ page }) => {
    await openDemoApp(page);
    await page.evaluate(() => window.localStorage.setItem("lume_theme", "light"));
    await page.goto("/app");
    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await expect(page).toHaveScreenshot("editor-welcome-light.png", {
      animations: "disabled",
      maxDiffPixelRatio: 0.01,
      mask: MASK.map((selector) => page.locator(selector)),
    });
    await page.evaluate(() => window.localStorage.setItem("lume_theme", "dark"));
    await page.reload();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await expect(page).toHaveScreenshot("editor-welcome-dark.png", {
      animations: "disabled",
      maxDiffPixelRatio: 0.01,
      mask: MASK.map((selector) => page.locator(selector)),
    });

    await page.evaluate(() => window.localStorage.setItem("lume_theme", "light"));
    await page.goto("/app");
    await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
    await expect(page.getByLabel("Database name")).toHaveValue("Projects");
    const masks = [
      ...MASK.map((selector) => page.locator(selector)),
      page.locator(".db-header .row"),
      page.locator(".sidebar"),
    ];
    await expect(page).toHaveScreenshot("database-table-light.png", {
      animations: "disabled",
      maxDiffPixelRatio: 0.01,
      mask: masks,
    });
  });
});
