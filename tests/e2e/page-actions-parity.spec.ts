import http from "node:http";
import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("Notion parity - page content copy and AI translation", () => {
  test("copies the page content as Markdown from page actions", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Copy Contents E2E", text: "Copied markdown body for review." },
      session.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Copy Contents E2E");
      await page.getByRole("button", { name: "More actions" }).click();
      await expect(page.getByRole("menuitem", { name: "Copy page contents" })).toBeVisible();
      await page.getByRole("menuitem", { name: "Copy page contents" }).click();
      await expect(page.getByText("Page contents copied as Markdown.")).toBeVisible();
      await expect(page.locator(".editor-more-menu")).toBeHidden();
      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      expect(clipboard).toContain("# Copy Contents E2E");
      expect(clipboard).toContain("Copied markdown body for review.");
    } finally {
      await page.request.delete(`/api/pages/${pageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });

  test("translates a page with AI from a chosen target language and applies the preview", async ({ page }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Translate Page E2E", text: "Roadmap notes for translation." },
      session.csrfToken,
    );
    const pageId = created.page.id;
    const receivedBodies: string[] = [];
    const fakeProvider = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        receivedBodies.push(body);
        res.writeHead(200, { "content-type": "application/json" });
        const content = body.includes("Translate this page")
          ? "# Pagina traduzida\n\nConteudo traduzido do teste."
          : "Unexpected response";
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
    const address = fakeProvider.address();
    if (!address || typeof address === "string") throw new Error("Fake provider has no port");
    try {
      const configured = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: {
          provider: "openai",
          apiKey: "sk-e2e-translate",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: "gpt-e2e-translate",
        },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();

      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Translate Page E2E");
      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Translate page" }).click();
      const translateDialog = page.getByRole("dialog", { name: "Translate page" });
      await expect(translateDialog).toBeVisible();
      await chooseSelectMenu(page, translateDialog, "Target language", "Portuguese (Brazil)");
      await translateDialog.getByRole("button", { name: "Translate with AI" }).click();
      await expect(translateDialog).toBeHidden();

      const drawer = page.getByRole("complementary", { name: "Edit page with AI" });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText(/The page stays unchanged until you apply/)).toBeVisible();
      await expect(drawer.getByText("Pagina traduzida")).toBeVisible();
      expect(
        receivedBodies.some(
          (body) =>
            body.includes("Translate this page into Portuguese (Brazil)") &&
            body.includes("Roadmap notes for translation."),
        ),
      ).toBe(true);
      expect(receivedBodies.filter((body) => body.includes("Translate this page")).length).toBe(1);

      await drawer.getByRole("button", { name: "Replace page" }).click();
      await expect(page.getByText("Page content replaced.")).toBeVisible();
      await expect(page.locator('[aria-label="Block heading_1"]')).toContainText("Pagina traduzida");
      await expect(page.locator('[aria-label="Block paragraph"]')).toContainText("Conteudo traduzido do teste.");
      await expect(page.locator('[aria-label="Block paragraph"]')).not.toContainText("Roadmap notes for translation.");
      await expect(page.locator(".block-editable", { hasText: "Roadmap notes for translation." })).toHaveCount(0);
      await drawer.getByRole("button", { name: "Close AI panel" }).click();
      await expect(drawer).toBeHidden();
    } finally {
      await page.request
        .put(`/api/workspaces/${workspaceId}/ai/config`, {
          headers: { "x-csrf-token": session.csrfToken },
          data: { provider: "none" },
        })
        .catch(() => undefined);
      await page.request
        .delete(`/api/pages/${pageId}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        })
        .catch(() => undefined);
      await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
    }
  });
});
