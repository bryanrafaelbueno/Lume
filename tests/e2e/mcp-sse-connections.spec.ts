import { expect, test } from "@playwright/test";
import { apiPost, chooseSelectMenu, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - SSE outbound MCP connections", () => {
  test("adds SSE and Streamable HTTP MCP connections with the selected transport", async ({ page }) => {
    test.setTimeout(120_000);
    const user = await registerViaApi(page.request, uniqueEmail("mcp-sse-ui"), "MCP SSE UI User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `MCP SSE UI Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    try {
      await page.goto("/app/settings?tab=connections");
      await expect(page.getByRole("button", { name: "Add MCP connection", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Add MCP connection", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Add MCP connection" });
      await expect(dialog).toBeVisible();
      await dialog.getByLabel("Connection name").fill("SSE Docs MCP");
      await chooseSelectMenu(page, dialog, "MCP transport", "SSE (legacy)");
      await dialog.getByLabel("Server URL").fill("https://mcp.example.com/sse");
      await dialog.getByLabel("Bearer token (optional)").fill("sse-e2e-token");
      await dialog.getByRole("button", { name: "Add connection", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("MCP connection added.").first()).toBeVisible();

      const sseCard = page.locator(".connection-card", { hasText: "SSE Docs MCP" });
      await expect(sseCard).toBeVisible();
      await expect(sseCard).toContainText("SSE");
      await expect(sseCard).toContainText("Bearer token stored");
      await expect(sseCard).toContainText("0 tool(s)");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/mcp/connections`);
          const body = (await response.json()) as {
            connections: Array<{ name: string; transport: string; status: string; hasAuthToken: boolean }>;
          };
          return body.connections.find((connection) => connection.name === "SSE Docs MCP");
        })
        .toMatchObject({ transport: "sse", status: "disconnected", hasAuthToken: true });
      await sseCard.getByRole("button", { name: "Remove MCP SSE Docs MCP", exact: true }).click();
      await expect(page.getByText("SSE Docs MCP removed.").first()).toBeVisible();
      await expect(page.locator(".connection-card", { hasText: "SSE Docs MCP" })).toHaveCount(0);

      await page.getByRole("button", { name: "Add MCP connection", exact: true }).click();
      const httpDialog = page.getByRole("dialog", { name: "Add MCP connection" });
      await expect(httpDialog).toBeVisible();
      await expect(httpDialog.getByRole("combobox", { name: "MCP transport" })).toContainText("Streamable HTTP");
      await httpDialog.getByLabel("Connection name").fill("HTTP Docs MCP");
      await httpDialog.getByLabel("Server URL").fill("https://mcp.example.com/mcp");
      await httpDialog.getByRole("button", { name: "Add connection", exact: true }).click();
      await expect(httpDialog).toBeHidden();
      const httpCard = page.locator(".connection-card", { hasText: "HTTP Docs MCP" });
      await expect(httpCard).toBeVisible();
      await expect(httpCard).toContainText("Streamable HTTP");
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/mcp/connections`);
          const body = (await response.json()) as { connections: Array<{ name: string; transport: string }> };
          return body.connections.find((connection) => connection.name === "HTTP Docs MCP")?.transport;
        })
        .toBe("streamable-http");
      await httpCard.getByRole("button", { name: "Remove MCP HTTP Docs MCP", exact: true }).click();
      await expect(page.getByText("HTTP Docs MCP removed.").first()).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
