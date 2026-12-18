import { expect, test } from "@playwright/test";
import { chooseSelectMenu, uniqueEmail } from "./helpers";

test.describe("VFY-TC-043/044/046/051/071 - Onboarding, workspace, editor, slash, sharing and trash", () => {
  test("free signup, workspace creation, page, slash command, persistence, public link and trash", async ({
    page,
    context,
  }) => {
    const email = uniqueEmail("e2e-onboarding");
    await page.goto("/app");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.getByRole("button", { name: "Create an account" }).click();
    await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();
    await page.locator("#auth-email").fill(email);
    await page.locator("#auth-name").fill("E2E Person");
    await page.locator("#auth-password").fill("StrongPass123");
    await page.locator("button[type=submit]").click();

    await expect(page.getByRole("heading", { name: "Create your first workspace" })).toBeVisible();
    await page.locator("#first-ws").fill("E2E Workspace");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByRole("heading", { name: "Start with a blank page" })).toBeVisible();
    await expect(page.getByText("E2E Workspace").first()).toBeVisible();

    // Create page from the topbar
    await page
      .locator(".topbar")
      .getByRole("button", { name: /New page/ })
      .click();
    await expect(page).toHaveURL(/\/app\/page\//);
    const pageId = page.url().split("/").pop()!;
    const titleInput = page.getByLabel("Page title");
    await titleInput.fill("E2E Page");
    await titleInput.blur();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect(page.getByText("Saved", { exact: true })).toBeHidden({ timeout: 7000 });

    // First block and Enter creates a new block
    const firstBlock = page.locator(".block-editable").first();
    await firstBlock.click();
    await page.keyboard.type("First E2E paragraph");
    await page.keyboard.press("Enter");
    await expect(page.locator(".block-editable")).toHaveCount(2);

    // Slash command: / + filter + Enter turns it into heading 1
    await expect(page.locator(".block-editable").nth(1)).toBeFocused();
    await page.keyboard.type("/");
    const slashFilter = page.getByLabel("Filter commands");
    await expect(slashFilter).toBeVisible();
    await slashFilter.fill("Heading 1");
    await slashFilter.press("Enter");
    const heading = page.locator(".block-heading-1");
    await expect(heading).toBeVisible();
    await heading.click();
    await page.keyboard.type("E2E Heading");
    await page.locator(".page-title-input").click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.waitForTimeout(700);

    // Persistence after reload and navigation from sidebar
    await page.reload();
    await expect(page.getByLabel("Page title")).toHaveValue("E2E Page");
    await expect(page.locator(".block-heading-1")).toContainText("E2E Heading");
    await expect(page.locator(".block-editable").first()).toContainText("First E2E paragraph");
    await expect(page.locator(".sidebar .page-tree-item", { hasText: "E2E Page" })).toBeVisible();

    // Favorite
    await page.getByRole("button", { name: "Favorite", exact: true }).click();
    await expect(page.getByRole("button", { name: "Favorited", exact: true })).toBeVisible();

    // Share via public link and open in another tab
    await page.getByRole("button", { name: /Share/ }).click();
    const dialog = page.getByRole("dialog", { name: "Share page" });
    await expect(dialog).toBeVisible();
    await chooseSelectMenu(page, dialog, "General access", "Anyone with the link");
    const publicCode = dialog.locator("code").first();
    await expect(publicCode).toContainText("/p/");
    const publicUrl = (await publicCode.textContent())!.trim();
    const publicPage = await context.newPage();
    await publicPage.goto(publicUrl);
    await expect(publicPage.getByRole("heading", { level: 1 })).toContainText("E2E Page");
    await expect(publicPage.getByText("First E2E paragraph")).toBeVisible();
    await expect(publicPage.getByText("Made with Lume Workspace")).toBeVisible();
    await publicPage.close();
    await dialog.getByRole("button", { name: "Close" }).click();

    // Delete to trash and restore
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: /Delete/ }).click();
    const trashConfirm = page.getByRole("dialog", { name: "Move to trash" });
    await expect(trashConfirm).toBeVisible();
    await trashConfirm.getByRole("button", { name: "Move to trash", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/trash$/);
    await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();
    await expect(page.getByText("E2E Page").first()).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByText("Page restored.")).toBeVisible();
    await expect(page.locator(".sidebar .page-tree-item", { hasText: "E2E Page" })).toBeVisible();

    // /app reopens directly on the last visited page (even after restart)
    await page.locator(".sidebar .brand").click();
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    await expect(page.getByLabel("Page title")).toHaveValue("E2E Page");
    await page.goto("/app");
    await expect(page).toHaveURL(new RegExp(`/app/page/${pageId}$`));
    await expect(page.getByLabel("Page title")).toHaveValue("E2E Page");
  });
});
