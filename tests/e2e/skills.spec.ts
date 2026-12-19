import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("Notion parity - AI Skills hub in Library", () => {
  test("creates, edits, runs and deletes a skill and shows it in the Library Skills tab", async ({ page }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const workspaces = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = workspaces.workspaces[0]!.id;
    const stamp = Date.now();
    const skillName = `Release recap ${stamp}`;
    const updatedDescription = "Turns engineering updates into a crisp recap.";
    let fakeAi: Server | null = null;
    let previousAiProvider = "none";
    try {
      const aiStatusBefore = (await (await page.request.get(`/api/workspaces/${workspaceId}/ai/status`)).json()) as {
        provider: string;
      };
      previousAiProvider = aiStatusBefore.provider;
      fakeAi = createServer((request, response) => {
        if (request.method === "POST" && request.url === "/api/generate") {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ response: "# Release recap\n- Shipped the skills hub\n- Ready for review" }));
          return;
        }
        response.writeHead(404);
        response.end();
      });
      await new Promise<void>((resolve) => fakeAi!.listen(0, "127.0.0.1", () => resolve()));
      const address = fakeAi.address();
      const fakeAiPort = typeof address === "object" && address ? address.port : 0;
      const configuredAi = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { provider: "ollama", baseUrl: `http://127.0.0.1:${fakeAiPort}`, model: "e2e-ollama" },
      });
      expect(configuredAi.ok(), await configuredAi.text()).toBeTruthy();

      const sidebar = page.locator(".sidebar-nav");
      await page.goto("/app/library");
      await sidebar.getByRole("link", { name: "Library", exact: true }).click();
      await page.getByRole("link", { name: "Skills", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/skills$/);
      await expect(page.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Library", exact: true })).toHaveCount(0);

      await page.locator(".skills-toolbar").getByRole("button", { name: "New skill" }).click();
      const createDialog = page.getByRole("dialog", { name: "New skill" });
      await expect(createDialog).toBeVisible();
      await createDialog.getByLabel("Name").fill(skillName);
      await createDialog.getByLabel("Description (optional)").fill("Summarizes merged work for release notes.");
      await createDialog.getByLabel("Instructions").fill("Write three short release bullets from the input.");
      await createDialog.getByRole("button", { name: "Create skill" }).click();
      await expect(page.getByText("Skill created.")).toBeVisible();
      const card = page.getByRole("article", { name: `Skill ${skillName}` });
      await expect(card).toBeVisible();
      await expect(card).toContainText("Created by you");
      await expect(card).toContainText("Summarizes merged work for release notes.");

      const skillsResponse = await (await page.request.get(`/api/workspaces/${workspaceId}/ai/skills`)).json();
      const createdSkill = (skillsResponse.skills as Array<{ id: string; name: string }>).find(
        (skill) => skill.name === skillName,
      );
      expect(createdSkill).toBeTruthy();

      await card.getByRole("button", { name: "Edit" }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit skill" });
      await expect(editDialog).toBeVisible();
      await expect(editDialog.getByLabel("Name")).toHaveValue(skillName);
      await editDialog.getByLabel("Description (optional)").fill(updatedDescription);
      await editDialog.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByText("Skill updated.")).toBeVisible();
      await expect(card).toContainText(updatedDescription);

      await card.getByRole("button", { name: "Run" }).click();
      const runDialog = page.getByRole("dialog", { name: `Run ${skillName}` });
      await expect(runDialog).toBeVisible();
      await runDialog.getByLabel("Input for the skill").fill("Merged the skills hub and fixed bugs.");
      await runDialog.getByRole("button", { name: "Run skill" }).click();
      const output = runDialog.getByRole("region", { name: "Skill output" });
      await expect(output).toContainText("Release recap");
      await expect(output).toContainText("Shipped the skills hub");
      await runDialog.locator(".modal-footer").getByRole("button", { name: "Close", exact: true }).click();
      await expect(runDialog).toBeHidden();

      await page.goto("/app/library");
      const libraryTabs = page.getByRole("tablist", { name: "Library sections" });
      await expect(libraryTabs.getByRole("tab", { name: /^Skills/ })).toContainText("1");
      await libraryTabs.getByRole("tab", { name: /^Skills/ }).click();
      await expect(page.locator(".skills-toolbar")).toBeVisible();
      const libraryCard = page.getByRole("article", { name: `Skill ${skillName}` });
      await expect(libraryCard).toBeVisible();
      await libraryCard.getByRole("button", { name: "Edit" }).click();
      const libraryEditDialog = page.getByRole("dialog", { name: "Edit skill" });
      await expect(libraryEditDialog).toBeVisible();
      await libraryEditDialog.getByRole("button", { name: "Cancel" }).click();

      await page.goto("/app/ai?tab=skills");
      await expect(page.getByRole("tab", { name: "Skills" })).toHaveAttribute("aria-selected", "true");
      const aiCard = page.getByRole("article", { name: `Skill ${skillName}` });
      await expect(aiCard).toBeVisible();
      await aiCard.getByRole("button", { name: `Delete ${skillName}` }).click();
      const deleteDialog = page.getByRole("dialog", { name: "Delete skill" });
      await expect(deleteDialog).toBeVisible();
      await deleteDialog.getByRole("button", { name: "Delete skill" }).click();
      await expect(page.getByText("Skill deleted.")).toBeVisible();
      await expect(aiCard).toHaveCount(0);
    } finally {
      const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/skills`).catch(() => null);
      if (response?.ok()) {
        const body = (await response.json()) as { skills: Array<{ id: string; name: string }> };
        for (const skill of body.skills.filter((item) => item.name === skillName)) {
          await page.request
            .delete(`/api/ai/skills/${skill.id}`, { headers: { "x-csrf-token": session.csrfToken } })
            .catch(() => undefined);
        }
      }
      await page.request
        .put(`/api/workspaces/${workspaceId}/ai/config`, {
          headers: { "x-csrf-token": session.csrfToken },
          data: { provider: previousAiProvider },
        })
        .catch(() => undefined);
      if (fakeAi) await new Promise<void>((resolve) => fakeAi!.close(() => resolve()));
    }
  });
});
