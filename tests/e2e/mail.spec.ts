import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { type FakeImapServer, type FakeSmtpServer, startFakeImapServer, startFakeSmtpServer } from "./fakeMailServers";
import { openDemoApp } from "./helpers";

let imap: FakeImapServer;
let smtp: FakeSmtpServer;

test.beforeAll(async () => {
  imap = await startFakeImapServer();
  smtp = await startFakeSmtpServer();
});

test.afterAll(async () => {
  await imap.close();
  await smtp.close();
});

test.describe("Lume Mail - IMAP/SMTP account (backend + UI + axe)", () => {
  test("connects IMAP/SMTP, syncs, searches, reads, stars, archives, sends, saves draft, deletes/restores and disconnects", async ({
    page,
  }) => {
    await openDemoApp(page);
    await page.goto("/app/mail");
    await expect(page.getByRole("heading", { name: "Lume Mail" })).toBeVisible();
    await expect(page.getByText("FUN-095")).toHaveCount(0);

    await page.getByRole("button", { name: "Connect IMAP/SMTP" }).click();
    const connectDialog = page.getByRole("dialog", { name: "Connect IMAP/SMTP email" });
    await expect(connectDialog).toBeVisible();
    await connectDialog.getByLabel("Email address").fill("e2e-mail@example.test");
    await connectDialog.getByLabel("Display name (optional)").fill("E2E Mail");
    await connectDialog.getByLabel("IMAP server").fill("127.0.0.1");
    await connectDialog.getByLabel("IMAP port").fill(String(imap.port));
    await connectDialog.getByLabel(/Use TLS\/SSL for IMAP/).uncheck();
    await connectDialog.getByLabel("SMTP server").fill("127.0.0.1");
    await connectDialog.getByLabel("SMTP port").fill(String(smtp.port));
    await connectDialog.getByLabel(/Use TLS\/SSL for SMTP/).uncheck();
    await connectDialog.getByLabel("Password or app password").fill("e2e-app-password");
    await connectDialog.getByRole("button", { name: "Connect account" }).click();
    await expect(connectDialog).toBeHidden();
    await expect(page.getByText("IMAP account connected.")).toBeVisible();
    await expect(page.getByText("e2e-mail@example.test").first()).toBeVisible();

    await page.locator(".mail-page").getByRole("button", { name: "Sync", exact: true }).click();
    await expect(page.getByText("3 message(s) synced.")).toBeVisible();
    await expect(page.getByText("Welcome to Lume Mail").first()).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""))).toEqual([]);

    // Search
    await page.getByLabel("Search emails").fill("roadmap");
    await page.locator(".mail-page").getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Quarterly roadmap review").first()).toBeVisible();
    await page.getByText("Quarterly roadmap review").first().click();
    const plainDialog = page.getByRole("dialog", { name: "Quarterly roadmap review" });
    await expect(plainDialog).toBeVisible();
    const plainFrame = plainDialog.frameLocator('iframe[title="Email HTML content"]');
    await expect(plainFrame.getByText("Can we review the roadmap on Friday at 2 PM?")).toBeVisible();
    await expect(plainFrame.getByRole("link", { name: "https://example.test/roadmap" })).toHaveAttribute(
      "href",
      "https://example.test/roadmap",
    );
    await expect(plainFrame.getByRole("link", { name: "https://example.test/meet" })).toHaveAttribute(
      "href",
      "https://example.test/meet",
    );
    await page.keyboard.press("Escape");
    await expect(plainDialog).toBeHidden();
    await page.getByLabel("Search emails").fill("");
    await page.locator(".mail-page").getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("Welcome to Lume Mail").first()).toBeVisible();

    // Open, star and archive
    await page.getByText("Welcome to Lume Mail").first().click();
    const dialog = page.getByRole("dialog", { name: "Welcome to Lume Mail" });
    await expect(dialog).toBeVisible();
    const emailFrame = dialog.frameLocator('iframe[title="Email HTML content"]');
    await expect(emailFrame.getByRole("heading", { name: "Welcome to Lume Mail" })).toBeVisible();
    await expect(emailFrame.getByRole("link", { name: "Start here" })).toHaveAttribute(
      "href",
      "https://example.test/start",
    );
    await expect(dialog.locator(".mail-html-frame")).toHaveAttribute("sandbox", /allow-same-origin/);
    await expect(dialog.locator(".mail-html-frame")).not.toHaveAttribute("sandbox", /allow-scripts/);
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

    // Compose and send through SMTP
    await page.getByRole("button", { name: "New email" }).click();
    const compose = page.getByRole("dialog", { name: "New email" });
    await compose.getByLabel("To").fill("client@example.com");
    await compose.getByLabel("Subject").fill("Lume proposal");
    await compose.getByLabel("Message").fill("Here is the proposal for the Lume workspace.");
    await compose.getByRole("button", { name: /Send/ }).click();
    await expect(compose).toBeHidden();
    await expect(page.getByText("Lume proposal").first()).toBeVisible();
    await expect.poll(() => smtp.messages.some((message) => message.includes("Subject: Lume proposal"))).toBe(true);
    expect(smtp.messages.some((message) => message.includes("client@example.com"))).toBe(true);

    // Draft via New email -> Save draft
    await page.getByRole("button", { name: "New email" }).click();
    const compose2 = page.getByRole("dialog", { name: "New email" });
    await compose2.getByLabel("To").fill("draft@example.com");
    await compose2.getByLabel("Subject").fill("E2E Draft");
    await compose2.getByLabel("Message").fill("E2E draft content");
    await compose2.getByRole("button", { name: "Save draft" }).click();
    await expect(compose2).toBeHidden();
    await expect(page.getByText("E2E Draft").first()).toBeVisible();

    // Disconnect the account for this user
    await page.getByRole("button", { name: "Disconnect e2e-mail@example.test" }).click();
    const disconnectDialog = page.getByRole("dialog", { name: "Disconnect account" });
    await expect(disconnectDialog).toBeVisible();
    await disconnectDialog.getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(page.getByText("IMAP account disconnected.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Connect an email account" })).toBeVisible();
    await expect(page.getByText("e2e-mail@example.test")).toHaveCount(0);
  });
});
