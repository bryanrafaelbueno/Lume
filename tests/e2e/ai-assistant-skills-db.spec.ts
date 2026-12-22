import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - AI assistant personalization and default skills database", () => {
  test("saves the personal assistant profile and adds new skills to the default database", async ({ page }) => {
    test.setTimeout(180_000);
    const user = await registerViaApi(page.request, uniqueEmail("ai-assistant"), "Assistant Profile User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `AI Assistant Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const stylePage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Assistant Style", text: "Always answer in French." },
      user.csrfToken,
    );
    try {
      const databaseResponse = await apiPost<{
        database: { database: { id: string }; dataSources: Array<{ id: string }>; views: Array<{ id: string }> };
      }>(
        page.request,
        `/api/workspaces/${workspaceId}/databases`,
        {
          name: "Skills Library",
          properties: [
            { name: "Name", type: "title" },
            { name: "Description", type: "rich_text" },
            { name: "Instructions", type: "rich_text" },
            { name: "Status", type: "status", config: { options: ["Active", "Archived"] } },
            { name: "Owner", type: "people" },
            { name: "Created", type: "date" },
          ],
        },
        user.csrfToken,
      );
      const databaseId = databaseResponse.database.database.id;

      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Your AI assistant", exact: true })).toBeVisible();
      await page.getByLabel("Assistant name").fill("Nova");
      await page.getByRole("button", { name: "Rocket", exact: true }).click();
      await expect(page.getByRole("button", { name: "Rocket", exact: true })).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "Browse templates", exact: true }).click();
      const templatesDialog = page.getByRole("dialog", { name: "Instruction templates" });
      await expect(templatesDialog).toBeVisible();
      await templatesDialog.getByLabel("Search instruction templates").fill("code");
      await expect(templatesDialog.getByRole("article", { name: "Code reviewer" })).toBeVisible();
      await expect(templatesDialog.getByRole("article", { name: "Teacher" })).toHaveCount(0);
      await templatesDialog
        .getByRole("article", { name: "Code reviewer" })
        .getByRole("button", { name: "Use template", exact: true })
        .click();
      await expect(templatesDialog).toBeHidden();
      await expect(page.getByLabel("Assistant instructions")).toHaveValue(
        "Act as a senior code reviewer. Focus on correctness, security, performance and maintainability. List findings by severity with file or symbol references and concrete fixes.",
      );
      await page.getByRole("button", { name: "Use Minimalist preset", exact: true }).click();
      await expect(page.getByLabel("Assistant instructions")).toHaveValue(
        "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
      );
      // Link an existing page as additional instructions.
      await page.getByRole("button", { name: "Use a page", exact: true }).click();
      const pagePicker = page.getByRole("dialog", { name: "Use a page as instructions" });
      await expect(pagePicker).toBeVisible();
      await pagePicker.getByLabel("Search pages").fill("Assistant Style");
      await pagePicker.getByRole("button", { name: "Assistant Style", exact: true }).click();
      await expect(pagePicker).toBeHidden();
      await expect(page.locator(".chip", { hasText: "Assistant Style" })).toBeVisible();

      await page.getByRole("button", { name: "Save assistant profile", exact: true }).click();
      await expect(page.getByText("Assistant profile saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/auth/me");
          const body = (await response.json()) as {
            user: {
              aiAssistantName: string;
              aiAssistantIcon: string;
              aiAssistantInstructions: string;
              aiAssistantInstructionsPageId: string | null;
              aiAssistantInstructionsPageTitle: string | null;
            };
          };
          return body.user;
        })
        .toMatchObject({
          aiAssistantName: "Nova",
          aiAssistantIcon: "rocket",
          aiAssistantInstructions:
            "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
          aiAssistantInstructionsPageId: stylePage.page.id,
          aiAssistantInstructionsPageTitle: "Assistant Style",
        });

      await page.reload();
      await expect(page.getByRole("heading", { name: "Your AI assistant", exact: true })).toBeVisible();
      await expect(page.getByLabel("Assistant name")).toHaveValue("Nova");
      await expect(page.getByRole("button", { name: "Rocket", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel("Assistant instructions")).toHaveValue(
        "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
      );
      await expect(page.locator(".chip", { hasText: "Assistant Style" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Change page", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Open page", exact: true })).toHaveAttribute(
        "href",
        `/app/page/${stylePage.page.id}`,
      );

      // Configure the default skills database in Workspace AI controls.
      await expect(page.getByRole("heading", { name: "Workspace AI controls", exact: true })).toBeVisible();
      await chooseSelectMenu(page, page, "Default skills database", "Skills Library");
      await page.getByRole("button", { name: "Save AI controls", exact: true }).click();
      await expect(page.getByText("Workspace AI controls saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/workspaces");
          const body = (await response.json()) as {
            workspaces: Array<{ id: string; settings: { defaultSkillDatabaseId?: string } }>;
          };
          return body.workspaces.find((item) => item.id === workspaceId)?.settings.defaultSkillDatabaseId ?? "";
        })
        .toBe(databaseId);

      // A new skill is added to the default skills database.
      await page.goto("/app/skills");
      await expect(page.getByRole("heading", { name: "Skills", exact: true })).toBeVisible();
      await page.locator(".skills-toolbar").getByRole("button", { name: "New skill", exact: true }).click();
      const skillDialog = page.getByRole("dialog", { name: "New skill" });
      await expect(skillDialog).toBeVisible();
      await skillDialog.getByLabel("Name", { exact: true }).fill("Weekly recap");
      await skillDialog.getByLabel("Description (optional)", { exact: true }).fill("Summarizes the week");
      await skillDialog.getByLabel("Instructions", { exact: true }).fill("Use three bullets and name owners.");
      await skillDialog.getByRole("button", { name: "Create skill", exact: true }).click();
      await expect(page.getByText("Skill created.").first()).toBeVisible();
      await expect(page.getByRole("article", { name: "Skill Weekly recap" })).toBeVisible();

      const databaseResponse2 = await page.request.get(`/api/databases/${databaseId}`);
      expect(databaseResponse2.ok(), await databaseResponse2.text()).toBeTruthy();
      const bundle = (await databaseResponse2.json()) as {
        database: { views: Array<{ id: string }> };
      };
      const viewId = bundle.database.views[0]!.id;
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/views/${viewId}/query`);
          const body = (await response.json()) as {
            records: Array<{ properties: Record<string, unknown> }>;
          };
          return body.records.map((record) => record.properties);
        })
        .toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              Name: "Weekly recap",
              Description: "Summarizes the week",
              Instructions: "Use three bullets and name owners.",
              Status: "Active",
              Owner: [user.userId],
            }),
          ]),
        );

      // Editing and deleting the skill keeps the default skills database in sync.
      const skillsResponse = await page.request.get(`/api/workspaces/${workspaceId}/ai/skills`);
      const skills = ((await skillsResponse.json()) as { skills: Array<{ id: string; name: string }> }).skills;
      const skillId = skills.find((skill) => skill.name === "Weekly recap")!.id;
      const edited = await page.request.patch(`/api/ai/skills/${skillId}`, {
        headers: { "x-csrf-token": user.csrfToken },
        data: { name: "Weekly recap updated", instructions: "Use five bullets." },
      });
      expect(edited.ok(), await edited.text()).toBeTruthy();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/views/${viewId}/query`);
          const body = (await response.json()) as {
            records: Array<{ properties: Record<string, unknown> }>;
          };
          return body.records.map((record) => record.properties);
        })
        .toEqual(
          expect.arrayContaining([
            expect.objectContaining({ Name: "Weekly recap updated", Instructions: "Use five bullets." }),
          ]),
        );
      const deleted = await page.request.delete(`/api/ai/skills/${skillId}`, {
        headers: { "x-csrf-token": user.csrfToken },
      });
      expect(deleted.ok(), await deleted.text()).toBeTruthy();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/views/${viewId}/query`);
          const body = (await response.json()) as {
            records: Array<{ properties: Record<string, unknown> }>;
          };
          return body.records.map((record) => record.properties.Name);
        })
        .not.toContain("Weekly recap updated");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
