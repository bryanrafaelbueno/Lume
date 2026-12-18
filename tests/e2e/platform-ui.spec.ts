import { expect, test } from "@playwright/test";
import { openDemoApp } from "./helpers";

test.describe("VFY-TC-062/063/064/065/066 - Settings, Admin and Developer Platform in the browser", () => {
  test("settings: tabs, teamspace, group, integration and import/export", async ({ page }) => {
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
      "AI",
      "About",
    ]) {
      await page.locator(".settings-nav").getByRole("button", { name: label }).click();
      await expect(page.locator(".settings-content")).not.toBeEmpty();
    }

    await page.locator(".settings-nav").getByRole("button", { name: "Profile and account" }).click();
    await page.locator("#profile-name").fill("Demo User");
    await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Profile updated.")).toBeVisible();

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

    // Connect an integration
    await page.locator(".settings-nav").getByRole("button", { name: "Integrations" }).click();
    await expect(page.getByRole("heading", { name: "Integrations", exact: true })).toBeVisible();
    await expect(page.getByText("Not configured").first()).toBeVisible();
    const zapierCard = page.locator(".panel", { hasText: "Zapier" });
    await zapierCard.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByText("Zapier connected.")).toBeVisible();
    await expect(page.getByText("Connected apps")).toBeVisible();
    await expect(page.locator(".item-row", { hasText: "Zapier" })).toContainText("Connected");

    // Import/export and about
    await page.locator(".settings-nav").getByRole("button", { name: "Import and export" }).click();
    await expect(page.getByRole("heading", { name: "Import content" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Export workspace" })).toBeVisible();
    await page.locator(".settings-nav").getByRole("button", { name: "About", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Lume", exact: true })).toBeVisible();
  });

  test("workspace icon uploads update the sidebar immediately", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as {
      workspaces: Array<{ id: string; icon: string }>;
    };
    const workspace = ws.workspaces[0]!;
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    try {
      await page.goto("/app/settings");
      await page.locator(".settings-nav").getByRole("button", { name: "Workspace", exact: true }).click();
      await page.getByRole("button", { name: "Change workspace icon" }).click();
      const dialog = page.getByRole("dialog", { name: "Choose workspace icon" });
      await expect(dialog).toBeVisible();
      await dialog
        .getByLabel("Upload custom icon")
        .setInputFiles({ name: "workspace.png", mimeType: "image/png", buffer: png });
      await expect(dialog.locator(".icon-picker-preview .page-custom-icon")).toBeVisible();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      const sidebarIcon = page.locator(".workspace-switcher .page-custom-icon");
      await expect(sidebarIcon).toBeVisible();
      await expect.poll(() => sidebarIcon.getAttribute("src")).toContain("/api/icons/file/");
      await expect
        .poll(() => sidebarIcon.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await page.reload();
      const persisted = page.locator(".workspace-switcher .page-custom-icon");
      await expect(persisted).toBeVisible();
      await expect
        .poll(() => persisted.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
    } finally {
      await page.request.patch(`/api/workspaces/${workspace.id}`, {
        headers: { "x-csrf-token": session.csrfToken },
        data: { icon: workspace.icon },
      });
    }
  });

  test("profile icon uploads update the sidebar and can be reset", async ({ page }) => {
    const session = await openDemoApp(page);
    const me = (await (await page.request.get("/api/auth/me")).json()) as {
      user: { avatarIcon?: string | null };
    };
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    try {
      await page.goto("/app/settings");
      await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
      await page.getByRole("button", { name: "Change profile icon" }).click();
      const dialog = page.getByRole("dialog", { name: "Choose profile icon" });
      await expect(dialog).toBeVisible();
      await dialog
        .getByLabel("Upload custom icon")
        .setInputFiles({ name: "avatar.png", mimeType: "image/png", buffer: png });
      await expect(dialog.locator(".icon-picker-preview .page-custom-icon")).toBeVisible();
      await dialog.getByRole("button", { name: "Use icon" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Profile icon updated.")).toBeVisible();
      const sidebarAvatar = page.locator(".sidebar-footer .avatar");
      await expect(sidebarAvatar).toHaveClass(/avatar-with-icon/);
      const sidebarImage = sidebarAvatar.locator("img.page-custom-icon");
      await expect(sidebarImage).toBeVisible();
      await expect.poll(() => sidebarImage.getAttribute("src")).toContain("/api/icons/file/");
      await expect
        .poll(() => sidebarImage.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await page.reload();
      const persisted = page.locator(".sidebar-footer .avatar img.page-custom-icon");
      await expect(persisted).toBeVisible();
      await expect
        .poll(() => persisted.evaluate((element: HTMLImageElement) => element.naturalWidth))
        .toBeGreaterThan(0);
      await page.goto("/app/settings");
      await page.getByRole("button", { name: "Reset profile icon" }).click();
      await expect(page.getByText("Profile icon reset.")).toBeVisible();
      await expect(page.locator(".sidebar-footer .avatar.avatar-with-icon")).toHaveCount(0);
    } finally {
      await page.request.patch("/api/users/me", {
        headers: { "x-csrf-token": session.csrfToken },
        data: { avatarIcon: me.user.avatarIcon ?? null },
      });
    }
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
    await expect(page.getByRole("heading", { name: "Identity Provider (SAML 2.0)" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Configure test IdP" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Domains" }).click();
    await expect(page.getByRole("button", { name: "Verify via DNS" })).toHaveCount(0);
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
