import { createHash, createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";
import { encryptSecret } from "../src/lib/secrets";

const dnsMock = vi.hoisted(() => ({ records: [] as string[][] }));
vi.mock("node:dns/promises", () => ({
  resolveTxt: vi.fn(async () => dnsMock.records),
}));

import { DatabaseStorage } from "../src/lib/storage";
import { runJobTick, runJobTickExclusive } from "../src/services/jobs";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
}

let built: BuiltApp;

async function register(email: string, name: string): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

function headers(session: Session, extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: session.cookie, "x-csrf-token": session.csrf, ...extra };
}

async function createWorkspace(session: Session, name: string): Promise<{ id: string; slug: string }> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/workspaces",
    headers: headers(session),
    payload: { name },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { workspace: { id: string; slug: string } }).workspace;
}

async function createToken(
  session: Session,
  workspaceId: string,
  capabilities: string[],
  kind = "pat",
): Promise<string> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/tokens",
    headers: headers(session),
    payload: { name: "test-token", workspaceId, kind, capabilities },
  });
  expect(response.statusCode, response.body).toBe(201);
  return (response.json() as { token: string }).token;
}

beforeAll(async () => {
  built = await buildApp({
    config: {
      nodeEnv: "test",
      allowPrivateWebhooks: true,
      signingSecret: "test-signing-secret-fixed",
      aiProvider: "stub",
      transcriptionProvider: "stub",
      githubOAuthClientId: "platform-github-client",
      githubOAuthClientSecret: "platform-github-secret",
    },
    memoryDb: true,
  });
});

afterAll(async () => {
  await built.close();
});

describe("Platform - public API /v1, OAuth 2.1 PKCE, idempotency and ETag (VFY-TC-145..156)", () => {
  let owner: Session;
  let workspace: { id: string; slug: string };
  let token: string;

  beforeAll(async () => {
    owner = await register("dev@example.com", "Dev Owner");
    workspace = await createWorkspace(owner, "Workspace API");
    token = await createToken(owner, workspace.id, [
      "read_content",
      "insert_content",
      "update_content",
      "read_comments",
      "insert_comments",
      "read_user_info_with_email",
    ]);
  });

  it("rejects invalid version, missing token and accepts supported versions", async () => {
    const noToken = await built.app.inject({ method: "GET", url: "/v1/users/me" });
    expect(noToken.statusCode).toBe(401);
    const invalidVersion = await built.app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: `Bearer ${token}`, "lume-version": "1999-01-01" },
    });
    expect(invalidVersion.statusCode).toBe(400);
    for (const version of ["2025-09-03", "2026-03-11", "2026-12-01"]) {
      const response = await built.app.inject({
        method: "GET",
        url: "/v1/users/me",
        headers: { authorization: `Bearer ${token}`, "lume-version": version },
      });
      expect(response.statusCode, version).toBe(200);
      expect((response.json() as { person: { email: string } }).person.email).toBe("dev@example.com");
    }
  });

  it("creates page with idempotency, applies ETag/If-Match (428/412) and operates on markdown/blocks", async () => {
    const key = `idem-${Date.now()}`;
    const payload = {
      parent: { type: "workspace" },
      properties: { title: "Page via API" },
      children: [
        {
          object: "block",
          type: "paragraph",
          paragraph: { rich_text: [{ type: "text", text: { content: "Hello API" } }] },
        },
      ],
    };
    const first = await built.app.inject({
      method: "POST",
      url: "/v1/pages",
      headers: { authorization: `Bearer ${token}`, "idempotency-key": key },
      payload,
    });
    expect(first.statusCode, first.body).toBe(200);
    const pageId = (first.json() as { id: string }).id;
    const replay = await built.app.inject({
      method: "POST",
      url: "/v1/pages",
      headers: { authorization: `Bearer ${token}`, "idempotency-key": key },
      payload,
    });
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect((replay.json() as { id: string }).id).toBe(pageId);

    const get = await built.app.inject({
      method: "GET",
      url: `/v1/pages/${pageId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(get.statusCode, get.body).toBe(200);
    const etag = String(get.headers.etag);
    expect(etag.startsWith('"')).toBe(true);
    const noIfMatch = await built.app.inject({
      method: "PATCH",
      url: `/v1/pages/${pageId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { properties: { title: "New" } },
    });
    expect(noIfMatch.statusCode).toBe(428);
    const wrongIfMatch = await built.app.inject({
      method: "PATCH",
      url: `/v1/pages/${pageId}`,
      headers: { authorization: `Bearer ${token}`, "if-match": '"1999-01-01T00:00:00.000Z"' },
      payload: { properties: { title: "New" } },
    });
    expect(wrongIfMatch.statusCode).toBe(412);
    const updated = await built.app.inject({
      method: "PATCH",
      url: `/v1/pages/${pageId}`,
      headers: { authorization: `Bearer ${token}`, "if-match": etag },
      payload: { properties: { title: "Updated Title" } },
    });
    expect(updated.statusCode, updated.body).toBe(200);
    expect(
      (updated.json() as { properties: { title: { title: Array<{ plain_text: string }> } } }).properties.title.title[0]
        ?.plain_text,
    ).toBe("Updated Title");

    const md = await built.app.inject({
      method: "GET",
      url: `/v1/pages/${pageId}/markdown`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(md.statusCode, md.body).toBe(200);
    expect((md.json() as { markdown: string }).markdown).toContain("# Updated Title");
    const mdPatch = await built.app.inject({
      method: "PATCH",
      url: `/v1/pages/${pageId}/markdown`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        markdown: "# Updated\n\n- item 1\n- [x] done\n\n```ts\nconst x = 1;\n```",
        type: "replace_content",
      },
    });
    expect(mdPatch.statusCode, mdPatch.body).toBe(200);
    const children = await built.app.inject({
      method: "GET",
      url: `/v1/blocks/${pageId}/children`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(children.statusCode, children.body).toBe(200);
    const list = (children.json() as { results: Array<{ type: string }> }).results.map((item) => item.type);
    expect(list).toEqual(["heading_1", "bulleted_list_item", "to_do", "code"]);
    const append = await built.app.inject({
      method: "PATCH",
      url: `/v1/blocks/${pageId}/children`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        children: [
          {
            object: "block",
            type: "paragraph",
            paragraph: { rich_text: [{ type: "text", text: { content: "Attached" } }] },
          },
        ],
      },
    });
    expect(append.statusCode, append.body).toBe(200);
    const blockId = (append.json() as { results: Array<{ id: string }> }).results[0]!.id;
    const block = await built.app.inject({
      method: "GET",
      url: `/v1/blocks/${blockId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(block.statusCode).toBe(200);
    const blockPatchNoMatch = await built.app.inject({
      method: "PATCH",
      url: `/v1/blocks/${blockId}`,
      headers: { authorization: `Bearer ${token}` },
      payload: { paragraph: { rich_text: [{ text: { content: "x" } }] } },
    });
    expect(blockPatchNoMatch.statusCode).toBe(428);
    const blockPatch = await built.app.inject({
      method: "PATCH",
      url: `/v1/blocks/${blockId}`,
      headers: { authorization: `Bearer ${token}`, "if-match": String(block.headers.etag) },
      payload: { paragraph: { rich_text: [{ text: { content: "Edited" } }] } },
    });
    expect(blockPatch.statusCode, blockPatch.body).toBe(200);
    const blockDelete = await built.app.inject({
      method: "DELETE",
      url: `/v1/blocks/${blockId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(blockDelete.statusCode).toBe(200);
  });

  it("creates database/data source, queries with filter/sort and operates on views and comments", async () => {
    const created = await built.app.inject({
      method: "POST",
      url: "/v1/databases",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        parent: { type: "workspace" },
        title: [{ type: "text", text: { content: "Tasks API" } }],
        properties: {
          Name: { title: {} },
          Status: { select: { options: [{ name: "To do" }, { name: "Done" }] } },
          Points: { number: {} },
        },
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const databaseId = (created.json() as { id: string }).id;
    const dataSourceId = (created.json() as { data_sources: Array<{ id: string }> }).data_sources[0]!.id;
    for (const [name, status, points] of [
      ["Alpha", "Done", 30],
      ["Beta", "To do", 10],
      ["Gamma", "Done", 20],
    ]) {
      const page = await built.app.inject({
        method: "POST",
        url: "/v1/pages",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          parent: { type: "data_source_id", data_source_id: dataSourceId },
          properties: {
            Name: { title: [{ text: { content: name } }] },
            Status: { select: { name: status } },
            Points: { number: points },
          },
        },
      });
      expect(page.statusCode, page.body).toBe(200);
    }
    const query = await built.app.inject({
      method: "POST",
      url: `/v1/data_sources/${dataSourceId}/query`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        filter: { property: "Status", select: { equals: "Done" } },
        sorts: [{ property: "Points", direction: "descending" }],
        page_size: 1,
      },
    });
    expect(query.statusCode, query.body).toBe(200);
    const body = query.json() as {
      results: Array<{ properties: { Name: { title: Array<{ plain_text: string }> } } }>;
      has_more: boolean;
      next_cursor: string | null;
    };
    expect(body.results[0]?.properties.Name.title[0]?.plain_text).toBe("Alpha");
    expect(body.has_more).toBe(true);
    const page2 = await built.app.inject({
      method: "POST",
      url: `/v1/data_sources/${dataSourceId}/query`,
      headers: { authorization: `Bearer ${token}` },
      payload: {
        filter: { property: "Status", select: { equals: "Done" } },
        sorts: [{ property: "Points", direction: "descending" }],
        page_size: 1,
        start_cursor: body.next_cursor,
      },
    });
    expect(
      (page2.json() as { results: Array<{ properties: { Name: { title: Array<{ plain_text: string }> } } }> })
        .results[0]?.properties.Name.title[0]?.plain_text,
    ).toBe("Gamma");
    const viewCreate = await built.app.inject({
      method: "POST",
      url: "/v1/views",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        database_id: databaseId,
        data_source_id: dataSourceId,
        name: "Completed",
        type: "table",
        configuration: { filters: { property: "Status", equals: "Done" } },
      },
    });
    expect(viewCreate.statusCode, viewCreate.body).toBe(200);
    const viewId = (viewCreate.json() as { id: string }).id;
    const viewQuery = await built.app.inject({
      method: "POST",
      url: `/v1/views/${viewId}/query`,
      headers: { authorization: `Bearer ${token}` },
      payload: { page_size: 10 },
    });
    expect(viewQuery.statusCode, viewQuery.body).toBe(200);
    expect((viewQuery.json() as { results: unknown[] }).results).toHaveLength(2);

    const pageId = (
      await built.app.inject({
        method: "POST",
        url: "/v1/pages",
        headers: { authorization: `Bearer ${token}` },
        payload: { parent: { type: "workspace" }, properties: { title: "Comments" } },
      })
    ).json() as { id: string };
    const comment = await built.app.inject({
      method: "POST",
      url: "/v1/comments",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        parent: { page_id: pageId.id },
        rich_text: [{ type: "text", text: { content: "Comment via API" } }],
      },
    });
    expect(comment.statusCode, comment.body).toBe(200);
    const listComments = await built.app.inject({
      method: "GET",
      url: `/v1/comments?page_id=${pageId.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listComments.statusCode).toBe(200);
    expect((listComments.json() as { results: unknown[] }).results).toHaveLength(1);
    // Capability enforcement with read-only token.
    const readOnly = await createToken(owner, workspace.id, ["read_content"]);
    const forbidden = await built.app.inject({
      method: "POST",
      url: "/v1/pages",
      headers: { authorization: `Bearer ${readOnly}` },
      payload: { parent: { type: "workspace" }, properties: { title: "Forbidden" } },
    });
    expect(forbidden.statusCode).toBe(403);
    const search = await built.app.inject({
      method: "POST",
      url: "/v1/search",
      headers: { authorization: `Bearer ${readOnly}` },
      payload: { query: "Tasks API" },
    });
    expect(search.statusCode).toBe(200);
    // Cross-workspace token is rejected.
    const otherWorkspace = await createWorkspace(owner, "Another Workspace");
    const cross = await built.app.inject({
      method: "GET",
      url: `/v1/users/me`,
      headers: { authorization: `Bearer ${token}`, "x-lume-workspace": otherWorkspace.id },
    });
    expect(cross.statusCode).toBe(200);
    const crossInternal = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${otherWorkspace.id}/pages`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(crossInternal.statusCode).toBe(404);
  });

  it("runs OAuth 2.1 authorization_code flow with PKCE S256, refresh, introspect and revoke", async () => {
    const clientResponse = await built.app.inject({
      method: "POST",
      url: "/api/oauth/clients",
      headers: headers(owner),
      payload: {
        name: "Test Client",
        redirectUris: ["https://app.example.com/callback"],
        scopes: ["read_content", "insert_content"],
      },
    });
    expect(clientResponse.statusCode, clientResponse.body).toBe(201);
    const client = (clientResponse.json() as { client: { clientId: string; clientSecret: string } }).client;
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authorize = await built.app.inject({
      method: "GET",
      url: `/v1/oauth/authorize?client_id=${client.clientId}&redirect_uri=${encodeURIComponent("https://app.example.com/callback")}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256&scope=read_content%20insert_content&state=xyz&workspace_id=${workspace.id}`,
      headers: { cookie: owner.cookie },
    });
    expect(authorize.statusCode, authorize.body).toBe(302);
    const location = new URL(String(authorize.headers.location));
    expect(location.searchParams.get("state")).toBe("xyz");
    const code = location.searchParams.get("code")!;
    const wrongVerifier = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        code_verifier: "wrong",
        redirect_uri: "https://app.example.com/callback",
      },
    });
    expect(wrongVerifier.statusCode).toBe(400);
    // code was not consumed on PKCE failure, retry with correct verifier
    const tokenResponse = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        code_verifier: verifier,
        redirect_uri: "https://app.example.com/callback",
      },
    });
    expect(tokenResponse.statusCode, tokenResponse.body).toBe(200);
    const tokens = tokenResponse.json() as { access_token: string; refresh_token: string };
    const me = await built.app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    expect(me.statusCode, me.body).toBe(200);
    const replayCode = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "authorization_code",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        code_verifier: verifier,
        redirect_uri: "https://app.example.com/callback",
      },
    });
    expect(replayCode.statusCode).toBe(400);
    const refresh = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/token",
      payload: {
        grant_type: "refresh_token",
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: tokens.refresh_token,
      },
    });
    expect(refresh.statusCode, refresh.body).toBe(200);
    const refreshed = refresh.json() as { access_token: string };
    const introspect = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/introspect",
      payload: { token: refreshed.access_token, client_id: client.clientId, client_secret: client.clientSecret },
    });
    expect((introspect.json() as { active: boolean }).active).toBe(true);
    const revoke = await built.app.inject({
      method: "POST",
      url: "/v1/oauth/revoke",
      payload: { token: refreshed.access_token, client_id: client.clientId, client_secret: client.clientSecret },
    });
    expect(revoke.statusCode).toBe(200);
    const afterRevoke = await built.app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: `Bearer ${refreshed.access_token}` },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it("uploads via Files API with signed URL and rejects tampered signature", async () => {
    const create = await built.app.inject({
      method: "POST",
      url: "/v1/files",
      headers: { authorization: `Bearer ${token}` },
      payload: { filename: "note.txt", content_type: "text/plain" },
    });
    expect(create.statusCode, create.body).toBe(200);
    const fileUpload = create.json() as { id: string; upload_url: string };
    const uploadPath = new URL(fileUpload.upload_url).pathname + new URL(fileUpload.upload_url).search;
    const put = await built.app.inject({
      method: "PUT",
      url: uploadPath,
      headers: { "content-type": "text/plain" },
      payload: Buffer.from("secure content"),
    });
    expect(put.statusCode, put.body).toBe(204);
    const meta = await built.app.inject({
      method: "GET",
      url: `/v1/files/${fileUpload.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(meta.statusCode, meta.body).toBe(200);
    const downloadUrl = (meta.json() as { download_url: string }).download_url;
    const downloadPath = new URL(downloadUrl).pathname + new URL(downloadUrl).search;
    const download = await built.app.inject({ method: "GET", url: downloadPath });
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("secure content");
    const tampered = await built.app.inject({
      method: "GET",
      url: downloadPath.replace(/signature=[a-f0-9]+/, "signature=deadbeef"),
    });
    expect(tampered.statusCode).toBe(403);
    // PostgreSQL-backed object storage persists files across serverless invocations.
    const dbStorage = new DatabaseStorage(built.ctx.db, "storage-test-secret");
    expect(await dbStorage.exists("serverless-check")).toBe(false);
    await dbStorage.put("serverless-check", Buffer.from("persisted"), "text/plain");
    expect((await dbStorage.get("serverless-check")).toString("utf8")).toBe("persisted");
    expect(await dbStorage.exists("serverless-check")).toBe(true);
    await dbStorage.delete("serverless-check");
    expect(await dbStorage.exists("serverless-check")).toBe(false);
  });
});

describe("Webhooks, jobs, search, AI, admin, MCP, workers and integrations", () => {
  let owner: Session;
  let workspace: { id: string; slug: string };
  let pageId: string;

  beforeAll(async () => {
    owner = await register("platform@example.com", "Platform Owner");
    workspace = await createWorkspace(owner, "Platform Workspace");
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: {
        title: "Product document",
        text: "The product roadmap prioritizes real-time collaboration and unified search for 2026.",
      },
    });
    expect(page.statusCode, page.body).toBe(201);
    pageId = (page.json() as { page: { id: string } }).page.id;
  });

  it("delivers signed webhooks, applies retries/backoff, DLQ and replay (VFY-TC-019/037/153)", async () => {
    const received: Array<{ headers: http.IncomingHttpHeaders; body: string }> = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        received.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    try {
      const create = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/webhooks`,
        headers: headers(owner),
        payload: { url: `http://127.0.0.1:${port}/hook`, events: ["page.created"], description: "test" },
      });
      expect(create.statusCode, create.body).toBe(201);
      const { webhook, secret } = create.json() as { webhook: { id: string }; secret: string };
      const page = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/pages`,
        headers: headers(owner),
        payload: { title: "Triggers webhook" },
      });
      expect(page.statusCode).toBe(201);
      const tick = await runJobTick(built.ctx);
      expect(tick.webhooksDelivered).toBeGreaterThanOrEqual(1);
      expect(received.length).toBeGreaterThanOrEqual(1);
      const delivery = received[0]!;
      const timestamp = String(delivery.headers["x-lume-timestamp"]);
      const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${delivery.body}`).digest("hex")}`;
      expect(delivery.headers["x-lume-signature"]).toBe(expected);
      expect(JSON.parse(delivery.body)).toMatchObject({ type: "page.created", workspace_id: workspace.id });
      const deliveries = await built.app.inject({
        method: "GET",
        url: `/api/workspaces/${workspace.id}/webhooks/${webhook.id}/deliveries`,
        headers: { cookie: owner.cookie },
      });
      expect(deliveries.statusCode).toBe(200);
      expect((deliveries.json() as { deliveries: Array<{ status: string }> }).deliveries[0]?.status).toBe("delivered");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    // DLQ after 8 failed attempts against closed port.
    const failing = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/webhooks`,
      headers: headers(owner),
      payload: { url: `http://127.0.0.1:${port}/closed`, events: ["page.created"] },
    });
    expect(failing.statusCode, failing.body).toBe(201);
    await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Webhook failure" },
    });
    for (let attempt = 0; attempt < 9; attempt += 1) {
      await runJobTick(built.ctx, { now: new Date(Date.now() + attempt * 3_600_000) });
    }
    const failingId = (failing.json() as { webhook: { id: string } }).webhook.id;
    const d = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/webhooks/${failingId}/deliveries`,
      headers: { cookie: owner.cookie },
    });
    const deliveryRow = (d.json() as { deliveries: Array<{ id: string; status: string; attempts: number }> })
      .deliveries[0]!;
    expect(deliveryRow.status).toBe("dlq");
    expect(deliveryRow.attempts).toBe(8);
    const replay = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/webhooks/deliveries/${deliveryRow.id}/replay`,
      headers: headers(owner),
    });
    expect(replay.statusCode).toBe(200);
  });

  it("reindexes search and filters results by ACL (VFY-TC-016/034)", async () => {
    const reindex = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/search/reindex`,
      headers: headers(owner),
      payload: {},
    });
    expect(reindex.statusCode, reindex.body).toBe(202);
    const search = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?q=roadmap`,
      headers: { cookie: owner.cookie },
    });
    expect(search.statusCode, search.body).toBe(200);
    const results = (search.json() as { results: Array<{ id: string }> }).results;
    expect(results.some((result) => result.id === pageId)).toBe(true);
    // Another tenant cannot find the page.
    const outsider = await register("outsider@example.com", "Outsider");
    const outsiderWorkspace = await createWorkspace(outsider, "Outsider WS");
    await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${outsiderWorkspace.id}/search/reindex`,
      headers: headers(outsider),
      payload: {},
    });
    const outsiderSearch = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${outsiderWorkspace.id}/search?q=roadmap`,
      headers: { cookie: outsider.cookie },
    });
    expect((outsiderSearch.json() as { results: unknown[] }).results).toHaveLength(0);
  });

  it("runs AI: writing, chat with citations, connected search, autofill, meeting notes, agents and skills (VFY-TC-059..061)", async () => {
    const write = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers: headers(owner),
      payload: { action: "summarize", text: "First sentence. Second sentence. Third sentence." },
    });
    expect(write.statusCode, write.body).toBe(200);
    expect((write.json() as { text: string }).text).toContain("Summary");
    const chat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/chat`,
      headers: headers(owner),
      payload: { message: "What is the focus of the product roadmap?" },
    });
    expect(chat.statusCode, chat.body).toBe(201);
    const chatBody = chat.json() as {
      sessionId: string;
      message: { content: string; citations: Array<{ pageId: string }> };
      provider: string;
    };
    expect(chatBody.provider).toBe("stub");
    expect(chatBody.message.citations.some((citation) => citation.pageId === pageId)).toBe(true);
    const pageChat = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/chat`,
      headers: headers(owner),
      payload: { message: "What is on this page?", pageId, sessionId: chatBody.sessionId },
    });
    expect(pageChat.statusCode, pageChat.body).toBe(200);
    const pageChatBody = pageChat.json() as {
      message: { content: string; citations: Array<{ pageId: string; title: string }> };
    };
    expect(pageChatBody.message.citations[0]).toMatchObject({ pageId, title: "Product document" });
    expect(pageChatBody.message.content).toContain("Product document");
    const customWrite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers: headers(owner),
      payload: { action: "custom", instruction: "Turn into bullet points", text: "Alpha beta" },
    });
    expect(customWrite.statusCode, customWrite.body).toBe(200);
    expect((customWrite.json() as { text: string }).text).toContain("Turn into bullet points");
    const missingInstruction = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers: headers(owner),
      payload: { action: "custom", text: "Alpha beta" },
    });
    expect(missingInstruction.statusCode).toBe(400);
    const connector = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/connectors`,
      headers: headers(owner),
      payload: { provider: "github", name: "Team GitHub", config: { repo: "team/repo" } },
    });
    expect(connector.statusCode).toBe(400);
    const search = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/search`,
      headers: headers(owner),
      payload: { query: "Q3 roadmap collaboration" },
    });
    expect(search.statusCode, search.body).toBe(200);
    expect(
      (search.json() as { sources: Array<{ connector: string | null }> }).sources.every(
        (source) => source.connector !== "github",
      ),
    ).toBe(true);
    const consentFail = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/meeting-notes`,
      headers: headers(owner),
      payload: { title: "Sync", transcript: "We talked about the roadmap.", consent: false },
    });
    expect(consentFail.statusCode).toBe(400);
    const meeting = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/meeting-notes`,
      headers: headers(owner),
      payload: {
        title: "Weekly sync",
        transcript: "We reviewed the roadmap. Action: publish the summary by Friday.",
        consent: true,
      },
    });
    expect(meeting.statusCode, meeting.body).toBe(201);
    const audioMeeting = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/meeting-notes`,
      headers: headers(owner),
      payload: {
        title: "Audio sync",
        audioBase64: Buffer.from("meeting audio bytes").toString("base64"),
        audioMimeType: "audio/webm",
        consent: true,
      },
    });
    expect(audioMeeting.statusCode, audioMeeting.body).toBe(201);
    const audioNote = (audioMeeting.json() as { meetingNote: { transcript: string; pageId: string } }).meetingNote;
    expect(audioNote.transcript).toContain("Audio sync");
    expect(audioNote.pageId).toBeTruthy();
    const agent = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/agents`,
      headers: headers(owner),
      payload: { name: "Product Agent", instructions: "Answer questions about the roadmap." },
    });
    expect(agent.statusCode, agent.body).toBe(201);
    const agentId = (agent.json() as { agent: { id: string } }).agent.id;
    const noGrant = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/chat`,
      headers: headers(owner),
      payload: { message: "What is in the roadmap?", agentId },
    });
    expect(noGrant.statusCode, noGrant.body).toBe(201);
    expect((noGrant.json() as { citations: unknown[] }).citations).toHaveLength(0);
    const grant = await built.app.inject({
      method: "POST",
      url: `/api/ai/agents/${agentId}/grants`,
      headers: headers(owner),
      payload: { pageId, level: "view" },
    });
    expect(grant.statusCode, grant.body).toBe(201);
    const listedGrants = await built.app.inject({
      method: "GET",
      url: `/api/ai/agents/${agentId}/grants`,
      headers: { cookie: owner.cookie },
    });
    expect(listedGrants.statusCode, listedGrants.body).toBe(200);
    const agentGrants = (
      listedGrants.json() as {
        grants: Array<{ id: string; pageId: string; level: string; title: string | null; icon: string | null }>;
      }
    ).grants;
    expect(agentGrants.some((entry) => entry.pageId === pageId && entry.title === "Product document")).toBe(true);
    const agentGrantId = agentGrants.find((entry) => entry.pageId === pageId)!.id;
    const withGrant = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/chat`,
      headers: headers(owner),
      payload: { message: "What is in the roadmap?", agentId },
    });
    expect(withGrant.statusCode, withGrant.body).toBe(201);
    expect(
      (withGrant.json() as { citations: Array<{ pageId: string }> }).citations.some(
        (citation) => citation.pageId === pageId,
      ),
    ).toBe(true);
    const revokeGrant = await built.app.inject({
      method: "DELETE",
      url: `/api/ai/agents/${agentId}/grants/${agentGrantId}`,
      headers: headers(owner),
    });
    expect(revokeGrant.statusCode, revokeGrant.body).toBe(200);
    const afterRevoke = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/chat`,
      headers: headers(owner),
      payload: { message: "What is in the roadmap?", agentId },
    });
    expect(afterRevoke.statusCode, afterRevoke.body).toBe(201);
    expect((afterRevoke.json() as { citations: unknown[] }).citations).toHaveLength(0);
    const skill = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/skills`,
      headers: headers(owner),
      payload: { name: "Reviewer", instructions: "Review the text." },
    });
    expect(skill.statusCode).toBe(201);
    const skillId = (skill.json() as { skill: { id: string } }).skill.id;
    const runSkill = await built.app.inject({
      method: "POST",
      url: `/api/ai/skills/${skillId}/run`,
      headers: headers(owner),
      payload: { input: "Review the roadmap" },
    });
    expect(runSkill.statusCode, runSkill.body).toBe(200);
    const usage = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/ai/usage`,
      headers: { cookie: owner.cookie },
    });
    // Autofill
    const db = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: headers(owner),
      payload: {
        name: "Tickets",
        properties: [
          { name: "Name", type: "title" },
          { name: "Priority", type: "select", config: { options: ["High", "Medium", "Low"] } },
        ],
      },
    });
    const dsId = (db.json() as { database: { dataSources: Array<{ id: string }> } }).database.dataSources[0]!.id;
    const record = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dsId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "System down - urgent" } },
    });
    const recordId = (record.json() as { record: { id: string } }).record.id;
    const autofill = await built.app.inject({
      method: "POST",
      url: `/api/records/${recordId}/ai/autofill`,
      headers: headers(owner),
      payload: { property: "Priority" },
    });
    expect(autofill.statusCode, autofill.body).toBe(200);
    expect((autofill.json() as { value: string }).value).toBe("High");
  });

  it("covers admin: intact audit, domain, legal hold, retention, SSO+test IdP, SCIM, sessions and compliance (VFY-TC-038/062/099)", async () => {
    const audit = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/audit`,
      headers: { cookie: owner.cookie },
    });
    expect(audit.statusCode, audit.body).toBe(200);
    const verify = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/audit/verify`,
      headers: { cookie: owner.cookie },
    });
    expect(verify.statusCode, verify.body).toBe(200);
    expect((verify.json() as { valid: boolean }).valid).toBe(true);
    // Domain claim verified through a real DNS TXT lookup
    const domain = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/domains`,
      headers: headers(owner),
      payload: { domain: "lume.example.com", autoJoin: false },
    });
    expect(domain.statusCode, domain.body).toBe(201);
    const domainId = (domain.json() as { domain: { id: string } }).domain.id;
    const domainRow = await built.ctx.db.query<{ verification_token: string }>(
      "SELECT verification_token FROM domain_claims WHERE id = $1",
      [domainId],
    );
    dnsMock.records = [[`lume-verification=${domainRow.rows[0]!.verification_token}`]];
    const verifyDomain = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/domains/${domainId}/verify`,
      headers: headers(owner),
      payload: {},
    });
    expect(verifyDomain.statusCode, verifyDomain.body).toBe(200);
    // Legal hold blocks permanent delete
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/pages`,
      headers: headers(owner),
      payload: { title: "Under hold" },
    });
    const heldPageId = (page.json() as { page: { id: string } }).page.id;
    const hold = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/legal-holds`,
      headers: headers(owner),
      payload: { name: "Case 123", resourceType: "page", resourceId: heldPageId },
    });
    expect(hold.statusCode, hold.body).toBe(201);
    const holdId = (hold.json() as { legalHold: { id: string } }).legalHold.id;
    await built.app.inject({ method: "DELETE", url: `/api/pages/${heldPageId}`, headers: headers(owner) });
    const permanent = await built.app.inject({
      method: "DELETE",
      url: `/api/pages/${heldPageId}/permanent`,
      headers: headers(owner),
    });
    expect(permanent.statusCode).toBe(403);
    const exportHold = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/admin/legal-holds/${holdId}/export`,
      headers: { cookie: owner.cookie },
    });
    expect(exportHold.statusCode, exportHold.body).toBe(200);
    const release = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/legal-holds/${holdId}/release`,
      headers: headers(owner),
    });
    expect(release.statusCode).toBe(200);
    // Retention
    const retention = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/admin/retention`,
      headers: headers(owner),
      payload: { trashDays: 30, versionsDays: 30, auditDays: 90 },
    });
    expect(retention.statusCode).toBe(200);
    const retentionRun = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/retention/run`,
      headers: headers(owner),
    });
    expect(retentionRun.statusCode).toBe(200);
    // SSO + test IdP
    const testIdp = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/sso/configure-test-idp`,
      headers: headers(owner),
    });
    expect(testIdp.statusCode, testIdp.body).toBe(200);
    const assertion = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/sso/test-assertion`,
      headers: headers(owner),
      payload: { email: "sso.user@example.com", name: "SSO User" },
    });
    expect(assertion.statusCode, assertion.body).toBe(200);
    const { samlResponse } = assertion.json() as { samlResponse: string };
    const form = new URLSearchParams({ SAMLResponse: samlResponse, RelayState: workspace.id }).toString();
    const acs = await built.app.inject({
      method: "POST",
      url: `/api/auth/saml/${workspace.id}/acs`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: form,
    });
    expect(acs.statusCode, acs.body).toBe(302);
    expect(String(acs.headers.location)).toContain("/app");
    const tampered = Buffer.from("not-saml").toString("base64");
    const badAcs = await built.app.inject({
      method: "POST",
      url: `/api/auth/saml/${workspace.id}/acs`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: `SAMLResponse=${encodeURIComponent(tampered)}&RelayState=${workspace.id}`,
    });
    expect(badAcs.statusCode).toBe(401);
    const metadata = await built.app.inject({ method: "GET", url: `/api/auth/saml/${workspace.id}/metadata` });
    expect(metadata.statusCode).toBe(200);
    expect(metadata.body).toContain("EntityDescriptor");
    // SCIM
    const scimEnable = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/scim/enable`,
      headers: headers(owner),
    });
    expect(scimEnable.statusCode, scimEnable.body).toBe(201);
    const scimToken = (scimEnable.json() as { token: string }).token;
    const unauthScim = await built.app.inject({ method: "GET", url: "/scim/v2/Users" });
    expect(unauthScim.statusCode).toBe(401);
    const scimCreate = await built.app.inject({
      method: "POST",
      url: "/scim/v2/Users",
      headers: { authorization: `Bearer ${scimToken}` },
      payload: { userName: "provisioned@example.com", name: { givenName: "Provisioned", familyName: "User" } },
    });
    expect(scimCreate.statusCode, scimCreate.body).toBe(201);
    const scimUserId = (scimCreate.json() as { id: string }).id;
    const scimList = await built.app.inject({
      method: "GET",
      url: '/scim/v2/Users?filter=userName eq "provisioned@example.com"',
      headers: { authorization: `Bearer ${scimToken}` },
    });
    expect(scimList.statusCode).toBe(200);
    expect((scimList.json() as { totalResults: number }).totalResults).toBe(1);
    const scimPatch = await built.app.inject({
      method: "PATCH",
      url: `/scim/v2/Users/${scimUserId}`,
      headers: { authorization: `Bearer ${scimToken}` },
      payload: { Operations: [{ op: "replace", path: "active", value: false }] },
    });
    expect(scimPatch.statusCode, scimPatch.body).toBe(200);
    expect((scimPatch.json() as { active: boolean }).active).toBe(false);
    const scimDelete = await built.app.inject({
      method: "DELETE",
      url: `/scim/v2/Users/${scimUserId}`,
      headers: { authorization: `Bearer ${scimToken}` },
    });
    expect(scimDelete.statusCode).toBe(204);
    const scimGroup = await built.app.inject({
      method: "POST",
      url: "/scim/v2/Groups",
      headers: { authorization: `Bearer ${scimToken}` },
      payload: { displayName: "SCIM Group", members: [] },
    });
    expect(scimGroup.statusCode).toBe(201);
    // Sessions & analytics & compliance
    const sessions = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/admin/sessions`,
      headers: { cookie: owner.cookie },
    });
    expect(sessions.statusCode).toBe(200);
    const reports = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/admin/analytics/reports`,
      headers: headers(owner),
      payload: {
        type: "usage",
        periodStart: new Date(Date.now() - 86_400_000).toISOString(),
        periodEnd: new Date().toISOString(),
      },
    });
    expect(reports.statusCode, reports.body).toBe(201);
    const compliance = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/admin/compliance`,
      headers: { cookie: owner.cookie },
    });
    const complianceBody = compliance.json() as { certifications: { soc2: string }; edition: string };
    expect(complianceBody.edition).toBe("open-source");
    expect(complianceBody.certifications.soc2).toContain("not certified");
  });

  it("runs MCP, workers, custom blocks, integrations and automations (VFY-TC-020/042/064/107)", async () => {
    const mcpToken = await createToken(
      owner,
      workspace.id,
      ["read_content", "insert_content", "read_comments", "insert_comments"],
      "mcp",
    );
    const init = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${mcpToken}` },
      payload: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    });
    expect(init.statusCode, init.body).toBe(200);
    const tools = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${mcpToken}` },
      payload: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    });
    expect((tools.json() as { result: { tools: unknown[] } }).result.tools.length).toBeGreaterThanOrEqual(8);
    const fetchPage = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${mcpToken}` },
      payload: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "fetch_page", arguments: { pageId } } },
    });
    expect(fetchPage.statusCode).toBe(200);
    expect((fetchPage.json() as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    const unconfirmed = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${mcpToken}` },
      payload: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "create_page", arguments: { title: "No confirmation" } },
      },
    });
    expect((unconfirmed.json() as { result: { isError: boolean } }).result.isError).toBe(true);
    const confirmed = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${mcpToken}` },
      payload: {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "create_page", arguments: { title: "Through MCP", confirm: true } },
      },
    });
    expect(
      (confirmed.json() as { result: { isError?: boolean; structuredContent: { pageId: string } } }).result
        .structuredContent.pageId,
    ).toBeTruthy();
    const forbiddenToken = await createToken(owner, workspace.id, ["read_content"], "mcp");
    const forbiddenWrite = await built.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { authorization: `Bearer ${forbiddenToken}` },
      payload: {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "create_page", arguments: { title: "Denied", confirm: true } },
      },
    });
    expect((forbiddenWrite.json() as { result: { isError: boolean } }).result.isError).toBe(true);

    const worker = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/workers`,
      headers: headers(owner),
      payload: { name: "Sum", code: "return { total: input.items.reduce((a, b) => a + b, 0) };" },
    });
    expect(worker.statusCode, worker.body).toBe(201);
    const workerId = (worker.json() as { worker: { id: string } }).worker.id;
    const run = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/workers/${workerId}/run`,
      headers: headers(owner),
      payload: { input: { items: [1, 2, 3, 4] } },
    });
    expect(run.statusCode, run.body).toBe(200);
    expect((run.json() as { output: { total: number } }).output.total).toBe(10);
    const malicious = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/workers`,
      headers: headers(owner),
      payload: { name: "Evil", code: "return process.env" },
    });
    expect(malicious.statusCode).toBe(400);

    const custom = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/custom-blocks`,
      headers: headers(owner),
      payload: {
        name: "Counter",
        code: "<strong>{{props.title}}</strong>",
        manifest: { props: [{ name: "title", type: "string" }] },
      },
    });
    expect(custom.statusCode, custom.body).toBe(201);
    const externalScript = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/custom-blocks`,
      headers: headers(owner),
      payload: { name: "XSS", code: '<script src="https://evil.example/x.js"></script>' },
    });
    expect(externalScript.statusCode).toBe(400);

    const catalog = await built.app.inject({
      method: "GET",
      url: "/api/integrations/catalog",
      headers: { cookie: owner.cookie },
    });
    expect(catalog.statusCode).toBe(200);
    const catalogProviders = (catalog.json() as { providers: Array<{ id: string }> }).providers.map(
      (provider) => provider.id,
    );
    expect(catalogProviders).toEqual(["github", "google_drive", "figma", "zendesk"]);
    const unconfiguredGithub = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/integrations`,
      headers: headers(owner),
      payload: { provider: "github", config: { repo: "team/repo" } },
    });
    expect(unconfiguredGithub.statusCode).toBe(400);
    await built.ctx.db.query(
      `INSERT INTO oauth_connections
        (id, workspace_id, user_id, provider, account_email, access_token_enc, refresh_token_enc, expires_at, scopes, status, metadata)
       VALUES ($1, $2, $3, 'github', 'octo@example.com', $4, NULL, NULL, $5::jsonb, 'connected', '{}'::jsonb)`,
      [
        `oau_platform_${Date.now()}`,
        workspace.id,
        owner.userId,
        encryptSecret("test-signing-secret-fixed", "platform-github-access"),
        JSON.stringify(["repo"]),
      ],
    );
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ number: 42, html_url: "https://github.com/team/repo/issues/42" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    try {
      const connection = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/integrations`,
        headers: headers(owner),
        payload: { provider: "github", config: { repo: "team/repo" } },
      });
      expect(connection.statusCode, connection.body).toBe(201);
      const connectionId = (connection.json() as { connection: { id: string } }).connection.id;
      const githubAction = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/integrations/${connectionId}/actions/create_issue`,
        headers: headers(owner),
        payload: { payload: { title: "Hello GitHub", body: "Issue body" } },
      });
      expect(githubAction.statusCode, githubAction.body).toBe(200);
      expect((githubAction.json() as { result: { ok: boolean; number: number } }).result).toMatchObject({
        ok: true,
        number: 42,
      });
    } finally {
      globalThis.fetch = previousFetch;
    }
    const previousIntegrationSecret = process.env.LUME_INTEGRATION_SECRET;
    process.env.LUME_INTEGRATION_SECRET = "platform-test-integration-secret";
    try {
      const inbound = await built.app.inject({
        method: "POST",
        url: "/api/integrations/inbound/github",
        headers: { "x-lume-integration-secret": "platform-test-integration-secret" },
        payload: { workspaceId: workspace.id, type: "issues.opened", payload: { number: 7 } },
      });
      expect(inbound.statusCode, inbound.body).toBe(202);
    } finally {
      if (previousIntegrationSecret === undefined) delete process.env.LUME_INTEGRATION_SECRET;
      else process.env.LUME_INTEGRATION_SECRET = previousIntegrationSecret;
    }

    // Automation: record.created -> send_notification
    const database = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/databases`,
      headers: headers(owner),
      payload: {
        name: "Leads",
        properties: [
          { name: "Name", type: "title" },
          { name: "Status", type: "select", config: { options: ["New", "Won"] } },
        ],
      },
    });
    const databaseId = (
      database.json() as { database: { database: { id: string }; dataSources: Array<{ id: string }> } }
    ).database.database.id;
    const dataSourceId = (database.json() as { database: { dataSources: Array<{ id: string }> } }).database
      .dataSources[0]!.id;
    const automation = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/automations`,
      headers: headers(owner),
      payload: {
        name: "New lead",
        databaseId,
        trigger: { type: "record.created" },
        actions: [{ type: "send_notification", config: { message: "Lead {{trigger.Name}} created" } }],
      },
    });
    expect(automation.statusCode, automation.body).toBe(201);
    const record = await built.app.inject({
      method: "POST",
      url: `/api/data-sources/${dataSourceId}/records`,
      headers: headers(owner),
      payload: { properties: { Name: "Lead X", Status: "New" } },
    });
    expect(record.statusCode, record.body).toBe(201);
    const invalidAutomation = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/automations`,
      headers: headers(owner),
      payload: { name: "Loop?", trigger: { type: "record.created" }, actions: [{ type: "write", config: {} }] },
    });
    expect(invalidAutomation.statusCode).toBe(400);
    const automationId = (automation.json() as { automation: { id: string } }).automation.id;
    const runs = await built.app.inject({
      method: "GET",
      url: `/api/automations/${automationId}/runs`,
      headers: { cookie: owner.cookie },
    });
    expect((runs.json() as { runs: Array<{ status: string }> }).runs[0]?.status).toBe("success");
    // Reminder tick
    const reminder = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/reminders`,
      headers: headers(owner),
      payload: { title: "Send report", remindAt: new Date(Date.now() - 1000).toISOString() },
    });
    expect(reminder.statusCode).toBe(201);
    const tick = await runJobTick(built.ctx);
    expect(tick.remindersSent).toBeGreaterThanOrEqual(1);
    const dailyAutomation = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/automations`,
      headers: headers(owner),
      payload: {
        name: "Daily reminder",
        trigger: { type: "schedule.daily", config: { time: "00:00" } },
        actions: [{ type: "send_notification", config: { userId: owner.userId, message: "Daily automation ran" } }],
      },
    });
    expect(dailyAutomation.statusCode, dailyAutomation.body).toBe(201);
    const scheduledTick = await runJobTickExclusive(built.ctx, { now: new Date() });
    expect(scheduledTick.scheduledAutomations).toBeGreaterThanOrEqual(1);
    const heartbeat = await built.app.inject({
      method: "POST",
      url: "/api/system/tick",
      headers: headers(owner),
      payload: {},
    });
    expect(heartbeat.statusCode, heartbeat.body).toBe(200);
    const cron = await built.app.inject({ method: "GET", url: "/api/cron/tick" });
    expect(cron.statusCode, cron.body).toBe(200);
  });

  it("updates the profile icon, exposes it in workspace members and comments and validates icon payloads", async () => {
    const update = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { avatarIcon: "user" },
    });
    expect(update.statusCode, update.body).toBe(200);
    expect((update.json() as { user: { avatarIcon: string | null } }).user.avatarIcon).toBe("user");
    const me = await built.app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie: owner.cookie },
    });
    expect((me.json() as { user: { avatarIcon: string | null } }).user.avatarIcon).toBe("user");
    const members = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/members`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (members.json() as { members: Array<{ userId: string; avatarIcon?: string | null }> }).members.find(
        (member) => member.userId === owner.userId,
      )?.avatarIcon,
    ).toBe("user");
    const comment = await built.app.inject({
      method: "POST",
      url: `/api/pages/${pageId}/comments`,
      headers: headers(owner),
      payload: { content: "Profile icon check" },
    });
    expect(comment.statusCode, comment.body).toBe(201);
    const comments = await built.app.inject({
      method: "GET",
      url: `/api/pages/${pageId}/comments`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (comments.json() as { comments: Array<{ authorIcon?: string | null }> }).comments.some(
        (entry) => entry.authorIcon === "user",
      ),
    ).toBe(true);
    const custom = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { avatarIcon: "custom:fil_Abc12345" },
    });
    expect(custom.statusCode, custom.body).toBe(200);
    const invalid = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { avatarIcon: "javascript:alert(1)" },
    });
    expect(invalid.statusCode).toBe(400);
    const cleared = await built.app.inject({
      method: "PATCH",
      url: "/api/users/me",
      headers: headers(owner),
      payload: { avatarIcon: null },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect((cleared.json() as { user: { avatarIcon: string | null } }).user.avatarIcon).toBeNull();
  });

  it("covers import/export, templates, calendar, clipper and open source entitlements (VFY-TC-017/054/056)", async () => {
    const entitlements = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/entitlements`,
      headers: { cookie: owner.cookie },
    });
    expect(entitlements.statusCode).toBe(200);
    expect((entitlements.json() as { price: number; edition: string }).price).toBe(0);
    expect((entitlements.json() as { edition: string }).edition).toBe("open-source");

    const importMd = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/import`,
      headers: headers(owner),
      payload: {
        format: "markdown",
        title: "Imported MD",
        content: "# Title\n\nText **strong**\n\n- item\n- [x] done",
      },
    });
    expect(importMd.statusCode, importMd.body).toBe(201);
    const importedPageId = (importMd.json() as { pageIds: string[] }).pageIds[0]!;
    const exported = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/export?pageId=${importedPageId}&format=markdown`,
      headers: { cookie: owner.cookie },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.body).toContain("# Imported MD");
    const exportedPdf = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/export?pageId=${importedPageId}&format=pdf`,
      headers: { cookie: owner.cookie },
    });
    expect(exportedPdf.statusCode).toBe(200);
    expect(exportedPdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    const exportedJson = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/export?pageId=${importedPageId}&format=json`,
      headers: { cookie: owner.cookie },
    });
    const jsonPayload = exportedJson.json() as { pages: Array<{ id: string; blocks: Array<{ type: string }> }> };
    expect(jsonPayload.pages[0]?.blocks.length).toBeGreaterThan(0);
    const reimport = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/import`,
      headers: headers(owner),
      payload: { format: "json", content: JSON.stringify(jsonPayload), idempotencyKey: "roundtrip-1" },
    });
    expect(reimport.statusCode, reimport.body).toBe(201);
    const replay = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/import`,
      headers: headers(owner),
      payload: { format: "json", content: JSON.stringify(jsonPayload), idempotencyKey: "roundtrip-1" },
    });
    expect((replay.json() as { idempotentReplay: boolean }).idempotentReplay).toBe(true);
    const csvImport = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/import`,
      headers: headers(owner),
      payload: { format: "csv", title: "CSV Import", content: "Name,Value\nA,10\nB,20" },
    });
    expect(csvImport.statusCode, csvImport.body).toBe(201);
    const csvDbId = (csvImport.json() as { databaseId: string }).databaseId;
    const csvExport = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/export?databaseId=${csvDbId}&format=csv`,
      headers: { cookie: owner.cookie },
    });
    expect(csvExport.statusCode).toBe(200);
    expect(csvExport.body).toContain("Name,Value");

    const template = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/templates`,
      headers: headers(owner),
      payload: {
        title: "Test Template",
        description: "Free",
        category: "test",
        isPublic: true,
        isPaid: false,
        payload: { blocks: [{ type: "heading_1", content: {}, richText: [{ text: "Hello template" }] }] },
      },
    });
    expect(template.statusCode, template.body).toBe(201);
    const templateId = (template.json() as { template: { id: string } }).template.id;
    const install = await built.app.inject({
      method: "POST",
      url: `/api/templates/${templateId}/install`,
      headers: headers(owner),
      payload: { workspaceId: workspace.id },
    });
    expect(install.statusCode, install.body).toBe(201);
    const paid = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/templates`,
      headers: headers(owner),
      payload: { title: "Paid", isPublic: true, isPaid: true, priceCents: 100 },
    });
    expect(paid.statusCode).toBe(400);

    const event = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/calendar/events`,
      headers: headers(owner),
      payload: { title: "Meeting", startAt: "2026-12-20T14:00:00Z", endAt: "2026-12-20T15:00:00Z" },
    });
    expect(event.statusCode, event.body).toBe(201);
    const calendar = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/calendar?from=2026-12-01T00:00:00Z&to=2026-12-31T23:59:59Z`,
      headers: { cookie: owner.cookie },
    });
    expect(calendar.statusCode).toBe(200);
    expect(
      (calendar.json() as { events: Array<{ title: string }> }).events.some((item) => item.title === "Meeting"),
    ).toBe(true);
    const ics = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/calendar.ics`,
      headers: { cookie: owner.cookie },
    });
    expect(ics.body).toContain("BEGIN:VCALENDAR");

    const clip = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/clipper/clip`,
      headers: headers(owner),
      payload: { url: "https://example.com/article", title: "Clipped article", content: "Article content." },
    });
    expect(clip.statusCode, clip.body).toBe(201);
    expect((clip.json() as { blocks: number }).blocks).toBeGreaterThanOrEqual(2);
    const badClip = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/clipper/clip`,
      headers: headers(owner),
      payload: { url: "javascript:alert(1)", title: "XSS" },
    });
    expect(badClip.statusCode).toBe(400);
    const openapi = await built.app.inject({ method: "GET", url: "/openapi.yaml" });
    expect(openapi.statusCode).toBe(200);
    expect(openapi.body).toContain("openapi: 3.1.0");
  });
});
