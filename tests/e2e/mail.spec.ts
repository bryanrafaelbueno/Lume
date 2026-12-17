import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("FUN-095 — Lume Mail standalone (backend + UI + axe)", () => {
  test("conecta Gmail sandbox, sincroniza, busca, lê, estrela, arquiva, envia, salva rascunho e exclui/restaura", async ({
    page,
  }) => {
    await openDemoApp(page);
    await page.goto("/app/mail");
    await expect(page.getByRole("heading", { name: "Lume Mail" })).toBeVisible();
    await page.getByRole("button", { name: "Conectar Gmail" }).click();
    await expect(page.getByText(/Gmail conectado em modo sandbox/)).toBeVisible();
    await expect(page.getByText("Bem-vindo ao Lume Mail").first()).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);

    // Buscar
    await page.getByLabel("Buscar e-mails").fill("roadmap");
    await page.locator(".mail-page").getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByText("Revisão do roadmap do trimestre").first()).toBeVisible();
    await page.getByLabel("Buscar e-mails").fill("");
    await page.locator(".mail-page").getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page.getByText("Bem-vindo ao Lume Mail").first()).toBeVisible();

    // Abrir, estrelar e arquivar
    await page.getByText("Bem-vindo ao Lume Mail").first().click();
    const dialog = page.getByRole("dialog", { name: "Bem-vindo ao Lume Mail" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Estrelar/ }).click();
    await expect(dialog.getByRole("button", { name: /Remover estrela/ })).toBeVisible();
    await dialog.getByRole("button", { name: /Arquivar/ }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: /Arquivo/ }).click();
    await expect(page.getByText("Bem-vindo ao Lume Mail").first()).toBeVisible();

    // Excluir e restaurar
    await page.getByText("Bem-vindo ao Lume Mail").first().click();
    const dialog2 = page.getByRole("dialog", { name: "Bem-vindo ao Lume Mail" });
    await dialog2.getByRole("button", { name: /^Excluir$/ }).click();
    await expect(dialog2).toBeHidden();
    await page.getByRole("button", { name: /Lixeira/ }).click();
    await expect(page.getByText("Bem-vindo ao Lume Mail").first()).toBeVisible();
    await page.getByText("Bem-vindo ao Lume Mail").first().click();
    await page
      .getByRole("dialog", { name: "Bem-vindo ao Lume Mail" })
      .getByRole("button", { name: "Restaurar" })
      .click();
    await expect(page.getByRole("dialog", { name: "Bem-vindo ao Lume Mail" })).toBeHidden();

    // Compor e enviar
    await page.getByRole("button", { name: "Novo e-mail" }).click();
    const compose = page.getByRole("dialog", { name: "Novo e-mail" });
    await compose.getByLabel("Para").fill("cliente@example.com");
    await compose.getByLabel("Assunto").fill("Proposta Lume");
    await compose.getByLabel("Mensagem").fill("Segue a proposta do workspace Lume.");
    await compose.getByRole("button", { name: /Enviar/ }).click();
    await expect(compose).toBeHidden();
    await expect(page.getByText("Proposta Lume").first()).toBeVisible();

    // Rascunho via Nova mensagem -> Salvar rascunho
    await page.getByRole("button", { name: "Novo e-mail" }).click();
    const compose2 = page.getByRole("dialog", { name: "Novo e-mail" });
    await compose2.getByLabel("Para").fill("rascunho@example.com");
    await compose2.getByLabel("Assunto").fill("Rascunho E2E");
    await compose2.getByLabel("Mensagem").fill("Conteúdo do rascunho E2E");
    await compose2.getByRole("button", { name: "Salvar rascunho" }).click();
    await expect(compose2).toBeHidden();
    await expect(page.getByText("Rascunho E2E").first()).toBeVisible();
  });
});
