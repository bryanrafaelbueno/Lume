import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("FUN-095 - Lume Mail standalone (backend + UI + axe)", () => {
  test("connects Gmail sandbox, syncs, searches, reads, stars, archives, sends, saves draft and deletes/restores", async ({
    page,
  }) => {
    await openDemoApp(page);
    await page.goto("/app/mail");
    await expect(page.getByRole("heading", { name: "Lume Mail" })).toBeVisible();
    await page.getByRole("button", { name: "Gmail sandbox" }).click();
    await expect(page.getByText(/Gmail connected in sandbox mode/)).toBeVisible();
    await expect(page.getByText("Welcome to Lume Mail").first()).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);

    // Search
    await page.getByLabel("Search emails").fill("roadmap");
    await page.locator(".mail-page").getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Quarterly roadmap review").first()).toBeVisible();
    await page.getByLabel("Search emails").fill("");
    await page.locator(".mail-page").getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Welcome to Lume Mail").first()).toBeVisible();

    // Open, star and archive
    await page.getByText("Welcome to Lume Mail").first().click();
    const dialog = page.getByRole("dialog", { name: "Welcome to Lume Mail" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Star", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Unstar", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: /Archive/ }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: /Archive/ }).click();
    await expect(page.getByText("Welcome to Lume Mail").first()).toBeVisible();

    // Delete and restore
    await page.getByText("Welcome to Lume Mail").first().click();
    const dialog2 = page.getByRole("dialog", { name: "Welcome to Lume Mail" });
    await dialog2.getByRole("button", { name: /^Delete$/ }).click();
    await expect(dialog2).toBeHidden();
    await page.getByRole("button", { name: /Trash/ }).click();
    await expect(page.getByText("Welcome to Lume Mail").first()).toBeVisible();
    await page.getByText("Welcome to Lume Mail").first().click();
    await page.getByRole("dialog", { name: "Welcome to Lume Mail" }).getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("dialog", { name: "Welcome to Lume Mail" })).toBeHidden();

    // Compose and send
    await page.getByRole("button", { name: "New email" }).click();
    const compose = page.getByRole("dialog", { name: "New email" });
    await compose.getByLabel("To").fill("client@example.com");
    await compose.getByLabel("Subject").fill("Lume proposal");
    await compose.getByLabel("Message").fill("Here is the proposal for the Lume workspace.");
    await compose.getByRole("button", { name: /Send/ }).click();
    await expect(compose).toBeHidden();
    await expect(page.getByText("Lume proposal").first()).toBeVisible();

    // Draft via New email -> Save draft
    await page.getByRole("button", { name: "New email" }).click();
    const compose2 = page.getByRole("dialog", { name: "New email" });
    await compose2.getByLabel("To").fill("draft@example.com");
    await compose2.getByLabel("Subject").fill("E2E Draft");
    await compose2.getByLabel("Message").fill("E2E draft content");
    await compose2.getByRole("button", { name: "Save draft" }).click();
    await expect(compose2).toBeHidden();
    await expect(page.getByText("E2E Draft").first()).toBeVisible();
  });
});
