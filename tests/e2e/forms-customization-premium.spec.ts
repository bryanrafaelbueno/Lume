import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - form customization", () => {
  test("configures required questions, descriptions, option display, button color and confirmation screen", async ({
    browser,
    page,
  }) => {
    test.setTimeout(150_000);
    const owner = await registerViaApi(page.request, uniqueEmail("form-custom-e2e"), "Form Custom E2E");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Form Custom E2E ${Date.now()}` },
      owner.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let publicContext: Awaited<ReturnType<typeof browser.newContext>> | null = null;
    try {
      const database = await apiPost<{
        database: { database: { id: string }; dataSources: Array<{ id: string }> };
      }>(
        page.request,
        `/api/workspaces/${workspaceId}/databases`,
        {
          name: "Custom Form Database",
          properties: [
            { name: "Name", type: "title" },
            { name: "Topic", type: "select", config: { options: ["Support", "Sales"] } },
            { name: "Details", type: "rich_text" },
            { name: "Email", type: "email" },
            { name: "Consent", type: "checkbox" },
          ],
        },
        owner.csrfToken,
      );
      const databaseId = database.database.database.id;
      const form = await apiPost<{ view: { id: string } }>(
        page.request,
        `/api/databases/${databaseId}/views`,
        {
          name: "Conditional Request Form",
          type: "form",
          config: {
            form: {
              public: true,
              fields: ["Name", "Topic", "Details", "Email", "Consent"],
              submitLabel: "Send request",
              successMessage: "Request received.",
              description: "Tell us what you need and we will follow up.",
            },
          },
        },
        owner.csrfToken,
      );
      const formId = form.view.id;

      await page.goto(`/app/db/${databaseId}?view=${formId}`);
      await expect(page.getByRole("button", { name: "Save settings", exact: true })).toBeVisible();

      await chooseSelectMenu(page, page, "Button color", "Green");
      await page.getByLabel("Confirmation title").fill("Thanks for reaching out!");
      const topicSettings = page.getByRole("region", { name: "Question settings for Topic" });
      await expect(topicSettings).toBeVisible();
      await topicSettings.getByLabel("Required").check();
      await topicSettings.getByLabel("Description for Topic").fill("Pick the best topic.");
      await chooseSelectMenu(page, topicSettings, "Options display for Topic", "List");
      const detailsSettings = page.getByRole("region", { name: "Question settings for Details" });
      await detailsSettings.getByLabel("Required").check();
      await detailsSettings.getByLabel("Description for Details").fill("Share a few details.");
      const emailSettings = page.getByRole("region", { name: "Question settings for Email" });
      await emailSettings.getByLabel("Required").check();
      await emailSettings.getByLabel("Description for Email").fill("Where we can reply.");

      await page.getByRole("button", { name: "Save settings", exact: true }).click();
      await expect(page.getByText("Form updated.").first()).toBeVisible();

      await page.reload();
      await expect(page.getByRole("combobox", { name: "Button color" })).toContainText("Green");
      await expect(page.getByLabel("Confirmation title")).toHaveValue("Thanks for reaching out!");
      const reloadedTopic = page.getByRole("region", { name: "Question settings for Topic" });
      await expect(reloadedTopic.getByLabel("Required")).toBeChecked();
      await expect(reloadedTopic.getByLabel("Description for Topic")).toHaveValue("Pick the best topic.");
      await expect(page.getByRole("combobox", { name: "Options display for Topic" })).toContainText("List");

      const publicFormResponse = await page.request.get(`/api/public/forms/${formId}`);
      expect(publicFormResponse.ok(), await publicFormResponse.text()).toBeTruthy();
      const publicForm = (await publicFormResponse.json()) as {
        form: {
          buttonColor: string;
          confirmationTitle: string;
          fields: Array<{ name: string; required: boolean; description: string; display: string }>;
        };
      };
      expect(publicForm.form).toMatchObject({ buttonColor: "green", confirmationTitle: "Thanks for reaching out!" });
      expect(publicForm.form.fields.find((field) => field.name === "Topic")).toMatchObject({
        required: true,
        description: "Pick the best topic.",
        display: "list",
      });
      expect(publicForm.form.fields.find((field) => field.name === "Email")).toMatchObject({
        required: true,
        description: "Where we can reply.",
      });
      expect(publicForm.form.fields.find((field) => field.name === "Consent")).toMatchObject({ required: false });

      await page.getByRole("button", { name: "Preview", exact: true }).click();
      const preview = page.locator(".form-preview");
      await expect(preview.getByRole("heading", { name: "Conditional Request Form", exact: true })).toBeVisible();
      await expect(preview.getByText("Pick the best topic.")).toBeVisible();
      await expect(preview.getByRole("button", { name: "Send request", exact: true })).toHaveAttribute(
        "data-button-color",
        "green",
      );
      await preview.getByRole("button", { name: "Send request", exact: true }).click();
      await expect(page.getByText("Fix the highlighted fields and try again.")).toBeVisible();
      await expect(preview.getByText("This field is required.").first()).toBeVisible();

      await preview.getByRole("button", { name: "Support", exact: true }).click();
      await expect(preview.getByRole("button", { name: "Support", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await page.locator("#form-field-Name").fill("Custom Case");
      await page.locator("#form-field-Details").fill("Need onboarding help");
      await page.locator("#form-field-Email").fill("case@example.com");
      await preview.getByRole("button", { name: "Send request", exact: true }).click();
      await expect(preview.getByRole("heading", { name: "Thanks for reaching out!", exact: true })).toBeVisible();
      await expect(preview.getByText("Request received.", { exact: true })).toBeVisible();

      publicContext = await browser.newContext();
      const publicPage = await publicContext.newPage();
      await publicPage.goto(`/f/${formId}`);
      await expect(publicPage.getByRole("heading", { name: "Conditional Request Form", exact: true })).toBeVisible();
      await expect(publicPage.getByText("Pick the best topic.")).toBeVisible();
      const publicPreview = publicPage.locator(".form-preview");
      await expect(publicPreview.getByRole("button", { name: "Support", exact: true })).toBeVisible();
      await expect(publicPreview.getByRole("button", { name: "Sales", exact: true })).toBeVisible();
      await expect(publicPreview.getByRole("button", { name: "Send request", exact: true })).toHaveAttribute(
        "data-button-color",
        "green",
      );
      await expect(publicPage.getByText("Where we can reply.")).toBeVisible();

      const query = await page.request.get(`/api/views/${formId}/query`);
      expect(query.ok(), await query.text()).toBeTruthy();
      const records = (await query.json()) as { records: Array<{ rawProperties: Record<string, unknown> }> };
      expect(records.records[0]?.rawProperties).toMatchObject({
        Name: "Custom Case",
        Topic: "Support",
        Details: "Need onboarding help",
        Email: "case@example.com",
      });
    } finally {
      await publicContext?.close();
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": owner.csrfToken } })
        .catch(() => undefined);
    }
  });
});
