import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, openDemoApp } from "./helpers";

test.describe("VFY-TC-062/063/064/065/066 - Settings, Admin and Developer Platform in the browser", () => {
  test("settings: tabs, teamspace, group and import/export", async ({ page }) => {
    await openDemoApp(page);
    await page.goto("/app/settings");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    for (const label of [
      "Profile and account",
      "Workspace",
      "Members and invitations",
      "Teamspaces",
      "Groups",
      "Import and export",
      "AI",
      "Connections",
      "About",
    ]) {
      await page.locator(".settings-nav").getByRole("button", { name: label }).click();
      await expect(page.locator(".settings-content")).not.toBeEmpty();
    }

    await page.locator(".settings-nav").getByRole("button", { name: "Profile and account" }).click();
    await page.locator("#profile-name").fill("Lume User");
    await page.locator(".settings-save-bar").getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Profile updated.")).toBeVisible();

    // MFA setup opens an in-app popup with a QR code, readable blocks and a 6-digit code input.
    await page.getByRole("button", { name: "Set up MFA" }).click();
    const mfaDialog = page.getByRole("dialog", { name: "Set up two-factor authentication" });
    await expect(mfaDialog).toBeVisible();
    const mfaQr = mfaDialog.getByRole("img", { name: "QR code for two-factor authentication setup" });
    await expect(mfaQr).toBeVisible();
    await expect(mfaQr).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);
    await expect.poll(() => mfaQr.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
    const mfaIntro = mfaDialog.locator(".mfa-setup-details > p").first();
    const mfaSecret = mfaDialog.locator("#mfa-secret-code");
    const mfaUrl = mfaDialog.locator("#mfa-setup-url");
    await expect(mfaSecret).toBeVisible();
    await expect(mfaUrl).toContainText("otpauth://");
    const introBox = await mfaIntro.boundingBox();
    const secretBox = await mfaSecret.boundingBox();
    const urlBox = await mfaUrl.boundingBox();
    expect(introBox && secretBox && urlBox).toBeTruthy();
    expect(secretBox!.y).toBeGreaterThanOrEqual(introBox!.y + introBox!.height - 1);
    expect(urlBox!.y).toBeGreaterThanOrEqual(secretBox!.y + secretBox!.height - 1);
    await expect(mfaUrl).toHaveCSS("display", "block");
    await expect(mfaUrl).toHaveCSS("white-space", "pre-wrap");
    await expect(mfaDialog.getByLabel("6-digit code")).toBeFocused();
    await mfaDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(mfaDialog).toBeHidden();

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
      await expect.poll(() => sidebarImage.evaluate((element) => getComputedStyle(element).objectFit)).toBe("cover");
      const avatarBox = await sidebarAvatar.boundingBox();
      const imageBox = await sidebarImage.boundingBox();
      expect(avatarBox && imageBox).toBeTruthy();
      expect(Math.abs((imageBox?.width ?? 0) - (avatarBox?.width ?? 0))).toBeLessThanOrEqual(1);
      expect(Math.abs((imageBox?.height ?? 0) - (avatarBox?.height ?? 0))).toBeLessThanOrEqual(1);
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

  test("connections settings connects apps with OAuth, manages AI connectors and outbound MCP", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    const oauthPort = Number(process.env.LUME_E2E_OAUTH_PORT ?? 8798);
    let mcpAuthHeader = "";
    const oauthServer = http.createServer((req, res) => {
      const origin = `http://127.0.0.1:${oauthPort}`;
      const url = new URL(req.url ?? "/", origin);
      const redirectWithCode = (code: string) => {
        const redirectUri = url.searchParams.get("redirect_uri") ?? "";
        const state = url.searchParams.get("state") ?? "";
        const target = new URL(redirectUri);
        target.searchParams.set("code", code);
        target.searchParams.set("state", state);
        res.writeHead(302, { location: target.toString() });
        res.end();
      };
      if (req.method === "GET" && url.pathname === "/github/authorize") {
        redirectWithCode("e2e-github-code");
        return;
      }
      if (req.method === "POST" && url.pathname === "/github/token") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ access_token: "e2e-github-access", scope: "repo,read:user,user:email" }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/github/api/user") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ login: "e2e-octo", email: null, name: "E2E Octo" }));
        return;
      }
      if (req.method === "GET" && url.pathname === "/github/api/user/emails") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify([{ email: "e2e-github@example.com", primary: true, verified: true }]));
        return;
      }
      if (req.method === "GET" && url.pathname === "/figma/authorize") {
        redirectWithCode("e2e-figma-code");
        return;
      }
      if (req.method === "POST" && url.pathname === "/figma/token") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: "e2e-figma-access",
            refresh_token: "e2e-figma-refresh",
            expires_in: 5_184_000,
          }),
        );
        return;
      }
      if (req.method === "GET" && url.pathname === "/figma/api/v1/me") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "e2e-figma", email: "e2e-figma@example.com", handle: "e2e-figma" }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
    await new Promise<void>((resolve) => oauthServer.listen(oauthPort, "127.0.0.1", () => resolve()));
    const mcpServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += String(chunk)));
      req.on("end", () => {
        mcpAuthHeader = req.headers.authorization ?? "";
        const payload = JSON.parse(body || "{}") as {
          id?: unknown;
          method?: string;
          params?: { arguments?: Record<string, unknown> };
        };
        if (payload.method === "notifications/initialized") {
          res.writeHead(202, { "mcp-session-id": "e2e-session" });
          res.end();
          return;
        }
        let result: unknown = {};
        if (payload.method === "initialize") {
          result = {
            protocolVersion: "2025-03-26",
            serverInfo: { name: "e2e-mcp", version: "1.0.0" },
            capabilities: {},
          };
        } else if (payload.method === "tools/list") {
          result = {
            tools: [
              {
                name: "echo",
                description: "Echo a message",
                inputSchema: { type: "object", properties: { message: { type: "string" } } },
              },
            ],
          };
        } else if (payload.method === "tools/call") {
          result = { content: [{ type: "text", text: `Echo: ${String(payload.params?.arguments?.message ?? "")}` }] };
        }
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "e2e-session" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: payload.id ?? null, result }));
      });
    });
    await new Promise<void>((resolve) => mcpServer.listen(0, "127.0.0.1", () => resolve()));
    const mcpPort = (mcpServer.address() as AddressInfo).port;
    await page.goto("/app/settings?tab=connections");
    await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "App integrations" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI search connectors" })).toBeVisible();
    const githubCard = page.locator(".connection-card", { hasText: "Create GitHub issues" });
    const figmaCard = page.locator(".connection-card", { hasText: "Read Figma file metadata" });
    const zendeskCard = page.locator(".connection-card", { hasText: "Search Zendesk tickets" });
    await expect(githubCard).toContainText("Ready to connect");
    await expect(
      page.getByText("Server setup: LUME_GOOGLE_CLIENT_ID, LUME_GOOGLE_CLIENT_SECRET.").first(),
    ).toBeVisible();
    await expect(page.getByText(/Connecting GitHub, Google, Figma or Zendesk also enables/).first()).toBeVisible();
    await expect(page.getByText(/Connecting any supported app also enables its AI search source/)).toBeVisible();
    await expect(page.getByText(/Sources Lume AI can search in Chat and Connected search/)).toBeVisible();
    await expect(githubCard).toContainText("Used by AI search for repos, issues and pull requests");
    await expect(page.locator(".connection-card", { hasText: "Read Figma file metadata" })).toContainText(
      "AI search for shared Figma file links",
    );

    try {
      await githubCard.getByRole("button", { name: "Connect GitHub", exact: true }).click();
      await expect(page).toHaveURL(/\/app\/settings\?tab=connections/);
      await expect(page.getByText("GitHub connected.", { exact: true }).last()).toBeVisible();
      await expect(githubCard).toContainText("Account connected");
      await expect(githubCard).toContainText("Signed in as e2e-github@example.com");
      await expect(githubCard).toContainText("AI search enabled: GitHub");
      await expect(page.locator(".connection-row", { hasText: "GitHub search" })).toContainText("Live search enabled");
      const integrationRow = githubCard.locator(".connection-row").first();
      await expect(integrationRow).toContainText("Connected");

      await page.goto("/app/ai");
      await expect(page.getByText(/Personal AI can search your connected apps:/)).toContainText("GitHub");
      await page.goto("/app/settings?tab=connections");
      await expect(githubCard).toContainText("AI search enabled: GitHub");
      await expect(githubCard.locator(".connection-row").first()).toContainText("Connected");

      await integrationRow.getByRole("button", { name: "Configure GitHub", exact: true }).click();
      const configureDialog = page.getByRole("dialog", { name: "Configure GitHub" });
      await expect(configureDialog).toBeVisible();
      await configureDialog.getByLabel("Default repository (owner/repo)").fill("team/repo");
      await configureDialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(configureDialog).toBeHidden();
      await expect(page.getByText("GitHub settings saved.")).toBeVisible();
      await expect(integrationRow).toContainText("team/repo");

      const previousViewport = page.viewportSize();
      await page.setViewportSize({ width: 720, height: 900 });
      const narrowLayout = await integrationRow.evaluate((row) => {
        const main = row.querySelector(".connection-row-main")?.getBoundingClientRect();
        const footer = row.querySelector(".connection-row-footer")?.getBoundingClientRect();
        const rowRect = row.getBoundingClientRect();
        const buttons = [...row.querySelectorAll(".connection-row-actions button")].map((button) =>
          button.getBoundingClientRect(),
        );
        return {
          main,
          footer,
          rowRect,
          buttons,
          viewportWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
        };
      });
      expect(narrowLayout.main).toBeTruthy();
      expect(narrowLayout.footer).toBeTruthy();
      expect(narrowLayout.footer!.top).toBeGreaterThanOrEqual(narrowLayout.main!.bottom - 1);
      expect(narrowLayout.main!.width).toBeGreaterThan(narrowLayout.rowRect.width - 30);
      expect(narrowLayout.scrollWidth).toBeLessThanOrEqual(narrowLayout.viewportWidth + 1);
      for (const button of narrowLayout.buttons) {
        expect(button.left).toBeGreaterThanOrEqual(narrowLayout.rowRect.left - 1);
        expect(button.right).toBeLessThanOrEqual(narrowLayout.rowRect.right + 1);
      }
      if (previousViewport) await page.setViewportSize(previousViewport);

      await integrationRow.getByRole("button", { name: "Disconnect", exact: true }).click();
      await expect(page.getByText("GitHub disconnected.")).toBeVisible();
      await expect(integrationRow).toContainText("Disconnected");
      await integrationRow.getByRole("button", { name: "Reconnect", exact: true }).click();
      await expect(page.getByText("GitHub connected.").last()).toBeVisible();
      await expect(integrationRow).toContainText("Connected");

      await figmaCard.getByRole("button", { name: "Connect Figma", exact: true }).click();
      await expect(page.getByText("Figma connected.", { exact: true }).last()).toBeVisible();
      await expect(figmaCard).toContainText("Signed in as e2e-figma@example.com");
      await expect(figmaCard).toContainText("AI search enabled: Figma");
      await expect(page.locator(".connection-row", { hasText: "Figma search" })).toContainText("Live search enabled");
      await expect(figmaCard.locator(".connection-row").first()).toContainText("Connected");

      await page.getByRole("button", { name: "Connect GitHub AI connector" }).click();
      const aiDialog = page.getByRole("dialog", { name: "Add AI connector" });
      await expect(aiDialog).toBeVisible();
      await expect(aiDialog.getByRole("combobox", { name: "AI connector provider" })).toContainText("GitHub");
      await aiDialog.getByLabel("Connector name").fill("E2E GitHub AI");
      await aiDialog.getByRole("button", { name: "Add connector" }).click();
      await expect(aiDialog).toBeHidden();
      await expect(page.getByText("AI connector connected.")).toBeVisible();
      const connectorRow = page.locator(".connection-row", { hasText: "E2E GitHub AI" });
      await expect(connectorRow).toContainText("Live search enabled");
      const contentSwitch = connectorRow.getByRole("switch", { name: "Read content for E2E GitHub AI" });
      await expect(contentSwitch).toHaveAttribute("aria-checked", "true");
      await expect(connectorRow).toContainText("Full content");
      await contentSwitch.click();
      await expect(page.getByText("E2E GitHub AI set to metadata only.")).toBeVisible();
      await expect(contentSwitch).toHaveAttribute("aria-checked", "false");
      await expect(connectorRow).toContainText("Metadata only");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/ai/connectors`);
          const body = (await response.json()) as {
            connectors: Array<{ name: string; config: Record<string, unknown> }>;
          };
          return body.connectors.find((connector) => connector.name === "E2E GitHub AI")?.config?.readContent;
        })
        .toBe(false);
      await contentSwitch.click();
      await expect(page.getByText("Content access enabled for E2E GitHub AI.")).toBeVisible();
      await expect(contentSwitch).toHaveAttribute("aria-checked", "true");
      await expect(connectorRow).toContainText("Full content");
      await connectorRow.getByRole("button", { name: "Disconnect", exact: true }).click();
      await expect(page.getByText("E2E GitHub AI disconnected.")).toBeVisible();
      await expect(connectorRow).toContainText("Disconnected");
      await connectorRow.getByRole("button", { name: "Reconnect", exact: true }).click();
      await expect(page.getByText("E2E GitHub AI connected.")).toBeVisible();
      await connectorRow.getByRole("button", { name: "Remove E2E GitHub AI", exact: true }).click();
      await expect(page.getByText("E2E GitHub AI removed.")).toBeVisible();
      await expect(page.locator(".connection-row", { hasText: "E2E GitHub AI" })).toHaveCount(0);

      await page.getByRole("button", { name: "Add MCP connection", exact: true }).click();
      const mcpDialog = page.getByRole("dialog", { name: "Add MCP connection" });
      await expect(mcpDialog).toBeVisible();
      await mcpDialog.getByLabel("Connection name").fill("E2E MCP");
      await mcpDialog.getByLabel("Server URL").fill(`http://127.0.0.1:${mcpPort}/mcp`);
      await mcpDialog.getByLabel("Bearer token (optional)").fill("mcp-e2e-token");
      await mcpDialog.getByRole("button", { name: "Add connection" }).click();
      await expect(mcpDialog).toBeHidden();
      await expect(page.getByText("MCP connection added.")).toBeVisible();
      const mcpCard = page.locator(".connection-card", { hasText: "E2E MCP" });
      await expect(mcpCard).toContainText("Bearer token stored");
      await expect(mcpCard).toContainText("0 tool(s)");
      await mcpCard.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(page.getByText("MCP connection connected.")).toBeVisible();
      await expect(mcpCard).toContainText("1 tool(s)");
      await expect.poll(() => mcpAuthHeader).toBe("Bearer mcp-e2e-token");
      await mcpCard.getByRole("button", { name: "Run echo", exact: true }).click();
      const toolDialog = page.getByRole("dialog", { name: "Run echo" });
      await expect(toolDialog).toBeVisible();
      await toolDialog.getByLabel("Arguments (JSON)").fill('{"message":"hello MCP"}');
      await toolDialog.getByRole("button", { name: "Run tool" }).click();
      await expect(toolDialog.locator("pre")).toContainText("Echo: hello MCP");
      await toolDialog.getByRole("button", { name: "Close", exact: true }).last().click();
      await mcpCard.getByRole("button", { name: "Remove MCP E2E MCP", exact: true }).click();
      await expect(page.getByText("E2E MCP removed.")).toBeVisible();
      await expect(page.locator(".connection-card", { hasText: "E2E MCP" })).toHaveCount(0);

      await page.route("**/api/oauth/zendesk/start**", (route) =>
        route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<title>Zendesk Redirect</title><h1>Zendesk Redirect</h1>",
        }),
      );
      await zendeskCard.getByRole("button", { name: "Connect Zendesk", exact: true }).click();
      const zendeskDialog = page.getByRole("dialog", { name: "Connect Zendesk" });
      await expect(zendeskDialog).toBeVisible();
      await expect(zendeskDialog.getByRole("button", { name: "Continue to Zendesk" })).toBeDisabled();
      await zendeskDialog.getByLabel("Zendesk subdomain").fill("acme");
      await zendeskDialog.getByRole("button", { name: "Continue to Zendesk" }).click();
      await expect(page).toHaveURL(/\/api\/oauth\/zendesk\/start\?/);
      await expect(page.getByRole("heading", { name: "Zendesk Redirect" })).toBeVisible();
      const zendeskStartUrl = new URL(page.url());
      expect(zendeskStartUrl.searchParams.get("workspaceId")).toBe(workspaceId);
      expect(zendeskStartUrl.searchParams.get("subdomain")).toBe("acme");
      expect(zendeskStartUrl.searchParams.get("returnTo")).toBe("/app/settings?tab=connections");
    } finally {
      await page.unroute("**/api/oauth/zendesk/start**");
      await new Promise<void>((resolve) => oauthServer.close(() => resolve()));
      await new Promise<void>((resolve) => mcpServer.close(() => resolve()));
      const connections = await page.request.get(`/api/workspaces/${workspaceId}/integrations`);
      const connectionBody = (await connections.json()) as { connections: Array<{ id: string }> };
      for (const connection of connectionBody.connections) {
        await page.request.delete(`/api/workspaces/${workspaceId}/integrations/${connection.id}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      const connectors = await page.request.get(`/api/workspaces/${workspaceId}/ai/connectors`);
      const connectorBody = (await connectors.json()) as { connectors: Array<{ id: string }> };
      for (const connector of connectorBody.connectors) {
        await page.request.delete(`/api/ai/connectors/${connector.id}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      const mcpConnections = await page.request.get(`/api/workspaces/${workspaceId}/mcp/connections`);
      const mcpBody = (await mcpConnections.json()) as { connections: Array<{ id: string }> };
      for (const connection of mcpBody.connections) {
        await page.request.delete(`/api/workspaces/${workspaceId}/mcp/connections/${connection.id}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      const oauthConnections = await page.request.get(`/api/workspaces/${workspaceId}/oauth-connections`);
      const oauthBody = (await oauthConnections.json()) as { connections: Array<{ id: string }> };
      for (const connection of oauthBody.connections) {
        await page.request.delete(`/api/oauth-connections/${connection.id}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });

  test("connector property types accept and persist external links", async ({ page }) => {
    const session = await openDemoApp(page);
    const ws = (await (await page.request.get("/api/workspaces")).json()) as { workspaces: Array<{ id: string }> };
    const workspaceId = ws.workspaces[0]!.id;
    let pageId = "";
    let databaseId = "";
    try {
      const pageCreated = await apiPost<{ page: { id: string } }>(
        page.request,
        `/api/workspaces/${workspaceId}/pages`,
        { title: "Connector Property E2E" },
        session.csrfToken,
      );
      pageId = pageCreated.page.id;
      const databaseCreated = await apiPost<{
        database: { database: { id: string }; dataSources: Array<{ id: string }>; views: Array<{ id: string }> };
      }>(
        page.request,
        `/api/workspaces/${workspaceId}/databases`,
        { name: "Linked Work", parentPageId: pageId, properties: [{ name: "Name", type: "title" }] },
        session.csrfToken,
      );
      databaseId = databaseCreated.database.database.id;
      const sourceId = databaseCreated.database.dataSources[0]!.id;
      await apiPost(
        page.request,
        `/api/data-sources/${sourceId}/records`,
        { properties: { Name: "Spec" } },
        session.csrfToken,
      );
      await page.goto(`/app/db/${databaseId}`);
      await expect(page.locator(".db-table")).toBeVisible();
      await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
      await page.getByRole("button", { name: "Properties", exact: true }).click();
      const properties = page.getByRole("dialog", { name: /Properties - / });
      await properties.getByLabel("New property name").fill("Drive Link");
      await chooseSelectMenu(page, properties, "Property type", "Google Drive file");
      await properties.getByRole("button", { name: "Add property" }).click();
      await expect(properties.getByLabel("Rename Drive Link")).toBeVisible();
      await properties.getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.locator(".db-table thead")).toContainText("Drive Link");
      await page.getByRole("button", { name: "Drive Link of Spec", exact: true }).click();
      const picker = page.getByRole("dialog", { name: "Select Google Drive file" });
      await expect(picker).toBeVisible();
      await expect(picker.getByRole("button", { name: "Sync now" })).toHaveCount(0);
      const externalUrl = "https://drive.google.com/file/d/abc123/view";
      await picker.getByLabel("Direct link").fill(externalUrl);
      await picker.getByRole("button", { name: "Use direct link", exact: true }).click();
      await expect(picker).toBeHidden();
      await expect(page.locator(".connector-link")).toHaveAttribute("href", externalUrl);
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/data-sources/${sourceId}/records?limit=100`);
          const body = (await response.json()) as { records: Array<{ properties: Record<string, unknown> }> };
          return body.records[0]?.properties["Drive Link"];
        })
        .toBe(externalUrl);
      await page.reload();
      await expect(page.locator(".connector-link")).toHaveAttribute("href", externalUrl);
      await page.getByRole("button", { name: "Drive Link of Spec", exact: true }).click();
      const reloadedPicker = page.getByRole("dialog", { name: "Select Google Drive file" });
      await expect(reloadedPicker.getByRole("button", { name: "Sync now" })).toBeVisible();
      await reloadedPicker.getByRole("button", { name: "Cancel" }).click();
    } finally {
      if (pageId) {
        await page.request.delete(`/api/pages/${pageId}/permanent`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
      if (databaseId) {
        await page.request.delete(`/api/databases/${databaseId}`, {
          headers: { "x-csrf-token": session.csrfToken },
        });
      }
    }
  });
});
