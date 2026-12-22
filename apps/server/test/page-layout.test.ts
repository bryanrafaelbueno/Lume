import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "page-layout-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Page appearance, layout options and page discussions", () => {
  it("validates and persists outline, page discussions and inline comments layout settings", async () => {
    const stamp = Date.now();
    const owner = await register(`layout-owner-${stamp}@example.com`, "Layout Owner");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Layout Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;

    const invalidCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Invalid Layout", layout: { outline: "yes" } },
    });
    expect(invalidCreate.statusCode).toBe(400);
    expect(invalidCreate.body).toContain("Outline must be a boolean");

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: {
        title: "Layout Page",
        text: "Layout block",
        layout: { outline: false, pageDiscussions: true, inlineComments: "minimal" },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const createdBody = created.json() as {
      page: { id: string; layout: { outline: boolean; pageDiscussions: boolean; inlineComments: string } };
    };
    const pageId = createdBody.page.id;
    expect(createdBody.page.layout).toMatchObject({
      outline: false,
      pageDiscussions: true,
      inlineComments: "minimal",
    });

    const updated = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
      payload: { layout: { outline: true, pageDiscussions: false, inlineComments: "default" } },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect((updated.json() as { page: { layout: Record<string, unknown> } }).page.layout).toMatchObject({
      outline: true,
      pageDiscussions: false,
      inlineComments: "default",
    });

    for (const [payload, message] of [
      [{ layout: { outline: "off" } }, "Outline must be a boolean"],
      [{ layout: { pageDiscussions: 1 } }, "Page discussions must be a boolean"],
      [{ layout: { inlineComments: "compact" } }, "Inline comments must be default or minimal"],
    ] as const) {
      const invalid = await built.app.inject({
        method: "PATCH",
        url: `/api/pages/${pageId}`,
        headers: headers(owner),
        payload,
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.body).toContain(message);
    }
  });

  it("blocks page-level comments when page discussions are turned off while allowing inline comments", async () => {
    const stamp = Date.now();
    const owner = await register(`layout-comments-${stamp}@example.com`, "Layout Comments");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Layout Comments Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Discussion Page", text: "Comment target" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const pageId = (created.json() as { page: { id: string } }).page.id;
    const detail = await built.app.inject({ method: "GET", url: `/api/pages/${pageId}`, headers: headers(owner) });
    const blockId = (detail.json() as { blocks: Array<{ id: string }> }).blocks[0]!.id;

    const initialPageComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Initial page discussion" },
    });
    expect(initialPageComment.statusCode, initialPageComment.body).toBe(201);
    const pageCommentId = (initialPageComment.json() as { comment: { id: string } }).comment.id;

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
      payload: { layout: { pageDiscussions: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);

    const blockedPageComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Blocked page discussion" },
    });
    expect(blockedPageComment.statusCode).toBe(403);
    expect(blockedPageComment.body).toContain("Page discussions are turned off for this page.");

    const blockedReply = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Blocked page reply", parentId: pageCommentId },
    });
    expect(blockedReply.statusCode).toBe(403);

    const inlineComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Inline block comment", blockId },
    });
    expect(inlineComment.statusCode, inlineComment.body).toBe(201);

    const enabled = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
      payload: { layout: { pageDiscussions: true } },
    });
    expect(enabled.statusCode, enabled.body).toBe(200);
    const allowedPageComment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Allowed page discussion again" },
    });
    expect(allowedPageComment.statusCode, allowedPageComment.body).toBe(201);

    const list = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments?includeResolved=true`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    const comments = (list.json() as { comments: Array<{ content: string; blockId: string | null }> }).comments;
    expect(comments.map((comment) => comment.content)).toEqual(
      expect.arrayContaining(["Initial page discussion", "Inline block comment", "Allowed page discussion again"]),
    );
    expect(comments.find((comment) => comment.content === "Inline block comment")?.blockId).toBe(blockId);
    expect(comments.find((comment) => comment.content === "Initial page discussion")?.blockId).toBeNull();
  });

  it("validates and persists database page layout settings exposed by the database bundle", async () => {
    const stamp = Date.now();
    const owner = await register(`database-layout-${stamp}@example.com`, "Database Layout");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Database Layout Workspace" },
    });
    expect(wsResponse.statusCode, wsResponse.body).toBe(201);
    const workspaceId = (wsResponse.json() as { workspace: { id: string } }).workspace.id;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Layout Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "status", config: { options: ["Open", "Done"] } },
        ],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const createdBody = created.json() as {
      database: { database: { id: string }; pageId: string };
    };
    const databaseId = createdBody.database.database.id;
    const pageId = createdBody.database.pageId;
    const layout = {
      structure: "tabs",
      inlineComments: "minimal",
      pageDiscussions: false,
      propertyIcons: true,
      fullWidth: true,
      databaseTemplates: false,
      propertyLabels: false,
      headerBacklinks: false,
      moduleOrder: ["discussions", "header", "properties", "content"],
      panelPageIds: ["pg_panel_shortcut"],
      headerProperties: ["Status"],
      hiddenProperties: ["Name"],
      propertyOrder: ["Status", "Name"],
      propertySections: [{ id: "sec-status", title: "Details", propertyNames: ["Status"] }],
      tabs: [
        { id: "overview", title: "Overview", modules: ["header", "properties"] },
        { id: "activity", title: "Activity", modules: ["discussions"] },
      ],
    };
    const saved = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: headers(owner),
      payload: { layout: { pageDiscussions: false, inlineComments: "minimal", databasePage: layout } },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((saved.json() as { page: { layout: Record<string, unknown> } }).page.layout.databasePage).toEqual(layout);
    const bundle = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}`,
      headers: headers(owner),
    });
    expect(bundle.statusCode, bundle.body).toBe(200);
    expect((bundle.json() as { page: { layout: { databasePage: unknown } } }).page.layout.databasePage).toEqual(layout);

    for (const [payload, message] of [
      [{ layout: { databasePage: "tabs" } }, "Database page layout must be an object"],
      [{ layout: { databasePage: { structure: "columns" } } }, "Database page structure must be simple or tabs"],
      [{ layout: { databasePage: { inlineComments: "compact" } } }, "Inline comments must be default or minimal"],
      [{ layout: { databasePage: { fullWidth: "yes" } } }, "Database page fullWidth must be a boolean"],
      [{ layout: { databasePage: { headerBacklinks: "no" } } }, "Database page headerBacklinks must be a boolean"],
      [
        { layout: { databasePage: { moduleOrder: ["header", "sidebar"] } } },
        "Database page moduleOrder must contain header, properties, discussions or content",
      ],
      [
        { layout: { databasePage: { panelPageIds: ["ok", 1] } } },
        "Database page panelPageIds must be an array of page ids",
      ],
      [
        { layout: { databasePage: { propertySections: "nope" } } },
        "Database page propertySections must be an array of sections",
      ],
      [
        { layout: { databasePage: { propertySections: [{ id: "a", title: "", propertyNames: [] }] } } },
        "Database page section must include an id, title and propertyNames",
      ],
      [
        {
          layout: {
            databasePage: {
              propertySections: [
                { id: "same", title: "One", propertyNames: [] },
                { id: "same", title: "Two", propertyNames: [] },
              ],
            },
          },
        },
        "Database page section ids must be unique",
      ],
      [{ layout: { databasePage: { tabs: [] } } }, "Database page tabs must be an array of tabs"],
      [
        { layout: { databasePage: { tabs: [{ id: "a", title: "A", modules: ["sidebar"] }] } } },
        "Database page tab modules must contain header, properties, discussions or content",
      ],
      [
        {
          layout: {
            databasePage: {
              tabs: [
                { id: "same", title: "One", modules: [] },
                { id: "same", title: "Two", modules: [] },
              ],
            },
          },
        },
        "Database page tab ids must be unique",
      ],
      [
        { layout: { databasePage: { headerProperties: ["Status", 1] } } },
        "Database page headerProperties must be an array of property names",
      ],
    ] as const) {
      const invalid = await built.app.inject({
        method: "PATCH",
        url: `/api/pages/${pageId}`,
        headers: headers(owner),
        payload,
      });
      expect(invalid.statusCode, `${JSON.stringify(payload)} ${invalid.body}`).toBe(400);
      expect(invalid.body).toContain(message);
    }
  });
});
