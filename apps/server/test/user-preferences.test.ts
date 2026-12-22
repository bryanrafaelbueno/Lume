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
  const body = response.json() as {
    csrfToken: string;
    user: {
      id: string;
      weekStartsOn: number;
      startupPage: string;
      enterForNewLine: boolean;
      dateFormat: string;
      autoTimezone: boolean;
      numberFormat: string;
      profileDiscoverable: boolean;
      aiFollowUp: string;
      showTextDirection: boolean;
    };
  };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, user: body.user };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "prefs-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("User preferences and public badge setting", () => {
  it("stores interface preferences for new-line Enter, date format and automatic timezone with validation", async () => {
    const stamp = Date.now();
    const user = await register(`interface-prefs-${stamp}@example.com`, "Interface Prefs User");
    expect(user.user).toMatchObject({
      enterForNewLine: false,
      dateFormat: "relative",
      autoTimezone: false,
    });
    const saved = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(user),
      payload: {
        enterForNewLine: true,
        dateFormat: "dmy",
        autoTimezone: true,
        timezone: "America/Sao_Paulo",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(
      (
        saved.json() as {
          user: { enterForNewLine: boolean; dateFormat: string; autoTimezone: boolean; timezone: string };
        }
      ).user,
    ).toMatchObject({
      enterForNewLine: true,
      dateFormat: "dmy",
      autoTimezone: true,
      timezone: "America/Sao_Paulo",
    });
    const me = await built.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect(me.statusCode, me.body).toBe(200);
    expect(
      (me.json() as { user: { enterForNewLine: boolean; dateFormat: string; autoTimezone: boolean } }).user,
    ).toMatchObject({
      enterForNewLine: true,
      dateFormat: "dmy",
      autoTimezone: true,
    });
    for (const payload of [{ dateFormat: "dmyy" }, { enterForNewLine: "yes" }, { autoTimezone: "yes" }]) {
      const invalid = await built.app.inject({
        method: "PATCH",
        url: "/api/users/me",
        headers: headers(user),
        payload,
      });
      expect(invalid.statusCode, `${JSON.stringify(payload)} ${invalid.body}`).toBe(400);
    }
  });

  it("stores number format, profile discovery, AI follow-up and text direction preferences with validation", async () => {
    const stamp = Date.now();
    const user = await register(`parity-prefs-${stamp}@example.com`, "Parity Prefs User");
    expect(user.user).toMatchObject({
      numberFormat: "default",
      profileDiscoverable: true,
      aiFollowUp: "automatic",
      showTextDirection: false,
    });
    const saved = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(user),
      payload: {
        numberFormat: "dot",
        profileDiscoverable: false,
        aiFollowUp: "queue",
        showTextDirection: true,
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(
      (
        saved.json() as {
          user: {
            numberFormat: string;
            profileDiscoverable: boolean;
            aiFollowUp: string;
            showTextDirection: boolean;
          };
        }
      ).user,
    ).toMatchObject({
      numberFormat: "dot",
      profileDiscoverable: false,
      aiFollowUp: "queue",
      showTextDirection: true,
    });
    const me = await built.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect(me.statusCode, me.body).toBe(200);
    expect(
      (
        me.json() as {
          user: {
            numberFormat: string;
            profileDiscoverable: boolean;
            aiFollowUp: string;
            showTextDirection: boolean;
          };
        }
      ).user,
    ).toMatchObject({
      numberFormat: "dot",
      profileDiscoverable: false,
      aiFollowUp: "queue",
      showTextDirection: true,
    });
    for (const payload of [
      { numberFormat: "space" },
      { aiFollowUp: "immediate" },
      { profileDiscoverable: "no" },
      { showTextDirection: "yes" },
    ]) {
      const invalid = await built.app.inject({
        method: "PATCH",
        url: "/api/users/me",
        headers: headers(user),
        payload,
      });
      expect(invalid.statusCode, `${JSON.stringify(payload)} ${invalid.body}`).toBe(400);
    }

    const target = await register(`discover-target-${stamp}@example.com`, "Discover Target");
    const viewer = await register(`discover-viewer-${stamp}@example.com`, "Discover Viewer");
    const visible = await built.app.inject({
      method: "GET",
      url: `/api/users/discover?email=${encodeURIComponent(`discover-target-${stamp}@example.com`)}`,
      headers: { cookie: viewer.cookie },
    });
    expect(visible.statusCode, visible.body).toBe(200);
    expect(visible.json()).toMatchObject({
      discoverable: true,
      profile: { name: "Discover Target" },
    });
    const hidden = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(target),
      payload: { profileDiscoverable: false },
    });
    expect(hidden.statusCode, hidden.body).toBe(200);
    const notVisible = await built.app.inject({
      method: "GET",
      url: `/api/users/discover?email=${encodeURIComponent(`discover-target-${stamp}@example.com`)}`,
      headers: { cookie: viewer.cookie },
    });
    expect(notVisible.statusCode, notVisible.body).toBe(200);
    expect(notVisible.json()).toEqual({ discoverable: false });
    const anonymous = await built.app.inject({
      method: "GET",
      url: `/api/users/discover?email=${encodeURIComponent(`discover-target-${stamp}@example.com`)}`,
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it("stores week start and startup page with validation and hides public badge when disabled", async () => {
    const stamp = Date.now();
    const user = await register(`prefs-${stamp}@example.com`, "Prefs User");
    expect(user.user.weekStartsOn).toBe(0);
    expect(user.user.startupPage).toBe("last");

    const saved = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(user),
      payload: { weekStartsOn: 1, startupPage: "home" },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect((saved.json() as { user: { weekStartsOn: number; startupPage: string } }).user).toMatchObject({
      weekStartsOn: 1,
      startupPage: "home",
    });
    const me = await built.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie: user.cookie } });
    expect(me.statusCode, me.body).toBe(200);
    expect((me.json() as { user: { weekStartsOn: number; startupPage: string } }).user).toMatchObject({
      weekStartsOn: 1,
      startupPage: "home",
    });
    const invalidWeek = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(user),
      payload: { weekStartsOn: 2 },
    });
    expect(invalidWeek.statusCode).toBe(400);
    const invalidStartup = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(user),
      payload: { startupPage: "other" },
    });
    expect(invalidStartup.statusCode).toBe(400);

    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(user),
      payload: { name: "Badge Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(user),
      payload: { title: "Badge Page", text: "Public badge page." },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const access = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(user),
      payload: { generalAccess: "public", publicLevel: "view" },
    });
    expect(access.statusCode, access.body).toBe(200);
    const slug = (access.json() as { generalAccess: { slug: string } }).generalAccess.slug;
    const publicDefault = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}` });
    expect(publicDefault.statusCode, publicDefault.body).toBe(200);
    expect((publicDefault.json() as { showPublicBadge: boolean }).showPublicBadge).toBe(true);

    const disabled = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(user),
      payload: { settings: { showPublicBadge: false } },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    const publicHidden = await built.app.inject({ method: "GET", url: `/api/public/pages/${slug}` });
    expect(publicHidden.statusCode, publicHidden.body).toBe(200);
    expect((publicHidden.json() as { showPublicBadge: boolean }).showPublicBadge).toBe(false);
  });
});
