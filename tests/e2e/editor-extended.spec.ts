import { expect, test } from "@playwright/test";
import { apiPatch, openDemoApp } from "./helpers";

test.describe("VFY-TC-043/044/045/050/075/077 - Editor, navegação, workspace e database UI", () => {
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

  test("database UI: filtro, ordenação e criação de database pelo menu lateral", async ({ page }) => {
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
    await page
      .locator(".sidebar-section")
      .filter({ hasText: "Particular" })
      .getByRole("button", { name: "Criar página ou database" })
      .click();
    await page.getByRole("menuitem", { name: "Novo database" }).click();
    const dialog = page.getByRole("dialog", { name: "Novo database" });
    await dialog.getByLabel("Nome do database").fill("Database Inline E2E");
    await dialog.getByRole("button", { name: "Criar database" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.locator("#main-content").getByLabel("Nome do database")).toHaveValue("Database Inline E2E");
  });

  test("visibilidade da página: particular, workspace e público", async ({ page }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Bem-vindo ao Lume" }).click();
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
    const trigger = page.getByRole("button", { name: "Visibilidade da página" });
    await expect(trigger).toContainText("Particular");
    await trigger.click();
    await page.getByRole("menuitemradio", { name: /Público/ }).click();
    await expect(trigger).toContainText("Público");
    await page.reload();
    await expect(page.getByRole("button", { name: "Visibilidade da página" })).toContainText("Público");
    await page.getByRole("button", { name: "Visibilidade da página" }).click();
    await page.getByRole("menuitemradio", { name: /Workspace/ }).click();
    await expect(page.getByRole("button", { name: "Visibilidade da página" })).toContainText("Workspace");
    await page.getByRole("button", { name: "Visibilidade da página" }).click();
    await page.getByRole("menuitemradio", { name: /Particular/ }).click();
    await expect(page.getByRole("button", { name: "Visibilidade da página" })).toContainText("Particular");
  });

  test("seletor de ícones: busca, cor, emojis e persistência", async ({ page }) => {
    const session = await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Bem-vindo ao Lume" }).click();
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
    const pageId = new URL(page.url()).pathname.split("/").pop()!;
    try {
      await page.getByRole("button", { name: "Alterar ícone da página" }).click();
      let dialog = page.getByRole("dialog", { name: "Escolher um ícone" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Buscar ícones").fill("foguete");
      await dialog.getByRole("button", { name: "Selecionar foguete" }).click();
      await dialog.getByRole("button", { name: "Azul" }).click();
      await dialog.getByRole("button", { name: "Usar ícone" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator(".page-icon-btn svg")).toHaveCSS("color", "rgb(122, 162, 255)");
      await page.reload();
      await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
      await expect(page.locator(".page-icon-btn svg")).toHaveCSS("color", "rgb(122, 162, 255)");

      await page.getByRole("button", { name: "Alterar ícone da página" }).click();
      dialog = page.getByRole("dialog", { name: "Escolher um ícone" });
      await dialog.getByRole("button", { name: /Emojis/ }).click();
      await dialog.getByLabel("Buscar ícones").fill("festa");
      await dialog.getByRole("button", { name: "Selecionar emoji festa" }).click();
      await dialog.getByRole("button", { name: "Usar ícone" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");
      await page.reload();
      await expect(page.locator(".page-icon-btn .page-emoji")).toHaveText("\u{1F973}");
    } finally {
      await apiPatch(page.request, `/api/pages/${pageId}`, { icon: "\u{1F44B}" }, session.csrfToken);
    }
  });

  test("Inbox: atividade legível, agrupada e sem identificadores técnicos", async ({ page }) => {
    const session = await openDemoApp(page);
    const createdResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/workspaces/") &&
        response.url().endsWith("/pages") &&
        response.request().method() === "POST",
    );
    await page
      .locator(".topbar")
      .getByRole("button", { name: /Nova página/ })
      .click();
    const createdBody = (await (await createdResponse).json()) as { page: { id: string } };
    const pageId = createdBody.page.id;
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    try {
      const title = page.getByLabel("Título da página");
      const titlePatch = page.waitForResponse(
        (response) => response.url().endsWith(`/api/pages/${pageId}`) && response.request().method() === "PATCH",
      );
      await title.fill("Projeto Atividade");
      await title.blur();
      await titlePatch;
      await page.getByRole("button", { name: "Alterar ícone da página" }).click();
      const dialog = page.getByRole("dialog", { name: "Escolher um ícone" });
      await dialog.getByLabel("Buscar ícones").fill("foguete");
      await dialog.getByRole("button", { name: "Selecionar foguete" }).click();
      await dialog.getByRole("button", { name: "Usar ícone" }).click();
      await expect(dialog).toBeHidden();

      await page.locator(".sidebar-link", { hasText: "Inbox" }).click();
      await expect(page.getByRole("heading", { name: "Inbox e atividade" })).toBeVisible();
      const activitySection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Atividade" }) });
      await expect(activitySection.getByText(/criou a página/).first()).toBeVisible();
      await expect(activitySection.getByText(/Projeto Atividade/).first()).toBeVisible();
      await expect(activitySection.getByText(/fez atualizações na página/).first()).toBeVisible();
      await expect(activitySection.getByText(/atualizações agrupadas/).first()).toBeVisible();
      await expect(activitySection).not.toContainText("page.");
      await expect(activitySection).not.toContainText("workspace.");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
