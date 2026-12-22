import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace AI model restrictions", () => {
  test("restricts allowed AI models, warns about the current model and blocks disallowed AI calls", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-model-restrictions"), "AI Model User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Model Restrictions Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      const configured = await page.request.put(`/api/workspaces/${workspaceId}/ai/config`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { provider: "ollama", baseUrl: "http://127.0.0.1:11434", model: "llama3.2" },
      });
      expect(configured.ok(), await configured.text()).toBeTruthy();

      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Model restrictions", exact: true })).toBeVisible();
      await expect(page.getByText("All models are allowed.")).toBeVisible();
      await expect(page.getByText("Current model: llama3.2")).toBeVisible();

      const restrict = page.getByLabel("Restrict AI models for this workspace");
      await restrict.check();
      await expect(page.getByText("No models allowed yet.")).toBeVisible();

      // Invalid model names are rejected in the UI.
      await page.getByLabel("Add allowed model").fill("bad model");
      await page.getByRole("button", { name: "Add model", exact: true }).click();
      await expect(
        page
          .getByText(
            "Model names can only contain letters, numbers, dots, colons, slashes, asterisks, underscores and hyphens.",
          )
          .first(),
      ).toBeVisible();
      await page.getByLabel("Add allowed model").fill("gpt-4o-mini");
      await page.getByRole("button", { name: "Add model", exact: true }).click();
      await page.getByLabel("Add allowed model").fill("claude-*");
      await page.getByRole("button", { name: "Add model", exact: true }).click();
      await expect(page.getByRole("button", { name: "Remove gpt-4o-mini", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Remove claude-*", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Remove gpt-4o-mini", exact: true }).click();
      await page.getByRole("button", { name: "Save model restrictions", exact: true }).click();
      await expect(page.getByText("Model restrictions saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/status`);
          const body = (await response.json()) as { policy: { allowedModels?: string[] } };
          return body.policy.allowedModels ?? [];
        })
        .toEqual(["claude-*"]);

      // The configured model is not allowed, so the UI warns and AI calls are blocked.
      await expect(
        page.getByText(
          'Current model "llama3.2" is not in the allowed list. AI calls will be blocked until it is allowed or the workspace model changes.',
        ),
      ).toBeVisible();
      const blockedChat = await page.request.post(`/api/workspaces/${workspaceId}/ai/chat`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { message: "Hello", useConnectors: false, useWebSearch: false },
      });
      expect(blockedChat.status()).toBe(403);
      expect((await blockedChat.json()) as { code: string }).toMatchObject({ code: "ai_model_not_allowed" });

      // The policy persists across reloads and is shown in Usage and policies.
      await page.reload();
      await expect(page.getByRole("heading", { name: "Model restrictions", exact: true })).toBeVisible();
      await expect(page.getByLabel("Restrict AI models for this workspace")).toBeChecked();
      await expect(page.getByRole("button", { name: "Remove claude-*", exact: true })).toBeVisible();
      await page.goto("/app/ai?tab=usage");
      await expect(page.getByText("Allowed AI models: claude-*")).toBeVisible();

      // Replace the allowlist with the current model and save: the warning disappears.
      await page.goto("/app/settings?tab=ai");
      await page.getByRole("button", { name: "Remove claude-*", exact: true }).click();
      await page.getByLabel("Add allowed model").fill("llama3.2");
      await page.getByRole("button", { name: "Add model", exact: true }).click();
      await page.getByRole("button", { name: "Save model restrictions", exact: true }).click();
      await expect(page.getByText("Model restrictions saved.").first()).toBeVisible();
      await expect(page.getByText("Current model: llama3.2")).toBeVisible();
      await expect(page.getByText('Current model "llama3.2" is not in the allowed list.')).toHaveCount(0);
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/status`);
          const body = (await response.json()) as { policy: { allowedModels?: string[] } };
          return body.policy.allowedModels ?? [];
        })
        .toEqual(["llama3.2"]);

      // Turning the restriction off clears the allowlist.
      await page.getByLabel("Restrict AI models for this workspace").uncheck();
      await page.getByRole("button", { name: "Save model restrictions", exact: true }).click();
      await expect(page.getByText("Model restrictions saved.").first()).toBeVisible();
      await expect(page.getByText("All models are allowed.")).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/status`);
          const body = (await response.json()) as { policy: { allowedModels?: string[] } };
          return body.policy.allowedModels ?? [];
        })
        .toEqual([]);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
