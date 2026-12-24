import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - form conditional logic", () => {
  test("builds conditional rules, previews them and stores only visible answers", async ({ page }) => {
    test.setTimeout(120_000);
    const owner = await registerViaApi(page.request, uniqueEmail("form-logic-e2e"), "Form Logic E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Form Logic E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      const host = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Form Logic Host", text: "Host page." },
        owner.csrfToken,
      );
      const database = await apiPost<{ database: { database: { id: string } } }>(
        page.request,
        `/api/workspaces/${workspaceId}/databases`,
        {
          name: "Support Request Database",
          parentPageId: host.page.id,
          properties: [
            { name: "Name", type: "title" },
            { name: "Topic", type: "select", config: { options: ["Support", "Sales"] } },
            { name: "Details", type: "rich_text" },
            { name: "Consent", type: "checkbox" },
            { name: "Email", type: "email" },
          ],
        },
        owner.csrfToken,
      );
      const databaseId = database.database.database.id;
      const form = await apiPost<{ view: { id: string } }>(
        page.request,
        `/api/databases/${databaseId}/views`,
        {
          name: "Support Request Form",
          type: "form",
          config: {
            form: {
              public: true,
              fields: ["Name", "Topic", "Details", "Consent", "Email"],
              submitLabel: "Submit request",
              successMessage: "Request received.",
              logic: [],
            },
          },
        },
        owner.csrfToken,
      );
      const formId = form.view.id;

      await page.goto(`/app/db/${databaseId}?view=${formId}`);
      const addRule = page.getByRole("button", { name: "Add conditional logic", exact: true });
      await expect(addRule).toBeVisible();
      await addRule.click();
      await expect(page.getByRole("combobox", { name: "Condition 1 question" })).toContainText("Topic");
      await expect(page.getByRole("combobox", { name: "Condition 1 answer" })).toContainText("Support");
      await expect(page.getByRole("combobox", { name: "Condition 1 show" })).toContainText("Details");

      await addRule.click();
      await page.getByRole("combobox", { name: "Condition 2 question" }).click();
      await page
        .getByRole("listbox", { name: "Condition 2 question" })
        .getByRole("option", { name: "Consent", exact: true })
        .click();
      await expect(page.getByRole("combobox", { name: "Condition 2 answer" })).toContainText("Checked");
      await page.getByRole("combobox", { name: "Condition 2 show" }).click();
      await page
        .getByRole("listbox", { name: "Condition 2 show" })
        .getByRole("option", { name: "Email", exact: true })
        .click();
      await expect(page.getByRole("combobox", { name: "Condition 2 show" })).toContainText("Email");

      await page.getByRole("button", { name: "Save settings", exact: true }).click();
      await expect(page.getByText("Form updated.").first()).toBeVisible();

      await page.reload();
      await expect(page.getByRole("combobox", { name: "Condition 1 question" })).toContainText("Topic");
      await expect(page.getByRole("combobox", { name: "Condition 2 question" })).toContainText("Consent");
      await expect(page.getByRole("combobox", { name: "Condition 2 answer" })).toContainText("Checked");
      await expect(page.getByRole("combobox", { name: "Condition 2 show" })).toContainText("Email");
      const publicForm = await page.request.get(`/api/public/forms/${formId}`);
      expect(publicForm.ok(), await publicForm.text()).toBeTruthy();
      expect(((await publicForm.json()) as { form: { logic: unknown[] } }).form.logic).toHaveLength(2);

      await page.getByRole("button", { name: "Preview", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Support Request Form", exact: true })).toBeVisible();
      await expect(page.locator("#form-field-Details")).toHaveCount(0);
      await expect(page.locator("#form-field-Email")).toHaveCount(0);

      await page.getByRole("combobox", { name: "Topic", exact: true }).click();
      await page
        .getByRole("listbox", { name: "Topic", exact: true })
        .getByRole("option", { name: "Support", exact: true })
        .click();
      await expect(page.locator("#form-field-Details")).toBeVisible();
      await page.getByRole("combobox", { name: "Consent", exact: true }).click();
      await page
        .getByRole("listbox", { name: "Consent", exact: true })
        .getByRole("option", { name: "Yes", exact: true })
        .click();
      await expect(page.locator("#form-field-Email")).toBeVisible();

      await page.getByRole("combobox", { name: "Topic", exact: true }).click();
      await page
        .getByRole("listbox", { name: "Topic", exact: true })
        .getByRole("option", { name: "Sales", exact: true })
        .click();
      await expect(page.locator("#form-field-Details")).toHaveCount(0);
      await page.getByRole("combobox", { name: "Consent", exact: true }).click();
      await page
        .getByRole("listbox", { name: "Consent", exact: true })
        .getByRole("option", { name: "No", exact: true })
        .click();
      await expect(page.locator("#form-field-Email")).toHaveCount(0);

      await page.getByRole("combobox", { name: "Topic", exact: true }).click();
      await page
        .getByRole("listbox", { name: "Topic", exact: true })
        .getByRole("option", { name: "Support", exact: true })
        .click();
      await page.locator("#form-field-Name").fill("Conditional Case");
      await page.locator("#form-field-Details").fill("Need onboarding help");
      await page.getByRole("combobox", { name: "Consent", exact: true }).click();
      await page
        .getByRole("listbox", { name: "Consent", exact: true })
        .getByRole("option", { name: "Yes", exact: true })
        .click();
      await page.locator("#form-field-Email").fill("help@example.com");
      await page.getByRole("button", { name: "Submit request", exact: true }).click();
      await expect(page.getByText("Request received.", { exact: true })).toBeVisible();

      const query = await page.request.get(`/api/views/${formId}/query`);
      expect(query.ok(), await query.text()).toBeTruthy();
      const records = (await query.json()) as { records: Array<{ rawProperties: Record<string, unknown> }> };
      const saved = records.records.find((record) => record.rawProperties.Name === "Conditional Case")?.rawProperties;
      expect(saved).toMatchObject({
        Name: "Conditional Case",
        Topic: "Support",
        Details: "Need onboarding help",
        Consent: true,
        Email: "help@example.com",
      });
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
