import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "mcp-approvals-test-secret" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "MCP Approval User",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function createToken(session: { cookie: string; csrf: string }, workspaceId: string, capabilities: string[]) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/tokens",
    headers: headers(session),
    payload: { name: "MCP Approval Token", kind: "mcp", workspaceId, capabilities },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { token: string }).token;
}

async function mcpCall(token: string, method: string, params?: Record<string, unknown>, id = 1) {
  return built.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { authorization: `Bearer ${token}` },
    payload: { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) },
  });
}

describe("MCP write approval governance", () => {
  it("requires confirm=true by default and skips approvals when the workspace setting is enabled", async () => {
    const owner = await register("mcp-approvals");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `MCP Approvals WS ${Date.now()}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const base = `/api/workspaces/${workspaceId}`;
    const token = await createToken(owner, workspaceId, [
      "read_content",
      "insert_content",
      "update_content",
      "read_comments",
      "insert_comments",
    ]);

    const serverBefore = await built.app.inject({
      method: "GET",
      url: `${base}/mcp/server`,
      headers: { cookie: owner.cookie },
    });
    expect(serverBefore.statusCode, serverBefore.body).toBe(200);
    const before = serverBefore.json() as {
      skipApprovals: boolean;
      requiresConfirmation: string[];
      instructions: string;
      tools: Array<{ name: string; description: string; inputSchema: { required?: string[] } }>;
    };
    expect(before.skipApprovals).toBe(false);
    expect(before.requiresConfirmation).toEqual(["create_page", "append_blocks", "create_comment"]);
    const beforeCreateTool = before.tools.find((tool) => tool.name === "create_page");
    expect(beforeCreateTool?.inputSchema.required).toEqual(["title", "confirm"]);
    expect(beforeCreateTool?.description).toContain("confirm=true");

    const blockedCreate = await mcpCall(token, "tools/call", {
      name: "create_page",
      arguments: { title: "Needs Approval" },
    });
    const blockedResult = (blockedCreate.json() as { result: { isError?: boolean; content: Array<{ text: string }> } })
      .result;
    expect(blockedResult.isError).toBe(true);
    expect(blockedResult.content[0]?.text).toContain("Human confirmation required");

    // Invalid setting values are rejected and non-managers cannot change workspace settings.
    const invalid = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { aiSkipApprovals: "yes" } },
    });
    expect(invalid.statusCode).toBe(400);
    const member = await register("mcp-approvals-member");
    await built.ctx.db.query(
      "INSERT INTO workspace_members (workspace_id, user_id, role, status, joined_at) VALUES ($1, $2, 'member', 'active', now())",
      [workspaceId, member.userId],
    );
    const memberPatch = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(member),
      payload: { settings: { aiSkipApprovals: true } },
    });
    expect(memberPatch.statusCode).toBe(403);

    const enabled = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { aiSkipApprovals: true } },
    });
    expect(enabled.statusCode, enabled.body).toBe(200);

    const serverAfter = await built.app.inject({
      method: "GET",
      url: `${base}/mcp/server`,
      headers: { cookie: owner.cookie },
    });
    const after = serverAfter.json() as {
      skipApprovals: boolean;
      requiresConfirmation: string[];
      instructions: string;
      tools: Array<{ name: string; description: string; inputSchema: { required?: string[] } }>;
    };
    expect(after.skipApprovals).toBe(true);
    expect(after.requiresConfirmation).toEqual([]);
    expect(after.instructions).toContain("skip approvals");
    const afterCreateTool = after.tools.find((tool) => tool.name === "create_page");
    expect(afterCreateTool?.inputSchema.required).toEqual(["title"]);
    expect(afterCreateTool?.description).toContain("approvals are skipped");

    const listed = await mcpCall(token, "tools/list", undefined, 2);
    const listedTools = (listed.json() as { result: { tools: typeof after.tools } }).result.tools;
    expect(listedTools.find((tool) => tool.name === "append_blocks")?.inputSchema.required).toEqual([
      "pageId",
      "blocks",
    ]);

    const created = await mcpCall(token, "tools/call", {
      name: "create_page",
      arguments: { title: "Skipped Approval Page" },
    });
    const createdResult = (
      created.json() as {
        result: { isError?: boolean; structuredContent: { pageId: string; title: string } };
      }
    ).result;
    expect(createdResult.isError).toBeUndefined();
    expect(createdResult.structuredContent).toMatchObject({ title: "Skipped Approval Page" });
    const pageId = createdResult.structuredContent.pageId;

    const appended = await mcpCall(token, "tools/call", {
      name: "append_blocks",
      arguments: { pageId, blocks: [{ type: "paragraph", text: "Inserted without confirm" }] },
    });
    const appendedResult = (
      appended.json() as { result: { isError?: boolean; structuredContent: { blockIds: string[] } } }
    ).result;
    expect(appendedResult.isError).toBeUndefined();
    expect(appendedResult.structuredContent.blockIds).toHaveLength(1);

    const commented = await mcpCall(token, "tools/call", {
      name: "create_comment",
      arguments: { pageId, text: "Comment without confirm" },
    });
    const commentResult = (
      commented.json() as { result: { isError?: boolean; structuredContent: { commentId: string } } }
    ).result;
    expect(commentResult.isError).toBeUndefined();
    expect(commentResult.structuredContent.commentId).toBeTruthy();

    // Capabilities are still enforced when approvals are skipped.
    const readOnlyToken = await createToken(owner, workspaceId, ["read_content"]);
    const missingCapability = await mcpCall(readOnlyToken, "tools/call", {
      name: "create_page",
      arguments: { title: "No Capability" },
    });
    const missingResult = (
      missingCapability.json() as { result: { isError?: boolean; content: Array<{ text: string }> } }
    ).result;
    expect(missingResult.isError).toBe(true);
    expect(missingResult.content[0]?.text).toContain("Missing insert_content capability");

    const disabled = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { aiSkipApprovals: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const blockedAgain = await mcpCall(token, "tools/call", {
      name: "create_page",
      arguments: { title: "Approval Required Again" },
    });
    expect(
      (blockedAgain.json() as { result: { isError?: boolean; content: Array<{ text: string }> } }).result.isError,
    ).toBe(true);
  });
});
