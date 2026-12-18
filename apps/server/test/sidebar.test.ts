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
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Workspace sidebar customization preferences", () => {
  it("loads defaults, saves normalized per-user preferences and validates page references", async () => {
    const stamp = Date.now();
    const session = await register(`sidebar-${stamp}@example.com`, "Sidebar Owner");
    const other = await register(`sidebar-other-${stamp}@example.com`, "Sidebar Other");
    const workspaceResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(session),
      payload: { name: "Sidebar WS" },
    });
    const workspace = (workspaceResponse.json() as { workspace: { id: string } }).workspace;
    const pageResponse = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(session),
      payload: { title: "Study plan" },
    });
    const pageId = (pageResponse.json() as { page: { id: string } }).page.id;

    const initial = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/sidebar`,
      headers: headers(session),
    });
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json()).toEqual({
      preferences: {
        appOrder: ["inbox", "calendar", "ai", "mail"],
        hiddenApps: [],
        shortcuts: [],
        sectionOrder: ["private", "productivity", "administration"],
        hiddenSections: [],
        hiddenLinks: [],
        customSections: [],
      },
    });

    const saved = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/sidebar`,
      headers: headers(session),
      payload: {
        appOrder: ["ai", "inbox", "ai"],
        hiddenApps: ["calendar"],
        shortcuts: [{ pageId, label: "Study shortcut" }],
        sectionOrder: ["custom_study", "administration"],
        hiddenSections: ["productivity"],
        hiddenLinks: ["trash"],
        customSections: [{ id: "custom_study", name: "Study", pageIds: [pageId, pageId] }],
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const savedBody = saved.json() as {
      preferences: {
        appOrder: string[];
        hiddenApps: string[];
        shortcuts: Array<{ pageId: string; label?: string }>;
        sectionOrder: string[];
        hiddenSections: string[];
        hiddenLinks: string[];
        customSections: Array<{ id: string; name: string; pageIds: string[] }>;
      };
    };
    expect(savedBody.preferences).toEqual({
      appOrder: ["ai", "inbox", "calendar", "mail"],
      hiddenApps: ["calendar"],
      shortcuts: [{ pageId, label: "Study shortcut" }],
      sectionOrder: ["custom_study", "administration", "private", "productivity"],
      hiddenSections: ["productivity"],
      hiddenLinks: ["trash"],
      customSections: [{ id: "custom_study", name: "Study", pageIds: [pageId] }],
    });
    const reloaded = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/sidebar`,
      headers: headers(session),
    });
    expect(reloaded.json()).toEqual(savedBody);
    const stored = await built.ctx.db.query<{ sidebar: { customSections: unknown[] } }>(
      "SELECT sidebar FROM user_workspace_preferences WHERE user_id = $1 AND workspace_id = $2",
      [session.userId, workspace.id],
    );
    expect(stored.rows[0]?.sidebar.customSections).toHaveLength(1);

    const invalid = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/sidebar`,
      headers: headers(session),
      payload: {
        shortcuts: [{ pageId: "pg_missing" }],
        sectionOrder: ["private", "productivity", "administration"],
      },
    });
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect(invalid.body).toContain("unavailable page");

    const invalidSection = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/sidebar`,
      headers: headers(session),
      payload: {
        customSections: [{ id: "Bad Id", name: "Nope", pageIds: [] }],
      },
    });
    expect(invalidSection.statusCode, invalidSection.body).toBe(400);

    const outsider = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/sidebar`,
      headers: headers(other),
    });
    expect([403, 404]).toContain(outsider.statusCode);
  });
});
