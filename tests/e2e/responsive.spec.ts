import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-073/132/135 - Responsividade mobile, toque, i18n e deep link", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("shell mobile: menu drawer, editor, database com scroll contido e sem overflow horizontal", async ({ page }) => {
    await openDemoApp(page);
    const menuButton = page.getByRole("button", { name: "Abrir menu" });
    await expect(menuButton).toBeVisible();
    await expect(page.locator(".sidebar")).not.toHaveClass(/open/);
    await menuButton.tap();
    await expect(page.locator(".sidebar")).toHaveClass(/open/);
    await page.locator(".sidebar.open .page-tree-item", { hasText: "Bem-vindo ao Lume" }).tap();
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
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
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
    await menuButton.tap();
    await page.locator(".sidebar.open .page-tree-item", { hasText: "Projetos" }).tap();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.getByLabel("Nome do database")).toHaveValue("Projetos");
    const dbOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    expect(dbOverflow).toBe(true);
    const tableScroll = await page
      .locator(".table-scroll")
      .evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(tableScroll).toBe(true);
  });

  test("troca de idioma e deep link direto para registro", async ({ page }) => {
    await openDemoApp(page);
    await page.getByRole("button", { name: "Abrir menu" }).tap();
    await expect(page.locator(".sidebar")).toHaveClass(/open/);
    await page.getByRole("button", { name: /Pessoa Demo/ }).tap();
    await page.getByRole("button", { name: "en-US" }).tap();
    await expect(page.locator(".sidebar-link", { hasText: "Calendar" })).toBeVisible();
    await page.getByRole("button", { name: /Pessoa Demo/ }).tap();
    await page.getByRole("button", { name: "es-ES" }).tap();
    await expect(page.locator(".sidebar-link", { hasText: "Calendario" })).toBeVisible();
    await page.getByRole("button", { name: /Pessoa Demo/ }).tap();
    await page.getByRole("button", { name: "pt-BR" }).tap();
    await expect(page.locator(".sidebar-link", { hasText: "Calendário" })).toBeVisible();
    await page.goto("/app/db/inexistente");
    await expect(page.getByRole("alert")).toContainText("Database não encontrado");
  });
});

test.describe("VFY-TC-073 - Breakpoints 480/768/1024/1280/1536 sem overflow horizontal", () => {
  test("workspace, editor e database se adaptam aos breakpoints", async ({ page }) => {
    await openDemoApp(page);
    const pageHref = await page
      .locator(".sidebar .page-tree-item", { hasText: "Bem-vindo ao Lume" })
      .getAttribute("href");
    const dbHref = await page.locator(".sidebar .page-tree-item", { hasText: "Projetos" }).getAttribute("href");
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
      await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `editor ${width}`,
      ).toBe(true);
      await page.goto(dbHref!);
      await expect(page.getByLabel("Nome do database")).toHaveValue("Projetos");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `db ${width}`,
      ).toBe(true);
    }
  });
});
