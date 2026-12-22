import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - one-click MCP client activation", () => {
  test("activates clients with generated configs, searches the catalog and disconnects all clients", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const user = await registerViaApi(page.request, uniqueEmail("mcp-clients"), "MCP Clients User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `MCP Clients Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    let cursorToken = "";
    try {
      await page.goto("/app/developers?tab=mcp");
      await expect(page.getByRole("heading", { name: "MCP server", exact: true })).toBeVisible();
      const mcpTab = page.locator(".mcp-server-tab");

      // Catalog search filters the available clients.
      const search = page.getByLabel("Search MCP clients");
      await expect(search).toBeVisible();
      await search.fill("cursor");
      await expect(mcpTab.getByRole("article", { name: "Cursor" })).toBeVisible();
      await expect(mcpTab.getByRole("article", { name: "Claude" })).toHaveCount(0);
      await search.fill("not-a-client");
      await expect(page.getByText("No MCP clients match your search.")).toBeVisible();
      await search.fill("");
      await expect(mcpTab.getByRole("article", { name: "Claude" })).toBeVisible();

      // Activate Cursor: token and Streamable HTTP configuration are generated.
      await page.getByRole("button", { name: "Activate Cursor", exact: true }).click();
      const cursorDialog = page.getByRole("dialog", { name: "Connect Cursor" });
      await expect(cursorDialog).toBeVisible();
      await expect(cursorDialog).toContainText("Open Cursor");
      await expect(cursorDialog).toContainText("Choose a connection type.");
      await expect(cursorDialog).toContainText("Recommended for new clients.");
      const cursorConfig = cursorDialog.locator(".mcp-client-config");
      await expect(cursorConfig).toContainText('"mcpServers"');
      await expect(cursorConfig).toContainText('"Authorization": "Bearer lume_mcp_');
      cursorToken = (await cursorDialog.locator(".mcp-created-token").innerText()).trim();
      expect(cursorToken).toMatch(/^lume_mcp_/);
      await cursorDialog.getByRole("button", { name: "Copy configuration", exact: true }).click();
      await expect(page.getByText("MCP client configuration copied.").first()).toBeVisible();
      await cursorDialog.getByRole("button", { name: "Copy token", exact: true }).click();
      await expect(page.getByText("MCP token copied.").first()).toBeVisible();

      const initialize = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${cursorToken}` },
        data: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      });
      expect(initialize.ok(), await initialize.text()).toBeTruthy();
      expect((await initialize.json()) as unknown).toMatchObject({
        result: { protocolVersion: "2025-06-18", serverInfo: { name: "lume-mcp" } },
      });

      // Switch to the STDIO configuration generated through mcp-remote.
      await cursorDialog.getByRole("tab", { name: "STDIO (via mcp-remote)", exact: true }).click();
      await expect(cursorDialog).toContainText("Use this when the client does not support remote HTTP connections.");
      await expect(cursorConfig).toContainText("mcp-remote");
      await expect(cursorConfig).toContainText(cursorToken);
      await cursorDialog.getByRole("button", { name: "Done", exact: true }).click();
      await expect(cursorDialog).toBeHidden();
      await expect(page.locator(".mcp-client-row", { hasText: "Cursor" })).toBeVisible();

      // VS Code uses the servers key and ChatGPT uses a connector URL.
      await page.getByRole("button", { name: "Activate VS Code", exact: true }).click();
      const vscodeDialog = page.getByRole("dialog", { name: "Connect VS Code" });
      await expect(vscodeDialog).toBeVisible();
      await expect(vscodeDialog.locator(".mcp-client-config")).toContainText('"servers"');
      await vscodeDialog.getByRole("button", { name: "Done", exact: true }).click();

      await page.getByRole("button", { name: "Activate ChatGPT", exact: true }).click();
      const chatgptDialog = page.getByRole("dialog", { name: "Connect ChatGPT" });
      await expect(chatgptDialog).toBeVisible();
      const chatgptConfig = chatgptDialog.locator(".mcp-client-config");
      await expect(chatgptConfig).toContainText('"url"');
      await expect(chatgptConfig).toContainText("/mcp");
      await chatgptDialog.getByRole("button", { name: "Done", exact: true }).click();

      await expect
        .poll(async () => {
          const response = await page.request.get("/api/tokens");
          const body = (await response.json()) as {
            tokens: Array<{ name: string; kind: string; workspaceId: string | null; revokedAt: string | null }>;
          };
          return body.tokens
            .filter((token) => token.kind === "mcp" && token.workspaceId === workspaceId && !token.revokedAt)
            .map((token) => token.name)
            .sort();
        })
        .toEqual(["ChatGPT", "Cursor", "VS Code"]);

      // Disconnect all clients revokes every workspace MCP token.
      await page.getByRole("button", { name: "Disconnect all clients", exact: true }).click();
      const disconnectDialog = page.getByRole("dialog", { name: "Disconnect all MCP clients" });
      await expect(disconnectDialog).toBeVisible();
      await disconnectDialog.getByRole("button", { name: "Disconnect all", exact: true }).click();
      await expect(page.getByText("Disconnected 3 MCP clients.").first()).toBeVisible();
      await expect(page.getByText("No MCP clients yet")).toBeVisible();
      const revokedCall = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${cursorToken}` },
        data: { jsonrpc: "2.0", id: 2, method: "ping" },
      });
      expect(revokedCall.status()).toBe(401);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
