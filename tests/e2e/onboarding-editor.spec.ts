import { expect, test } from "@playwright/test";
import { uniqueEmail } from "./helpers";

test.describe("VFY-TC-043/044/046/051/071 - Onboarding, workspace, editor, slash, compartilhamento e lixeira", () => {
  test("cadastro gratuito, criação de workspace, página, slash command, persistência, link público e lixeira", async ({
    page,
    context,
  }) => {
    const email = uniqueEmail("e2e-onboarding");
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Entrar" })).toBeVisible();
    await page.getByRole("button", { name: "Criar uma conta gratuita" }).click();
    await expect(page.getByRole("heading", { name: "Criar conta" })).toBeVisible();
    await page.locator("#auth-email").fill(email);
    await page.locator("#auth-name").fill("Pessoa E2E");
    await page.locator("#auth-password").fill("SenhaForte123");
    await page.locator("button[type=submit]").click();

    await expect(page.getByRole("heading", { name: "Crie seu primeiro workspace" })).toBeVisible();
    await page.locator("#first-ws").fill("Workspace E2E");
    await page.getByRole("button", { name: "Criar workspace" }).click();
    await expect(page.getByRole("heading", { name: "Comece com uma página em branco" })).toBeVisible();
    await expect(page.getByText("Workspace E2E").first()).toBeVisible();

    // Criar página pela topbar
    await page
      .locator(".topbar")
      .getByRole("button", { name: /Nova página/ })
      .click();
    await expect(page).toHaveURL(/\/app\/page\//);
    const pageId = page.url().split("/").pop()!;
    const titleInput = page.getByLabel("Título da página");
    await titleInput.fill("Página E2E");
    await titleInput.blur();
    await expect(page.getByText("Salvo", { exact: true })).toBeVisible();

    // Primeiro bloco e Enter cria novo bloco
    const firstBlock = page.locator(".block-editable").first();
    await firstBlock.click();
    await page.keyboard.type("Primeiro parágrafo E2E");
    await page.keyboard.press("Enter");
    await expect(page.locator(".block-editable")).toHaveCount(2);

    // Slash command: / + filtro + Enter transforma em heading 1
    await expect(page.locator(".block-editable").nth(1)).toBeFocused();
    await page.keyboard.type("/");
    const slashFilter = page.getByLabel("Filtrar comandos");
    await expect(slashFilter).toBeVisible();
    await slashFilter.fill("Título 1");
    await slashFilter.press("Enter");
    const heading = page.locator(".block-heading-1");
    await expect(heading).toBeVisible();
    await heading.click();
    await page.keyboard.type("Cabeçalho E2E");
    await page.locator(".page-title-input").click();
    await expect(page.getByText("Salvo", { exact: true })).toBeVisible();
    await page.waitForTimeout(700);

    // Persistência após reload e navegação pela sidebar
    await page.reload();
    await expect(page.getByLabel("Título da página")).toHaveValue("Página E2E");
    await expect(page.locator(".block-heading-1")).toContainText("Cabeçalho E2E");
    await expect(page.locator(".block-editable").first()).toContainText("Primeiro parágrafo E2E");
    await expect(page.locator(".sidebar .page-tree-item", { hasText: "Página E2E" })).toBeVisible();

    // Favoritar
    await page.getByRole("button", { name: /Favoritar/ }).click();
    await expect(page.getByRole("button", { name: /Favorito/ })).toBeVisible();

    // Compartilhar via link público e abrir em outra aba
    await page.getByRole("button", { name: /Compartilhar/ }).click();
    const dialog = page.getByRole("dialog", { name: "Compartilhar página" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Acesso geral").selectOption("public");
    const publicCode = dialog.locator("code").first();
    await expect(publicCode).toContainText("/p/");
    const publicUrl = (await publicCode.textContent())!.trim();
    const publicPage = await context.newPage();
    await publicPage.goto(publicUrl);
    await expect(publicPage.getByRole("heading", { level: 1 })).toContainText("Página E2E");
    await expect(publicPage.getByText("Primeiro parágrafo E2E")).toBeVisible();
    await expect(publicPage.getByText("Feito com Lume Workspace")).toBeVisible();
    await publicPage.close();
    await dialog.getByRole("button", { name: "Fechar" }).click();

    // Excluir para lixeira e restaurar
    page.once("dialog", (dialogHandler) => void dialogHandler.accept());
    await page.getByRole("button", { name: "Mais ações" }).click();
    await page.getByRole("menuitem", { name: /Excluir/ }).click();
    await expect(page).toHaveURL(/\/app\/trash$/);
    await expect(page.getByRole("heading", { name: "Lixeira" })).toBeVisible();
    await expect(page.getByText("Página E2E").first()).toBeVisible();
    await page.getByRole("button", { name: "Restaurar" }).click();
    await expect(page.getByText("Página restaurada.")).toBeVisible();
    await expect(page.locator(".sidebar .page-tree-item", { hasText: "Página E2E" })).toBeVisible();

    // /app reabre direto na última página visitada (inclusive após reiniciar)
    await page.locator(".sidebar .brand").click();
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    await expect(page.getByLabel("Título da página")).toHaveValue("Página E2E");
    await page.goto("/app");
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    await expect(page.getByLabel("Título da página")).toHaveValue("Página E2E");
  });
});
