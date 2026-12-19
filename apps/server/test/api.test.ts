import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
}

let built: BuiltApp;

async function register(email: string, name: string, password = "StrongPassword123"): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookieHeader = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
  return { cookie: cookieHeader.split(";")[0]!, csrf: body.csrfToken, userId: body.user.id };
}

function authHeaders(session: Session, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: session.cookie, "x-csrf-token": session.csrf, ...extra };
}

async function createWorkspace(session: Session, name = "Test Workspace") {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: authHeaders(session),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string; slug: string } }).workspace;
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("API - authentication, workspace, invitations and isolation (VFY-TC-024, 043, 100, 103)", () => {
  it("registers, creates workspace, lists and enforces password policy and CSRF", async () => {
    const weak = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: "weak@example.com", name: "W", password: "123" },
    });
    expect(weak.statusCode).toBe(400);
    const owner = await register("owner@example.com", "Owner");
    const workspace = await createWorkspace(owner);
    expect(workspace.slug).toBe("test-workspace");
    const list = await built.app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { cookie: owner.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { workspaces: unknown[] }).workspaces).toHaveLength(1);
    // CSRF missing on mutation with session cookie.
    const noCsrf = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: { cookie: owner.cookie },
      payload: { name: "No CSRF" },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect((noCsrf.json() as { code: string }).code).toBe("csrf_invalid");
    // Wrong password returns 401 generic message.
    const badLogin = await built.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "owner@example.com", password: "Wrong12345" },
    });
    expect(badLogin.statusCode).toBe(401);
    expect((badLogin.json() as { detail: string }).detail).toBe("Invalid credentials");
  });

  it("invites member and guest, accepts invitation and restricts guest to the page", async () => {
    const owner = await register("owner2@example.com", "Owner 2");
    const workspace = await createWorkspace(owner, "Invitations Workspace");
    const member = await register("member@example.com", "Member");
    const guest = await register("guest@example.com", "Guest");
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(owner),
      payload: { title: "Secret page" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;

    const inviteMember = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: authHeaders(owner),
      payload: { email: "member@example.com", role: "member" },
    });
    expect(inviteMember.statusCode, inviteMember.body).toBe(201);
    const memberToken = (inviteMember.json() as { inviteToken: string }).inviteToken;
    const acceptMember = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${memberToken}/accept`,
      headers: authHeaders(member),
    });
    expect(acceptMember.statusCode, acceptMember.body).toBe(200);

    const inviteGuest = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: authHeaders(owner),
      payload: { email: "guest@example.com", role: "guest", pageId, level: "view" },
    });
    expect(inviteGuest.statusCode, inviteGuest.body).toBe(201);
    const guestToken = (inviteGuest.json() as { inviteToken: string }).inviteToken;
    const acceptGuest = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${guestToken}/accept`,
      headers: authHeaders(guest),
    });
    expect(acceptGuest.statusCode, acceptGuest.body).toBe(200);

    const guestPage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: guest.cookie },
    });
    expect(guestPage.statusCode, guestPage.body).toBe(200);
    expect((guestPage.json() as { page: { accessLevel: string } }).page.accessLevel).toBe("view");
    // Guest only lists the page explicitly shared and cannot edit or create pages.
    const listing = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: { cookie: guest.cookie },
    });
    expect(listing.statusCode).toBe(200);
    const listedPages = (listing.json() as { pages: Array<{ id: string }> }).pages;
    expect(listedPages.map((p) => p.id)).toEqual([pageId]);
    const edit = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(guest),
      payload: { title: "Hack" },
    });
    expect(edit.statusCode).toBe(403);
    const guestPageCreation = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(guest),
      payload: { title: "New" },
    });
    expect(guestPageCreation.statusCode).toBe(403);
  });

  it("isolates workspaces between tenants", async () => {
    const ownerA = await register("ownerA@example.com", "Owner A");
    const ownerB = await register("ownerB@example.com", "Owner B");
    const wsA = await createWorkspace(ownerA, "Tenant A");
    const wsB = await createWorkspace(ownerB, "Tenant B");
    const pageA = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${wsA.id}/pages`,
      headers: authHeaders(ownerA),
      payload: { title: "Private A" },
    });
    const pageAId = (pageA.json() as { page: { id: string } }).page.id;
    const leak = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageAId}`,
      headers: { cookie: ownerB.cookie },
    });
    expect(leak.statusCode).toBe(404);
    const list = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${wsA.id}/pages`,
      headers: { cookie: ownerB.cookie },
    });
    expect(list.statusCode).toBe(404);
    const ws = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${wsB.id}`,
      headers: { cookie: ownerB.cookie },
    });
    expect(ws.statusCode).toBe(200);
    // Token issued by A cannot read B.
    const tokenRes = await built.app.inject({
      method: "POST",
      url: "/api/tokens",
      headers: authHeaders(ownerA),
      payload: { name: "t", workspaceId: wsA.id, capabilities: ["read_content"] },
    });
    expect(tokenRes.statusCode, tokenRes.body).toBe(201);
    const token = (tokenRes.json() as { token: string }).token;
    const cross = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${wsB.id}/pages`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(cross.statusCode).toBe(404);
  });
});

describe("API - pages, blocks, versions, trash and sharing (VFY-TC-026/027/033/044/046/051)", () => {
  let session: Session;
  let workspaceId: string;
  let pageId: string;

  beforeAll(async () => {
    session = await register("pages@example.com", "Pages User");
    workspaceId = (await createWorkspace(session, "Pages Workspace")).id;
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: authHeaders(session),
      payload: { title: "My page", icon: "📄", text: "Hello world" },
    });
    expect(page.statusCode, page.body).toBe(201);
    pageId = (page.json() as { page: { id: string } }).page.id;
  });

  it("reads page, creates/edits/moves/reorders blocks and validates content", async () => {
    const read = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: session.cookie },
    });
    expect(read.statusCode, read.body).toBe(200);
    const body = read.json() as {
      page: { title: string; accessLevel: string; breadcrumbs: unknown[] };
      blocks: Array<{ id: string; type: string }>;
    };
    expect(body.page.accessLevel).toBe("full");
    expect(body.blocks[0]?.type).toBe("paragraph");

    const heading = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "heading_2", richText: [{ text: "Section" }] },
    });
    expect(heading.statusCode, heading.body).toBe(201);
    const headingId = (heading.json() as { block: { id: string } }).block.id;
    const todo = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "to_do", text: "Do", afterBlockId: body.blocks[0]!.id },
    });
    expect(todo.statusCode, todo.body).toBe(201);
    const todoId = (todo.json() as { block: { id: string } }).block.id;
    const bad = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "image", content: { url: "javascript:alert(1)" } },
    });
    expect(bad.statusCode).toBe(400);
    const patch = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${todoId}`,
      headers: authHeaders(session),
      payload: { content: { checked: true } },
    });
    expect(patch.statusCode, patch.body).toBe(200);
    const turned = await built.app.inject({
      method: "POST",
      url: `/api/blocks/${headingId}/turn-into`,
      headers: authHeaders(session),
      payload: { type: "heading_1" },
    });
    expect(turned.statusCode).toBe(200);
    const reorder = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks/reorder`,
      headers: authHeaders(session),
      payload: { orderedIds: [todoId, headingId] },
    });
    expect(reorder.statusCode).toBe(200);
    const synced = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "synced_block", syncedFromBlockId: todoId },
    });
    expect(synced.statusCode, synced.body).toBe(201);
    const syncedId = (synced.json() as { block: { id: string } }).block.id;
    const duplicateSynced = await built.app.inject({
      method: "POST",
      url: `/api/blocks/${syncedId}/duplicate`,
      headers: authHeaders(session),
    });
    expect(duplicateSynced.statusCode, duplicateSynced.body).toBe(201);
    expect(duplicateSynced.json()).toMatchObject({ block: { type: "to_do", syncedFromBlockId: null } });
    const unsynced = await built.app.inject({
      method: "POST",
      url: `/api/blocks/${syncedId}/unsync`,
      headers: authHeaders(session),
    });
    expect(unsynced.statusCode, unsynced.body).toBe(200);
    expect(unsynced.json()).toMatchObject({ block: { type: "to_do", syncedFromBlockId: null } });
    const syncedAgain = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "synced_block", syncedFromBlockId: todoId },
    });
    expect(syncedAgain.statusCode, syncedAgain.body).toBe(201);
    const syncedAgainId = (syncedAgain.json() as { block: { id: string } }).block.id;
    const deleteSynced = await built.app.inject({
      method: "DELETE",
      url: `/api/blocks/${syncedAgainId}`,
      headers: authHeaders(session),
    });
    expect(deleteSynced.statusCode, deleteSynced.body).toBe(200);
    const deleteBlock = await built.app.inject({
      method: "DELETE",
      url: `/api/blocks/${todoId}`,
      headers: authHeaders(session),
    });
    expect(deleteBlock.statusCode).toBe(200);
  });

  it("propagates synced blocks, enforces read-only copies and serves columns and tabs publicly", async () => {
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: authHeaders(session),
      payload: { title: "Containers API" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const containerPageId = (created.json() as { page: { id: string } }).page.id;
    const postBlock = async (payload: Record<string, unknown>) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/pages/${containerPageId}/blocks`,
        headers: authHeaders(session),
        payload,
      });
      expect(response.statusCode, response.body).toBe(201);
      return (response.json() as { block: { id: string; type: string } }).block;
    };
    try {
      const columns = await postBlock({ type: "column_list" });
      const leftColumn = await postBlock({ type: "column", parentId: columns.id });
      const rightColumn = await postBlock({ type: "column", parentId: columns.id });
      const leftParagraph = await postBlock({
        type: "paragraph",
        parentId: leftColumn.id,
        richText: [{ text: "Left column" }],
      });
      await postBlock({ type: "paragraph", parentId: rightColumn.id, richText: [{ text: "Right column" }] });

      const tabGroup = await postBlock({ type: "tab", content: { tabs: ["Plan", "Launch"] } });
      const planTab = await postBlock({ type: "tab", parentId: tabGroup.id });
      const launchTab = await postBlock({ type: "tab", parentId: tabGroup.id });
      await postBlock({ type: "paragraph", parentId: planTab.id, richText: [{ text: "Plan content" }] });
      await postBlock({ type: "paragraph", parentId: launchTab.id, richText: [{ text: "Launch content" }] });

      const source = await postBlock({ type: "synced_block", richText: [{ text: "Shared v1" }] });
      const copy = await postBlock({ type: "synced_block", syncedFromBlockId: source.id });
      const updateSource = await built.app.inject({
        method: "PATCH",
        url: `/api/blocks/${source.id}`,
        headers: authHeaders(session),
        payload: { richText: [{ text: "Shared v2" }] },
      });
      expect(updateSource.statusCode, updateSource.body).toBe(200);
      const rejectCopy = await built.app.inject({
        method: "PATCH",
        url: `/api/blocks/${copy.id}`,
        headers: authHeaders(session),
        payload: { richText: [{ text: "Blocked edit" }] },
      });
      expect(rejectCopy.statusCode).toBe(403);

      const page = await built.app.inject({
        method: "GET",
        url: `/api/pages/${containerPageId}`,
        headers: { cookie: session.cookie },
      });
      expect(page.statusCode, page.body).toBe(200);
      type TreeNode = {
        id: string;
        type: string;
        richText?: Array<{ text: string }>;
        content?: Record<string, unknown>;
        syncedFromBlockId?: string | null;
        children?: TreeNode[];
      };
      const tree = (page.json() as { blocks: TreeNode[] }).blocks;
      const copyNode = tree.find((block) => block.id === copy.id);
      expect(copyNode?.richText?.map((span) => span.text).join("")).toBe("Shared v2");

      const publish = await built.app.inject({
        method: "PUT",
        url: `/api/pages/${containerPageId}/access`,
        headers: authHeaders(session),
        payload: { generalAccess: "public", publicLevel: "edit" },
      });
      expect(publish.statusCode, publish.body).toBe(200);
      const slug = (publish.json() as { generalAccess: { slug: string } }).generalAccess.slug;
      const publicRead = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}` });
      expect(publicRead.statusCode, publicRead.body).toBe(200);
      const publicBlocks = (publicRead.json() as { blocks: TreeNode[] }).blocks;
      const publicColumns = publicBlocks.find((block) => block.id === columns.id);
      expect(publicColumns?.children?.map((column) => column.children?.[0]?.richText?.[0]?.text)).toEqual([
        "Left column",
        "Right column",
      ]);
      const publicTabs = publicBlocks.find((block) => block.id === tabGroup.id);
      expect(publicTabs?.content?.tabs).toEqual(["Plan", "Launch"]);
      expect(publicTabs?.children?.map((tab) => [tab.type, tab.children?.[0]?.richText?.[0]?.text])).toEqual([
        ["tab", "Plan content"],
        ["tab", "Launch content"],
      ]);
      const publicCopy = publicBlocks.find((block) => block.id === copy.id);
      expect(publicCopy?.richText?.map((span) => span.text).join("")).toBe("Shared v2");

      const publicEdit = await built.app.inject({
        method: "PATCH",
        url: `/api/public/pages/${slug}/blocks/${leftParagraph.id}`,
        payload: { text: "Left column edited publicly" },
      });
      expect(publicEdit.statusCode, publicEdit.body).toBe(200);
      const afterEdit = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}` });
      const afterBlocks = (afterEdit.json() as { blocks: TreeNode[] }).blocks;
      const editedColumn = afterBlocks.find((block) => block.id === columns.id)?.children?.[0]?.children?.[0];
      expect(editedColumn?.richText?.map((span) => span.text).join("")).toBe("Left column edited publicly");
    } finally {
      await built.app.inject({
        method: "DELETE",
        url: `/api/pages/${containerPageId}/permanent`,
        headers: authHeaders(session),
      });
    }
  });

  it("persists toggle children and validates date and person mentions in rich text", async () => {
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: authHeaders(session),
      payload: { title: "Toggle and mentions API" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const targetPageId = (created.json() as { page: { id: string } }).page.id;
    try {
      const toggle = await built.app.inject({
        method: "POST",
        url: `/api/pages/${targetPageId}/blocks`,
        headers: authHeaders(session),
        payload: { type: "toggle", richText: [{ text: "Release details" }] },
      });
      expect(toggle.statusCode, toggle.body).toBe(201);
      const toggleId = (toggle.json() as { block: { id: string } }).block.id;
      const child = await built.app.inject({
        method: "POST",
        url: `/api/pages/${targetPageId}/blocks`,
        headers: authHeaders(session),
        payload: {
          type: "paragraph",
          parentId: toggleId,
          richText: [
            { text: "Due " },
            { text: "Today", mention: { type: "date", date: "today" } },
            { text: " by " },
            { text: "@Pages User", mention: { type: "user", id: session.userId } },
          ],
        },
      });
      expect(child.statusCode, child.body).toBe(201);
      const childId = (child.json() as { block: { id: string } }).block.id;
      const invalidDate = await built.app.inject({
        method: "PATCH",
        url: `/api/blocks/${childId}`,
        headers: authHeaders(session),
        payload: { richText: [{ text: "Bad", mention: { type: "date", date: "2026-02-31" } }] },
      });
      expect(invalidDate.statusCode).toBe(400);
      const invalidMention = await built.app.inject({
        method: "PATCH",
        url: `/api/blocks/${childId}`,
        headers: authHeaders(session),
        payload: { richText: [{ text: "Bad", mention: { type: "mention" } }] },
      });
      expect(invalidMention.statusCode).toBe(400);
      const detail = await built.app.inject({
        method: "GET",
        url: `/api/pages/${targetPageId}`,
        headers: { cookie: session.cookie },
      });
      expect(detail.statusCode, detail.body).toBe(200);
      const blocks = (
        detail.json() as {
          blocks: Array<{
            id: string;
            type: string;
            richText?: Array<{ text: string; mention?: { type: string; id?: string; date?: string } }>;
            children?: Array<{
              id: string;
              richText?: Array<{ text: string; mention?: { type: string; id?: string; date?: string } }>;
            }>;
          }>;
        }
      ).blocks;
      const toggleNode = blocks.find((block) => block.id === toggleId);
      expect(toggleNode?.type).toBe("toggle");
      expect(toggleNode?.children?.[0]?.id).toBe(childId);
      const spans = toggleNode?.children?.[0]?.richText ?? [];
      expect(spans.find((span) => span.mention?.type === "date")?.mention).toEqual({
        type: "date",
        date: "today",
      });
      expect(spans.find((span) => span.mention?.type === "user")?.mention).toEqual({
        type: "user",
        id: session.userId,
      });
    } finally {
      await built.app.inject({
        method: "DELETE",
        url: `/api/pages/${targetPageId}/permanent`,
        headers: authHeaders(session),
      });
    }
  });

  it("runs idempotent collaboration/offline batch and returns canonical state", async () => {
    const opId = `op-${Date.now()}`;
    const batch = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks/batch`,
      headers: authHeaders(session),
      payload: {
        clientId: "client-1",
        ops: [{ opId, kind: "insert", type: "paragraph", richText: [{ text: "Offline edit" }] }],
      },
    });
    expect(batch.statusCode, batch.body).toBe(200);
    const body = batch.json() as { applied: string[]; blocks: unknown[] };
    expect(body.applied).toEqual([opId]);
    const replay = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks/batch`,
      headers: authHeaders(session),
      payload: {
        clientId: "client-1",
        ops: [{ opId, kind: "insert", type: "paragraph", richText: [{ text: "Offline edit" }] }],
      },
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { applied: string[] }).applied).toEqual([]);
    expect((replay.json() as { results: Array<{ status: string }> }).results[0]?.status).toBe("duplicate");
  });

  it("mirrors code and equation text between rich text and content for exports and search", async () => {
    const code = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "code", richText: [{ text: "const total = 1;" }], content: { language: "javascript" } },
    });
    expect(code.statusCode, code.body).toBe(201);
    const codeBody = code.json() as {
      block: { id: string; content: { language: string; code: string }; richText: Array<{ text: string }> };
    };
    expect(codeBody.block.content).toMatchObject({ language: "javascript", code: "const total = 1;" });

    const equation = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "equation", content: { expression: "a^2 + b^2 = c^2" } },
    });
    expect(equation.statusCode, equation.body).toBe(201);
    const equationBody = equation.json() as {
      block: { id: string; content: { expression: string }; richText: Array<{ text: string }> };
    };
    expect(equationBody.block.content.expression).toBe("a^2 + b^2 = c^2");
    expect(equationBody.block.richText[0]?.text).toBe("a^2 + b^2 = c^2");

    const editedEquation = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${equationBody.block.id}`,
      headers: authHeaders(session),
      payload: { richText: [{ text: "E = mc^2" }] },
    });
    expect(editedEquation.statusCode, editedEquation.body).toBe(200);
    expect((editedEquation.json() as { block: { content: { expression: string } } }).block.content.expression).toBe(
      "E = mc^2",
    );

    const batchUpdate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks/batch`,
      headers: authHeaders(session),
      payload: {
        clientId: "rich-text-client",
        ops: [
          {
            opId: `op-code-${Date.now()}`,
            kind: "update",
            blockId: codeBody.block.id,
            richText: [{ text: "const total = 2;" }],
            content: { language: "typescript" },
          },
        ],
      },
    });
    expect(batchUpdate.statusCode, batchUpdate.body).toBe(200);
    type BatchBlock = { id: string; content: Record<string, unknown>; children?: BatchBlock[] };
    const flatten = (items: BatchBlock[]): BatchBlock[] =>
      items.flatMap((item) => [item, ...flatten(item.children ?? [])]);
    const updatedCode = flatten((batchUpdate.json() as { blocks: BatchBlock[] }).blocks).find(
      (item) => item.id === codeBody.block.id,
    );
    expect(updatedCode?.content).toMatchObject({ language: "typescript", code: "const total = 2;" });

    const paragraph = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "paragraph", richText: [{ text: "print('hi')" }] },
    });
    const paragraphId = (paragraph.json() as { block: { id: string } }).block.id;
    const turned = await built.app.inject({
      method: "POST",
      url: `/api/blocks/${paragraphId}/turn-into`,
      headers: authHeaders(session),
      payload: { type: "code" },
    });
    expect(turned.statusCode, turned.body).toBe(200);
    expect((turned.json() as { block: { content: { code: string } } }).block.content.code).toBe("print('hi')");

    const cleared = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${paragraphId}`,
      headers: authHeaders(session),
      payload: { richText: [] },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect((cleared.json() as { block: { content: { code: string } } }).block.content.code).toBe("");
  });

  it("re-signs stored file URLs on public page blocks", async () => {
    const boundary = `----lume-public-media-${Date.now()}`;
    const upload = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/files`,
      headers: { ...authHeaders(session), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="guide.txt"\r\nContent-Type: text/plain\r\n\r\npublic media body\r\n--${boundary}--\r\n`,
    });
    expect(upload.statusCode, upload.body).toBe(201);
    const file = (upload.json() as { file: { id: string; downloadUrl: string } }).file;
    const block = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: {
        type: "file",
        content: { fileId: file.id, url: "https://example.invalid/expired", caption: "Public guide" },
      },
    });
    expect(block.statusCode, block.body).toBe(201);
    const blockId = (block.json() as { block: { id: string } }).block.id;
    const access = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: authHeaders(session),
      payload: { generalAccess: "public", publicLevel: "view" },
    });
    expect(access.statusCode, access.body).toBe(200);
    const slug = (access.json() as { generalAccess: { slug: string } }).generalAccess.slug;
    const publicRead = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}` });
    expect(publicRead.statusCode, publicRead.body).toBe(200);
    const publicBlock = (publicRead.json() as { blocks: Array<{ id: string; content: { url?: string } }> }).blocks.find(
      (item) => item.id === blockId,
    );
    expect(publicBlock?.content.url).toContain(`/api/files/${file.id}/content?expires=`);
    const signed = new URL(publicBlock!.content.url!);
    const content = await built.app.inject({ method: "GET", url: `${signed.pathname}${signed.search}` });
    expect(content.statusCode, content.body).toBe(200);
    expect(content.body).toContain("public media body");
    expect(content.headers["content-disposition"]).toContain("inline");
    const deleted = await built.app.inject({
      method: "DELETE",
      url: `/api/files/${file.id}`,
      headers: authHeaders(session),
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
  });

  it("versions, compares diff and restores a version", async () => {
    const versions = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/versions`,
      headers: { cookie: session.cookie },
    });
    expect(versions.statusCode).toBe(200);
    const list = (versions.json() as { versions: Array<{ id: string; version: number }> }).versions;
    expect(list.length).toBeGreaterThan(0);
    const created = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/versions`,
      headers: authHeaders(session),
      payload: { label: "milestone" },
    });
    expect(created.statusCode).toBe(201);
    const versionId = (created.json() as { version: number }).version;
    const versionsAfter = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/versions`,
      headers: { cookie: session.cookie },
    });
    const version = (versionsAfter.json() as { versions: Array<{ id: string; version: number }> }).versions.find(
      (item) => item.version === versionId,
    )!;
    const preview = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/versions/${version.id}`,
      headers: { cookie: session.cookie },
    });
    expect(preview.statusCode, preview.body).toBe(200);
    const previewBody = preview.json() as {
      version: { id: string; version: number; title: string; label: string | null };
      blocks: Array<{ type: string; content?: Record<string, unknown>; children?: unknown[] }>;
    };
    expect(previewBody.version).toMatchObject({ id: version.id, version: versionId, label: "milestone" });
    expect(previewBody.version.title).toBe("My page");
    expect(Array.isArray(previewBody.blocks)).toBe(true);
    const missingPreview = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/versions/ver_missing`,
      headers: { cookie: session.cookie },
    });
    expect(missingPreview.statusCode).toBe(404);
    await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(session),
      payload: { title: "Changed title" },
    });
    const diff = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/versions/${version.id}/diff`,
      headers: { cookie: session.cookie },
    });
    expect(diff.statusCode, diff.body).toBe(200);
    const restore = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/versions/${version.id}/restore`,
      headers: authHeaders(session),
    });
    expect(restore.statusCode, restore.body).toBe(200);
    expect((restore.json() as { page: { title: string } }).page.title).toBe("My page");
  });

  it("duplicates, locks editing, moves to trash, restores and permanently deletes", async () => {
    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/duplicate`,
      headers: authHeaders(session),
      payload: { includeChildren: false },
    });
    expect(duplicate.statusCode, duplicate.body).toBe(201);
    const copyId = (duplicate.json() as { page: { id: string } }).page.id;
    expect(copyId).not.toBe(pageId);

    const lock = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/lock`,
      headers: authHeaders(session),
    });
    expect(lock.statusCode).toBe(200);
    const lockedDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: session.cookie },
    });
    expect(lockedDetail.statusCode, lockedDetail.body).toBe(200);
    const lockedBody = lockedDetail.json() as {
      page: { isLocked: boolean };
      capabilities: { canEdit: boolean };
      blocks: Array<{ id: string }>;
    };
    expect(lockedBody.page.isLocked).toBe(true);
    expect(lockedBody.capabilities.canEdit).toBe(false);
    const lockedBlockId = lockedBody.blocks[0]!.id;
    const blockedTitle = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(session),
      payload: { title: "Blocked while locked" },
    });
    expect(blockedTitle.statusCode).toBe(403);
    const blockedBlock = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${lockedBlockId}`,
      headers: authHeaders(session),
      payload: { text: "Blocked while locked" },
    });
    expect(blockedBlock.statusCode).toBe(403);
    const blockedCreate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "paragraph", text: "Blocked while locked" },
    });
    expect(blockedCreate.statusCode).toBe(403);
    const unlocked = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/unlock`,
      headers: authHeaders(session),
    });
    expect(unlocked.statusCode).toBe(200);
    const unlockedDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: session.cookie },
    });
    expect((unlockedDetail.json() as { capabilities: { canEdit: boolean } }).capabilities.canEdit).toBe(true);

    const move = await built.app.inject({
      method: "POST",
      url: `/api/pages/${copyId}/move`,
      headers: authHeaders(session),
      payload: { parentType: "page", parentId: pageId },
    });
    expect(move.statusCode, move.body).toBe(200);
    const readMoved = await built.app.inject({
      method: "GET",
      url: `/api/pages/${copyId}`,
      headers: { cookie: session.cookie },
    });
    expect((readMoved.json() as { page: { breadcrumbs: unknown[] } }).page.breadcrumbs).toHaveLength(2);

    const remove = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${copyId}`,
      headers: authHeaders(session),
    });
    expect(remove.statusCode).toBe(200);
    const trash = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/trash`,
      headers: { cookie: session.cookie },
    });
    expect((trash.json() as { pages: Array<{ id: string }> }).pages.map((p) => p.id)).toContain(copyId);
    const restore = await built.app.inject({
      method: "POST",
      url: `/api/pages/${copyId}/restore`,
      headers: authHeaders(session),
    });
    expect(restore.statusCode, restore.body).toBe(200);
    await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${copyId}`,
      headers: authHeaders(session),
    });
    const permanent = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${copyId}/permanent`,
      headers: authHeaders(session),
    });
    expect(permanent.statusCode, permanent.body).toBe(200);
  });

  it("shares via group and public link with expiration, and blocks token without capability", async () => {
    const group = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/groups`,
      headers: authHeaders(session),
      payload: { name: "Editors", memberIds: [session.userId] },
    });
    expect(group.statusCode, group.body).toBe(201);
    const groupId = (group.json() as { group: { id: string } }).group.id;
    const share = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: authHeaders(session),
      payload: {
        generalAccess: "public",
        publicLevel: "view",
        entries: [{ principalKind: "group", principalId: groupId, level: "edit" }],
      },
    });
    expect(share.statusCode, share.body).toBe(200);
    const publicSlug = (share.json() as { generalAccess: { slug: string } }).generalAccess.slug;
    const publicRead = await built.app.inject({
      method: "GET",
      url: `/api/public/pages/${publicSlug}`,
    });
    expect(publicRead.statusCode, publicRead.body).toBe(200);
    expect((publicRead.json() as { page: { title: string } }).page.title).toBe("My page");
    expect((publicRead.json() as { breadcrumbs: unknown[] }).breadcrumbs).toEqual([]);
    const publicWrite = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      payload: { title: "x" },
    });
    expect(publicWrite.statusCode).toBe(401);
    const tokenRes = await built.app.inject({
      method: "POST",
      url: "/api/tokens",
      headers: authHeaders(session),
      payload: { name: "readonly", workspaceId, capabilities: ["read_content"] },
    });
    const token = (tokenRes.json() as { token: string }).token;
    const tokenRead = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(tokenRead.statusCode, tokenRead.body).toBe(200);
    const tokenWrite = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { title: "cannot write" },
    });
    expect(tokenWrite.statusCode).toBe(403);
  });
});

describe("API - databases, relations, rollup, formulas, views and forms (VFY-TC-031/036/048/049/050/057)", () => {
  let session: Session;
  let workspaceId: string;
  let projectsDb: {
    database: { id: string; pageId: string };
    dataSources: Array<{
      id: string;
      properties: Array<{ id: string; name: string; type: string }>;
    }>;
  };
  let tasksDsId: string;
  let projectDsId: string;

  beforeAll(async () => {
    session = await register("db@example.com", "DB User");
    workspaceId = (await createWorkspace(session, "Workspace DB")).id;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: authHeaders(session),
      payload: {
        name: "Projects",
        properties: [
          { name: "Name", type: "title" },
          { name: "Budget", type: "number" },
          { name: "Status", type: "status" },
        ],
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    projectsDb = (created.json() as { database: typeof projectsDb }).database;
    projectDsId = projectsDb.dataSources[0]!.id;
  });

  it("creates data source, properties, dual relation, rollup, formula and views", async () => {
    const tasksDb = await built.app.inject({
      method: "POST",
      url: `/api/databases/${projectsDb.database.id}/data-sources`,
      headers: authHeaders(session),
      payload: {
        name: "Tasks",
        properties: [
          { name: "Name", type: "title" },
          { name: "Estimate", type: "number" },
        ],
      },
    });
    expect(tasksDb.statusCode, tasksDb.body).toBe(201);
    tasksDsId = (tasksDb.json() as { dataSource: { id: string } }).dataSource.id;
    const rel = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/properties`,
      headers: authHeaders(session),
      payload: {
        name: "Tasks",
        type: "relation",
        config: {
          dataSourceId: tasksDsId,
          type: "dual_property",
          relationName: "Project",
          maxItems: 5,
        },
      },
    });
    expect(rel.statusCode, rel.body).toBe(201);
    const rollup = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/properties`,
      headers: authHeaders(session),
      payload: {
        name: "Total Estimate",
        type: "rollup",
        config: { relationPropertyId: "Tasks", targetPropertyId: "Estimate", function: "sum" },
      },
    });
    expect(rollup.statusCode, rollup.body).toBe(201);
    const formula = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/properties`,
      headers: authHeaders(session),
      payload: {
        name: "Budget x2",
        type: "formula",
        config: { expression: 'prop("Budget") * 2 + prop("Total Estimate")' },
      },
    });
    expect(formula.statusCode, formula.body).toBe(201);
    const badFormula = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/properties`,
      headers: authHeaders(session),
      payload: { name: "Bad", type: "formula", config: { expression: "1 +" } },
    });
    expect(badFormula.statusCode).toBe(400);
    // Reverse property created automatically on tasks data source.
    const bundle = await built.app.inject({
      method: "GET",
      url: `/api/databases/${projectsDb.database.id}`,
      headers: { cookie: session.cookie },
    });
    const tasksSource = (
      bundle.json() as {
        database: {
          dataSources: Array<{ id: string; properties: Array<{ name: string; type: string }> }>;
        };
      }
    ).database.dataSources.find((ds) => ds.id === tasksDsId)!;
    expect(tasksSource.properties.some((property) => property.name === "Project" && property.type === "relation")).toBe(
      true,
    );

    for (const type of ["board", "gallery", "list", "calendar", "timeline", "chart", "map", "form"] as const) {
      const view = await built.app.inject({
        method: "POST",
        url: `/api/databases/${projectsDb.database.id}/views`,
        headers: authHeaders(session),
        payload: { type, name: `View ${type}`, dataSourceId: projectDsId },
      });
      // Missing required config properties for some types returns 400; create with defaults for supported ones.
      if (["board", "calendar", "timeline", "chart", "map"].includes(type))
        expect([400, 201]).toContain(view.statusCode);
      else expect(view.statusCode, view.body).toBe(201);
    }
  });

  it("creates records, syncs dual relation, computes rollup/formula and queries views", async () => {
    const project = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Apollo", Budget: 1000, Status: "Active" } },
    });
    expect(project.statusCode, project.body).toBe(201);
    const projectId = (project.json() as { record: { id: string } }).record.id;
    const task1 = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${tasksDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Design", Estimate: 50, Project: [projectId] } },
    });
    expect(task1.statusCode, task1.body).toBe(201);
    const taskId = (task1.json() as { record: { id: string } }).record.id;
    const task2 = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${tasksDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Build", Estimate: 70, Project: [projectId] } },
    });
    expect(task2.statusCode, task2.body).toBe(201);

    const projectRead = await built.app.inject({
      method: "GET",
      url: `/api/records/${projectId}`,
      headers: { cookie: session.cookie },
    });
    expect(projectRead.statusCode, projectRead.body).toBe(200);
    const props = (projectRead.json() as { properties: Record<string, unknown> }).properties;
    expect(props["Total Estimate"]).toBe(120);
    expect(props["Budget x2"]).toBe(2120);
    expect(Array.isArray(props.Tasks) && (props.Tasks as unknown[]).length === 2).toBe(true);

    // Update task estimate to trigger recompute; attempt writing formula returns 400.
    const taskPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${taskId}`,
      headers: authHeaders(session),
      payload: { properties: { Estimate: 100 } },
    });
    expect(taskPatch.statusCode, taskPatch.body).toBe(200);
    const projectRead2 = await built.app.inject({
      method: "GET",
      url: `/api/records/${projectId}`,
      headers: { cookie: session.cookie },
    });
    expect((projectRead2.json() as { properties: Record<string, unknown> }).properties["Total Estimate"]).toBe(170);
    const formulaWrite = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${projectId}`,
      headers: authHeaders(session),
      payload: { properties: { "Budget x2": 1 } },
    });
    expect(formulaWrite.statusCode).toBe(400);

    // Query default table view with filter/sort/pagination.
    const bundle = await built.app.inject({
      method: "GET",
      url: `/api/databases/${projectsDb.database.id}`,
      headers: { cookie: session.cookie },
    });
    const views = (
      bundle.json() as {
        database: {
          views: Array<{ id: string; dataSourceId: string; type: string; name: string }>;
        };
      }
    ).database.views;
    const tableView = views.find((view) => view.type === "table" && view.dataSourceId === projectDsId)!;
    const patchView = await built.app.inject({
      method: "PATCH",
      url: `/api/views/${tableView.id}`,
      headers: authHeaders(session),
      payload: {
        config: {
          sorts: [{ property: "Budget", direction: "descending" }],
          filters: { property: "Status", equals: "Active" },
          calculations: { Budget: "sum" },
        },
      },
    });
    expect(patchView.statusCode, patchView.body).toBe(200);
    const query = await built.app.inject({
      method: "GET",
      url: `/api/views/${tableView.id}/query?limit=1`,
      headers: { cookie: session.cookie },
    });
    expect(query.statusCode, query.body).toBe(200);
    const queryBody = query.json() as {
      records: Array<{ id: string }>;
      total: number;
      calculations: Record<string, number>;
      nextCursor: string | null;
    };
    expect(queryBody.total).toBe(1);
    expect(queryBody.records[0]?.id).toBe(projectId);
    expect(queryBody.calculations.Budget).toBe(1000);

    // Templates and sub-items / dependencies.
    const template = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/templates`,
      headers: authHeaders(session),
      payload: { name: "Standard project", properties: { Budget: 500, Status: "Planned" } },
    });
    expect(template.statusCode, template.body).toBe(201);
    const templateId = (template.json() as { template: { id: string } }).template.id;
    const fromTemplate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Gemini" }, templateId },
    });
    expect(fromTemplate.statusCode, fromTemplate.body).toBe(201);
    expect((fromTemplate.json() as { record: { properties: Record<string, unknown> } }).record.properties.Budget).toBe(
      500,
    );
    const subitem = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Subproject" }, parentRecordId: projectId },
    });
    expect(subitem.statusCode).toBe(201);
    const subitemId = (subitem.json() as { record: { id: string } }).record.id;
    const parentRead = await built.app.inject({
      method: "GET",
      url: `/api/records/${projectId}`,
      headers: { cookie: session.cookie },
    });
    expect(parentRead.statusCode, parentRead.body).toBe(200);
    expect((parentRead.json() as { subitems: Array<{ id: string; title: string }> }).subitems).toContainEqual({
      id: subitemId,
      title: "Subproject",
    });
    const childRead = await built.app.inject({
      method: "GET",
      url: `/api/records/${subitemId}`,
      headers: { cookie: session.cookie },
    });
    expect(childRead.statusCode, childRead.body).toBe(200);
    expect((childRead.json() as { parent: { id: string; title: string } }).parent).toEqual({
      id: projectId,
      title: "Apollo",
    });
    const subitemView = await built.app.inject({
      method: "POST",
      url: `/api/databases/${projectsDb.database.id}/views`,
      headers: authHeaders(session),
      payload: {
        name: "Sub-items filter test",
        type: "table",
        dataSourceId: projectDsId,
        config: { subitemFilterScope: "parents_only", subitemDisplayMode: "flattened" },
      },
    });
    expect(subitemView.statusCode, subitemView.body).toBe(201);
    const subitemViewId = (subitemView.json() as { view: { id: string } }).view.id;
    const querySubitemView = async () => {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/views/${subitemViewId}/query?limit=100`,
        headers: { cookie: session.cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { records: Array<{ id: string }> }).records.map((record) => record.id);
    };
    const parentOnlyIds = await querySubitemView();
    expect(parentOnlyIds).toContain(projectId);
    expect(parentOnlyIds).not.toContain(subitemId);
    const subitemOnlyPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/views/${subitemViewId}`,
      headers: authHeaders(session),
      payload: { config: { subitemFilterScope: "subitems_only" } },
    });
    expect(subitemOnlyPatch.statusCode, subitemOnlyPatch.body).toBe(200);
    const subitemOnlyIds = await querySubitemView();
    expect(subitemOnlyIds).toEqual([subitemId]);
    const allPatch = await built.app.inject({
      method: "PATCH",
      url: `/api/views/${subitemViewId}`,
      headers: authHeaders(session),
      payload: { config: { subitemFilterScope: "parents_and_subitems", subitemDisplayMode: "nested" } },
    });
    expect(allPatch.statusCode, allPatch.body).toBe(200);
    const allIds = await querySubitemView();
    expect(allIds).toContain(projectId);
    expect(allIds).toContain(subitemId);
    await built.app.inject({
      method: "DELETE",
      url: `/api/views/${subitemViewId}`,
      headers: authHeaders(session),
    });
    const dependency = await built.app.inject({
      method: "POST",
      url: `/api/records/${projectId}/dependencies`,
      headers: authHeaders(session),
      payload: { dependsOnRecordId: taskId },
    });
    expect(dependency.statusCode, dependency.body).toBe(201);
    // Cross-data-source dependency allowed by our model; test cycle prevention with same DS records.
    const project2 = (fromTemplate.json() as { record: { id: string } }).record.id;
    const dep = await built.app.inject({
      method: "POST",
      url: `/api/records/${project2}/dependencies`,
      headers: authHeaders(session),
      payload: { dependsOnRecordId: projectId },
    });
    expect(dep.statusCode).toBe(201);
    const cycle = await built.app.inject({
      method: "POST",
      url: `/api/records/${projectId}/dependencies`,
      headers: authHeaders(session),
      payload: { dependsOnRecordId: project2 },
    });
    expect(cycle.statusCode).toBe(400);
    const projectDeps = await built.app.inject({
      method: "GET",
      url: `/api/records/${projectId}/dependencies`,
      headers: { cookie: session.cookie },
    });
    expect(projectDeps.statusCode, projectDeps.body).toBe(200);
    const projectDepsBody = projectDeps.json() as {
      blockedBy: Array<{ id: string; title: string; dataSourceId: string; pageId: string | null }>;
      blocking: Array<{ id: string; title: string; dataSourceId: string }>;
    };
    expect(projectDepsBody.blockedBy.find((item) => item.id === taskId)).toMatchObject({
      title: "Design",
      dataSourceId: tasksDsId,
    });
    expect(projectDepsBody.blockedBy.find((item) => item.id === taskId)?.pageId).toBeTruthy();
    expect(projectDepsBody.blocking.find((item) => item.id === project2)?.title).toBe("Gemini");
    const taskDeps = await built.app.inject({
      method: "GET",
      url: `/api/records/${taskId}/dependencies`,
      headers: { cookie: session.cookie },
    });
    expect(taskDeps.statusCode, taskDeps.body).toBe(200);
    expect(
      (taskDeps.json() as { blocking: Array<{ id: string }> }).blocking.some((item) => item.id === projectId),
    ).toBe(true);
    const removeDep = await built.app.inject({
      method: "DELETE",
      url: `/api/records/${projectId}/dependencies/${taskId}`,
      headers: authHeaders(session),
    });
    expect(removeDep.statusCode, removeDep.body).toBe(200);
    const projectDepsAfter = await built.app.inject({
      method: "GET",
      url: `/api/records/${projectId}/dependencies`,
      headers: { cookie: session.cookie },
    });
    expect(
      (projectDepsAfter.json() as { blockedBy: Array<{ id: string }> }).blockedBy.some((item) => item.id === taskId),
    ).toBe(false);
  });

  it("manages property access rules and grants record access to named people", async () => {
    const stamp = Date.now();
    const memberEmail = `rules-member-${stamp}@example.com`;
    const owner = await register(`rules-owner-${stamp}@example.com`, "Rules Owner");
    const member = await register(memberEmail, "Rules Member");
    const workspace = await createWorkspace(owner, `Rules WS ${stamp}`);
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: authHeaders(owner),
      payload: { email: memberEmail, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const accept = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: authHeaders(member),
      payload: {},
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const database = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: authHeaders(owner),
      payload: {
        name: "Rules Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Owner", type: "people" },
          { name: "Creator", type: "created_by" },
        ],
      },
    });
    expect(database.statusCode, database.body).toBe(201);
    const databaseId = (database.json() as { database: { database: { id: string } } }).database.database.id;
    const dsResponse = await built.app.inject({
      method: "GET",
      url: `/api/databases/${databaseId}`,
      headers: { cookie: owner.cookie },
    });
    const dsBundle = dsResponse.json() as { database: { dataSources: Array<{ id: string }> }; page: { id: string } };
    const dataSourceId = dsBundle.database.dataSources[0]!.id;
    const dbPageId = dsBundle.page.id;
    const share = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${dbPageId}/access`,
      headers: authHeaders(owner),
      payload: {
        entries: [{ principalKind: "user", principalId: member.userId, level: "view" }],
      },
    });
    expect(share.statusCode, share.body).toBe(200);
    const record = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: authHeaders(owner),
      payload: { properties: { Name: "Rule Task", Owner: [member.userId] } },
    });
    expect(record.statusCode, record.body).toBe(201);
    const recordId = (record.json() as { record: { id: string } }).record.id;

    const initialRead = await built.app.inject({
      method: "GET",
      url: `/api/records/${recordId}`,
      headers: { cookie: member.cookie },
    });
    expect(initialRead.statusCode, initialRead.body).toBe(200);
    expect((initialRead.json() as { accessLevel: string }).accessLevel).toBe("view");

    const invalidRule = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/access-rules`,
      headers: authHeaders(owner),
      payload: { propertyId: "Name", level: "edit" },
    });
    expect(invalidRule.statusCode, invalidRule.body).toBe(400);

    const createdRule = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/access-rules`,
      headers: authHeaders(owner),
      payload: { propertyId: "Owner", level: "edit" },
    });
    expect(createdRule.statusCode, createdRule.body).toBe(201);
    const ruleId = (createdRule.json() as { rule: { id: string } }).rule.id;
    const creatorRule = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/access-rules`,
      headers: authHeaders(owner),
      payload: { propertyId: "Creator", level: "comment" },
    });
    expect(creatorRule.statusCode, creatorRule.body).toBe(201);
    const listed = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${dataSourceId}/access-rules`,
      headers: { cookie: owner.cookie },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const listedBody = listed.json() as {
      rules: Array<{ id: string; propertyId: string; level: string }>;
      canManage: boolean;
    };
    expect(listedBody.canManage).toBe(true);
    expect(listedBody.rules.find((rule) => rule.id === ruleId)).toMatchObject({
      propertyId: "Owner",
      level: "edit",
    });

    const grantedRead = await built.app.inject({
      method: "GET",
      url: `/api/records/${recordId}`,
      headers: { cookie: member.cookie },
    });
    expect(grantedRead.statusCode, grantedRead.body).toBe(200);
    expect((grantedRead.json() as { accessLevel: string }).accessLevel).toBe("edit");
    const grantedEdit = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${recordId}`,
      headers: authHeaders(member),
      payload: { properties: { Name: "Updated by rule" } },
    });
    expect(grantedEdit.statusCode, grantedEdit.body).toBe(200);

    const memberRules = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${dataSourceId}/access-rules`,
      headers: { cookie: member.cookie },
    });
    expect(memberRules.statusCode, memberRules.body).toBe(200);
    expect((memberRules.json() as { canManage: boolean }).canManage).toBe(false);
    const forbidden = await built.app.inject({
      method: "DELETE",
      url: `/api/data-sources/${dataSourceId}/access-rules/${ruleId}`,
      headers: authHeaders(member),
    });
    expect(forbidden.statusCode).toBe(403);

    const removed = await built.app.inject({
      method: "DELETE",
      url: `/api/data-sources/${dataSourceId}/access-rules/${ruleId}`,
      headers: authHeaders(owner),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const afterRemove = await built.app.inject({
      method: "GET",
      url: `/api/records/${recordId}`,
      headers: { cookie: member.cookie },
    });
    expect(afterRemove.statusCode, afterRemove.body).toBe(200);
    expect((afterRemove.json() as { accessLevel: string }).accessLevel).toBe("view");
  });

  it("creates public form view and records anonymous submission", async () => {
    const form = await built.app.inject({
      method: "POST",
      url: `/api/databases/${projectsDb.database.id}/views`,
      headers: authHeaders(session),
      payload: {
        type: "form",
        name: "Projects Form",
        dataSourceId: projectDsId,
        config: {
          form: {
            fields: ["Name", "Budget"],
            public: true,
            submitLabel: "Create",
            successMessage: "Thank you!",
          },
        },
      },
    });
    expect(form.statusCode, form.body).toBe(201);
    const formId = (form.json() as { view: { id: string } }).view.id;
    const publicForm = await built.app.inject({
      method: "GET",
      url: `/api/public/forms/${formId}`,
    });
    expect(publicForm.statusCode, publicForm.body).toBe(200);
    expect(
      (publicForm.json() as { form: { fields: Array<{ name: string }> } }).form.fields.map((field) => field.name),
    ).toEqual(["Name", "Budget"]);
    const submit = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: { data: { Name: "From Form", Budget: 250, Status: "Ignored" } },
    });
    expect(submit.statusCode, submit.body).toBe(201);
    expect((submit.json() as { message: string }).message).toBe("Thank you!");
    const query = await built.app.inject({
      method: "GET",
      url: `/api/views/${formId}/query`,
      headers: { cookie: session.cookie },
    });
    expect(
      (query.json() as { records: Array<{ rawProperties: Record<string, unknown> }> }).records.some(
        (r) => r.rawProperties.Name === "From Form" && r.rawProperties.Status === undefined,
      ),
    ).toBe(true);
  });
  it("validates and persists cover position in page layout", async () => {
    const owner = await register(`cover-position-${Date.now()}@example.com`, "Cover Owner");
    const workspace = await createWorkspace(owner, "Cover Position Workspace");
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(owner),
      payload: { title: "Cover Position", text: "Cover test" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const pageId = (created.json() as { page: { id: string } }).page.id;
    const cover = "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=1200&q=80";
    const updated = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(owner),
      payload: { cover, layout: { coverPosition: 0.25 } },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect((updated.json() as { page: { layout: { coverPosition: number } } }).page.layout.coverPosition).toBe(0.25);
    const invalid = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(owner),
      payload: { layout: { coverPosition: 1.5 } },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain("Cover position must be between 0 and 1");
  });

  it("validates rich text highlights and callout appearance in blocks", async () => {
    const owner = await register(`rich-text-${Date.now()}@example.com`, "Rich Text Owner");
    const workspace = await createWorkspace(owner, "Rich Text Workspace");
    const createdPage = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(owner),
      payload: { title: "Rich Text Page" },
    });
    expect(createdPage.statusCode, createdPage.body).toBe(201);
    const pageId = (createdPage.json() as { page: { id: string } }).page.id;
    const paragraph = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(owner),
      payload: {
        type: "paragraph",
        richText: [
          {
            text: "Highlighted text",
            annotations: { bold: true, color: "blue", backgroundColor: "yellow" },
          },
        ],
      },
    });
    expect(paragraph.statusCode, paragraph.body).toBe(201);
    const callout = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(owner),
      payload: {
        type: "callout",
        content: { color: "blue", icon: "star" },
        richText: [{ text: "Custom callout" }],
      },
    });
    expect(callout.statusCode, callout.body).toBe(201);
    const calloutId = (callout.json() as { block: { id: string } }).block.id;
    const patched = await built.app.inject({
      method: "PATCH",
      url: `/api/blocks/${calloutId}`,
      headers: authHeaders(owner),
      payload: { content: { color: "purple", icon: "rocket" } },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    expect((patched.json() as { block: { content: { color: string; icon: string } } }).block.content).toMatchObject({
      color: "purple",
      icon: "rocket",
    });

    const badColor = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(owner),
      payload: { type: "callout", content: { color: "neon" } },
    });
    expect(badColor.statusCode).toBe(400);
    expect(badColor.body).toContain("Invalid callout color");
    const badIcon = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(owner),
      payload: { type: "callout", content: { icon: "not-real" } },
    });
    expect(badIcon.statusCode).toBe(400);
    expect(badIcon.body).toContain("Invalid callout icon");
    const badHighlight = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/blocks`,
      headers: authHeaders(owner),
      payload: {
        type: "paragraph",
        richText: [{ text: "Bad highlight", annotations: { backgroundColor: "neon" } }],
      },
    });
    expect(badHighlight.statusCode).toBe(400);
    expect(badHighlight.body).toContain("Invalid rich text backgroundColor");

    const detail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(owner),
    });
    const blocks = (
      detail.json() as {
        blocks: Array<{
          id: string;
          type: string;
          richText?: Array<{ annotations?: Record<string, unknown> }>;
          content?: Record<string, unknown>;
        }>;
      }
    ).blocks;
    const highlightBlock = blocks.find((block) => block.richText?.[0]?.text === "Highlighted text");
    expect(highlightBlock?.richText?.[0]?.annotations).toMatchObject({
      color: "blue",
      backgroundColor: "yellow",
    });
    expect(blocks.find((block) => block.id === calloutId)?.content).toMatchObject({ color: "purple", icon: "rocket" });
  });

  it("saves template page content, applies placeholders, default template and record duplication content", async () => {
    type ApiBlock = {
      type: string;
      parentId?: string | null;
      richText?: Array<{ text?: string }>;
      children?: ApiBlock[];
    };
    const flattenBlocks = (blocks: ApiBlock[]): ApiBlock[] =>
      blocks.flatMap((block) => [block, ...flattenBlocks(block.children ?? [])]);
    const blockTexts = (blocks: ApiBlock[]): string[] =>
      flattenBlocks(blocks).map((block) => (block.richText ?? []).map((span) => span.text ?? "").join(""));
    const readPageBlocks = async (pageId: string): Promise<ApiBlock[]> => {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/pages/${pageId}`,
        headers: { cookie: session.cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      return (response.json() as { blocks: ApiBlock[] }).blocks;
    };

    const source = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Template source", Budget: 500 } },
    });
    expect(source.statusCode, source.body).toBe(201);
    const sourceRecord = (source.json() as { record: { id: string; pageId: string } }).record;
    const toggle = await built.app.inject({
      method: "POST",
      url: `/api/pages/${sourceRecord.pageId}/blocks`,
      headers: authHeaders(session),
      payload: { type: "toggle", richText: [{ text: "Checklist for {{title}}" }] },
    });
    expect(toggle.statusCode, toggle.body).toBe(201);
    const toggleId = (toggle.json() as { block: { id: string } }).block.id;
    const child = await built.app.inject({
      method: "POST",
      url: `/api/pages/${sourceRecord.pageId}/blocks`,
      headers: authHeaders(session),
      payload: {
        type: "paragraph",
        parentId: toggleId,
        richText: [{ text: "Run {{title}} on {{today}} at {{now}}" }],
      },
    });
    expect(child.statusCode, child.body).toBe(201);

    const createdTemplate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/templates`,
      headers: authHeaders(session),
      payload: {
        name: "Content template",
        properties: { Budget: 750 },
        sourceRecordId: sourceRecord.id,
      },
    });
    expect(createdTemplate.statusCode, createdTemplate.body).toBe(201);
    const template = (createdTemplate.json() as { template: { id: string; pageId: string; isDefault: boolean } })
      .template;
    expect(template.isDefault).toBe(false);
    const templateBlocks = await readPageBlocks(template.pageId);
    expect(blockTexts(templateBlocks)).toContain("Checklist for {{title}}");
    expect(blockTexts(templateBlocks)).toContain("Run {{title}} on {{today}} at {{now}}");
    const templateToggle = flattenBlocks(templateBlocks).find((block) => block.type === "toggle");
    expect(templateToggle?.children?.length).toBe(1);

    const fromTemplate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "From content template" }, templateId: template.id },
    });
    expect(fromTemplate.statusCode, fromTemplate.body).toBe(201);
    const fromTemplateRecord = (
      fromTemplate.json() as { record: { id: string; pageId: string; properties: Record<string, unknown> } }
    ).record;
    expect(fromTemplateRecord.properties.Budget).toBe(750);
    const appliedBlocks = await readPageBlocks(fromTemplateRecord.pageId);
    expect(blockTexts(appliedBlocks)).toContain("Checklist for From content template");
    expect(
      blockTexts(appliedBlocks).some((text) =>
        /^Run From content template on \d{4}-\d{2}-\d{2} at \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/.test(text),
      ),
    ).toBe(true);
    expect(flattenBlocks(appliedBlocks).find((block) => block.type === "toggle")?.children?.length).toBe(1);

    const patched = await built.app.inject({
      method: "PATCH",
      url: `/api/records/${template.id}/template`,
      headers: authHeaders(session),
      payload: { name: "Default content template", isDefault: true },
    });
    expect(patched.statusCode, patched.body).toBe(200);
    expect((patched.json() as { template: { name: string; isDefault: boolean } }).template).toMatchObject({
      name: "Default content template",
      isDefault: true,
    });
    const listed = await built.app.inject({
      method: "GET",
      url: `/api/data-sources/${projectDsId}/templates`,
      headers: { cookie: session.cookie },
    });
    expect(
      (listed.json() as { templates: Array<{ id: string; isDefault: boolean }> }).templates.find(
        (item) => item.id === template.id,
      )?.isDefault,
    ).toBe(true);

    const defaultRecord = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "Default applied" } },
    });
    expect(defaultRecord.statusCode, defaultRecord.body).toBe(201);
    const defaultApplied = (defaultRecord.json() as { record: { pageId: string; properties: Record<string, unknown> } })
      .record;
    expect(defaultApplied.properties.Budget).toBe(750);
    expect(blockTexts(await readPageBlocks(defaultApplied.pageId))).toContain("Checklist for Default applied");

    const noTemplate = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${projectDsId}/records`,
      headers: authHeaders(session),
      payload: { properties: { Name: "No template applied" }, templateId: null },
    });
    expect(noTemplate.statusCode, noTemplate.body).toBe(201);
    const blankRecord = (noTemplate.json() as { record: { pageId: string; properties: Record<string, unknown> } })
      .record;
    expect(blankRecord.properties.Budget).not.toBe(750);
    expect(blockTexts(await readPageBlocks(blankRecord.pageId))).not.toContain("Checklist for No template applied");

    const duplicated = await built.app.inject({
      method: "POST",
      url: `/api/records/${sourceRecord.id}/duplicate`,
      headers: authHeaders(session),
      payload: {},
    });
    expect(duplicated.statusCode, duplicated.body).toBe(201);
    const duplicatePageId = (duplicated.json() as { record: { pageId: string } }).record.pageId;
    const duplicateTexts = blockTexts(await readPageBlocks(duplicatePageId));
    expect(duplicateTexts).toContain("Checklist for {{title}}");
    expect(duplicateTexts).toContain("Run {{title}} on {{today}} at {{now}}");
  });
});

describe("API - page updates, metrics and viewing history privacy", () => {
  it("records throttled page views, builds updates and metrics, and honors viewer sharing preferences", async () => {
    const stamp = Date.now();
    const owner = await register(`insights-owner-${stamp}@example.com`, "Insights Owner");
    const member = await register(`insights-member-${stamp}@example.com`, "Insights Member");
    const outsider = await register(`insights-outsider-${stamp}@example.com`, "Insights Outsider");
    const workspace = await createWorkspace(owner, `Insights Workspace ${stamp}`);
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(owner),
      payload: { title: "Insights page", text: "Metrics body" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;

    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: authHeaders(owner),
      payload: { email: `insights-member-${stamp}@example.com`, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const token = (invite.json() as { inviteToken: string }).inviteToken;
    const accept = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${token}/accept`,
      headers: authHeaders(member),
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const share = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: authHeaders(owner),
      payload: { generalAccess: "workspace" },
    });
    expect(share.statusCode, share.body).toBe(200);

    const renamed = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}`,
      headers: authHeaders(owner),
      payload: { title: "Insights page renamed" },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);
    const version = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/versions`,
      headers: authHeaders(owner),
      payload: { label: "Review draft" },
    });
    expect(version.statusCode, version.body).toBe(201);

    for (let index = 0; index < 2; index += 1) {
      const ownerView = await built.app.inject({
        method: "GET",
        url: `/api/pages/${pageId}`,
        headers: { cookie: owner.cookie },
      });
      expect(ownerView.statusCode, ownerView.body).toBe(200);
    }
    const memberView = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: member.cookie },
    });
    expect(memberView.statusCode, memberView.body).toBe(200);

    const insights = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/insights`,
      headers: { cookie: owner.cookie },
    });
    expect(insights.statusCode, insights.body).toBe(200);
    const body = insights.json() as {
      updates: Array<{ actorName: string | null; summary: string }>;
      metrics: {
        totalViews: number;
        days: Array<{ date: string; count: number }>;
        viewers: Array<{ name: string; views: number; isSelf: boolean }>;
        createdBy: { name: string | null };
        lastEditedBy: { name: string | null };
        myShareHistory: boolean;
      };
    };
    expect(body.updates.some((update) => update.summary === "updated the page title")).toBe(true);
    expect(body.updates.some((update) => update.summary.includes("Review draft"))).toBe(true);
    expect(body.metrics.totalViews).toBe(2);
    expect(body.metrics.days).toHaveLength(28);
    expect(body.metrics.days[27]?.count).toBe(2);
    expect(body.metrics.viewers.map((viewer) => viewer.name).sort()).toEqual(["Insights Member", "Insights Owner"]);
    expect(body.metrics.viewers.find((viewer) => viewer.isSelf)?.name).toBe("Insights Owner");
    expect(body.metrics.viewers.find((viewer) => viewer.name === "Insights Owner")?.views).toBe(1);
    expect(body.metrics.createdBy.name).toBe("Insights Owner");
    expect(body.metrics.lastEditedBy.name).toBe("Insights Owner");
    expect(body.metrics.myShareHistory).toBe(true);

    const hidden = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/insights/preferences`,
      headers: authHeaders(member),
      payload: { shareHistory: false },
    });
    expect(hidden.statusCode, hidden.body).toBe(200);
    expect((hidden.json() as { shareHistory: boolean }).shareHistory).toBe(false);
    const ownerReads = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/insights`,
      headers: { cookie: owner.cookie },
    });
    const ownerBody = ownerReads.json() as typeof body;
    expect(ownerBody.metrics.totalViews).toBe(2);
    expect(ownerBody.metrics.viewers.map((viewer) => viewer.name)).toEqual(["Insights Owner"]);
    const memberReads = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/insights`,
      headers: { cookie: member.cookie },
    });
    expect(memberReads.statusCode, memberReads.body).toBe(200);
    const memberBody = memberReads.json() as typeof body;
    expect(memberBody.metrics.myShareHistory).toBe(false);
    expect(memberBody.metrics.viewers.map((viewer) => viewer.name).sort()).toEqual([
      "Insights Member",
      "Insights Owner",
    ]);
    expect(memberBody.metrics.viewers.find((viewer) => viewer.isSelf)?.name).toBe("Insights Member");
    const ownerHidden = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/insights/preferences`,
      headers: authHeaders(owner),
      payload: { shareHistory: false },
    });
    expect(ownerHidden.statusCode, ownerHidden.body).toBe(200);
    const memberAfterOwnerOptOut = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/insights`,
      headers: { cookie: member.cookie },
    });
    const memberAfterBody = memberAfterOwnerOptOut.json() as typeof body;
    expect(memberAfterBody.metrics.totalViews).toBe(2);
    expect(memberAfterBody.metrics.viewers.map((viewer) => viewer.name)).toEqual(["Insights Member"]);

    const badPreference = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${pageId}/insights/preferences`,
      headers: authHeaders(member),
      payload: { shareHistory: "yes" },
    });
    expect(badPreference.statusCode).toBe(400);
    const outsiderReads = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/insights`,
      headers: { cookie: outsider.cookie },
    });
    expect([403, 404]).toContain(outsiderReads.statusCode);
  });
});

describe("API - wiki mode, default views and undo", () => {
  it("converts a page to a wiki, imports child pages, creates pages, filters owned views and undoes losslessly", async () => {
    const stamp = Date.now();
    const owner = await register(`wiki-owner-${stamp}@example.com`, "Wiki Owner");
    const member = await register(`wiki-member-${stamp}@example.com`, "Wiki Member");
    const workspace = await createWorkspace(owner, `Wiki Workspace ${stamp}`);
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(owner),
      payload: { title: "Team Wiki", text: "Welcome to the wiki" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const existingChild = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: authHeaders(owner),
      payload: { title: "Existing Guide", parentType: "page", parentId: pageId },
    });
    expect(existingChild.statusCode, existingChild.body).toBe(201);
    const existingChildId = (existingChild.json() as { page: { id: string } }).page.id;

    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: authHeaders(owner),
      payload: { email: `wiki-member-${stamp}@example.com`, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const inviteToken = (invite.json() as { inviteToken: string }).inviteToken;
    const accept = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${inviteToken}/accept`,
      headers: authHeaders(member),
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const share = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: authHeaders(owner),
      payload: {
        generalAccess: "workspace",
        entries: [{ principalKind: "user", principalId: member.userId, level: "edit" }],
      },
    });
    expect(share.statusCode, share.body).toBe(200);

    const memberConvert = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/wiki`,
      headers: authHeaders(member),
    });
    expect(memberConvert.statusCode, memberConvert.body).toBe(403);

    const converted = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/wiki`,
      headers: authHeaders(owner),
    });
    expect(converted.statusCode, converted.body).toBe(201);
    const convertedBody = converted.json() as {
      wiki: { databaseId: string; dataSourceId: string; allPagesViewId: string; ownedByViewId: string };
      importedPages: number;
    };
    expect(convertedBody.importedPages).toBe(1);
    expect(convertedBody.wiki.databaseId).toBeTruthy();

    const duplicateConvert = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/wiki`,
      headers: authHeaders(owner),
    });
    expect(duplicateConvert.statusCode, duplicateConvert.body).toBe(409);

    const pageAfterConvert = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: owner.cookie },
    });
    expect(pageAfterConvert.statusCode, pageAfterConvert.body).toBe(200);
    const pageLayout = (pageAfterConvert.json() as { page: { layout: Record<string, unknown> } }).page.layout;
    expect((pageLayout.wiki as { databaseId: string }).databaseId).toBe(convertedBody.wiki.databaseId);
    expect(JSON.stringify(pageAfterConvert.json())).toContain("Welcome to the wiki");

    const allPages = await built.app.inject({
      method: "GET",
      url: `/api/views/${convertedBody.wiki.allPagesViewId}/query`,
      headers: { cookie: owner.cookie },
    });
    expect(allPages.statusCode, allPages.body).toBe(200);
    const allRecords = (
      allPages.json() as { records: Array<{ pageId: string | null; properties: Record<string, unknown> }> }
    ).records;
    expect(allRecords.map((record) => record.properties.Name)).toEqual(["Existing Guide"]);
    expect(allRecords[0]?.pageId).toBe(existingChildId);

    const ownerOwnedView = await built.app.inject({
      method: "GET",
      url: `/api/views/${convertedBody.wiki.ownedByViewId}/query`,
      headers: { cookie: owner.cookie },
    });
    expect(ownerOwnedView.statusCode, ownerOwnedView.body).toBe(200);
    expect((ownerOwnedView.json() as { records: unknown[] }).records).toHaveLength(1);
    const memberOwnedBefore = await built.app.inject({
      method: "GET",
      url: `/api/views/${convertedBody.wiki.ownedByViewId}/query`,
      headers: { cookie: member.cookie },
    });
    expect(memberOwnedBefore.statusCode, memberOwnedBefore.body).toBe(200);
    expect((memberOwnedBefore.json() as { records: unknown[] }).records).toHaveLength(0);

    const memberPage = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/wiki/pages`,
      headers: authHeaders(member),
      payload: { title: "Member Page" },
    });
    expect(memberPage.statusCode, memberPage.body).toBe(201);
    const memberPageBody = memberPage.json() as {
      record: { id: string };
      page: { id: string; parentId: string; icon: null };
    };
    expect(memberPageBody.page.parentId).toBe(pageId);
    expect(memberPageBody.page.icon).toBeNull();
    const memberPageDetail = await built.app.inject({
      method: "GET",
      url: `/api/pages/${memberPageBody.page.id}`,
      headers: { cookie: member.cookie },
    });
    expect(memberPageDetail.statusCode, memberPageDetail.body).toBe(200);
    const memberPageLayout = (
      memberPageDetail.json() as { page: { layout: Record<string, unknown>; accessLevel: string } }
    ).page;
    expect(memberPageLayout.layout.databaseId).toBeUndefined();
    expect(memberPageLayout.accessLevel).not.toBe("none");

    const memberOwnedAfter = await built.app.inject({
      method: "GET",
      url: `/api/views/${convertedBody.wiki.ownedByViewId}/query`,
      headers: { cookie: member.cookie },
    });
    const memberOwnedRecords = (memberOwnedAfter.json() as { records: Array<{ properties: Record<string, unknown> }> })
      .records;
    expect(memberOwnedRecords).toHaveLength(1);
    expect(memberOwnedRecords[0]?.properties.Name).toBe("Member Page");
    expect(memberOwnedRecords[0]?.properties.Owner).toEqual([member.userId]);

    const rename = await built.app.inject({
      method: "PATCH",
      url: `/api/pages/${memberPageBody.page.id}`,
      headers: authHeaders(member),
      payload: { title: "Renamed Wiki Page" },
    });
    expect(rename.statusCode, rename.body).toBe(200);
    const allAfterCreate = await built.app.inject({
      method: "GET",
      url: `/api/views/${convertedBody.wiki.allPagesViewId}/query`,
      headers: { cookie: owner.cookie },
    });
    const allNames = (allAfterCreate.json() as { records: Array<{ properties: Record<string, unknown> }> }).records.map(
      (record) => record.properties.Name,
    );
    expect(allNames.sort()).toEqual(["Existing Guide", "Renamed Wiki Page"]);

    const memberUndo = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${pageId}/wiki`,
      headers: authHeaders(member),
    });
    expect(memberUndo.statusCode, memberUndo.body).toBe(403);
    const undo = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${pageId}/wiki`,
      headers: authHeaders(owner),
    });
    expect(undo.statusCode, undo.body).toBe(200);
    const pageAfterUndo = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}`,
      headers: { cookie: owner.cookie },
    });
    const layoutAfterUndo = (pageAfterUndo.json() as { page: { layout: Record<string, unknown> } }).page.layout;
    expect(layoutAfterUndo.wiki).toBeUndefined();
    const databaseAfterUndo = await built.app.inject({
      method: "GET",
      url: `/api/databases/${convertedBody.wiki.databaseId}`,
      headers: { cookie: owner.cookie },
    });
    expect(databaseAfterUndo.statusCode).toBe(404);
    const keptChild = await built.app.inject({
      method: "GET",
      url: `/api/pages/${memberPageBody.page.id}`,
      headers: { cookie: owner.cookie },
    });
    expect(keptChild.statusCode, keptChild.body).toBe(200);
    expect((keptChild.json() as { page: { parentId: string } }).page.parentId).toBe(pageId);
    const keptExisting = await built.app.inject({
      method: "GET",
      url: `/api/pages/${existingChildId}`,
      headers: { cookie: owner.cookie },
    });
    expect(keptExisting.statusCode, keptExisting.body).toBe(200);

    const reconvert = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/wiki`,
      headers: authHeaders(owner),
    });
    expect(reconvert.statusCode, reconvert.body).toBe(201);
    expect((reconvert.json() as { importedPages: number }).importedPages).toBe(2);
  });
});
