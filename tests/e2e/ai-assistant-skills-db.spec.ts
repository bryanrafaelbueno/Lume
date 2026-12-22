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
      await page.getByRole("button", { name: "Use Minimalist preset", exact: true }).click();
      await expect(page.getByLabel("Assistant instructions")).toHaveValue(
        "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
      );
      await page.getByRole("button", { name: "Save assistant profile", exact: true }).click();
      await expect(page.getByText("Assistant profile saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get("/api/auth/me");
          const body = (await response.json()) as {
            user: { aiAssistantName: string; aiAssistantIcon: string; aiAssistantInstructions: string };
          };
          return body.user;
        })
        .toMatchObject({
          aiAssistantName: "Nova",
          aiAssistantIcon: "rocket",
          aiAssistantInstructions:
            "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
        });

      await page.reload();
      await expect(page.getByRole("heading", { name: "Your AI assistant", exact: true })).toBeVisible();
      await expect(page.getByLabel("Assistant name")).toHaveValue("Nova");
      await expect(page.getByRole("button", { name: "Rocket", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByLabel("Assistant instructions")).toHaveValue(
        "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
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
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
