import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

const VIEWS: Array<[type: string, label: string, selector: string]> = [
  ["table", "Tabela", "table"],
  ["board", "Board", 'section[aria-label^="Coluna"]'],
  ["gallery", "Galeria", ".gallery-grid, .gallery-card, .card"],
  ["list", "Lista", ".list-view"],
  ["calendar", "Calendário", '[role="grid"][aria-label="Calendário do database"]'],
  ["timeline", "Timeline", ".timeline, .timeline-row"],
  ["chart", "Gráfico", '[role="img"][aria-label^="Gráfico"]'],
  ["map", "Mapa", "section, .card, .empty-state"],
  ["dashboard", "Dashboard", ".dashboard-grid"],
  ["form", "Formulário", "form, .form-view, .panel"],
];

test.describe("VFY-TC-049/070 — Todas as 10 views de database renderizam e alternam", () => {
  test("cria e abre table, board, gallery, list, calendar, timeline, chart, map, dashboard e form", async ({
    page,
  }) => {
    await openDemoApp(page);
    await page.locator(".sidebar .page-tree-item", { hasText: "Projetos" }).click();
    await expect(page).toHaveURL(/\/app\/db\//);
    await expect(page.getByLabel("Nome do database")).toHaveValue("Projetos");

    // Adiciona propriedade place para permitir a view de mapa.
    const dbId = page.url().split("/").pop()!;
    const me = (await (await page.request.get("/api/auth/me")).json()) as { csrfToken: string };
    const bundle = (await (await page.request.get(`/api/databases/${dbId}`)).json()) as {
      database: { dataSources: Array<{ id: string }> };
    };
    const dsId = bundle.database.dataSources[0]!.id;
    const propertyResponse = await page.request.post(`/api/data-sources/${dsId}/properties`, {
      headers: { "x-csrf-token": me.csrfToken },
      data: { name: "Local", type: "place" },
    });
    expect(propertyResponse.ok()).toBeTruthy();
    await page.reload();
    await expect(page.getByLabel("Nome do database")).toHaveValue("Projetos");

    const configs: Record<string, string> = {
      map: JSON.stringify({ placeProperty: "Local" }),
      dashboard: JSON.stringify({ widgets: [{ id: "w1", type: "count", title: "Total", aggregate: "count" }] }),
    };

    for (const [type, label, selector] of VIEWS) {
      await page.getByRole("button", { name: "View", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Nova view" });
      await expect(dialog).toBeVisible();
      const name = `E2E ${label}`;
      await dialog.locator("#view-name").fill(name);
      await dialog.locator("#view-type").selectOption(type);
      if (configs[type]) await dialog.locator("#view-config").fill(configs[type]!);
      await dialog.getByRole("button", { name: "Criar view" }).click();
      await expect(dialog).toBeHidden();
      const tab = page.getByRole("tab", { name: new RegExp(name) });
      await expect(tab).toBeVisible();
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(page.locator(selector).first()).toBeVisible();
      if (type === "form") {
        const link = page.locator(".code-block", { hasText: "/f/" }).first();
        await expect(link).toBeVisible();
      }
    }
  });
});
