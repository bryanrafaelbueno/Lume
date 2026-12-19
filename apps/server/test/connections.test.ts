import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { encryptSecret } from "../src/lib/secrets";

let built: BuiltApp;
const received: Array<{
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}> = [];

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "connections-test-secret",
      mailProvider: "none",
      aiProvider: "stub",
      webOrigin: "http://localhost:5173",
      googleClientId: "google-client",
      googleClientSecret: "google-secret",
      githubOAuthClientId: "github-client",
      githubOAuthClientSecret: "github-secret",
      figmaOAuthClientId: "figma-client",
      figmaOAuthClientSecret: "figma-secret",
      zendeskOAuthClientId: "zendesk-client",
      zendeskOAuthClientSecret: "zendesk-secret",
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
    userId: (reg.json() as { user: { id: string } }).user.id,
    headers: { cookie, "x-csrf-token": csrf },
  };
}

function memoryFetch() {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body = typeof init?.body === "string" ? init.body : String(init?.body ?? "");
    received.push({
      url,
      method: init?.method ?? "GET",
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body,
    });
    if (url === "https://oauth2.googleapis.com/token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "refresh_token") {
        return new Response(JSON.stringify({ access_token: "google-refreshed-token", expires_in: 3600 }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          access_token: "google-oauth-access",
          refresh_token: "google-oauth-refresh",
          expires_in: 3600,
          scope:
            "openid email https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/gmail.modify",
        }),
        { status: 200 },
      );
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return new Response(JSON.stringify({ email: "drive-owner@example.com", name: "Drive Owner" }), {
        status: 200,
      });
    }
    if (url === "https://github.com/login/oauth/access_token") {
      const form = new URLSearchParams(body);
      if (form.get("grant_type") === "refresh_token") {
        return new Response(JSON.stringify({ access_token: "github-refreshed", expires_in: 3600 }), { status: 200 });
      }
      return new Response(JSON.stringify({ access_token: "github-oauth-access", scope: "repo,read:user,user:email" }), {
        status: 200,
      });
    }
    if (url === "https://api.github.com/user") {
      return new Response(JSON.stringify({ login: "octocat", email: null, name: "Octo Cat" }), { status: 200 });
    }
    if (url === "https://api.github.com/user/emails") {
      return new Response(JSON.stringify([{ email: "octo@example.com", primary: true, verified: true }]), {
        status: 200,
      });
    }
    if (url.includes("api.github.com/user/repos")) {
      return new Response(
        JSON.stringify([
          {
            full_name: "team/repo",
            description: "Roadmap repository",
            private: true,
            html_url: "https://github.com/team/repo",
            language: "TypeScript",
            updated_at: "2026-12-18T15:00:00Z",
          },
          {
            full_name: "bryanrafaelbueno/Synca",
            description: "Synca is a sync client that automatically connects your local folders to Google Drive.",
            private: false,
            html_url: "https://github.com/bryanrafaelbueno/Synca",
            language: "Go",
            topics: ["file-sync", "google-drive", "golang"],
            updated_at: "2026-12-13T05:49:46Z",
          },
        ]),
        { status: 200 },
      );
    }
    if (url === "https://api.github.com/repos/team/repo") {
      return new Response(
        JSON.stringify({
          full_name: "team/repo",
          description: "Roadmap repository",
          private: true,
          html_url: "https://github.com/team/repo",
          language: "TypeScript",
          topics: ["roadmap"],
          updated_at: "2026-12-18T15:00:00Z",
        }),
        { status: 200 },
      );
    }
    if (url === "https://api.github.com/repos/team/repo/readme") {
      return new Response("# Team Repo\nRoadmap and planning workspace.", { status: 200 });
    }
    if (url === "https://api.github.com/repos/bryanrafaelbueno/Synca") {
      return new Response(
        JSON.stringify({
          full_name: "bryanrafaelbueno/Synca",
          description: "Synca is a sync client that automatically connects your local folders to Google Drive.",
          private: false,
          html_url: "https://github.com/bryanrafaelbueno/Synca",
          language: "Go",
          topics: ["file-sync", "google-drive", "golang", "linux"],
          updated_at: "2026-12-13T05:49:46Z",
        }),
        { status: 200 },
      );
    }
    if (url === "https://api.github.com/repos/bryanrafaelbueno/Synca/readme") {
      return new Response(
        JSON.stringify({
          encoding: "base64",
          content: Buffer.from("# Synca\nLocal folders sync client for Google Drive.").toString("base64"),
        }),
        { status: 200 },
      );
    }
    if (url === "https://api.figma.com/v1/oauth/token") {
      return new Response(
        JSON.stringify({
          access_token: "figma-oauth-access",
          refresh_token: "figma-oauth-refresh",
          expires_in: 5_184_000,
          token_type: "bearer",
        }),
        { status: 200 },
      );
    }
    if (url === "https://api.figma.com/v1/oauth/refresh") {
      return new Response(JSON.stringify({ access_token: "figma-refreshed-access", expires_in: 5_184_000 }), {
        status: 200,
      });
    }
    if (url === "https://api.figma.com/v1/me") {
      return new Response(JSON.stringify({ id: "fig-123", email: "figma@example.com", handle: "bryan" }), {
        status: 200,
      });
    }
    if (url === "https://acme.zendesk.com/oauth/tokens") {
      const payload = JSON.parse(body || "{}") as { grant_type?: string };
      if (payload.grant_type === "refresh_token") {
        return new Response(
          JSON.stringify({
            access_token: "zendesk-refreshed-access",
            refresh_token: "zendesk-refreshed-refresh",
            expires_in: 172_800,
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          access_token: "zendesk-oauth-access",
          refresh_token: "zendesk-oauth-refresh",
          expires_in: 172_800,
          scope: "read",
        }),
        { status: 201 },
      );
    }
    if (url === "https://acme.zendesk.com/api/v2/users/me.json") {
      return new Response(
        JSON.stringify({ user: { id: 42, email: "agent@acme.com", name: "Support Agent", role: "agent" } }),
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
    if (url === "https://api.github.com/repos/team/repo/issues" && init?.method === "POST") {
      return new Response(JSON.stringify({ number: 42, html_url: "https://github.com/team/repo/issues/42" }), {
        status: 201,
      });
    }
    if (url.includes("api.github.com/repos/team/repo/issues/17")) {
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
    if (url.includes("googleapis.com/drive/v3/files/drive-file-1/export")) {
      return new Response("Roadmap planning document content", { status: 200 });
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
            {
              id: "drive-file-2",
              name: "1000 Questões de Matemática.pdf",
              mimeType: "application/pdf",
              webViewLink: "https://drive.google.com/file/d/drive-file-2/view",
              modifiedTime: "2026-04-19T10:00:00Z",
            },
            {
              id: "drive-file-3",
              name: "Study Folder",
              mimeType: "application/vnd.google-apps.folder",
              webViewLink: "https://drive.google.com/drive/folders/drive-file-3",
              modifiedTime: "2026-03-01T10:00:00Z",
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
          document: {
            id: "0:0",
            type: "DOCUMENT",
            children: [
              {
                id: "0:1",
                type: "CANVAS",
                name: "Page 1",
                children: [
                  {
                    id: "1:1",
                    type: "FRAME",
                    name: "Dashboard",
                    children: [{ id: "1:2", type: "TEXT", characters: "Design System components" }],
                  },
                ],
              },
            ],
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes("acme.zendesk.com/api/v2/tickets/99/comments.json")) {
      return new Response(
        JSON.stringify({
          comments: [{ id: 1, body: "<p>Customer cannot log in to the portal.</p>", public: true, author_id: 42 }],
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
    if (url.includes("api.github.com/applications/")) {
      return new Response(null, { status: 204 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

async function startOAuth(
  workspaceId: string,
  provider: "google" | "github" | "figma" | "zendesk",
  headers: Record<string, string>,
  extra = "",
) {
  const response = await built.app.inject({
    method: "GET",
    url: `/api/oauth/${provider}/start?workspaceId=${workspaceId}&returnTo=${encodeURIComponent("/app/settings?tab=connections")}${extra}`,
    headers,
  });
  expect(response.statusCode, response.body).toBe(302);
  const location = response.headers.location as string;
  const state = new URL(location).searchParams.get("state");
  expect(state).toBeTruthy();
  return { location, state: state! };
}

async function completeOAuth(provider: "google" | "github" | "figma" | "zendesk", state: string, code: string) {
  const response = await built.app.inject({
    method: "GET",
    url: `/api/oauth/${provider}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
  });
  expect(response.statusCode, response.body).toBe(302);
  const location = new URL(response.headers.location as string);
  expect(location.pathname).toBe("/app/settings");
  expect(location.searchParams.get("tab")).toBe("connections");
  expect(location.searchParams.get("oauth")).toBe("connected");
  expect(location.searchParams.get("provider")).toBe(provider);
}

describe("OAuth app integrations and AI connectors", () => {
  it("connects every app through OAuth and uses the stored tokens for actions, connector items and AI search", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, headers } = await registerWorkspace(`connections-${Date.now()}@example.com`);

      const initialCatalog = await built.app.inject({
        method: "GET",
        url: `/api/integrations/catalog?workspaceId=${workspaceId}`,
        headers,
      });
      expect(initialCatalog.statusCode, initialCatalog.body).toBe(200);
      const initialProviders = (
        initialCatalog.json() as {
          providers: Array<{
            id: string;
            configured: boolean;
            accountConnected: boolean;
            accountEmail: string | null;
            envVars: string[];
          }>;
        }
      ).providers;
      expect(initialProviders.map((provider) => provider.id)).toEqual(["github", "google_drive", "figma", "zendesk"]);
      expect(initialProviders.every((provider) => provider.configured)).toBe(true);
      expect(initialProviders.every((provider) => !provider.accountConnected && provider.accountEmail === null)).toBe(
        true,
      );
      const envVars = initialProviders.flatMap((provider) => provider.envVars).join(",");
      expect(envVars).not.toContain("LUME_GITHUB_TOKEN");
      expect(envVars).not.toContain("LUME_GOOGLE_REFRESH_TOKEN");
      expect(envVars).not.toContain("LUME_FIGMA_TOKEN");
      expect(envVars).not.toContain("LUME_ZENDESK_API_TOKEN");
      expect(envVars).toContain("LUME_FIGMA_CLIENT_ID");

      const googleStart = await startOAuth(workspaceId, "google", headers, "&connect=google_drive");
      const googleUrl = new URL(googleStart.location);
      expect(googleUrl.origin).toBe("https://accounts.google.com");
      expect(googleUrl.searchParams.get("client_id")).toBe("google-client");
      expect(googleUrl.searchParams.get("redirect_uri")).toBe("http://localhost:5173/api/oauth/google/callback");
      expect(googleUrl.searchParams.get("scope")).toContain("drive.readonly");
      await completeOAuth("google", googleStart.state, "google-code");

      const githubStart = await startOAuth(workspaceId, "github", headers);
      const githubUrl = new URL(githubStart.location);
      expect(githubUrl.origin).toBe("https://github.com");
      expect(githubUrl.searchParams.get("client_id")).toBe("github-client");
      expect(githubUrl.searchParams.get("scope")).toContain("repo");
      expect(githubUrl.searchParams.get("redirect_uri")).toBe("http://localhost:5173/api/oauth/github/callback");
      await completeOAuth("github", githubStart.state, "github-code");

      const figmaStart = await startOAuth(workspaceId, "figma", headers);
      const figmaUrl = new URL(figmaStart.location);
      expect(figmaUrl.origin).toBe("https://www.figma.com");
      expect(figmaUrl.searchParams.get("client_id")).toBe("figma-client");
      expect(figmaUrl.searchParams.get("scope")).toContain("file_content:read");
      expect(figmaUrl.searchParams.get("redirect_uri")).toBe("http://localhost:5173/api/oauth/figma/callback");
      await completeOAuth("figma", figmaStart.state, "figma-code");

      const zendeskStart = await startOAuth(workspaceId, "zendesk", headers, "&subdomain=acme");
      const zendeskUrl = new URL(zendeskStart.location);
      expect(zendeskUrl.origin).toBe("https://acme.zendesk.com");
      expect(zendeskUrl.pathname).toBe("/oauth/authorizations/new");
      expect(zendeskUrl.searchParams.get("client_id")).toBe("zendesk-client");
      expect(zendeskUrl.searchParams.get("scope")).toBe("read");
      expect(zendeskUrl.searchParams.get("redirect_uri")).toBe("http://localhost:5173/api/oauth/zendesk/callback");
      await completeOAuth("zendesk", zendeskStart.state, "zendesk-code");

      const oauthRows = await built.ctx.db.query<{
        provider: string;
        account_email: string;
        metadata: Record<string, unknown>;
      }>("SELECT provider, account_email, metadata FROM oauth_connections WHERE workspace_id = $1 ORDER BY provider", [
        workspaceId,
      ]);
      expect(oauthRows.rows.map((row) => row.provider)).toEqual(["figma", "github", "google", "zendesk"]);
      expect(oauthRows.rows.find((row) => row.provider === "google")?.account_email).toBe("drive-owner@example.com");
      expect(oauthRows.rows.find((row) => row.provider === "github")?.account_email).toBe("octo@example.com");
      expect(oauthRows.rows.find((row) => row.provider === "figma")?.account_email).toBe("figma@example.com");
      expect(oauthRows.rows.find((row) => row.provider === "zendesk")?.metadata.subdomain).toBe("acme");

      const listedConnections = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/integrations`,
        headers,
      });
      expect(listedConnections.statusCode, listedConnections.body).toBe(200);
      const connectionRows = (
        listedConnections.json() as {
          connections: Array<{ id: string; provider: string; status: string; config: Record<string, unknown> }>;
        }
      ).connections;
      expect(connectionRows).toHaveLength(4);
      expect(connectionRows.every((row) => row.status === "connected")).toBe(true);
      const byProvider = (provider: string) => connectionRows.find((row) => row.provider === provider)!;
      const githubConnection = byProvider("github");
      const driveConnection = byProvider("google_drive");
      const figmaConnection = byProvider("figma");
      const zendeskConnection = byProvider("zendesk");
      expect(zendeskConnection.config.subdomain).toBe("acme");

      const patchedGithub = await built.app.inject({
        method: "PATCH",
        url: `/api/workspaces/${workspaceId}/integrations/${githubConnection.id}`,
        headers,
        payload: { config: { repo: "team/repo" } },
      });
      expect(patchedGithub.statusCode, patchedGithub.body).toBe(200);

      const githubAction = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${githubConnection.id}/actions/create_issue`,
        headers,
        payload: { payload: { title: "Connection issue" } },
      });
      expect(githubAction.statusCode, githubAction.body).toBe(200);
      expect((githubAction.json() as { result: { number: number } }).result.number).toBe(42);

      const driveAction = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${driveConnection.id}/actions/search_files`,
        headers,
        payload: { payload: { query: "Roadmap" } },
      });
      expect(driveAction.statusCode, driveAction.body).toBe(200);
      expect((driveAction.json() as { result: { files: Array<{ name: string }> } }).result.files[0]?.name).toBe(
        "Roadmap.gdoc",
      );

      const figmaAction = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${figmaConnection.id}/actions/get_file`,
        headers,
        payload: { payload: { fileKey: "AbC123" } },
      });
      expect(figmaAction.statusCode, figmaAction.body).toBe(200);
      expect((figmaAction.json() as { result: { name: string; url: string } }).result).toMatchObject({
        name: "Design System",
        url: "https://www.figma.com/file/AbC123",
      });

      const zendeskAction = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/integrations/${zendeskConnection.id}/actions/search_tickets`,
        headers,
        payload: { payload: { query: "login" } },
      });
      expect(zendeskAction.statusCode, zendeskAction.body).toBe(200);
      expect(
        (zendeskAction.json() as { result: { tickets: Array<{ subject: string }> } }).result.tickets[0]?.subject,
      ).toBe("Login issue");

      expect(
        received.find((entry) => entry.url === "https://api.github.com/repos/team/repo/issues")?.headers.authorization,
      ).toBe("Bearer github-oauth-access");
      expect(received.find((entry) => entry.url.includes("googleapis.com/drive/v3/files"))?.headers.authorization).toBe(
        "Bearer google-oauth-access",
      );
      const figmaFilesRequest = received.find((entry) => entry.url.includes("api.figma.com/v1/files/"));
      expect(figmaFilesRequest?.headers.authorization).toBe("Bearer figma-oauth-access");
      expect(figmaFilesRequest?.headers["x-figma-token"]).toBeUndefined();
      expect(
        received.find((entry) => entry.url.includes("acme.zendesk.com/api/v2/search.json"))?.headers.authorization,
      ).toBe("Bearer zendesk-oauth-access");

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
      expect((await listItems("google_drive", "Roadmap"))[0]).toMatchObject({
        id: "drive-file-1",
        title: "Roadmap.gdoc",
        url: "https://docs.google.com/document/d/drive-file-1",
      });
      expect((await listItems("figma", "https://www.figma.com/file/AbC123/Design"))[0]).toMatchObject({
        id: "AbC123",
        title: "Design System",
        url: "https://www.figma.com/file/AbC123",
      });
      expect((await listItems("github_pull_request", "roadmap"))[0]).toMatchObject({
        id: "17",
        title: "#17 Fix roadmap flow",
        url: "https://github.com/team/repo/pull/17",
      });
      expect((await listItems("zendesk_ticket", "login"))[0]).toMatchObject({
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
        providers: Array<{ provider: string; configured: boolean; appConfigured: boolean }>;
      };
      expect(connectorBody.providers.map((provider) => provider.provider)).toEqual([
        "google_drive",
        "github",
        "gmail",
        "calendar",
        "figma",
        "zendesk",
      ]);
      expect(connectorBody.providers.every((provider) => provider.configured && provider.appConfigured)).toBe(true);
      const autoRows = await built.ctx.db.query<{ provider: string; status: string }>(
        "SELECT provider, status FROM ai_connectors WHERE workspace_id = $1",
        [workspaceId],
      );
      expect(
        ["google_drive", "gmail", "calendar", "github", "figma", "zendesk"].every((provider) =>
          autoRows.rows.some((row) => row.provider === provider && row.status === "connected"),
        ),
      ).toBe(true);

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

      const userOAuth = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/oauth-connections`,
        headers,
      });
      expect(userOAuth.statusCode, userOAuth.body).toBe(200);
      const oauthBody = userOAuth.json() as {
        providers: { google: boolean; github: boolean; figma: boolean; zendesk: boolean };
        connections: Array<{ id: string; provider: string; email: string; metadata: Record<string, unknown> }>;
      };
      expect(oauthBody.providers).toEqual({ google: true, github: true, figma: true, zendesk: true });
      const figmaOAuth = oauthBody.connections.find((connection) => connection.provider === "figma")!;
      const githubOAuth = oauthBody.connections.find((connection) => connection.provider === "github")!;
      expect(figmaOAuth.email).toBe("figma@example.com");

      const disconnectFigma = await built.app.inject({
        method: "DELETE",
        url: `/api/oauth-connections/${figmaOAuth.id}`,
        headers,
      });
      expect(disconnectFigma.statusCode, disconnectFigma.body).toBe(200);
      const disconnectedFigma = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/integrations`,
        headers,
      });
      expect(
        (disconnectedFigma.json() as { connections: Array<{ provider: string; status: string }> }).connections.find(
          (connection) => connection.provider === "figma",
        )?.status,
      ).toBe("disconnected");
      const figmaAfterDisconnect = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/connector-items?provider=figma&query=AbC123`,
        headers,
      });
      expect(figmaAfterDisconnect.statusCode).toBe(400);
      expect(figmaAfterDisconnect.body).toContain("Figma account is not connected");

      const disconnectGithub = await built.app.inject({
        method: "DELETE",
        url: `/api/oauth-connections/${githubOAuth.id}`,
        headers,
      });
      expect(disconnectGithub.statusCode, disconnectGithub.body).toBe(200);
      expect(
        received.some(
          (entry) =>
            entry.method === "DELETE" &&
            entry.url === "https://api.github.com/applications/github-client/token" &&
            entry.body.includes("github-oauth-access"),
        ),
      ).toBe(true);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("auto-enables AI search for connected apps, backfills existing connections and answers from GitHub repositories", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, headers } = await registerWorkspace(`ai-apps-${Date.now()}@example.com`);
      const before = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/connectors`,
        headers,
      });
      expect(before.statusCode, before.body).toBe(200);
      expect(
        (before.json() as { providers: Array<{ configured: boolean }> }).providers.every(
          (provider) => !provider.configured,
        ),
      ).toBe(true);

      const githubStart = await startOAuth(workspaceId, "github", headers);
      await completeOAuth("github", githubStart.state, "github-code");

      const enabled = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/connectors`,
        headers,
      });
      const enabledBody = enabled.json() as {
        connectors: Array<{ provider: string; status: string; liveMode?: boolean; name: string }>;
        providers: Array<{ provider: string; configured: boolean }>;
      };
      expect(enabledBody.providers.find((provider) => provider.provider === "github")?.configured).toBe(true);
      expect(enabledBody.connectors).toContainEqual(
        expect.objectContaining({ provider: "github", status: "connected", liveMode: true, name: "GitHub search" }),
      );

      // Simulate a workspace that connected GitHub before AI connectors were auto-provisioned.
      await built.ctx.db.query("DELETE FROM ai_connectors WHERE workspace_id = $1 AND provider = 'github'", [
        workspaceId,
      ]);
      const chat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers,
        payload: { message: "Você consegue acessar meus repos do github?" },
      });
      expect([200, 201]).toContain(chat.statusCode);
      const chatBody = chat.json() as {
        message: { content: string; citations: Array<{ pageId: string; title: string }> };
      };
      expect(chatBody.message.content).toContain("team/repo");
      expect(chatBody.message.citations.some((citation) => citation.pageId === "connector:github")).toBe(true);
      const reposCall = received.find((entry) => entry.url.includes("api.github.com/user/repos"));
      expect(reposCall?.headers.authorization).toBe("Bearer github-oauth-access");

      const syncaChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers,
        payload: { message: "Você sabe o que é synca do bryanrafaelbueno?" },
      });
      expect([200, 201]).toContain(syncaChat.statusCode);
      const syncaContent = (syncaChat.json() as { message: { content: string } }).message.content;
      expect(syncaContent).toContain("Synca is a sync client");
      expect(syncaContent).toContain("Local folders sync client for Google Drive");
      const syncaReadmeCall = received.find(
        (entry) => entry.url === "https://api.github.com/repos/bryanrafaelbueno/Synca/readme",
      );
      expect(syncaReadmeCall?.headers.authorization).toBe("Bearer github-oauth-access");
      expect(syncaReadmeCall?.headers.accept).toBe("application/vnd.github.raw+json");
      const backfilled = await built.ctx.db.query<{ status: string }>(
        "SELECT status FROM ai_connectors WHERE workspace_id = $1 AND provider = 'github'",
        [workspaceId],
      );
      expect(backfilled.rows[0]?.status).toBe("connected");

      const oauth = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/oauth-connections`,
        headers,
      });
      const githubOAuth = (oauth.json() as { connections: Array<{ id: string; provider: string }> }).connections.find(
        (connection) => connection.provider === "github",
      )!;
      const disconnect = await built.app.inject({
        method: "DELETE",
        url: `/api/oauth-connections/${githubOAuth.id}`,
        headers,
      });
      expect(disconnect.statusCode, disconnect.body).toBe(200);
      const afterDisconnect = await built.ctx.db.query<{ status: string }>(
        "SELECT status FROM ai_connectors WHERE workspace_id = $1 AND provider = 'github'",
        [workspaceId],
      );
      expect(afterDisconnect.rows[0]?.status).toBe("disconnected");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("includes connected apps in page edit chat and inline writing assistance", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, headers } = await registerWorkspace(`ai-page-edit-${Date.now()}@example.com`);
      const githubStart = await startOAuth(workspaceId, "github", headers);
      await completeOAuth("github", githubStart.state, "github-code");
      const googleStart = await startOAuth(workspaceId, "google", headers);
      await completeOAuth("google", googleStart.state, "google-code");
      const pageRes = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/pages`,
        headers,
        payload: { title: "Study notes", text: "Existing notes about sync" },
      });
      expect(pageRes.statusCode, pageRes.body).toBe(201);
      const pageId = (pageRes.json() as { page: { id: string } }).page.id;

      const editChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers,
        payload: {
          message: "Melhore esta pagina usando meus repositorios do GitHub e arquivos do Drive",
          pageId,
          mode: "page_edit",
        },
      });
      expect([200, 201]).toContain(editChat.statusCode);
      const editBody = editChat.json() as {
        message: { content: string; citations: Array<{ pageId: string; title: string }> };
      };
      expect(editBody.message.citations.some((citation) => citation.pageId === "connector:github")).toBe(true);
      expect(editBody.message.citations.some((citation) => citation.pageId === "connector:google_drive")).toBe(true);
      expect(editBody.message.citations.some((citation) => citation.pageId === pageId)).toBe(true);
      expect(received.find((entry) => entry.url.includes("api.github.com/user/repos"))?.headers.authorization).toBe(
        "Bearer github-oauth-access",
      );
      expect(received.find((entry) => entry.url.includes("googleapis.com/drive/v3/files"))?.headers.authorization).toBe(
        "Bearer google-oauth-access",
      );

      received.length = 0;
      const write = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/write`,
        headers,
        payload: {
          action: "custom",
          instruction: "Use facts from my Google Drive files",
          text: "Draft paragraph",
          pageId,
        },
      });
      expect(write.statusCode, write.body).toBe(200);
      const writeBody = write.json() as {
        text: string;
        citations: Array<{ pageId: string; title: string }>;
      };
      expect(writeBody.citations.some((citation) => citation.pageId === "connector:google_drive")).toBe(true);
      expect(writeBody.citations.some((citation) => citation.pageId === pageId)).toBe(true);
      expect(received.find((entry) => entry.url.includes("googleapis.com/drive/v3/files"))?.headers.authorization).toBe(
        "Bearer google-oauth-access",
      );
      expect(received.some((entry) => entry.url.includes("api.github.com/user/repos"))).toBe(false);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("focuses Google Drive questions on Drive, lists multiple files and skips unrelated apps", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, headers } = await registerWorkspace(`ai-drive-${Date.now()}@example.com`);
      const googleStart = await startOAuth(workspaceId, "google", headers);
      await completeOAuth("google", googleStart.state, "google-code");
      const githubStart = await startOAuth(workspaceId, "github", headers);
      await completeOAuth("github", githubStart.state, "github-code");
      const callsBeforeChat = received.length;
      const chat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers,
        payload: { message: "O que vc tem acesso do meu google drive?" },
      });
      expect([200, 201]).toContain(chat.statusCode);
      const body = chat.json() as {
        message: { content: string; citations: Array<{ pageId: string; title: string }> };
      };
      expect(body.message.content).toContain("Roadmap.gdoc");
      const driveCitations = body.message.citations.filter((citation) => citation.pageId === "connector:google_drive");
      expect(driveCitations.map((citation) => citation.title)).toEqual(
        expect.arrayContaining([
          expect.stringContaining("Roadmap.gdoc"),
          expect.stringContaining("1000 Questões de Matemática.pdf"),
          expect.stringContaining("Study Folder"),
        ]),
      );
      expect(body.message.citations.some((citation) => citation.pageId === "connector:github")).toBe(false);
      expect(body.message.citations.some((citation) => citation.pageId === "connector:gmail")).toBe(false);
      expect(body.message.citations.some((citation) => citation.pageId === "connector:calendar")).toBe(false);
      const chatCalls = received.slice(callsBeforeChat);
      expect(chatCalls.some((entry) => entry.url.includes("api.github.com/user/repos"))).toBe(false);
      expect(chatCalls.some((entry) => entry.url.includes("api.github.com/search/issues"))).toBe(false);
      expect(chatCalls.some((entry) => entry.url.includes("gmail.googleapis.com"))).toBe(false);
      expect(chatCalls.some((entry) => entry.url.includes("googleapis.com/calendar"))).toBe(false);
      const driveCall = chatCalls.find((entry) => entry.url.includes("googleapis.com/drive/v3/files"));
      expect(driveCall?.url).toContain("pageSize=10");
      expect(driveCall?.url).toContain("supportsAllDrives=true");
      expect(driveCall?.headers.authorization).toBe("Bearer google-oauth-access");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("reads Google Drive document contents and lets the user switch a connector to metadata only", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, headers } = await registerWorkspace(`ai-drive-content-${Date.now()}@example.com`);
      const googleStart = await startOAuth(workspaceId, "google", headers);
      await completeOAuth("google", googleStart.state, "google-code");
      const connectors = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/ai/connectors`,
        headers,
      });
      const driveConnector = (
        connectors.json() as { connectors: Array<{ id: string; provider: string; config: Record<string, unknown> }> }
      ).connectors.find((connector) => connector.provider === "google_drive")!;
      expect(driveConnector.config?.readContent).not.toBe(false);

      const fullChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers,
        payload: { message: "Resuma o arquivo Roadmap.gdoc do Drive" },
      });
      expect([200, 201]).toContain(fullChat.statusCode);
      const fullContent = (fullChat.json() as { message: { content: string } }).message.content;
      expect(fullContent).toContain("Roadmap planning document content");
      const exportCall = received.find((entry) =>
        entry.url.includes("googleapis.com/drive/v3/files/drive-file-1/export"),
      );
      expect(exportCall?.headers.authorization).toBe("Bearer google-oauth-access");

      const patched = await built.app.inject({
        method: "PATCH",
        url: `/api/ai/connectors/${driveConnector.id}`,
        headers,
        payload: { config: { readContent: false } },
      });
      expect(patched.statusCode, patched.body).toBe(200);
      expect((patched.json() as { config: { readContent: boolean } }).config.readContent).toBe(false);
      const beforeMetadataChat = received.length;
      const metadataChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspaceId}/ai/chat`,
        headers,
        payload: { message: "Resuma o arquivo Roadmap.gdoc do Drive" },
      });
      expect([200, 201]).toContain(metadataChat.statusCode);
      const metadataContent = (metadataChat.json() as { message: { content: string } }).message.content;
      expect(metadataContent).not.toContain("Roadmap planning document content");
      expect(
        received
          .slice(beforeMetadataChat)
          .some((entry) => entry.url.includes("drive-file-1/export") || entry.url.includes("alt=media")),
      ).toBe(false);
      expect(
        received.slice(beforeMetadataChat).some((entry) => entry.url.includes("googleapis.com/drive/v3/files")),
      ).toBe(true);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("uses connected Figma links and Zendesk tickets through AI chat", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const figmaWorkspace = await registerWorkspace(`ai-figma-${Date.now()}@example.com`);
      const figmaStart = await startOAuth(figmaWorkspace.workspaceId, "figma", figmaWorkspace.headers);
      await completeOAuth("figma", figmaStart.state, "figma-code");
      const figmaChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${figmaWorkspace.workspaceId}/ai/chat`,
        headers: figmaWorkspace.headers,
        payload: { message: "Read this Figma file https://www.figma.com/file/AbC123/Design" },
      });
      expect([200, 201]).toContain(figmaChat.statusCode);
      const figmaContent = (figmaChat.json() as { message: { content: string } }).message.content;
      expect(figmaContent).toContain("Design System");
      expect(figmaContent).toContain("Design System components");

      const zendeskWorkspace = await registerWorkspace(`ai-zendesk-${Date.now()}@example.com`);
      const zendeskStart = await startOAuth(
        zendeskWorkspace.workspaceId,
        "zendesk",
        zendeskWorkspace.headers,
        "&subdomain=acme",
      );
      await completeOAuth("zendesk", zendeskStart.state, "zendesk-code");
      const zendeskChat = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${zendeskWorkspace.workspaceId}/ai/chat`,
        headers: zendeskWorkspace.headers,
        payload: { message: "Which login tickets exist?" },
      });
      expect([200, 201]).toContain(zendeskChat.statusCode);
      const zendeskContent = (zendeskChat.json() as { message: { content: string } }).message.content;
      expect(zendeskContent).toContain("Login issue");
      expect(zendeskContent).toContain("Customer cannot log in");
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("refreshes expired OAuth tokens automatically", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, userId, headers } = await registerWorkspace(`refresh-${Date.now()}@example.com`);
      const expired = new Date(Date.now() - 60_000).toISOString();
      await built.ctx.db.query(
        `INSERT INTO oauth_connections
          (id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc, expires_at, scopes, status, metadata)
         VALUES ($1, $2, $3, 'figma', 'figma@example.com', $4, $5, $6, $7::jsonb, 'connected', '{}'::jsonb)`,
        [
          `oau_refresh_${Date.now()}`,
          workspaceId,
          userId,
          encryptSecret("connections-test-secret", "expired-figma-access"),
          encryptSecret("connections-test-secret", "old-figma-refresh"),
          expired,
          JSON.stringify(["file_content:read"]),
        ],
      );
      await built.ctx.db.query(
        `INSERT INTO integration_connections (id, workspace_id, provider, name, status, config, scopes, connected_by)
         VALUES ($1, $2, 'figma', 'Figma', 'connected', '{}'::jsonb, '[]'::jsonb, $3)`,
        [`itg_refresh_${Date.now()}`, workspaceId, userId],
      );
      const items = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/connector-items?provider=figma&query=${encodeURIComponent("https://www.figma.com/file/AbC123/Design")}`,
        headers,
      });
      expect(items.statusCode, items.body).toBe(200);
      expect((items.json() as { items: Array<{ id: string }> }).items[0]?.id).toBe("AbC123");
      const refreshCall = received.find((entry) => entry.url === "https://api.figma.com/v1/oauth/refresh");
      expect(refreshCall?.method).toBe("POST");
      expect(refreshCall?.body).toContain("refresh_token=old-figma-refresh");
      expect(refreshCall?.headers.authorization).toBe(
        `Basic ${Buffer.from("figma-client:figma-secret").toString("base64")}`,
      );
      const filesCall = received.find((entry) => entry.url.includes("api.figma.com/v1/files/AbC123"));
      expect(filesCall?.headers.authorization).toBe("Bearer figma-refreshed-access");
      const stored = await built.ctx.db.query<{
        access_token_enc: string;
        refresh_token_enc: string | null;
        status: string;
        expires_at: string;
      }>(
        "SELECT access_token_enc, refresh_token_enc, status, expires_at FROM oauth_connections WHERE workspace_id = $1 AND provider = 'figma'",
        [workspaceId],
      );
      expect(stored.rows[0]?.status).toBe("connected");
      expect(stored.rows[0]?.access_token_enc).not.toContain("figma-refreshed-access");
      expect(new Date(stored.rows[0]!.expires_at).getTime()).toBeGreaterThan(Date.now());
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("rejects invalid OAuth state, invalid Zendesk subdomains and denied authorizations", async () => {
    const previousFetch = globalThis.fetch;
    received.length = 0;
    globalThis.fetch = memoryFetch();
    try {
      const { workspaceId, headers } = await registerWorkspace(`oauth-errors-${Date.now()}@example.com`);
      const badState = await built.app.inject({
        method: "GET",
        url: "/api/oauth/github/callback?code=abc&state=not-a-valid-state",
      });
      expect(badState.statusCode).toBe(400);
      const wrongProvider = await startOAuth(workspaceId, "github", headers);
      const crossProvider = await built.app.inject({
        method: "GET",
        url: `/api/oauth/figma/callback?code=abc&state=${encodeURIComponent(wrongProvider.state)}`,
      });
      expect(crossProvider.statusCode).toBe(400);
      const badSubdomain = await built.app.inject({
        method: "GET",
        url: `/api/oauth/zendesk/start?workspaceId=${workspaceId}&subdomain=${encodeURIComponent("bad subdomain!")}`,
        headers,
      });
      expect(badSubdomain.statusCode).toBe(400);
      const denied = await built.app.inject({
        method: "GET",
        url: `/api/oauth/github/callback?error=access_denied&state=${encodeURIComponent(wrongProvider.state)}`,
      });
      expect(denied.statusCode).toBe(302);
      const deniedLocation = new URL(denied.headers.location as string);
      expect(deniedLocation.searchParams.get("oauth")).toBe("error");
      expect(deniedLocation.searchParams.get("provider")).toBe("github");
      const connections = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspaceId}/oauth-connections`,
        headers,
      });
      expect((connections.json() as { connections: unknown[] }).connections).toHaveLength(0);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
