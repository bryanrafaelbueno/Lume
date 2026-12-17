import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-062/063/064/065/066 - Settings, Admin and Developer Platform in the browser", () => {
  test("settings: tabs, teamspace, group, sandbox integration and import/export", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    for (const label of [
      "Profile and account",
      "Workspace",
      "Members and invitations",
      "Teamspaces",
      "Groups",
      "Integrations",
      "Import and export",
      "AI (optional)",
      "About (open source)",
    ]) {
      await page.locator(".settings-nav").getByRole("button", { name: label }).click();
      await expect(page.locator(".settings-content")).not.toBeEmpty();
    }

    // Teamspace
    await page.locator(".settings-nav").getByRole("button", { name: "Teamspaces" }).click();
    await page.getByLabel("Teamspace name").fill("E2E Team");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByText("E2E Team").first()).toBeVisible();

    // Group
    await page.locator(".settings-nav").getByRole("button", { name: "Groups" }).click();
    await page.locator("#grp-name").fill("E2E Group");
    await page.getByRole("button", { name: "Create group" }).click();
    await expect(page.getByText("E2E Group").first()).toBeVisible();

    // Integration in sandbox mode
    await page.locator(".settings-nav").getByRole("button", { name: "Integrations" }).click();
    await expect(page.getByRole("heading", { name: "Integrations catalog" })).toBeVisible();
    await page
      .locator("section.card", { hasText: "Integrations catalog" })
      .getByRole("button", { name: "Connect", exact: true })
      .first()
      .click();
    await expect(page.getByText(/connected\./).first()).toBeVisible();
    await expect(page.getByText(/sandbox/).first()).toBeVisible();

    // Import/export and about
    await page.locator(".settings-nav").getByRole("button", { name: "Import and export" }).click();
    await expect(page.getByRole("heading", { name: "Import content" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Export workspace" })).toBeVisible();
    await page.locator(".settings-nav").getByRole("button", { name: "About (open source)" }).click();
    await expect(page.getByRole("heading", { name: "Lume", exact: true })).toBeVisible();
  });

  test("admin: all enterprise sections and test IdP", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/admin");
    await expect(page.getByRole("heading", { name: "Administration & Security" })).toBeVisible();
    const tabs = page.getByRole("tablist", { name: "Admin sections" }).getByRole("tab");
    const count = await tabs.count();
    for (let index = 0; index < count; index += 1) {
      await tabs.nth(index).click();
      await expect(page.locator("#main-content")).not.toBeEmpty();
    }
    await page.getByRole("tab", { name: "SSO / SAML" }).click();
    await page.getByRole("button", { name: "Configure test IdP" }).click();
    await expect(page.getByRole("heading", { name: "Test signed SAML assertion" })).toBeVisible();
    await page.getByLabel("Test assertion email").fill(process.env.LUME_E2E_DEMO_EMAIL ?? "e2e@lume.local");
    await page.getByRole("button", { name: "Generate SAMLResponse" }).click();
    await expect(page.getByLabel("Test SAMLResponse")).toBeVisible();
    await page.getByRole("tab", { name: "Compliance posture" }).click();
    await expect(page.getByText(/Certifications/).first()).toBeVisible();
    await page.getByRole("tab", { name: "Audit log & SIEM" }).click();
    await page.getByRole("button", { name: "Verify chain integrity" }).click();
    await expect(page.getByText(/Chain intact/)).toBeVisible();
  });

  test("developer platform: tokens, webhooks, OAuth, workers, custom blocks, jobs and docs", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/developers");
    await expect(page.getByRole("heading", { name: "Developer platform" })).toBeVisible();
    const tabs = page.locator(".tabs").first().getByRole("tab");
    const count = await tabs.count();
    for (let index = 0; index < count; index += 1) {
      await tabs.nth(index).click();
      await expect(page.locator("#main-content")).not.toBeEmpty();
    }
    await page.getByRole("tab", { name: "Tokens & API" }).click();
    await page.getByLabel("Token name").fill("E2E Token");
    await page.getByRole("button", { name: "Create token" }).click();
    await expect(page.getByText(/Token \(shown only once\)/)).toBeVisible();
    await expect(page.getByText("E2E Token").first()).toBeVisible();
    await page.getByRole("tab", { name: "OpenAPI · SDK · CLI · MCP" }).click();
    await expect(page.getByRole("heading", { name: "OpenAPI 3.1" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "MCP (Streamable HTTP)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Web Clipper" })).toBeVisible();
  });
});
