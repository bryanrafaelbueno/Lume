import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeGoogle: http.Server;
let baseUrl = "";
const driveRequests: string[] = [];

beforeAll(async () => {
  fakeGoogle = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = decodeURIComponent(url.pathname);
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      if (pathname === "/token") {
        const params = new URLSearchParams(body);
        const refreshed = params.get("grant_type") === "refresh_token";
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            access_token: refreshed ? "ya29.drive-refreshed" : "ya29.drive-access",
            refresh_token: refreshed ? undefined : "1//drive-refresh",
            expires_in: 3600,
            scope: "openid email https://www.googleapis.com/auth/drive.readonly",
          }),
        );
        return;
      }
      if (pathname === "/userinfo") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ email: "drive-user@example.com" }));
        return;
      }
      if (pathname === "/drive/v3/files") {
        driveRequests.push(`${url.pathname}${url.search}`);
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            files: [
              {
                id: "doc1",
                name: "Roadmap Doc",
                mimeType: "application/vnd.google-apps.document",
                modifiedTime: "2026-12-20T10:00:00.000Z",
                webViewLink: "https://docs.google.com/document/d/doc1/edit",
              },
            ],
          }),
        );
        return;
      }
      if (pathname === "/drive/v3/files/doc1") {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            id: "doc1",
            name: "Roadmap Doc",
            mimeType: "application/vnd.google-apps.document",
          }),
        );
        return;
      }
      if (pathname === "/drive/v3/files/doc1/export") {
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end("<html><body><h1>Roadmap</h1><p>Import from Google Docs.</p></body></html>");
        return;
      }
      if (pathname === "/drive/v3/files/notdoc") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ id: "notdoc", name: "Report PDF", mimeType: "application/pdf" }));
        return;
      }
      res.statusCode = 404;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "not found" }));
    });
  });
  await new Promise<void>((resolve) => fakeGoogle.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeGoogle.address();
  if (!address || typeof address === "string") throw new Error("missing fake Google port");
  baseUrl = `http://127.0.0.1:${address.port}`;
  built = await buildApp({
    config: {
      nodeEnv: "test",
      signingSecret: "google-drive-import-secret",
      webOrigin: "https://lume.example",
      googleClientId: "google-client-id",
      googleClientSecret: "google-client-secret",
      googleOAuthAuthUrl: `${baseUrl}/auth`,
      googleOAuthTokenUrl: `${baseUrl}/token`,
      googleOAuthUserinfoUrl: `${baseUrl}/userinfo`,
      googleOAuthRevokeUrl: `${baseUrl}/revoke`,
      googleGmailApiUrl: `${baseUrl}/gmail/v1`,
      googleCalendarApiUrl: `${baseUrl}/calendar/v3`,
      googleDriveApiUrl: `${baseUrl}/drive/v3`,
    },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeGoogle.close(() => resolve()));
});

async function register(prefix: string) {
  const stamp = Date.now();
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${slug}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Drive Import User",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

describe("Google Drive / Google Docs import", () => {
  it("lists Google Docs, imports a Doc as a page and records import history", async () => {
    const owner = await register("drive-import");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Drive Import WS ${Date.now()}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const base = `/api/workspaces/${workspaceId}`;

    const beforeConnect = await built.app.inject({
      method: "GET",
      url: `${base}/imports/google-drive`,
      headers: { cookie: owner.cookie },
    });
    expect(beforeConnect.statusCode).toBe(400);
    expect(beforeConnect.body).toContain("Connect your Google account first");

    const start = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/start?workspaceId=${workspaceId}&returnTo=/app/settings?tab=importexport`,
      headers: { cookie: owner.cookie },
    });
    expect(start.statusCode, start.body).toBe(302);
    const state = new URL(String(start.headers.location)).searchParams.get("state") ?? "";
    const callback = await built.app.inject({
      method: "GET",
      url: `/api/oauth/google/callback?code=test-code&state=${encodeURIComponent(state)}`,
    });
    expect(callback.statusCode, callback.body).toBe(302);

    driveRequests.length = 0;
    const listed = await built.app.inject({
      method: "GET",
      url: `${base}/imports/google-drive`,
      headers: { cookie: owner.cookie },
    });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json() as unknown).toMatchObject({
      files: [
        expect.objectContaining({
          id: "doc1",
          name: "Roadmap Doc",
          webViewLink: "https://docs.google.com/document/d/doc1/edit",
        }),
      ],
    });
    expect(driveRequests[0]).toContain("mimeType");
    expect(decodeURIComponent(driveRequests[0] ?? "")).toContain("application/vnd.google-apps.document");

    const searched = await built.app.inject({
      method: "GET",
      url: `${base}/imports/google-drive?q=road`,
      headers: { cookie: owner.cookie },
    });
    expect(searched.statusCode, searched.body).toBe(200);
    expect(decodeURIComponent(driveRequests.at(-1) ?? "").replace(/\+/g, " ")).toContain("name contains 'road'");

    const imported = await built.app.inject({
      method: "POST",
      url: `${base}/imports/google-drive`,
      headers: headers(owner),
      payload: { fileId: "doc1" },
    });
    expect(imported.statusCode, imported.body).toBe(201);
    const importedBody = imported.json() as { pageIds: string[]; blocksImported: number; jobId: string };
    expect(importedBody.pageIds).toHaveLength(1);
    expect(importedBody.blocksImported).toBe(2);
    expect(importedBody.jobId).toBeTruthy();

    const page = await built.app.inject({
      method: "GET",
      url: `/api/pages/${importedBody.pageIds[0]}`,
      headers: { cookie: owner.cookie },
    });
    expect(page.statusCode, page.body).toBe(200);
    const pageBody = page.json() as {
      page: { title: string };
      blocks: Array<{ type: string; richText?: Array<{ text: string }> }>;
    };
    expect(pageBody.page.title).toBe("Roadmap Doc");
    expect(pageBody.blocks.map((block) => block.type)).toEqual(["heading_1", "paragraph"]);
    expect(pageBody.blocks[0]?.richText?.[0]?.text).toBe("Roadmap");
    expect(pageBody.blocks[1]?.richText?.[0]?.text).toBe("Import from Google Docs.");

    const history = await built.app.inject({
      method: "GET",
      url: `${base}/imports`,
      headers: { cookie: owner.cookie },
    });
    expect(history.statusCode, history.body).toBe(200);
    expect(history.json() as unknown).toMatchObject({
      imports: [
        expect.objectContaining({
          format: "google_doc",
          filename: "Roadmap Doc",
          pageCount: 1,
          blockCount: 2,
        }),
      ],
    });

    const notDoc = await built.app.inject({
      method: "POST",
      url: `${base}/imports/google-drive`,
      headers: headers(owner),
      payload: { fileId: "notdoc" },
    });
    expect(notDoc.statusCode).toBe(400);
    expect(notDoc.body).toContain("Only Google Docs");
    const missing = await built.app.inject({
      method: "POST",
      url: `${base}/imports/google-drive`,
      headers: headers(owner),
      payload: { fileId: "missing" },
    });
    expect(missing.statusCode).toBe(400);

    // Another workspace without a connected Google account cannot list or import.
    const other = await register("drive-import-other");
    const otherWs = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(other),
      payload: { name: `Drive Import Other ${Date.now()}` },
    });
    const otherWorkspaceId = (otherWs.json() as { workspace: { id: string } }).workspace.id;
    const otherList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${otherWorkspaceId}/imports/google-drive`,
      headers: { cookie: other.cookie },
    });
    expect(otherList.statusCode).toBe(400);
  });
});
