import http from "node:http";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-053/056/057/059/062/065 - Busca, IA, templates, calendário, admin e styleguide", () => {
  test("Command Search (Ctrl+K), busca e navegação para página", async ({ page }) => {
    await openDemoApp(page);
    await page.keyboard.press("Control+k");
    await expect(page).toHaveURL(/\/app\/search/);
    const searchInput = page.getByLabel("Buscar no workspace");
    await expect(searchInput).toBeFocused();
    await searchInput.fill("Bem-vindo");
    await expect(page.getByText(/resultado\(s\)/)).toBeVisible();
    await page
      .getByRole("link", { name: /Bem-vindo ao Lume/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Título da página")).toHaveValue("Bem-vindo ao Lume");
    await expect(page.locator(".block-heading-1").first()).toContainText("Bem-vindo ao Lume Workspace");
  });

  test("Lume IA: opcional sem API, configurável pelo usuário, chat com citação e redação de PII", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/ai");
    await expect(page.getByRole("heading", { name: "Lume IA" })).toBeVisible();
    // Sem API configurada, a plataforma funciona e a IA permanece opcional/desabilitada.
    await expect(page.getByText(/IA não configurada/).first()).toBeVisible();

    const receivedBodies: string[] = [];
    const fakeProvider = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        receivedBodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: req.url?.includes("chat/completions")
                    ? "Com base nas fontes acessíveis, a página Bem-vindo ao Lume descreve o workspace."
                    : "Resultado do provedor configurado pelo usuário.",
                },
              },
            ],
          }),
        );
      });
    });
    await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
    const addr = fakeProvider.address();
    if (!addr || typeof addr === "string") throw new Error("Fake provider sem porta");
    try {
      const me = (await (await page.request.get("/api/auth/me")).json()) as { csrfToken: string };
      const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
      const configured = await page.request.put(`/api/workspaces/${ws.workspaces[0]!.id}/ai/config`, {
        headers: { "x-csrf-token": me.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-user-key",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "gpt-e2e",
        },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();
      await page.reload();
      await expect(page.getByText(/IA configurada/)).toBeVisible();

      const chatInput = page.getByLabel("Mensagem para Lume IA");
      await chatInput.fill("O que diz a página Bem-vindo ao Lume?");
      await page.getByRole("button", { name: "Enviar" }).click();
      await expect(page.getByText("Com base nas fontes acessíveis")).toBeVisible();
      await expect(
        page
          .locator(".comment")
          .filter({ hasText: "Lume IA" })
          .getByRole("link", { name: /Bem-vindo ao Lume/ }),
      ).toBeVisible();
      // Escrita
      await page.getByRole("tab", { name: "Escrita" }).click();
      await page.getByLabel("Texto").fill("Contato: pessoa@example.com precisa revisar o texto.");
      await page.getByRole("button", { name: /Gerar/ }).click();
      await expect(page.getByText("Resultado").first()).toBeVisible();
      await expect(page.locator(".panel").filter({ hasText: "Resultado" })).not.toContainText("pessoa@example.com");
      expect(receivedBodies.some((body) => body.includes("pessoa@example.com"))).toBe(false);
      // Uso e políticas
      await page.getByRole("tab", { name: "Uso & políticas" }).click();
      await expect(page.getByText(/custos do provedor são de responsabilidade do usuário/)).toBeVisible();
      await expect(page.getByText("provedor externo configurado")).toBeVisible();
    } finally {
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });

  test("Templates gratuitos, calendário e admin audit chain", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/templates");
    await expect(page.getByRole("heading", { name: "Templates e Marketplace" })).toBeVisible();
    await expect(page.getByText("Reunião de equipe")).toBeVisible();
    await expect(page.getByText("Todos os templates são gratuitos")).toBeVisible();
    await page.getByRole("button", { name: "Publicar template" }).click();
    const publish = page.getByRole("dialog", { name: "Publicar template" });
    await publish.getByLabel("Título").fill("Template E2E");
    await publish.getByLabel("Descrição").fill("Template criado no teste E2E");
    await publish.getByRole("button", { name: "Publicar" }).click();
    await expect(page.getByText("Template E2E")).toBeVisible();
    // Instalar template e abrir página criada
    const card = page.locator("article.card", { hasText: "Template E2E" });
    await card.getByRole("button", { name: "Usar template" }).click();
    await expect(page).toHaveURL(/\/app\/page\//);
    await expect(page.getByLabel("Título da página")).toHaveValue("Template E2E");

    // Calendário: criar evento
    await page.goto("/app/calendar");
    await expect(page.getByRole("heading", { name: "Calendário" })).toBeVisible();
    await page.getByRole("button", { name: /Evento/ }).click();
    const eventDialog = page.getByRole("dialog", { name: "Novo evento" });
    await eventDialog.getByLabel("Título").fill("Evento E2E");
    const now = new Date();
    const iso = new Date(now.getTime() + 3_600_000).toISOString().slice(0, 16);
    await eventDialog.getByLabel("Início").fill(iso);
    await eventDialog.getByLabel("Fim").fill(new Date(now.getTime() + 7_200_000).toISOString().slice(0, 16));
    await eventDialog.getByRole("button", { name: "Criar evento" }).click();
    await expect(page.getByRole("button", { name: "Evento E2E" })).toBeVisible();

    // Admin: audit log e verificação de integridade
    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { name: "Administração & Segurança" })).toBeVisible();
    await expect(page.getByRole("cell", { name: /template\.(installed|created)/ }).first()).toBeVisible();
    await page.getByRole("button", { name: "Verificar integridade da cadeia" }).click();
    await expect(page.getByText(/Cadeia íntegra/)).toBeVisible();

    // Styleguide Lume
    await page.goto("/app/styleguide");
    await expect(page.getByRole("heading", { name: "Lume Design System - Styleguide" })).toBeVisible();
    await expect(page.getByText("color.surface.canvas")).toBeVisible();
    await page.getByRole("button", { name: "Abrir modal" }).click();
    await expect(page.getByRole("dialog", { name: "Exemplo de modal" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Exemplo de modal" })).toBeHidden();
  });
});
