import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - public forms settings and allowed email domain auto-join", () => {
  test("lists public forms in Settings, toggles visibility and shows submitted response counts", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext();
    const page = await context.newPage();
    const stamp = Date.now();
    const owner = await registerViaApi(page.request, uniqueEmail("forms-owner"), "Forms Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Forms Settings ${stamp}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const hostPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "Forms Host Page", text: "Host page." },
      owner.csrfToken,
    );
    const database = await apiPost<{ database: { database: { id: string } } }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Feedback DB ${stamp}`,
        parentPageId: hostPage.page.id,
        properties: [
          { name: "Name", type: "title" },
          { name: "Email", type: "email" },
        ],
      },
      owner.csrfToken,
    );
    const databaseId = database.database.database.id;
    const formTitle = `Feedback Form ${stamp}`;
    const form = await apiPost<{ view: { id: string } }>(
      page.request,
      `/api/databases/${databaseId}/views`,
      {
        name: formTitle,
        type: "form",
        config: {
          form: {
            public: true,
            description: "Share your thoughts with the team.",
            submitLabel: "Send feedback",
            successMessage: "Thanks for the feedback.",
          },
        },
      },
      owner.csrfToken,
    );
    const formId = form.view.id;
    try {
      await page.goto("/app/settings?tab=public-pages");
      await expect(page.getByRole("heading", { name: "Public pages", exact: true })).toBeVisible();
      const formsSection = page.getByRole("region", { name: "Public forms" });
      await expect(formsSection).toBeVisible();
      const formRow = formsSection.getByRole("article", { name: `Form ${formTitle}` });
      await expect(formRow).toBeVisible();
      await expect(formRow).toContainText(`Feedback DB ${stamp}`);
      await expect(formRow).toContainText("Share your thoughts with the team.");
      await expect(formRow).toContainText("Public");
      await expect(formRow).toContainText("0 responses");
      await expect(formRow.getByRole("link", { name: "Open form" })).toHaveAttribute("href", `/f/${formId}`);

      await formRow.getByRole("button", { name: "Make private" }).click();
      await expect(page.getByText("Form is now private.")).toBeVisible();
      await expect(formRow).toContainText("Private");
      await expect(formRow.getByRole("link", { name: "Open form" })).toHaveCount(0);
      expect((await page.request.get(`/api/public/forms/${formId}`)).status()).toBe(403);

      await formRow.getByRole("button", { name: "Make public" }).click();
      await expect(page.getByText("Form is now public.")).toBeVisible();
      await expect(formRow).toContainText("Public");
      await expect(formRow.getByRole("link", { name: "Open form" })).toHaveAttribute("href", `/f/${formId}`);
      expect((await page.request.get(`/api/public/forms/${formId}`)).status()).toBe(200);
      const submitted = await page.request.post(`/api/public/forms/${formId}/submit`, {
        data: { data: { Name: "Feedback One", Email: "person@example.com" } },
      });
      expect(submitted.status(), await submitted.text()).toBe(201);
      await page.reload();
      await expect(page.getByRole("article", { name: `Form ${formTitle}` })).toContainText("1 response");
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await context.close();
    }
  });

  test("validates allowed email domains and auto-joins a new user with a matching address", async ({ browser }) => {
    test.setTimeout(120_000);
    const ownerContext = await browser.newContext();
    const memberContext = await browser.newContext();
    const ownerPage = await ownerContext.newPage();
    const memberPage = await memberContext.newPage();
    const stamp = Date.now();
    const domain = `autojoin-${stamp}.test`;
    const workspaceName = `Domain Auto Join ${stamp}`;
    const owner = await registerViaApi(ownerPage.request, uniqueEmail("domain-owner"), "Domain Owner");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      ownerPage.request,
      "/api/workspaces",
      { name: workspaceName },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await ownerPage.goto("/app/settings?tab=workspace");
      await expect(ownerPage.getByRole("heading", { name: "General", exact: true })).toBeVisible();
      const domainsInput = ownerPage.getByLabel("Allowed email domains");
      await domainsInput.fill(`@${domain}`);
      await ownerPage.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
      await expect(ownerPage.getByText("Workspace updated.")).toBeVisible();
      await expect
        .poll(async () => {
          const result = (await (await ownerPage.request.get("/api/workspaces")).json()) as {
            workspaces: Array<{ id: string; settings: { allowedEmailDomains?: string[] } }>;
          };
          return result.workspaces.find((item) => item.id === workspaceId)?.settings.allowedEmailDomains;
        })
        .toEqual([domain]);

      const memberEmail = `new-member-${stamp}@${domain}`;
      const member = await registerViaApi(memberPage.request, memberEmail, "Domain Member");
      expect(member.userId).toBeTruthy();
      const memberWorkspaces = (await (await memberPage.request.get("/api/workspaces")).json()) as {
        workspaces: Array<{ id: string; role?: string; name: string }>;
      };
      const joined = memberWorkspaces.workspaces.find((item) => item.id === workspaceId);
      expect(joined).toMatchObject({ name: workspaceName, role: "member" });
      await memberPage.goto("/app");
      await expect(memberPage.locator(".sidebar")).toBeVisible();
      await expect(memberPage.getByRole("button", { name: workspaceName })).toBeVisible();
    } finally {
      await ownerPage.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
      await Promise.all([ownerContext.close(), memberContext.close()]);
    }
  });
});
