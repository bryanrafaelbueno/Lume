import { createHash, randomBytes } from "node:crypto";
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

  test("supports OAuth discovery, dynamic public clients, the client catalog and OAuth tokens on /mcp", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const user = await registerViaApi(page.request, uniqueEmail("mcp-oauth-ui"), "MCP OAuth UI User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `MCP OAuth UI Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const createdPage = await apiPost<{ page: { id: string } }>(
      page.request,
      `/api/workspaces/${workspaceId}/pages`,
      { title: "OAuth E2E Page", text: "OAuth E2E searchable zebra content" },
      user.csrfToken,
    );
    const pageId = createdPage.page.id;
    try {
      await page.goto("/app/developers?tab=mcp");
      await expect(page.getByRole("heading", { name: "OAuth 2.1 for MCP clients", exact: true })).toBeVisible();
      const mcpTab = page.locator(".mcp-server-tab");
      await expect(mcpTab).toContainText("/.well-known/oauth-authorization-server");
      await expect(mcpTab).toContainText("/.well-known/oauth-protected-resource");
      await expect(mcpTab).toContainText("/v1/oauth/register");
      await expect(mcpTab).toContainText("PKCE S256");
      for (const clientName of ["Claude", "Cursor", "VS Code", "ChatGPT"]) {
        await expect(mcpTab.getByRole("article", { name: clientName })).toContainText(clientName);
        await expect(page.getByRole("button", { name: `Copy ${clientName} config`, exact: true })).toBeVisible();
      }
      await page.getByRole("button", { name: "Copy Cursor config", exact: true }).click();
      await expect(page.getByText("Cursor configuration copied.").first()).toBeVisible();

      const metadataResponse = await page.request.get("/.well-known/oauth-authorization-server");
      expect(metadataResponse.ok(), await metadataResponse.text()).toBeTruthy();
      const metadata = (await metadataResponse.json()) as {
        authorization_endpoint: string;
        token_endpoint: string;
        registration_endpoint: string;
        code_challenge_methods_supported: string[];
        token_endpoint_auth_methods_supported: string[];
      };
      expect(metadata.authorization_endpoint).toMatch(/\/v1\/oauth\/authorize$/);
      expect(metadata.token_endpoint).toMatch(/\/v1\/oauth\/token$/);
      expect(metadata.registration_endpoint).toMatch(/\/v1\/oauth\/register$/);
      expect(metadata.code_challenge_methods_supported).toContain("S256");
      expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
      const protectedResponse = await page.request.get("/.well-known/oauth-protected-resource");
      expect(protectedResponse.ok(), await protectedResponse.text()).toBeTruthy();
      const protectedBody = (await protectedResponse.json()) as { resource: string; authorization_servers: string[] };
      expect(protectedBody.resource).toMatch(/\/mcp$/);
      expect(protectedBody.authorization_servers).toHaveLength(1);

      const registration = await page.request.post("/v1/oauth/register", {
        data: {
          client_name: "MCP OAuth E2E Client",
          redirect_uris: ["http://localhost:33418/callback"],
          token_endpoint_auth_method: "none",
          scope: "read_content insert_content",
        },
      });
      expect(registration.status(), await registration.text()).toBe(201);
      const client = (await registration.json()) as {
        client_id: string;
        client_secret?: string;
        token_endpoint_auth_method: string;
      };
      expect(client.client_id).toBeTruthy();
      expect(client.client_secret).toBeUndefined();
      expect(client.token_endpoint_auth_method).toBe("none");

      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const authorizeUrl = `/v1/oauth/authorize?client_id=${client.client_id}&redirect_uri=${encodeURIComponent("http://localhost:33418/callback")}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&scope=${encodeURIComponent("read_content insert_content")}&state=e2e-oauth&workspace_id=${workspaceId}`;
      const authorize = await page.request.get(authorizeUrl, { maxRedirects: 0 });
      expect(authorize.status()).toBe(302);
      const redirect = new URL(authorize.headers().location);
      expect(redirect.searchParams.get("state")).toBe("e2e-oauth");
      const code = redirect.searchParams.get("code")!;
      const tokenResponse = await page.request.post("/v1/oauth/token", {
        data: {
          grant_type: "authorization_code",
          client_id: client.client_id,
          code,
          code_verifier: verifier,
          redirect_uri: "http://localhost:33418/callback",
        },
      });
      expect(tokenResponse.ok(), await tokenResponse.text()).toBeTruthy();
      const tokens = (await tokenResponse.json()) as { access_token: string; refresh_token: string; scope: string };
      expect(tokens.access_token).toMatch(/^lume_oauth_/);
      expect(tokens.scope).toBe("read_content insert_content");

      const initialize = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${tokens.access_token}` },
        data: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      });
      expect(initialize.ok(), await initialize.text()).toBeTruthy();
      const search = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${tokens.access_token}` },
        data: {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "search_pages", arguments: { query: "zebra" } },
        },
      });
      const searchBody = (await search.json()) as {
        result: { structuredContent: { results: Array<{ pageId: string; title: string }> } };
      };
      expect(searchBody.result.structuredContent.results).toEqual(
        expect.arrayContaining([expect.objectContaining({ pageId, title: "OAuth E2E Page" })]),
      );
      const unauthorized = await request.post("/mcp", {
        data: { jsonrpc: "2.0", id: 3, method: "ping" },
      });
      expect(unauthorized.status()).toBe(401);
      expect(unauthorized.headers()["www-authenticate"]).toContain("resource_metadata=");
      expect(unauthorized.headers()["www-authenticate"]).toContain("/.well-known/oauth-protected-resource");

      const revoke = await page.request.post("/v1/oauth/revoke", {
        data: { token: tokens.access_token, client_id: client.client_id },
      });
      expect(revoke.ok(), await revoke.text()).toBeTruthy();
      const afterRevoke = await page.request.post("/mcp", {
        headers: { authorization: `Bearer ${tokens.access_token}` },
        data: { jsonrpc: "2.0", id: 4, method: "ping" },
      });
      expect(afterRevoke.status()).toBe(401);
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
