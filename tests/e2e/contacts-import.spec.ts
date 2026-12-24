import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - workspace contacts", () => {
  test("adds, searches, imports and deletes workspace contacts", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("contacts-e2e"), "Contacts E2E User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `Contacts E2E ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=members");
      await expect(page.getByRole("tab", { name: "Members", exact: true })).toHaveAttribute("aria-selected", "true");
      await page.getByRole("tab", { name: "Contacts", exact: true }).click();
      await expect(page.getByRole("tab", { name: "Contacts", exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(page).toHaveURL(/people=contacts/);
      await expect(page.getByText("No contacts yet", { exact: true })).toBeVisible();

      await page.getByLabel("Contact name").fill("Ada Lovelace");
      await page.getByLabel("Contact email").fill("Ada@Example.com");
      await page.getByLabel("Contact phone").fill("+1 555 0100");
      await page.getByLabel("Contact company").fill("Analytical Engines");
      await page.getByRole("button", { name: "Add contact", exact: true }).click();
      await expect(page.getByText("Ada Lovelace", { exact: true })).toBeVisible();
      await expect(page.getByText("ada@example.com · +1 555 0100")).toBeVisible();
      await expect(page.getByText("Analytical Engines", { exact: true })).toBeVisible();

      await page.getByLabel("Search contacts").fill("analytic");
      await expect(page.getByText("Ada Lovelace", { exact: true })).toBeVisible();
      await page.getByLabel("Search contacts").fill("no-such-contact");
      await expect(page.getByText("No contacts found", { exact: true })).toBeVisible();
      await page.getByLabel("Search contacts").fill("");

      await page
        .getByRole("textbox", { name: "Contact CSV", exact: true })
        .fill(
          [
            "name,email,phone,company",
            "Grace Hopper,grace@example.com,+1 555 0101,Navy",
            "Ada Lovelace,ada@example.com,,Duplicate",
            "Bad Row,bad-email,,Bad",
          ].join("\n"),
        );
      await page.getByRole("button", { name: "Import contacts", exact: true }).click();
      await expect(
        page.getByText("Imported 1 contact(s). Skipped 2 duplicate or invalid row(s).", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("Grace Hopper", { exact: true })).toBeVisible();
      await expect(page.getByText("grace@example.com · +1 555 0101")).toBeVisible();

      await page.getByLabel("Contact CSV file").setInputFiles({
        name: "contacts.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("name,email\nLinus Torvalds,linus@example.com\n"),
      });
      await expect(page.getByRole("textbox", { name: "Contact CSV", exact: true })).toHaveValue(/Linus Torvalds/);
      await page.getByRole("button", { name: "Import contacts", exact: true }).click();
      await expect(page.getByText("Imported 1 contact(s).", { exact: true }).first()).toBeVisible();
      await expect(page.getByText("Linus Torvalds", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "Delete Grace Hopper", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Delete contact" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(page.getByText("Grace Hopper", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Ada Lovelace", { exact: true })).toBeVisible();
      await expect(page.getByText("Linus Torvalds", { exact: true })).toBeVisible();

      await page.getByRole("tab", { name: "Members", exact: true }).click();
      await expect(page.getByText("Invite person", { exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
