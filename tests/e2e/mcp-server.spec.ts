import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - Lume MCP server configuration", () => {
  test("shows MCP server settings, creates and revokes a client token and serves tools over /mcp", async ({ page }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("mcp-ui"), "MCP UI User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `MCP UI Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "MCP UI Page", text: "MCP UI searchable zebra content" },
      user.csrfToken,
    );
    const pageId = createdPage.page.id;
    const database = await apiPost<{
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    }>(
      page.request,
      `/api/workspaces/${workspaceId}/databases`,
      {
        name: "MCP UI Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "status", config: { options: ["Open", "Done"] } },
        ],
      },
      user.csrfToken,
    );
    const databaseId = database.database.database.id;
    const dataSourceId = database.database.dataSources[0]!.id;
    await apiPost(
      page.request,
      `/api/data-sources/${dataSourceId}/records`,
      { properties: { Name: "MCP UI Record", Status: "Open" } },
      user.csrfToken,
    );
    let token = "";
    try {
      await page.goto("/app/developers?tab=mcp");
      await expect(page.getByRole("heading", { name: "MCP server", exact: true })).toBeVisible();
      const origin = new URL(page.url()).origin;
      await expect(page.locator(".mcp-server-tab")).toContainText(`${origin}/mcp`);
      await expect(page.locator(".mcp-server-tab")).toContainText("Streamable HTTP");
      await expect(page.locator(".mcp-server-tab")).toContainText("Bearer token");
      await expect(page.locator(".mcp-client-config")).toContainText('"mcpServers"');
      await expect(page.locator(".mcp-client-config")).toContainText("YOUR_MCP_TOKEN");
      await expect(page.locator(".mcp-server-tab")).toContainText("search_pages");
      await expect(page.locator(".mcp-server-tab")).toContainText("fetch_page");
      await expect(page.locator(".mcp-server-tab")).toContainText("list_databases");
      await expect(page.locator(".mcp-server-tab")).toContainText("query_database");
      await expect(page.locator(".mcp-server-tab")).toContainText("confirm required");

      await page.getByRole("button", { name: "Copy endpoint", exact: true }).click();
      await expect(page.getByText("MCP endpoint copied.").first()).toBeVisible();
      await page.getByRole("button", { name: "Copy config", exact: true }).click();
      await expect(page.getByText("MCP client configuration copied.").first()).toBeVisible();

      await page.getByLabel("MCP client name").fill("E2E Claude Client");
      await page.getByRole("button", { name: "Create MCP token", exact: true }).click();
      await expect(page.getByText("MCP token created; copy it now.").first()).toBeVisible();
      const createdToken = page.locator(".mcp-created-token");
      await expect(createdToken).toBeVisible();
      token = (await createdToken.innerText()).trim();
      expect(token).toMatch(/^lume_mcp_/);
      const clientRow = page.locator(".mcp-client-row", { hasText: "E2E Claude Client" });
      await expect(clientRow).toBeVisible();
      await expect(clientRow).toContainText(token.slice(0, 12));
      await page.getByRole("button", { name: "Copy token", exact: true }).click();
      await expect(page.getByText("MCP token copied.").first()).toBeVisible();

      const initialize = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      });
      expect(initialize.ok(), await initialize.text()).toBeTruthy();
      expect((await initialize.json()) as unknown).toMatchObject({
        result: { protocolVersion: "2025-06-18", serverInfo: { name: "lume-mcp" } },
      });
      const toolsList = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: { jsonrpc: "2.0", id: 2, method: "tools/list" },
      });
      const toolsBody = (await toolsList.json()) as { result: { tools: Array<{ name: string }> } };
      expect(toolsBody.result.tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(["search_pages", "fetch_page", "list_databases", "query_database"]),
      );
      const search = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "search_pages", arguments: { query: "zebra" } },
        },
      });
      const searchBody = (await search.json()) as {
        result: { structuredContent: { results: Array<{ pageId: string; title: string }> } };
      };
      expect(searchBody.result.structuredContent.results).toEqual(
        expect.arrayContaining([expect.objectContaining({ pageId, title: "MCP UI Page" })]),
      );
      const fetchPage = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "fetch_page", arguments: { pageId } },
        },
      });
      const fetchBody = (await fetchPage.json()) as {
        result: { structuredContent: { page: { title: string }; text: string } };
      };
      expect(fetchBody.result.structuredContent.page.title).toBe("MCP UI Page");
      expect(fetchBody.result.structuredContent.text).toContain("zebra");
      const databases = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "list_databases", arguments: {} },
        },
      });
      const databasesBody = (await databases.json()) as {
        result: { structuredContent: { databases: Array<{ id: string; name: string }> } };
      };
      expect(databasesBody.result.structuredContent.databases).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: databaseId, name: "MCP UI Database" })]),
      );
      const queryDatabase = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: {
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: { name: "query_database", arguments: { dataSourceId, limit: 5 } },
        },
      });
      const queryBody = (await queryDatabase.json()) as {
        result: { structuredContent: { records: Array<{ properties: Record<string, unknown> }> } };
      };
      expect(
        queryBody.result.structuredContent.records.some((record) => record.properties.Name === "MCP UI Record"),
      ).toBe(true);

      await page.getByRole("button", { name: "Revoke E2E Claude Client", exact: true }).click();
      const revokeDialog = page.getByRole("dialog", { name: "Revoke MCP token" });
      await expect(revokeDialog).toBeVisible();
      await revokeDialog.getByRole("button", { name: "Revoke token", exact: true }).click();
      await expect(page.getByText("MCP token revoked.").first()).toBeVisible();
      await expect(page.locator(".mcp-client-row", { hasText: "E2E Claude Client" })).toHaveCount(0);
      const revoked = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: { jsonrpc: "2.0", id: 7, method: "ping" },
      });
      expect(revoked.status()).toBe(401);

      await page.goto("/app/settings?tab=connections");
      const mcpServerLink = page.getByRole("link", { name: "Lume MCP server", exact: true });
      await expect(mcpServerLink).toBeVisible();
      await mcpServerLink.click();
      await expect(page).toHaveURL(/\/app\/developers\?tab=mcp$/);
      await expect(page.getByRole("heading", { name: "MCP server", exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
