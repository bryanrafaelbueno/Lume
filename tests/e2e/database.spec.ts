import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-047/048/049/050/070 — Database, views e form view", () => {
  test("abre database pela sidebar, cria/edita registro, alterna views, board e formulário público", async ({
    page,
    context,
  }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Projetos" }).click();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.getByLabel("Nome do database")).toHaveValue("Projetos");
    await expect(page.getByRole("tab", { name: "Tabela", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Board", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Calendário", exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Gráfico", exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Lançamento do site", exact: true })).toBeVisible();

    // Criar registro
    await page.getByRole("button", { name: /Novo registro/ }).click();
    const newDialog = page.getByRole("dialog", { name: "Novo registro" });
    await newDialog.locator("#new-record-title").fill("Projeto E2E");
    await newDialog.getByRole("button", { name: "Criar registro" }).click();
    const peek = page.getByRole("complementary", { name: "Detalhes do registro" });
    await expect(peek).toBeVisible();
    await expect(peek.getByRole("strong").first()).toContainText("Projeto E2E");
    await peek.getByRole("button", { name: "Fechar painel" }).click();
    await expect(page.getByRole("cell", { name: "Projeto E2E", exact: true })).toBeVisible();

    // Editar célula inline e persistir
    const budgetInput = page.getByLabel("Orçamento de Projeto E2E");
    await budgetInput.fill("1500");
    await budgetInput.blur();
    await page.waitForTimeout(500);
    await page.reload();
    await expect(page.getByLabel("Orçamento de Projeto E2E")).toHaveValue("1500");

    // Board view e criação em grupo
    await page.getByRole("tab", { name: "Board", exact: true }).click();
    const doneColumn = page.getByRole("region", { name: "Coluna Concluído" });
    await expect(doneColumn).toBeVisible();
    await doneColumn.getByRole("button", { name: /Adicionar/ }).click();
    const boardPeek = page.getByRole("complementary", { name: "Detalhes do registro" });
    await expect(boardPeek).toBeVisible();
    await boardPeek.getByLabel("Name (title)").fill("Board E2E");
    await boardPeek.getByRole("button", { name: "Salvar alterações" }).click();
    await expect(page.getByText("Registro salvo.")).toBeVisible();
    await boardPeek.getByRole("button", { name: "Fechar painel" }).click();
    await expect(doneColumn.getByText("Board E2E")).toBeVisible();

    // Calendário e gráfico
    await page.getByRole("tab", { name: "Calendário", exact: true }).click();
    await expect(page.getByRole("grid", { name: "Calendário do database" })).toBeVisible();
    await page.getByRole("tab", { name: "Gráfico", exact: true }).click();
    await expect(page.getByRole("img", { name: /Gráfico de barras por Status/ })).toBeVisible();

    // Form view
    await page.getByRole("button", { name: /View/ }).click();
    const viewDialog = page.getByRole("dialog", { name: "Nova view" });
    await viewDialog.locator("#view-name").fill("Formulário E2E");
    await viewDialog.locator("#view-type").selectOption("form");
    await viewDialog.getByRole("button", { name: "Criar view" }).click();
    await expect(page.getByRole("tab", { name: /Formulário E2E/ })).toBeVisible();
    const formLink = await page.locator(".code-block", { hasText: "/f/" }).textContent();
    const formPage = await context.newPage();
    await formPage.goto(formLink!.trim());
    await expect(formPage.getByRole("heading", { name: "Formulário E2E" })).toBeVisible();
    await formPage.getByLabel("Name *").fill("Resposta E2E");
    await formPage.getByLabel("Orçamento").fill("999");
    await formPage.getByRole("button", { name: "Enviar" }).click();
    await expect(formPage.getByText("Resposta registrada.")).toBeVisible();
    await formPage.close();
  });
});
