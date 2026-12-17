import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function scan(page: import("@playwright/test").Page, name: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const critical = results.violations.filter((violation) => violation.impact === "critical");
  const serious = results.violations.filter((violation) => violation.impact === "serious");
  test.info().annotations.push({
    type: "axe",
    description: JSON.stringify({
      page: name,
      violations: results.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        count: violation.nodes.length,
        help: violation.help,
      })),
    }),
  });
  expect(critical, `Critical axe violations on ${name}: ${JSON.stringify(critical.map((v) => v.id))}`).toEqual([]);
  expect(serious, `Serious axe violations on ${name}: ${JSON.stringify(serious.map((v) => v.id))}`).toEqual([]);
}

test.describe("VFY-TC-074/067/068/069/136 - WCAG 2.2 AA accessibility (axe) and keyboard", () => {
  test("login page is accessible via axe and keyboard", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await scan(page, "login");
    await page.keyboard.press("Tab");
    await expect(page.locator("#auth-email")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("#auth-password")).toBeFocused();
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
    await page.reload();
    const themeAfter = await page.evaluate(() => document.documentElement.dataset.theme);
    expect(themeAfter).toBe(themeBefore);
  });

  test("shell, editor, database, styleguide, AI, admin and settings pass axe", async ({ page }) => {
    await openDemoApp(page);
    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await expect(page).toHaveURL(/\/app\/(page|db)\//);
    await scan(page, "workspace");
    await expect(page.locator("html")).toHaveAttribute("lang", /en-US/);
    await expect(page.getByRole("main")).toBeVisible();

    await page.locator(".sidebar .page-tree-item", { hasText: "Welcome to Lume" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Lume");
    await scan(page, "editor");

    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: /Lume Design System/ })).toBeVisible();
    await scan(page, "styleguide");

    await page.locator(".sidebar .page-tree-item", { hasText: "Projects" }).click();
    await expect(page).toHaveURL(/\/app\/db\//);
    await scan(page, "database-table");

    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await scan(page, "settings-profile");

    await page.goto("/app/ai");
    await expect(page.getByRole("heading", { name: "Lume AI" })).toBeVisible();
    await scan(page, "ai-chat");

    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { name: "Administration & Security" })).toBeVisible();
    await scan(page, "admin-audit");
  });

  test("touch targets, visible focus and reduced motion", async ({ page }) => {
    await openDemoApp(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/app/styleguide");
    const loadingSpinner = page.locator(".loading-block .spinner").first();
    await expect(loadingSpinner).toBeVisible();
    const animationDuration = await loadingSpinner.evaluate((element) => getComputedStyle(element).animationDuration);
    const durationMs = animationDuration.endsWith("ms")
      ? parseFloat(animationDuration)
      : parseFloat(animationDuration) * 1000;
    expect(durationMs).toBeLessThanOrEqual(0.02);
    const buttons = await page.getByRole("button").all();
    let tooSmall = 0;
    for (const button of buttons.slice(0, 25)) {
      const box = await button.boundingBox();
      if (box && (box.width < 24 || box.height < 24)) tooSmall += 1;
    }
    expect(tooSmall).toBe(0);
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
    expect(outline).not.toBe("none");
  });
});
