import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "meeting-notes-settings-secret",
      mailProvider: "none",
      aiProvider: "stub",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const email = `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Meeting Notes User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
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

describe("Meeting notes workspace settings", () => {
  it("stores meeting notes in the default database and enforces the workspace toggle", async () => {
    const owner = await register("meeting-owner");
    const member = await register("meeting-member");
    const workspaceId = await createWorkspace(owner, `Meeting Notes WS ${Date.now()}`);
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);

    const database = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Team Meetings",
        properties: [
          { name: "Name", type: "title" },
          { name: "Notes", type: "rich_text" },
        ],
      },
    });
    expect(database.statusCode, database.body).toBe(201);
    const databaseBody = database.json() as {
      database: { database: { id: string }; dataSources: Array<{ id: string }> };
    };
    const databaseId = databaseBody.database.database.id;

    const invalidToggle = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { meetingsEnabled: "yes" } },
    });
    expect(invalidToggle.statusCode).toBe(400);
    const invalidDatabase = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { defaultMeetingDatabaseId: "db_missing" } },
    });
    expect(invalidDatabase.statusCode).toBe(400);
    const configured = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { meetingsEnabled: true, defaultMeetingDatabaseId: databaseId } },
    });
    expect(configured.statusCode, configured.body).toBe(200);
    expect(
      (configured.json() as { workspace: { settings: Record<string, unknown> } }).workspace.settings,
    ).toMatchObject({ meetingsEnabled: true, defaultMeetingDatabaseId: databaseId });

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/meeting-notes`,
      headers: headers(member),
      payload: {
        title: "Weekly sync",
        transcript: "We reviewed the roadmap. Action: publish the summary by Friday.",
        consent: true,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const note = (created.json() as { meetingNote: { pageId: string; title: string } }).meetingNote;
    expect(note.title).toBe("Weekly sync");
    const page = await built.app.inject({
      method: "GET",
      url: `/api/pages/${note.pageId}`,
      headers: headers(member),
    });
    expect(page.statusCode, page.body).toBe(200);
    const pageBody = page.json() as {
      page: { title: string; layout: Record<string, unknown> };
      blocks: Array<{ type: string }>;
    };
    expect(pageBody.page.title).toBe("Notes: Weekly sync");
    expect(pageBody.page.layout.databaseId).toBe(databaseId);
    expect(pageBody.blocks.some((block) => block.type === "heading_2")).toBe(true);
    expect(pageBody.blocks.some((block) => block.type === "quote")).toBe(true);
    const record = await built.ctx.db.query<{ properties: Record<string, unknown> }>(
      "SELECT properties FROM records WHERE page_id = $1 AND workspace_id = $2",
      [note.pageId, workspaceId],
    );
    expect(record.rows[0]?.properties.Name).toBe("Notes: Weekly sync");

    const listed = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/meeting-notes`,
      headers: headers(member),
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json() as unknown).toMatchObject({
      meetingNotes: [expect.objectContaining({ title: "Weekly sync", pageId: note.pageId })],
    });

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { meetingsEnabled: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const blocked = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/meeting-notes`,
      headers: headers(member),
      payload: { title: "Blocked sync", transcript: "Should not be saved.", consent: true },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.body).toContain("Meeting notes are disabled");
    const stillListed = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/ai/meeting-notes`,
      headers: headers(member),
    });
    expect(stillListed.statusCode, stillListed.body).toBe(200);

    const standalone = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { meetingsEnabled: true, defaultMeetingDatabaseId: null } },
    });
    expect(standalone.statusCode, standalone.body).toBe(200);
    const standaloneNote = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/ai/meeting-notes`,
      headers: headers(owner),
      payload: { title: "Standalone sync", transcript: "No database configured now.", consent: true },
    });
    expect(standaloneNote.statusCode, standaloneNote.body).toBe(201);
    const standalonePageId = (standaloneNote.json() as { meetingNote: { pageId: string } }).meetingNote.pageId;
    const standalonePage = await built.app.inject({
      method: "GET",
      url: `/api/pages/${standalonePageId}`,
      headers: headers(owner),
    });
    expect(standalonePage.statusCode, standalonePage.body).toBe(200);
    const standaloneBody = standalonePage.json() as {
      page: { parentType: string; layout: Record<string, unknown> };
    };
    expect(standaloneBody.page.parentType).toBe("workspace");
    expect(standaloneBody.page.layout.databaseId).toBeUndefined();
    const noRecord = await built.ctx.db.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM records WHERE page_id = $1",
      [standalonePageId],
    );
    expect(Number(noRecord.rows[0]?.count ?? 0)).toBe(0);
  });
});
