import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { encryptSecret } from "../src/lib/secrets";

let built: BuiltApp;
const received: Array<{ url: string; method: string; headers: Record<string, string> }> = [];

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "connections-test-secret",
      mailProvider: "none",
      aiProvider: "none",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

async function registerWorkspace(email: string) {
  const reg = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Connections Owner", password: "StrongPassword123" },
  });
  expect(reg.statusCode, reg.body).toBe(201);
  const setCookie = reg.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  const csrf = (reg.json() as { csrfToken: string }).csrfToken;
  const ws = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    payload: { name: "Connections WS" },
    headers: { cookie, "x-csrf-token": csrf },
  });
  expect(ws.statusCode, ws.body).toBe(201);
  return {
    workspaceId: (ws.json() as { workspace: { id: string } }).workspace.id,
    headers: { cookie, "x-csrf-token": csrf },
  };
}

describe("External integrations and AI connectors", () => {
  it("lists provider catalog, executes provider actions and manages AI connectors", async () => {
    const { workspaceId, headers } = await registerWorkspace(`connections-${Date.now()}@example.com`);
    const unconfigured = await built.app.inject({ method: "GET", url: "/api/integrations/catalog", headers });
    expect(unconfigured.statusCode, unconfigured.body).toBe(200);
    const providers = (
      unconfigured.json() as { providers: Array<{ id: string; configured: boolean; envVars: string[] }> }
    ).providers;
    expect(providers.map((provider) => provider.id)).toEqual(["github", "google_drive", "figma", "zendesk"]);
    expect(providers.every((provider) => provider.configured === false)).toBe(true);
    expect(providers.find((provider) => provider.id === "figma")?.envVars).toContain("LUME_FIGMA_TOKEN");

    const keys = [
      "LUME_GITHUB_TOKEN",
      "LUME_GOOGLE_CLIENT_ID",
      "LUME_GOOGLE_CLIENT_SECRET",
      "LUME_GOOGLE_REFRESH_TOKEN",
      "LUME_FIGMA_TOKEN",
      "LUME_ZENDESK_SUBDOMAIN",
      "LUME_ZENDESK_EMAIL",
      "LUME_ZENDESK_API_TOKEN",
    ] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    Object.assign(process.env, {
      LUME_GITHUB_TOKEN: "ghp-connections-test",
      LUME_GOOGLE_CLIENT_ID: "google-client",
      LUME_GOOGLE_CLIENT_SECRET: "google-secret",
      LUME_GOOGLE_REFRESH_TOKEN: "google-refresh",
      LUME_FIGMA_TOKEN: "figma-test-token",
      LUME_ZENDESK_SUBDOMAIN: "acme",
      LUME_ZENDESK_EMAIL: "support@example.com",
      LUME_ZENDESK_API_TOKEN: "zendesk-test-token",
    });
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      received.push({
        url,
        method: init?.method ?? "GET",
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      });
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "drive-access-token" }), { status: 200 });
      }
      if (url.includes("googleapis.com/drive/v3/files/drive-file-1")) {
        return new Response(
          JSON.stringify({
            id: "drive-file-1",
            name: "Roadmap.gdoc",
            mimeType: "application/vnd.google-apps.document",
            webViewLink: "https://docs.google.com/document/d/drive-file-1",
            modifiedTime: "2026-12-18T12:00:00Z",
          }),
          { status: 200 },
        );
      }
      if (url.includes("googleapis.com/drive/v3/files")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: "drive-file-1",
                name: "Roadmap.gdoc",
                mimeType: "application/vnd.google-apps.document",
                webViewLink: "https://docs.google.com/document/d/drive-file-1",
                modifiedTime: "2026-12-18T10:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.figma.com/v1/files/")) {
        return new Response(
          JSON.stringify({
            name: "Design System",
            lastModified: "2026-12-18T11:00:00Z",
            version: "42",
            thumbnail_url: "https://figma.example/thumb.png",
          }),
          { status: 200 },
        );
      }
      if (url.includes("acme.zendesk.com/api/v2/tickets/99.json")) {
        return new Response(
          JSON.stringify({
            ticket: { id: 99, subject: "Login issue", status: "open", updated_at: "2026-12-18T13:00:00Z" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("acme.zendesk.com/api/v2/search.json")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                id: 99,
                subject: "Login issue",
                status: "open",
                url: "https://acme.zendesk.com/api/v2/tickets/99.json",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.github.com/search/issues")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                number: 17,
                title: "Fix roadmap flow",
                html_url: "https://github.com/team/repo/pull/17",
                state: "open",
                updated_at: "2026-12-18T14:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("api.github.com/repos/team/repo/issues")) {
        return new Response(
          JSON.stringify({
            number: 17,
            title: "Fix roadmap flow",
            html_url: "https://github.com/team/repo/pull/17",
            state: "open",
            updated_at: "2026-12-18T14:00:00Z",
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    try {
      const configuredCatalog = await built.app.inject({ method: "GET", url: "/api/integrations/catalog", headers });
      expect(
        (configuredCatalog.json() as { providers: Array<{ configured: boolean }> }).providers.every(
          (provider) => provider.configured,
        ),
      ).toBe(true);

      const connect = async (provider: string, config: Record<string, unknown>) => {
        const response = await built.app.inject({
          method: "POST",
          url: `/api/workspaces/${workspaceId}/integrations`,
          headers,
          payload: { provider, config },
        });
        expect(response.statusCode, response.body).toBe(201);
        return (response.json() as { connection: { id: string } }).connection.id;
      };
      const githubId = await connect("github", { repo: "team/repo" });
      const driveId = await connect("google_drive", {});
      const figmaId = await connect("figma", { fileKey: "AbC123" });
      const zendeskId = await connect("zendesk", { subdomain: "acme" });

      const github = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${githubId}/actions/create_issue`,
        headers,
        payload: { payload: { title: "Connection issue" } },
      });
      expect(github.statusCode, github.body).toBe(200);
      expect((github.json() as { result: { number: number } }).result.number).toBe(17);

      const drive = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${driveId}/actions/search_files`,
        headers,
        payload: { payload: { query: "Roadmap" } },
      });
      expect(drive.statusCode, drive.body).toBe(200);
      expect((drive.json() as { result: { files: Array<{ name: string }> } }).result.files[0]?.name).toBe(
        "Roadmap.gdoc",
      );

      const figma = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${figmaId}/actions/get_file`,
        headers,
        payload: { payload: {} },
      });
      expect(figma.statusCode, figma.body).toBe(200);
      expect((figma.json() as { result: { name: string; url: string } }).result).toMatchObject({
        name: "Design System",
        url: "https://www.figma.com/file/AbC123",
      });

      const zendesk = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${zendeskId}/actions/search_tickets`,
        headers,
        payload: { payload: { query: "login" } },
      });
      expect(zendesk.statusCode, zendesk.body).toBe(200);
      expect((zendesk.json() as { result: { tickets: Array<{ subject: string }> } }).result.tickets[0]?.subject).toBe(
        "Login issue",
      );

      const tokenCall = received.find((entry) => entry.url.includes("oauth2.googleapis.com/token"));
      expect(tokenCall?.method).toBe("POST");
      expect(received.find((entry) => entry.url.includes("api.figma.com"))?.headers["x-figma-token"]).toBe(
        "figma-test-token",
      );
      expect(received.find((entry) => entry.url.includes("acme.zendesk.com"))?.headers.authorization).toMatch(
        /^Basic /,
      );

      const listItems = async (provider: string, query: string) => {
        const response = await built.app.inject({
          method: "GET",
          url: `/api/workspaces/${workspaceId}/connector-items?provider=${provider}&query=${encodeURIComponent(query)}`,
          headers,
        });
        expect(response.statusCode, response.body).toBe(200);
        return (response.json() as { items: Array<{ id: string; title: string; url: string; subtitle: string }> })
          .items;
      };
      const driveItems = await listItems("google_drive", "Roadmap");
      expect(driveItems[0]).toMatchObject({
        id: "drive-file-1",
        title: "Roadmap.gdoc",
        url: "https://docs.google.com/document/d/drive-file-1",
      });
      const figmaItems = await listItems("figma", "https://www.figma.com/file/AbC123/Design");
      expect(figmaItems[0]).toMatchObject({
        id: "AbC123",
        title: "Design System",
        url: "https://www.figma.com/file/AbC123",
      });
      const githubItems = await listItems("github_pull_request", "roadmap");
      expect(githubItems[0]).toMatchObject({
        id: "17",
        title: "#17 Fix roadmap flow",
        url: "https://github.com/team/repo/pull/17",
      });
      const zendeskItems = await listItems("zendesk_ticket", "login");
      expect(zendeskItems[0]).toMatchObject({
        id: "99",
        title: "Login issue",
        url: "https://acme.zendesk.com/agent/tickets/99",
      });

      const syncItem = async (payload: Record<string, unknown>) => {
        const response = await built.app.inject({
          method: "POST",
          url: `/api/workspaces/${workspaceId}/connector-items/sync`,
          headers,
          payload,
        });
        expect(response.statusCode, response.body).toBe(200);
        return (response.json() as { item: { id: string; title: string; url: string } }).item;
      };
      expect(
        await syncItem({
          provider: "google_drive",
          externalId: "",
          url: "https://drive.google.com/file/d/drive-file-1/view",
        }),
      ).toMatchObject({ id: "drive-file-1", title: "Roadmap.gdoc" });
      expect(
        await syncItem({ provider: "figma", externalId: "", url: "https://www.figma.com/file/AbC123/Design" }),
      ).toMatchObject({ id: "AbC123", title: "Design System" });
      expect(await syncItem({ provider: "github_pull_request", externalId: "17", url: "" })).toMatchObject({
        id: "17",
        title: "#17 Fix roadmap flow",
      });
      expect(await syncItem({ provider: "zendesk_ticket", externalId: "99", url: "" })).toMatchObject({
        id: "99",
        title: "Login issue",
      });

      const connectors = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/connectors`,
        headers,
      });
      expect(connectors.statusCode, connectors.body).toBe(200);
      const connectorBody = connectors.json() as {
        connectors: Array<{ id: string; provider: string; status: string }>;
        providers: Array<{ provider: string; configured: boolean }>;
      };
      expect(connectorBody.providers.map((provider) => provider.provider)).toEqual([
        "google_drive",
        "github",
        "gmail",
        "calendar",
      ]);
      expect(connectorBody.providers.find((provider) => provider.provider === "github")?.configured).toBe(true);

      const created = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/connectors`,
        headers,
        payload: { provider: "github", name: "Team GitHub search", config: {}, connect: true },
      });
      expect(created.statusCode, created.body).toBe(201);
      const connectorId = (created.json() as { connector: { id: string } }).connector.id;
      const listed = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/connectors`,
        headers,
      });
      expect(
        (listed.json() as { connectors: Array<{ id: string; liveMode: boolean }> }).connectors.find(
          (connector) => connector.id === connectorId,
        )?.liveMode,
      ).toBe(true);
      const disconnected = await built.app.inject({
        method: "PATCH",
        url: `/api/ai/connectors/${connectorId}`,
        headers,
        payload: { status: "disconnected" },
      });
      expect(disconnected.statusCode, disconnected.body).toBe(200);
      const removed = await built.app.inject({
        method: "DELETE",
        url: `/api/ai/connectors/${connectorId}`,
        headers,
      });
      expect(removed.statusCode, removed.body).toBe(200);
    } finally {
      globalThis.fetch = previousFetch;
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });

  it("uses a workspace Google OAuth connection as the Drive integration credential fallback", async () => {
    const { workspaceId, headers } = await registerWorkspace(`drive-oauth-${Date.now()}@example.com`);
    const me = await built.app.inject({ method: "GET", url: "/api/auth/me", headers });
    const userId = (me.json() as { user: { id: string } }).user.id;
    const encrypted = encryptSecret("connections-test-secret", "workspace-google-refresh");
    await built.ctx.db.query(
      "INSERT INTO oauth_connections (id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc, scopes, status) VALUES ($1, $2, $3, 'google', 'drive-owner@example.com', $4, $5, $6::jsonb, 'connected')",
      [
        `oau_test_${Date.now()}`,
        workspaceId,
        userId,
        encryptSecret("connections-test-secret", "workspace-google-access"),
        encrypted,
        JSON.stringify(["https://www.googleapis.com/auth/drive.readonly"]),
      ],
    );
    const keys = [
      "LUME_GOOGLE_CLIENT_ID",
      "LUME_GOOGLE_CLIENT_SECRET",
      "LUME_GOOGLE_REFRESH_TOKEN",
      "LUME_GOOGLE_OAUTH_TOKEN_URL",
    ] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    process.env.LUME_GOOGLE_CLIENT_ID = "workspace-google-client";
    process.env.LUME_GOOGLE_CLIENT_SECRET = "workspace-google-secret";
    delete process.env.LUME_GOOGLE_REFRESH_TOKEN;
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("oauth2.googleapis.com/token")) {
        const body = String(init?.body ?? "");
        expect(body).toContain("refresh_token=workspace-google-refresh");
        return new Response(JSON.stringify({ access_token: "workspace-drive-token" }), { status: 200 });
      }
      if (url.includes("googleapis.com/drive/v3/files")) {
        return new Response(
          JSON.stringify({
            files: [
              {
                id: "workspace-drive-file",
                name: "Shared Notes.gdoc",
                mimeType: "application/vnd.google-apps.document",
                webViewLink: "https://docs.google.com/document/d/workspace-drive-file",
                modifiedTime: "2026-12-18T15:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
    try {
      const catalog = await built.app.inject({
        method: "GET",
        url: `/api/integrations/catalog?workspaceId=${workspaceId}`,
        headers,
      });
      expect(catalog.statusCode, catalog.body).toBe(200);
      expect(
        (catalog.json() as { providers: Array<{ id: string; configured: boolean }> }).providers.find(
          (provider) => provider.id === "google_drive",
        )?.configured,
      ).toBe(true);
      const created = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations`,
        headers,
        payload: { provider: "google_drive", config: {} },
      });
      expect(created.statusCode, created.body).toBe(201);
      const items = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/connector-items?provider=google_drive&query=Shared`,
        headers,
      });
      expect(items.statusCode, items.body).toBe(200);
      expect((items.json() as { items: Array<{ title: string; id: string }> }).items[0]).toMatchObject({
        id: "workspace-drive-file",
        title: "Shared Notes.gdoc",
      });
    } finally {
      globalThis.fetch = previousFetch;
      for (const key of keys) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });
});
