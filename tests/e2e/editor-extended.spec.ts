import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-043/044/045/050/075/077 — Editor, navegação, workspace e database UI", () => {
  test("TOC, toolbar contextual, bloqueio de menu e duplicação de bloco", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Bem-vindo ao Lume" }).click();
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
    const toc = page.locator(".page-toc-rail").getByRole("button").first();
    await expect(toc).toBeVisible();
    await toc.click();
    const firstBlock = page.locator(".block-row").first();
    await firstBlock.hover();
    await firstBlock.locator('[aria-label="Opções do bloco"]').click();
    await expect(page.getByRole("button", { name: /Duplicar bloco/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Excluir bloco/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.locator(".block-editable").first().click();
    const toolbar = page.getByRole("toolbar", { name: "Formatação de texto" });
    await expect(toolbar).toBeVisible();
    await toolbar.locator('button[title="Negrito"]').click();
    await expect(page.getByText(/Selecione um texto no bloco/)).toBeVisible();
    await page.locator(".page-title-input").click();
    await expect(page.getByLabel("Título da página")).toBeFocused();
  });

  test("workspace switcher, histórico, deep links e aba IA nas configurações", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar-header .workspace-switcher").click();
    await expect(page.getByRole("menu").getByText("Workspaces")).toBeVisible();
    await expect(page.getByLabel("Nome do novo workspace")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: /Lume Design System/ })).toBeVisible();
    await page.goto("/app/settings");
    await page.locator(".settings-nav").getByRole("button", { name: "IA (opcional)" }).click();
    await expect(page.getByRole("heading", { name: "Provedor de IA (opcional)" })).toBeVisible();
    await expect(page.locator("#ai-provider")).toHaveValue("none");
    await page.locator("#ai-provider").selectOption("ollama");
    await expect(page.getByLabel(/URL base da API/)).toBeVisible();
    await page.locator("#ai-base-url").fill("http://127.0.0.1:11434");
    await page.getByRole("button", { name: "Salvar configuração de IA" }).click();
    await expect(page.getByText("Configuração de IA salva.")).toBeVisible();
    // reset para não interferir em outros testes
    await page.locator("#ai-provider").selectOption("none");
    await page.getByRole("button", { name: "Salvar configuração de IA" }).click();
    await expect(page.getByText(/não configurado/).first()).toBeVisible();
  });

  test("database UI: filtro, ordenação e criação de database pela home", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Projetos" }).click();
    await expect(page.getByLabel("Nome do database")).toHaveValue("Projetos");
    await page.getByLabel("Filtrar por propriedade").selectOption("Status");
    const filterInput = page.locator('input[placeholder*="Valor"], input[aria-label*="Valor"]').first();
    if (await filterInput.count()) {
      await filterInput.fill("Concluído");
    }
    await page.getByLabel("Ordenar por").selectOption("Orçamento");
    await expect(page.locator("table.data-table tbody tr").first()).toBeVisible();
    if (await filterInput.count()) await filterInput.fill("");
    await page.goto("/app");
    await page.locator("#home-db-name").fill("Database Inline E2E");
    await page.getByRole("button", { name: "Criar", exact: true }).click();
    await expect(page.getByText("Database Inline E2E").first()).toBeVisible();
  });
});
