import { expect, test } from "@playwright/test";
import { apiPost, registerViaApi, uniqueEmail } from "./helpers";

test.describe("Notion parity - MCP write approval governance", () => {
  test("requires confirm=true by default and skips approvals when enabled in workspace AI controls", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const user = await registerViaApi(page.request, uniqueEmail("mcp-approvals"), "MCP Approvals User");
    const workspace = await apiPost<{ workspace: { id: string } }>(
      page.request,
      "/api/workspaces",
      { name: `MCP Approvals Workspace ${Date.now()}` },
      user.csrfToken,
    );
    const workspaceId = workspace.workspace.id;
    const tokenResponse = await apiPost<{ token: string }>(
      page.request,
      "/api/tokens",
      {
        name: "MCP Approvals E2E",
        kind: "mcp",
        workspaceId,
        capabilities: ["read_content", "insert_content", "update_content", "read_comments", "insert_comments"],
      },
      user.csrfToken,
    );
    const token = tokenResponse.token;
    const mcpCall = (method: string, params?: Record<string, unknown>) =>
      page.request.post("/mcp", {
        headers: { authorization: `Bearer ${token}` },
        data: { jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) },
      });
    try {
      const blocked = await mcpCall("tools/call", {
        name: "create_page",
        arguments: { title: "Needs approval" },
      });
      const blockedBody = (await blocked.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      expect(blockedBody.result.isError).toBe(true);
      expect(blockedBody.result.content[0]?.text).toContain("Human confirmation required");

      await page.goto("/app/settings?tab=ai");
      await expect(page.getByRole("heading", { name: "Workspace AI controls", exact: true })).toBeVisible();
      const skipToggle = page.getByLabel("Allow MCP write tools to skip approval");
      await expect(skipToggle).toBeVisible();
      await expect(skipToggle).not.toBeChecked();
      await skipToggle.check();
      await page.getByRole("button", { name: "Save AI controls", exact: true }).click();
      await expect(page.getByText("Workspace AI controls saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/mcp/server`);
          const body = (await response.json()) as {
            skipApprovals?: boolean;
            requiresConfirmation?: string[];
          };
          return body;
        })
        .toMatchObject({ skipApprovals: true, requiresConfirmation: [] });

      const created = await mcpCall("tools/call", {
        name: "create_page",
        arguments: { title: "Skipped approval page" },
      });
      const createdBody = (await created.json()) as {
        result: { isError?: boolean; structuredContent: { pageId: string; title: string } };
      };
      expect(createdBody.result.isError).toBeUndefined();
      expect(createdBody.result.structuredContent).toMatchObject({ title: "Skipped approval page" });
      const pageId = createdBody.result.structuredContent.pageId;

      const appended = await mcpCall("tools/call", {
        name: "append_blocks",
        arguments: { pageId, blocks: [{ type: "paragraph", text: "Added without confirm" }] },
      });
      expect(((await appended.json()) as { result: { isError?: boolean } }).result.isError).toBeUndefined();
      const commented = await mcpCall("tools/call", {
        name: "create_comment",
        arguments: { pageId, text: "Commented without confirm" },
      });
      const commentedBody = (await commented.json()) as { result: { isError?: boolean } };
      expect(commentedBody.result.isError, JSON.stringify(commentedBody)).toBeUndefined();

      await page.goto("/app/developers?tab=mcp");
      await expect(page.getByRole("heading", { name: "MCP server", exact: true })).toBeVisible();
      await expect(page.locator(".mcp-server-tab").getByText("Approvals skipped", { exact: true })).toBeVisible();

      await page.goto("/app/settings?tab=ai");
      await expect(page.getByLabel("Allow MCP write tools to skip approval")).toBeChecked();
      await page.getByLabel("Allow MCP write tools to skip approval").uncheck();
      await page.getByRole("button", { name: "Save AI controls", exact: true }).click();
      await expect(page.getByText("Workspace AI controls saved.").first()).toBeVisible();
      await expect
        .poll(async () => {
          const response = await page.request.get(`/api/workspaces/${workspaceId}/mcp/server`);
          const body = (await response.json()) as { skipApprovals?: boolean };
          return Boolean(body.skipApprovals);
        })
        .toBe(false);
      const blockedAgain = await mcpCall("tools/call", {
        name: "create_page",
        arguments: { title: "Blocked again" },
      });
      expect(((await blockedAgain.json()) as { result: { isError?: boolean } }).result.isError).toBe(true);
      await page.goto("/app/developers?tab=mcp");
      await expect(page.locator(".mcp-server-tab").getByText("Confirm required", { exact: true })).toBeVisible();
    } finally {
      await page.request
        .delete(`/api/workspaces/${workspaceId}`, { headers: { "x-csrf-token": user.csrfToken } })
        .catch(() => undefined);
    }
  });
});
