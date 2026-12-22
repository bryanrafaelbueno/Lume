import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "workflowy-import-secret",
      mailProvider: "none",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

interface BlockNode {
  type: string;
  richText?: Array<{ text: string }>;
  children?: BlockNode[];
}

function blockText(block: BlockNode): string {
  return (block.richText ?? []).map((span) => span.text).join("");
}

async function ownerContext() {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email: `workflowy-${Date.now()}@example.com`, name: "Workflowy Owner", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  const csrf = (response.json() as { csrfToken: string }).csrfToken;
  const headers = { cookie, "x-csrf-token": csrf };
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: `Workflowy Import WS ${Date.now()}` },
    headers,
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return { workspaceId: (ws.json() as { workspace: { id: string } }).workspace.id, headers };
}

describe("Workflowy outline import", () => {
  it("imports nested Workflowy plain-text outlines as nested bulleted blocks", async () => {
    const { workspaceId, headers } = await ownerContext();
    const outline = [
      "- Project plan",
      "  - Research",
      "    - Interview notes",
      "    - Competitor scan",
      "  - Design",
      "    - Wireframes",
      "- Launch checklist",
      "  - QA pass",
    ].join("\n");
    const imported = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/import`,
      headers,
      payload: {
        format: "workflowy",
        filename: "Project outline.txt",
        content: outline,
      },
    });
    expect(imported.statusCode, imported.body).toBe(201);
    const result = imported.json() as { pageIds: string[]; blocksImported: number };
    expect(result.pageIds).toHaveLength(1);
    expect(result.blocksImported).toBe(8);

    const page = await built.app.inject({
      method: "GET",
      url: `/api/pages/${result.pageIds[0]}`,
      headers,
    });
    expect(page.statusCode, page.body).toBe(200);
    const body = page.json() as { page: { title: string }; blocks: BlockNode[] };
    expect(body.page.title).toBe("Project outline");
    expect(body.blocks).toHaveLength(2);
    expect(body.blocks.map(blockText)).toEqual(["Project plan", "Launch checklist"]);
    expect(body.blocks.every((block) => block.type === "bulleted_list_item")).toBe(true);
    expect(body.blocks[0]?.children?.map(blockText)).toEqual(["Research", "Design"]);
    expect(body.blocks[0]?.children?.[0]?.children?.map(blockText)).toEqual(["Interview notes", "Competitor scan"]);
    expect(body.blocks[0]?.children?.[1]?.children?.map(blockText)).toEqual(["Wireframes"]);
    expect(body.blocks[1]?.children?.map(blockText)).toEqual(["QA pass"]);
    expect(body.blocks[0]?.children?.[0]?.children?.[0]?.type).toBe("bulleted_list_item");

    const history = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/imports`,
      headers,
    });
    expect(history.statusCode, history.body).toBe(200);
    expect(history.json() as unknown).toMatchObject({
      imports: [
        expect.objectContaining({
          format: "workflowy",
          filename: "Project outline.txt",
          pageCount: 1,
          blockCount: 8,
        }),
      ],
    });
  });

  it("accepts tab-indented plain lines, custom titles and a parent page, and rejects empty exports", async () => {
    const { workspaceId, headers } = await ownerContext();
    const parentResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers,
      payload: { title: "Imports", text: "Parent page" },
    });
    const parentId = (parentResponse.json() as { page: { id: string } }).page.id;

    const imported = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/import`,
      headers,
      payload: {
        format: "workflowy",
        filename: "notes.txt",
        title: "Workflowy Notes",
        parentPageId: parentId,
        content: "Root A\n\tChild A1\n\t\tGrandchild\nRoot B",
      },
    });
    expect(imported.statusCode, imported.body).toBe(201);
    const result = imported.json() as { pageIds: string[]; blocksImported: number };
    expect(result.blocksImported).toBe(4);
    const page = await built.app.inject({
      method: "GET",
      url: `/api/pages/${result.pageIds[0]}`,
      headers,
    });
    expect(page.statusCode, page.body).toBe(200);
    const body = page.json() as {
      page: { title: string; parentId: string | null; parentType: string };
      blocks: BlockNode[];
    };
    expect(body.page).toMatchObject({ title: "Workflowy Notes", parentId, parentType: "page" });
    expect(body.blocks.map(blockText)).toEqual(["Root A", "Root B"]);
    expect(body.blocks[0]?.children?.[0]?.children?.map(blockText)).toEqual(["Grandchild"]);

    const empty = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/import`,
      headers,
      payload: { format: "workflowy", filename: "empty.txt", content: "   \n\n" },
    });
    expect(empty.statusCode).toBe(400);
    expect(empty.body).toContain("Workflowy export is empty");
  });
});
