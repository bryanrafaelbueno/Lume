import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace AI skill controls", () => {
  test("disables skills, controls local downloads and enforces the settings in the API", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-controls"), "AI Controls User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Controls Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const skillName = `Workspace recap ${Date.now()}`;
    const created = await apiPost<{ skill: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/ai/skills`,
      {
        name: skillName,
        description: "Turns updates into a concise recap.",
        instructions: "Summarize the updates in three bullets.",
      },
      user.csrfToken,
    );
    const skillId = created.skill.id;
    const openAiSettings = async () => {
      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Workspace AI controls", exact: true })).toBeVisible();
    };
    const saveControls = async (disableSkills: boolean, allowDownloads: boolean) => {
      const disableBox = page.getByLabel("Disable skills for this workspace");
      const downloadBox = page.getByLabel("Allow members to download skills");
      if (disableSkills) await disableBox.check();
      else await disableBox.uncheck();
      if (allowDownloads) await downloadBox.check();
      else await downloadBox.uncheck();
      await page.getByRole("button", { name: "Save AI controls", exact: true }).click();
      await expect(page.getByText("Workspace AI controls saved.").first()).toBeVisible();
    };

    try {
      await openAiSettings();
      await saveControls(true, false);
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/skills`);
          return response.json();
        })
        .toMatchObject({ disabled: true, allowDownloads: false });

      await page.goto("/app/skills");
      await expect(page.getByText("Skills are disabled for this workspace.").first()).toBeVisible();
      await expect(page.locator(".skills-toolbar").getByRole("button", { name: "New skill" })).toHaveCount(0);
      const card = page.getByRole("article", { name: `Skill ${skillName}` });
      await expect(card).toBeVisible();
      for (const name of ["Run", "Edit", `Delete ${skillName}`, `Download ${skillName}`]) {
        await expect(card.getByRole("button", { name, exact: true })).toHaveCount(0);
      }
      const blockedCreate = await page.request.post(`/api/workspaces/${workspaceId}/ai/skills`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { name: "Blocked skill", instructions: "Should not be created." },
      });
      expect(blockedCreate.status()).toBe(403);
      const blockedRun = await page.request.post(`/api/ai/skills/${skillId}/run`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { input: "Should be blocked" },
      });
      expect(blockedRun.status()).toBe(403);

      await openAiSettings();
      await saveControls(false, false);
      await page.goto("/app/skills");
      await expect(page.getByText("Skills are disabled for this workspace.")).toHaveCount(0);
      const enabledCard = page.getByRole("article", { name: `Skill ${skillName}` });
      await expect(enabledCard.getByRole("button", { name: "Run", exact: true })).toBeVisible();
      await expect(enabledCard.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
      await expect(enabledCard.getByRole("button", { name: `Delete ${skillName}` })).toBeVisible();
      await expect(enabledCard.getByRole("button", { name: `Download ${skillName}` })).toHaveCount(0);

      await openAiSettings();
      await saveControls(false, true);
      await page.goto("/app/skills");
      const downloadCard = page.getByRole("article", { name: `Skill ${skillName}` });
      const downloadPromise = page.waitForEvent("download");
      await downloadCard.getByRole("button", { name: `Download ${skillName}` }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toMatch(/^workspace-recap-\d+\.md$/);
      const downloadPath = await download.path();
      expect(downloadPath).toBeTruthy();
      const content = await readFile(downloadPath!, "utf8");
      expect(content).toContain(`name: ${skillName}`);
      expect(content).toContain("Turns updates into a concise recap.");
      expect(content).toContain("Summarize the updates in three bullets.");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
