import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeProvider: http.Server;
let fakeBaseUrl = "";
const received: string[] = [];

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "ai-assistant-skills-db-secret" },
    memoryDb: true,
  });
  fakeProvider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: "Assistant response." } }] }));
    });
  });
  await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeProvider.address();
  if (!address || typeof address === "string") throw new Error("missing fake provider port");
  fakeBaseUrl = `http://127.0.0.1:${address.port}/v1`;
});
afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Assistant User",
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

async function createWorkspace(owner: { cookie: string; csrf: string }, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(owner),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string } }).workspace.id;
}

describe("AI assistant personalization and default skills database", () => {
  it("stores personal assistant name, icon and instructions and injects them into personal AI prompts", async () => {
    const owner = await register("assistant-profile");
    const me = await built.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: owner.cookie } });
    expect(me.statusCode, me.body).toBe(200);
    expect((me.json() as { user: Record<string, unknown> }).user).toMatchObject({
      aiAssistantName: "",
      aiAssistantIcon: "sparkles",
      aiAssistantInstructions: "",
    });

    const invalidIcon = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { aiAssistantIcon: "not-an-icon" },
    });
    expect(invalidIcon.statusCode).toBe(400);
    const tooLongName = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { aiAssistantName: "x".repeat(61) },
    });
    expect(tooLongName.statusCode).toBe(400);

    const updated = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: {
        aiAssistantName: "  Nova  ",
        aiAssistantIcon: "rocket",
        aiAssistantInstructions: "  Always answer with three bullets.  ",
      },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect((updated.json() as { user: Record<string, unknown> }).user).toMatchObject({
      aiAssistantName: "Nova",
      aiAssistantIcon: "rocket",
      aiAssistantInstructions: "Always answer with three bullets.",
    });

    const workspaceId = await createWorkspace(owner, `Assistant WS ${Date.now()}`);
    const base = `/api/workspaces/${workspaceId}`;
    const configured = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers: headers(owner),
      payload: { provider: "openai", apiKey: "sk-assistant-key", baseUrl: fakeBaseUrl, model: "gpt-4o-mini" },
    });
    expect(configured.statusCode, configured.body).toBe(200);

    const agent = await built.app.inject({
      method: "POST",
      url: `${base}/ai/agents`,
      headers: headers(owner),
      payload: { name: "Strict agent", instructions: "Only use granted pages." },
    });
    expect(agent.statusCode, agent.body).toBe(201);
    const agentId = (agent.json() as { agent: { id: string } }).agent.id;

    received.length = 0;
    const personalChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello", useConnectors: false, useWebSearch: false },
    });
    expect(personalChat.statusCode, personalChat.body).toBe(201);
    const personalSystem = (JSON.parse(received.at(-1)!) as { messages: Array<{ role: string; content: string }> })
      .messages[0]!.content;
    expect(personalSystem).toContain('Your name for this user is "Nova"');
    expect(personalSystem).toContain("Always answer with three bullets.");

    const agentChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello agent", agentId, useConnectors: false, useWebSearch: false },
    });
    expect(agentChat.statusCode, agentChat.body).toBe(201);
    const agentSystem = (JSON.parse(received.at(-1)!) as { messages: Array<{ role: string; content: string }> })
      .messages[0]!.content;
    expect(agentSystem).toContain("Only use granted pages.");
    expect(agentSystem).not.toContain('Your name for this user is "Nova"');
    expect(agentSystem).not.toContain("Always answer with three bullets.");

    const write = await built.app.inject({
      method: "POST",
      url: `${base}/ai/write`,
      headers: headers(owner),
      payload: { action: "improve", text: "Draft text" },
    });
    expect(write.statusCode, write.body).toBe(200);
    const writeSystem = (JSON.parse(received.at(-1)!) as { messages: Array<{ role: string; content: string }> })
      .messages[0]!.content;
    expect(writeSystem).toContain('Your name for this user is "Nova"');
    expect(writeSystem).toContain("Always answer with three bullets.");
  });

  it("adds new skills as records in the workspace default skills database", async () => {
    const owner = await register("skills-db");
    const workspaceId = await createWorkspace(owner, `Skills DB WS ${Date.now()}`);
    const base = `/api/workspaces/${workspaceId}`;

    const databaseResponse = await built.app.inject({
      method: "POST",
      url: `${base}/databases`,
      headers: headers(owner),
      payload: {
        name: "Skills Library",
        properties: [
          { name: "Name", type: "title" },
          { name: "Description", type: "rich_text" },
          { name: "Instructions", type: "rich_text" },
          { name: "Status", type: "status", config: { options: ["Active", "Archived"] } },
          { name: "Owner", type: "people" },
          { name: "Created", type: "date" },
        ],
      },
    });
    expect(databaseResponse.statusCode, databaseResponse.body).toBe(201);
    const databaseBody = databaseResponse.json() as {
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    };
    const databaseId = databaseBody.database.database.id;
    const dataSourceId = databaseBody.database.dataSources[0]!.id;

    const invalidSetting = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { defaultSkillDatabaseId: "db_missing" } },
    });
    expect(invalidSetting.statusCode).toBe(400);
    const invalidType = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { defaultSkillDatabaseId: 42 } },
    });
    expect(invalidType.statusCode).toBe(400);
    const savedSetting = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { defaultSkillDatabaseId: databaseId } },
    });
    expect(savedSetting.statusCode, savedSetting.body).toBe(200);
    expect(
      (savedSetting.json() as { workspace: { settings: Record<string, unknown> } }).workspace.settings,
    ).toMatchObject({ defaultSkillDatabaseId: databaseId });

    const skill = await built.app.inject({
      method: "POST",
      url: `${base}/ai/skills`,
      headers: headers(owner),
      payload: {
        name: "Weekly recap",
        description: "Summarizes the week",
        instructions: "Use three bullets and name owners.",
      },
    });
    expect(skill.statusCode, skill.body).toBe(201);
    const skillId = (skill.json() as { skill: { id: string } }).skill.id;

    const records = await built.ctx.db.query<{
      id: string;
      page_id: string | null;
      properties: Record<string, unknown>;
    }>(
      "SELECT id, page_id, properties FROM records WHERE workspace_id = $1 AND data_source_id = $2 AND is_template = false",
      [workspaceId, dataSourceId],
    );
    expect(records.rows).toHaveLength(1);
    expect(records.rows[0]?.properties).toMatchObject({
      Name: "Weekly recap",
      Description: "Summarizes the week",
      Instructions: "Use three bullets and name owners.",
      Status: "Active",
      Owner: [owner.userId],
      Created: new Date().toISOString().slice(0, 10),
    });
    const recordId = records.rows[0]!.id;
    const recordPageId = records.rows[0]!.page_id;

    // Editing the skill updates the linked record and its page title.
    const edited = await built.app.inject({
      method: "PATCH",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(owner),
      payload: {
        name: "Weekly recap updated",
        description: "Updated summary",
        instructions: "Use five bullets.",
      },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    const updatedRecord = await built.ctx.db.query<{ properties: Record<string, unknown> }>(
      "SELECT properties FROM records WHERE id = $1",
      [recordId],
    );
    expect(updatedRecord.rows[0]?.properties).toMatchObject({
      Name: "Weekly recap updated",
      Description: "Updated summary",
      Instructions: "Use five bullets.",
      Status: "Active",
    });
    if (recordPageId) {
      const recordPage = await built.ctx.db.query<{ title: string }>("SELECT title FROM pages WHERE id = $1", [
        recordPageId,
      ]);
      expect(recordPage.rows[0]?.title).toBe("Weekly recap updated");
    }

    // Deleting the skill archives the linked record and trashes its page.
    const deleted = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/skills/${skillId}`,
      headers: headers(owner),
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    const deletedRecord = await built.ctx.db.query<{ deleted_at: string | null; archived_at: string | null }>(
      "SELECT deleted_at, archived_at FROM records WHERE id = $1",
      [recordId],
    );
    expect(deletedRecord.rows[0]?.deleted_at).toBeTruthy();
    expect(deletedRecord.rows[0]?.archived_at).toBeTruthy();
    if (recordPageId) {
      const trashedPage = await built.ctx.db.query<{ in_trash: boolean }>("SELECT in_trash FROM pages WHERE id = $1", [
        recordPageId,
      ]);
      expect(trashedPage.rows[0]?.in_trash).toBe(true);
    }

    // Clearing the default database stops adding records but skills can still be created.
    const cleared = await built.app.inject({
      method: "PATCH",
      url: base,
      headers: headers(owner),
      payload: { settings: { defaultSkillDatabaseId: null } },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const secondSkill = await built.app.inject({
      method: "POST",
      url: `${base}/ai/skills`,
      headers: headers(owner),
      payload: { name: "Second skill", description: "Another skill", instructions: "Do the second thing." },
    });
    expect(secondSkill.statusCode, secondSkill.body).toBe(201);
    const recordsAfter = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM records WHERE workspace_id = $1 AND data_source_id = $2 AND is_template = false AND deleted_at IS NULL",
      [workspaceId, dataSourceId],
    );
    expect(Number(recordsAfter.rows[0]?.count ?? 0)).toBe(0);
  });

  it("uses an existing page as personal assistant instructions and refreshes its content at chat time", async () => {
    const owner = await register("assistant-page");
    const workspaceId = await createWorkspace(owner, `Assistant Page WS ${Date.now()}`);
    const base = `/api/workspaces/${workspaceId}`;
    const configured = await built.app.inject({
      method: "PUT",
      url: `${base}/ai/config`,
      headers: headers(owner),
      payload: { provider: "openai", apiKey: "sk-assistant-page-key", baseUrl: fakeBaseUrl, model: "gpt-4o-mini" },
    });
    expect(configured.statusCode, configured.body).toBe(200);

    const pageResponse = await built.app.inject({
      method: "POST",
      url: `${base}/pages`,
      headers: headers(owner),
      payload: { title: "Style Page", text: "Always answer in French." },
    });
    expect(pageResponse.statusCode, pageResponse.body).toBe(201);
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;
    const pageDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: owner.cookie },
    });
    const blockId = (pageDetail.json() as { blocks: Array<{ id: string; type: string }> }).blocks.find(
      (block) => block.type === "paragraph",
    )?.id;
    expect(blockId).toBeTruthy();

    const invalidPage = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { aiAssistantInstructionsPageId: "pg_missing" },
    });
    expect(invalidPage.statusCode).toBe(400);

    const saved = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { aiAssistantInstructionsPageId: pageId },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((saved.json() as { user: Record<string, unknown> }).user).toMatchObject({
      aiAssistantInstructionsPageId: pageId,
      aiAssistantInstructionsPageTitle: "Style Page",
    });

    received.length = 0;
    const firstChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello", useConnectors: false, useWebSearch: false },
    });
    expect(firstChat.statusCode, firstChat.body).toBe(201);
    const firstSystem = (JSON.parse(received.at(-1)!) as { messages: Array<{ role: string; content: string }> })
      .messages[0]!.content;
    expect(firstSystem).toContain('Instructions from the page "Style Page"');
    expect(firstSystem).toContain("Always answer in French.");

    // Editing the page content is reflected in the next chat prompt.
    const blockUpdate = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${blockId}`,
      headers: headers(owner),
      payload: { text: "Always answer in Spanish." },
    });
    expect(blockUpdate.statusCode, blockUpdate.body).toBe(200);
    received.length = 0;
    const secondChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello again", useConnectors: false, useWebSearch: false },
    });
    expect(secondChat.statusCode, secondChat.body).toBe(201);
    const secondSystem = (JSON.parse(received.at(-1)!) as { messages: Array<{ role: string; content: string }> })
      .messages[0]!.content;
    expect(secondSystem).toContain("Always answer in Spanish.");
    expect(secondSystem).not.toContain("Always answer in French.");

    const cleared = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { aiAssistantInstructionsPageId: null },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect((cleared.json() as { user: Record<string, unknown> }).user).toMatchObject({
      aiAssistantInstructionsPageId: null,
      aiAssistantInstructionsPageTitle: null,
    });
    received.length = 0;
    const thirdChat = await built.app.inject({
      method: "POST",
      url: `${base}/ai/chat`,
      headers: headers(owner),
      payload: { message: "Hello third", useConnectors: false, useWebSearch: false },
    });
    expect(thirdChat.statusCode, thirdChat.body).toBe(201);
    const thirdSystem = (JSON.parse(received.at(-1)!) as { messages: Array<{ role: string; content: string }> })
      .messages[0]!.content;
    expect(thirdSystem).not.toContain("Always answer in Spanish.");
  });
});
