import { expect, test } from "@playwright/test";
import { apiPost, openDemoApp } from "./helpers";

test.describe("Notion parity - basic database property editing", () => {
  test("validates URL, email and phone in table, RecordPeek, inline database and public form", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string }>;
    };
    const workspaceId = ws.workspaces[0]!.id;
    const suffix = Date.now();
    const created = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }>; views: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: `Basic Props E2E ${suffix}`,
        properties: [
          { name: "Name", type: "title" },
          { name: "Notes", type: "rich_text" },
          { name: "Score", type: "number" },
          { name: "Done", type: "checkbox" },
          { name: "Website", type: "url" },
          { name: "Contact", type: "email" },
          { name: "Phone", type: "phone" },
        ],
      },
      session.csrfToken,
    );
    const databaseId = created.database.database.id;
    const sourceId = created.database.dataSources[0]!.id;
    const tableViewId = created.database.views[0]!.id;
    const record = await apiPost<{ record: { id: string } }>(
      page.request,
      `/api/data-sources/${sourceId}/records`,
      {
        properties: {
          Name: "Project Beta",
          Notes: "Initial notes",
          Score: 1,
          Done: false,
          Website: "https://example.com/original",
          Contact: "old@example.com",
          Phone: "+55 11 90000-0000",
        },
      },
      session.csrfToken,
    );
    const recordId = record.record.id;
    const inlinePage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: `Inline Basic Props ${suffix}` },
      session.csrfToken,
    );
    const inlinePageId = inlinePage.page.id;
    await apiPost(
      page.request,
      `/api/pages/${inlinePageId}/blocks`,
      {
        type: "child_database",
        content: { databaseId, dataSourceId: sourceId, viewId: tableViewId, title: "Inline Basic Props" },
      },
      session.csrfToken,
    );
    const formView = await apiPost<{ view: { id: string } }>(
      page.request,
      `/api/databases/${databaseId}/views`,
      {
        name: `Intake Form ${suffix}`,
        type: "form",
        dataSourceId: sourceId,
        config: { form: { public: true } },
      },
      session.csrfToken,
    );
    const formViewId = formView.view.id;
    const recordProperties = async () => {
      const response = await page.request.get(`/api/records/${recordId}`);
      const body = (await response.json()) as {
        properties?: Record<string, unknown>;
        record?: { properties?: Record<string, unknown> };
      };
      return body.properties ?? body.record?.properties ?? {};
    };
    try {
      await page.goto(`/app/db/${databaseId}`);
      await page.locator(".db-table").waitFor({ state: "visible", timeout: 30000 });
      const row = page
        .locator(".db-table tbody tr", { has: page.getByLabel("Name of Project Beta", { exact: true }) })
        .first();

      const websiteInput = row.getByLabel("Website of Project Beta", { exact: true });
      await websiteInput.fill("example.com");
      await websiteInput.press("Enter");
      await expect(row.locator(".basic-property-error")).toContainText(
        "Enter a valid URL starting with http:// or https://.",
      );
      expect((await recordProperties()).Website).toBe("https://example.com/original");
      await websiteInput.fill("https://example.com/updated");
      await websiteInput.press("Enter");
      await expect(row.locator(".basic-property-error")).toHaveCount(0);
      await expect.poll(async () => (await recordProperties()).Website).toBe("https://example.com/updated");
      await expect(row.getByRole("link", { name: "Open Website", exact: true })).toHaveAttribute(
        "href",
        "https://example.com/updated",
      );

      const emailInput = row.getByLabel("Contact of Project Beta", { exact: true });
      await emailInput.fill("not-an-email");
      await emailInput.press("Enter");
      await expect(row.locator(".basic-property-error")).toContainText("Enter a valid email address.");
      expect((await recordProperties()).Contact).toBe("old@example.com");
      await emailInput.fill("hello@example.com");
      await emailInput.press("Enter");
      await expect.poll(async () => (await recordProperties()).Contact).toBe("hello@example.com");
      await expect(row.getByRole("link", { name: "Email Contact", exact: true })).toHaveAttribute(
        "href",
        "mailto:hello@example.com",
      );

      const phoneInput = row.getByLabel("Phone of Project Beta", { exact: true });
      await phoneInput.fill("abc");
      await phoneInput.press("Enter");
      await expect(row.locator(".basic-property-error")).toContainText("Enter a valid phone number");
      expect((await recordProperties()).Phone).toBe("+55 11 90000-0000");
      await phoneInput.fill("+55 44 99999-0000");
      await phoneInput.press("Escape");
      await expect(phoneInput).toHaveValue("+55 11 90000-0000");
      await phoneInput.fill("+55 44 99999-0000");
      await phoneInput.press("Enter");
      await expect.poll(async () => (await recordProperties()).Phone).toBe("+55 44 99999-0000");
      await expect(row.getByRole("link", { name: "Call Phone", exact: true })).toHaveAttribute(
        "href",
        "tel:+5544999990000",
      );

      const notesInput = row.getByLabel("Notes of Project Beta", { exact: true });
      await notesInput.fill("Updated notes");
      await notesInput.blur();
      await expect.poll(async () => (await recordProperties()).Notes).toBe("Updated notes");
      const scoreInput = row.getByLabel("Score of Project Beta", { exact: true });
      await scoreInput.fill("12.5");
      await scoreInput.blur();
      await expect.poll(async () => (await recordProperties()).Score).toBe(12.5);
      const doneInput = row.getByLabel("Done of Project Beta", { exact: true });
      await doneInput.click();
      await expect.poll(async () => (await recordProperties()).Done).toBe(true);
      await expect(doneInput).toBeChecked();
      await doneInput.click();
      await expect.poll(async () => (await recordProperties()).Done).toBe(false);
      await expect(doneInput).not.toBeChecked();

      await row.getByRole("button", { name: "Open", exact: true }).click();
      const peek = page.getByRole("complementary", { name: "Record details" });
      await expect(peek).toBeVisible();
      const peekWebsite = peek.getByLabel(/^Website/);
      await peekWebsite.fill("ftp://example.com");
      await peekWebsite.blur();
      await expect(peek.getByRole("alert")).toContainText("Enter a valid URL starting with http:// or https://.");
      await peek.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page.getByText("Fix the highlighted fields before saving.").last()).toBeVisible();
      expect((await recordProperties()).Website).toBe("https://example.com/updated");
      await peekWebsite.fill("https://example.com/peek");
      await peekWebsite.blur();
      await expect(peek.getByRole("alert")).toHaveCount(0);
      const peekContact = peek.getByLabel(/^Contact/);
      await peekContact.fill("bad@");
      await peekContact.blur();
      await expect(peek.getByRole("alert")).toContainText("Enter a valid email address.");
      await peekContact.fill("peek@example.com");
      await peekContact.blur();
      const peekPhone = peek.getByLabel(/^Phone/);
      await peekPhone.fill("+1 (555) 010-9999");
      await peekPhone.blur();
      await peek.getByRole("button", { name: "Save changes", exact: true }).click();
      await expect(page.getByText("Record saved.").last()).toBeVisible();
      await expect.poll(async () => (await recordProperties()).Website).toBe("https://example.com/peek");
      await expect.poll(async () => (await recordProperties()).Contact).toBe("peek@example.com");
      await expect.poll(async () => (await recordProperties()).Phone).toBe("+1 (555) 010-9999");
      await peek.getByRole("button", { name: "Close panel" }).click();

      await page.goto(`/app/page/${inlinePageId}`);
      await page.locator(".inline-database-table").waitFor({ state: "visible", timeout: 30000 });
      const inlineRow = page
        .locator(".inline-database-table tbody tr", {
          has: page.getByLabel(`Name row ${recordId.slice(-4)}`, { exact: true }),
        })
        .first();
      const inlinePhone = inlineRow.getByLabel(`Phone row ${recordId.slice(-4)}`, { exact: true });
      await inlinePhone.fill("+55 44 98888-7777");
      await inlinePhone.press("Enter");
      await expect.poll(async () => (await recordProperties()).Phone).toBe("+55 44 98888-7777");
      await expect(inlineRow.getByRole("link", { name: "Call Phone", exact: true })).toHaveAttribute(
        "href",
        "tel:+5544988887777",
      );

      const formPage = await context.newPage();
      await formPage.goto(`/f/${formViewId}`, { waitUntil: "domcontentloaded" });
      await formPage.getByRole("heading", { name: `Intake Form ${suffix}` }).waitFor({ state: "visible" });
      await formPage.getByLabel("Name *").fill("Form Response");
      await formPage.getByLabel("Website", { exact: true }).fill("example.com");
      await formPage.getByLabel("Contact", { exact: true }).fill("bad");
      await formPage.getByLabel("Phone", { exact: true }).fill("abc");
      await formPage.getByLabel("Your email (optional)").fill("bad-email");
      await formPage.getByRole("button", { name: "Submit", exact: true }).click();
      await expect(formPage.getByText("Fix the highlighted fields and try again.")).toBeVisible();
      await expect(formPage.locator("#form-field-Website-error")).toContainText(
        "Enter a valid URL starting with http:// or https://.",
      );
      await expect(formPage.locator("#form-field-Contact-error")).toContainText("Enter a valid email address.");
      await expect(formPage.locator("#form-field-Phone-error")).toContainText("Enter a valid phone number");
      await expect(formPage.locator("#form-email-error")).toContainText("Enter a valid email address.");
      await formPage.getByLabel("Website", { exact: true }).fill("https://example.com/form");
      await formPage.getByLabel("Contact", { exact: true }).fill("form@example.com");
      await formPage.getByLabel("Phone", { exact: true }).fill("+55 44 97777-6666");
      await formPage.getByLabel("Your email (optional)").fill("visitor@example.com");
      await formPage.getByLabel("Score", { exact: true }).fill("7.5");
      await formPage.getByRole("button", { name: "Submit", exact: true }).click();
      await expect(formPage.getByText("Response recorded.")).toBeVisible();
      const recordsResponse = await page.request.get(`/api/data-sources/${sourceId}/records?limit=100`);
      const recordsBody = (await recordsResponse.json()) as {
        records: Array<{ properties: Record<string, unknown> }>;
      };
      const submitted = recordsBody.records.find((item) => item.properties.Name === "Form Response");
      expect(submitted?.properties).toMatchObject({
        Website: "https://example.com/form",
        Contact: "form@example.com",
        Phone: "+55 44 97777-6666",
        Score: 7.5,
      });
      await formPage.close();
    } finally {
      await page.request.delete(`/api/views/${formViewId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/pages/${inlinePageId}/permanent`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
      await page.request.delete(`/api/databases/${databaseId}`, {
        headers: { "x-csrf-token": session.csrfToken },
      });
    }
  });
});
