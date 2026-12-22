import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - use page with AI actions", () => {
  test("creates an AI skill, sets agent instructions and configures meeting AI instructions from a page", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("page-ai"), "Page AI User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Page AI Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const created = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      {
        title: "Launch Playbook",
        text: "Always list owners and next steps. Keep summaries short and clear.",
      },
      user.csrfToken,
    );
    const pageId = created.page.id;
    try {
      await page.goto(`/app/page/${pageId}`);
      await expect(page.getByLabel("Page title")).toHaveValue("Launch Playbook");
      const openMore = async () => {
        await page.getByRole("button", { name: "More actions" }).click();
        const menu = page.getByRole("menu", { name: "More page actions" });
        await expect(menu).toBeVisible();
        return menu;
      };

      let menu = await openMore();
      await expect(menu.getByText("Use with AI", { exact: true })).toBeVisible();
      await menu.getByRole("menuitem", { name: "Use as AI skill" }).click();
      let dialog = page.getByRole("dialog", { name: "Use as AI skill" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("Name")).toHaveValue("Launch Playbook");
      await expect(dialog.getByLabel("Instructions")).toHaveValue(/Always list owners and next steps/);
      await dialog.getByLabel("Name").fill("Launch checklist skill");
      await dialog.getByLabel("Description").fill("Reusable launch review instructions");
      await dialog.getByRole("button", { name: "Create skill" }).click();
      await expect(page.getByText("AI skill created.")).toBeVisible();
      await expect(dialog).toBeHidden();
      const skills = (await (await page.request.get(`/api/workspaces/${workspaceId}/ai/skills`)).json()) as {
        skills: Array<{ id: string; name: string; description: string; instructions: string }>;
      };
      expect(skills.skills).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "Launch checklist skill",
            description: "Reusable launch review instructions",
            instructions: expect.stringContaining("Always list owners and next steps"),
          }),
        ]),
      );

      menu = await openMore();
      await menu.getByRole("menuitem", { name: "Use as agent instructions" }).click();
      dialog = page.getByRole("dialog", { name: "Use as agent instructions" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("combobox", { name: "Agent" })).toContainText("New agent");
      await expect(dialog.getByLabel("Agent name")).toHaveValue("Launch Playbook");
      await expect(dialog.getByLabel("Instructions")).toHaveValue(/Always list owners and next steps/);
      await dialog.getByLabel("Agent name").fill("Launch Agent");
      await dialog.getByLabel("Instructions").fill("Follow the launch checklist from Launch Playbook.");
      await dialog.getByRole("button", { name: "Create agent" }).click();
      await expect(page.getByText("AI agent created.")).toBeVisible();
      await expect(dialog).toBeHidden();
      const agents = (await (await page.request.get(`/api/workspaces/${workspaceId}/ai/agents`)).json()) as {
        agents: Array<{ id: string; name: string; instructions: string }>;
      };
      const launchAgent = agents.agents.find((agent) => agent.name === "Launch Agent");
      expect(launchAgent?.instructions).toBe("Follow the launch checklist from Launch Playbook.");

      menu = await openMore();
      await menu.getByRole("menuitem", { name: "Use as agent instructions" }).click();
      dialog = page.getByRole("dialog", { name: "Use as agent instructions" });
      await expect(dialog).toBeVisible();
      await chooseSelectMenu(page, dialog, "Agent", "Launch Agent");
      await dialog.getByLabel("Instructions").fill("Updated agent instructions from Launch Playbook.");
      await dialog.getByRole("button", { name: "Save instructions" }).click();
      await expect(page.getByText("Agent instructions updated.")).toBeVisible();
      await expect(dialog).toBeHidden();
      const updatedAgents = (await (await page.request.get(`/api/workspaces/${workspaceId}/ai/agents`)).json()) as {
        agents: Array<{ id: string; name: string; instructions: string }>;
      };
      expect(updatedAgents.agents.find((agent) => agent.id === launchAgent?.id)?.instructions).toBe(
        "Updated agent instructions from Launch Playbook.",
      );

      menu = await openMore();
      await menu.getByRole("menuitem", { name: "Use as meeting AI instructions" }).click();
      await expect(page.getByText("This page is now used as meeting AI instructions.")).toBeVisible();
      const workspaces = (await (await page.request.get("/api/workspaces")).json()) as {
        workspaces: Array<{
          id: string;
          settings: { meetingInstructions?: { pageId: string; pageTitle: string; text: string } };
        }>;
      };
      const configured = workspaces.workspaces.find((item) => item.id === workspaceId);
      expect(configured?.settings.meetingInstructions).toMatchObject({
        pageId,
        pageTitle: "Launch Playbook",
        text: expect.stringContaining("Always list owners and next steps"),
      });
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
