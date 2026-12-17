import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-062/063/064/065/066 - Settings, Admin e Developer Platform no browser", () => {
  test("settings: abas, teamspace, grupo, integração sandbox e import/export", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
    for (const label of [
      "Perfil e conta",
      "Workspace",
      "Membros e convites",
      "Teamspaces",
      "Grupos",
      "Integrações",
      "Importar e exportar",
      "IA (opcional)",
      "Sobre (open source)",
    ]) {
      await page.locator(".settings-nav").getByRole("button", { name: label }).click();
      await expect(page.locator(".settings-content")).not.toBeEmpty();
    }

    // Teamspace
    await page.locator(".settings-nav").getByRole("button", { name: "Teamspaces" }).click();
    await page.getByLabel("Nome do teamspace").fill("Time E2E");
    await page.getByRole("button", { name: "Criar", exact: true }).click();
    await expect(page.getByText("Time E2E").first()).toBeVisible();

    // Grupo
    await page.locator(".settings-nav").getByRole("button", { name: "Grupos" }).click();
    await page.locator("#grp-name").fill("Grupo E2E");
    await page.getByRole("button", { name: "Criar grupo" }).click();
    await expect(page.getByText("Grupo E2E").first()).toBeVisible();

    // Integração em modo sandbox
    await page.locator(".settings-nav").getByRole("button", { name: "Integrações" }).click();
    await expect(page.getByRole("heading", { name: "Catálogo de integrações" })).toBeVisible();
    await page.getByRole("button", { name: "Conectar" }).first().click();
    await expect(page.getByText(/conectado\./).first()).toBeVisible();
    await expect(page.getByText(/modo sandbox/).first()).toBeVisible();

    // Import/export e sobre
    await page.locator(".settings-nav").getByRole("button", { name: "Importar e exportar" }).click();
    await expect(page.getByRole("heading", { name: "Importar conteúdo" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Exportar workspace" })).toBeVisible();
    await page.locator(".settings-nav").getByRole("button", { name: "Sobre (open source)" }).click();
    await expect(page.getByRole("heading", { name: /Lume Open Source/ })).toBeVisible();
  });

  test("admin: todas as seções enterprise e IdP de teste", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { name: "Administração & Segurança" })).toBeVisible();
    const tabs = page.getByRole("tablist", { name: "Seções administrativas" }).getByRole("tab");
    const count = await tabs.count();
    for (let index = 0; index < count; index += 1) {
      await tabs.nth(index).click();
      await expect(page.locator("#main-content")).not.toBeEmpty();
    }
    await page.getByRole("tab", { name: "SSO / SAML" }).click();
    await page.getByRole("button", { name: "Configurar IdP de teste" }).click();
    await expect(page.getByRole("heading", { name: "Testar asserção SAML assinada" })).toBeVisible();
    await page.getByLabel("E-mail da asserção de teste").fill(process.env.LUME_E2E_DEMO_EMAIL ?? "e2e@lume.local");
    await page.getByRole("button", { name: "Gerar SAMLResponse" }).click();
    await expect(page.getByLabel("SAMLResponse de teste")).toBeVisible();
    await page.getByRole("tab", { name: "Postura de compliance" }).click();
    await expect(page.getByText(/Certificações/).first()).toBeVisible();
    await page.getByRole("tab", { name: "Audit log & SIEM" }).click();
    await page.getByRole("button", { name: "Verificar integridade da cadeia" }).click();
    await expect(page.getByText(/Cadeia íntegra/)).toBeVisible();
  });

  test("developer platform: tokens, webhooks, OAuth, workers, custom blocks, jobs e docs", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/developers");
    await expect(page.getByRole("heading", { name: "Plataforma de desenvolvedores" })).toBeVisible();
    const tabs = page.locator(".tabs").first().getByRole("tab");
    const count = await tabs.count();
    for (let index = 0; index < count; index += 1) {
      await tabs.nth(index).click();
      await expect(page.locator("#main-content")).not.toBeEmpty();
    }
    await page.getByRole("tab", { name: "Tokens & API" }).click();
    await page.getByLabel("Nome do token").fill("Token E2E");
    await page.getByRole("button", { name: "Criar token" }).click();
    await expect(page.getByText(/Token \(exibido uma única vez\)/)).toBeVisible();
    await expect(page.getByText("Token E2E").first()).toBeVisible();
    await page.getByRole("tab", { name: "OpenAPI · SDK · CLI · MCP" }).click();
    await expect(page.getByRole("heading", { name: "OpenAPI 3.1" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "MCP (Streamable HTTP)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Web Clipper" })).toBeVisible();
  });
});
