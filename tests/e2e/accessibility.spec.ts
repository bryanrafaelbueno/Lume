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
  expect(critical, `Violações críticas axe em ${name}: ${JSON.stringify(critical.map((v) => v.id))}`).toEqual([]);
  expect(serious, `Violações sérias axe em ${name}: ${JSON.stringify(serious.map((v) => v.id))}`).toEqual([]);
}

test.describe("VFY-TC-074/067/068/069/136 — Acessibilidade WCAG 2.2 AA (axe) e teclado", () => {
  test("página de login é acessível por axe e teclado", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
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

  test("shell, editor, database, styleguide, IA, admin e configurações passam em axe", async ({ page }) => {
    await openDemoApp(page);
    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await scan(page, "home");
    await expect(page.locator("html")).toHaveAttribute("lang", /pt-BR/);
    await expect(page.getByRole("main")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

    await page.locator(".sidebar .page-tree-item", { hasText: "Bem-vindo ao Lume" }).click();
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
    await scan(page, "editor");

    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: /Lume Design System/ })).toBeVisible();
    await scan(page, "styleguide");

    await page.goto("/app");
    await page
      .getByRole("link", { name: /Projetos/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/app\/db\//);
    await scan(page, "database-table");

    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
    await scan(page, "settings-profile");

    await page.goto("/app/ai");
    await expect(page.getByRole("heading", { name: "Lume IA" })).toBeVisible();
    await scan(page, "ai-chat");

    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { name: "Administração & Segurança" })).toBeVisible();
    await scan(page, "admin-audit");
  });

  test("alvos de toque, foco visível e redução de movimento", async ({ page }) => {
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
