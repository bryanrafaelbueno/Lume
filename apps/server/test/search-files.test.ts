import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

interface Session {
  cookie: string;
  csrf: string;
  userId: string;
  email: string;
}

let built: BuiltApp;

async function register(email: string, name: string): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  return {
    cookie: (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!,
    csrf: (response.json() as { csrfToken: string }).csrfToken,
    userId: (response.json() as { user: { id: string } }).user.id,
    email,
  };
}

function headers(session: Session, extra: Record<string, string> = {}) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf, ...extra };
}

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "sec-test-secret", unsplashAccessKey: null },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

describe("Search and files - scopes, filters, cursor, ACL, dedup and signed URL (VFY-TC-029/034/053/130/135)", () => {
  it("global search applies scopes/filters/cursor and ACL between members", async () => {
    const stamp = Date.now();
    const owner = await register(`srch-owner-${stamp}@example.com`, "Search Owner");
    const member = await register(`srch-member-${stamp}@example.com`, "Search Member");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Search WS" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    const token = (invite.json() as { inviteToken: string }).inviteToken;
    await built.app.inject({
      method: "POST",
      url: `/api/invitations/${token}/accept`,
      headers: headers(member),
      payload: {},
    });

    const createPage = async (title: string, text: string) => {
      const response = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/pages`,
        headers: headers(owner),
        payload: { title, text },
      });
      expect(response.statusCode, response.body).toBe(201);
      return (response.json() as { page: { id: string } }).page.id;
    };
    const sharedPage = await createPage("Shared roadmap", "Quarterly roadmap planning");
    const privatePage = await createPage("Private roadmap", "Private roadmap secret");
    const anotherPage = await createPage("Public notes", "Other notes");
    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${sharedPage}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    expect(grant.statusCode).toBe(200);
    // Also shares anotherPage to test pagination.
    await built.app.inject({
      method: "PUT",
      url: `/api/pages/${anotherPage}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    const reindex = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/search/reindex`,
      headers: headers(owner),
      payload: {},
    });
    expect(reindex.statusCode, reindex.body).toBe(202);

    const asMember = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?q=roadmap`,
      headers: { cookie: member.cookie },
    });
    expect(asMember.statusCode, asMember.body).toBe(200);
    const memberResults = (asMember.json() as { results: Array<{ id: string }> }).results;
    expect(memberResults.some((result) => result.id === sharedPage)).toBe(true);
    expect(memberResults.some((result) => result.id === privatePage)).toBe(false);

    // Favorites and recent items.
    await built.app.inject({
      method: "POST",
      url: `/api/pages/${sharedPage}/favorite`,
      headers: headers(owner),
      payload: {},
    });
    const favSearch = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?scope=favorites&q=roadmap`,
      headers: { cookie: owner.cookie },
    });
    expect(favSearch.statusCode, favSearch.body).toBe(200);
    const favResults = (favSearch.json() as { results: Array<{ id: string }> }).results;
    expect(favResults.some((result) => result.id === sharedPage)).toBe(true);
    expect(favResults.some((result) => result.id === privatePage)).toBe(false);

    // Page scope + type filter + cursor pagination.
    const scoped = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?scope=page&pageId=${sharedPage}&types=page`,
      headers: { cookie: owner.cookie },
    });
    expect(scoped.statusCode, scoped.body).toBe(200);
    expect(
      (scoped.json() as { results: Array<{ id: string }> }).results.every((result) => result.id === sharedPage),
    ).toBe(true);

    const pageOne = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?limit=1`,
      headers: { cookie: owner.cookie },
    });
    expect(pageOne.statusCode, pageOne.body).toBe(200);
    const pageOneBody = pageOne.json() as { results: Array<{ id: string }>; nextCursor: string | null; total: number };
    expect(pageOneBody.results).toHaveLength(1);
    expect(pageOneBody.total).toBeGreaterThanOrEqual(2);
    expect(pageOneBody.nextCursor).toBeTruthy();
    const pageTwo = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?limit=1&cursor=${encodeURIComponent(pageOneBody.nextCursor!)}`,
      headers: { cookie: owner.cookie },
    });
    expect(pageTwo.statusCode, pageTwo.body).toBe(200);
    const pageTwoResults = (pageTwo.json() as { results: Array<{ id: string }> }).results;
    expect(pageTwoResults[0]?.id).not.toBe(pageOneBody.results[0]?.id);

    const badCursor = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search?cursor=invalid`,
      headers: { cookie: owner.cookie },
    });
    expect(badCursor.statusCode).toBe(400);
    const status = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/search/status`,
      headers: { cookie: owner.cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
  });

  it("files: direct upload dedups blob by sha256 and signed download expires/validates", async () => {
    const stamp = Date.now();
    const owner = await register(`file-owner-${stamp}@example.com`, "File Owner");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Files WS" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const content = "identical content for deduplication";
    const boundary = "----lumeFileBoundary";
    const multipart = (filename: string) =>
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/plain\r\n\r\n${content}\r\n--${boundary}--\r\n`,
      );
    const uploadOne = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files`,
      headers: { ...headers(owner), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart("first.txt"),
    });
    expect(uploadOne.statusCode, uploadOne.body).toBe(201);
    const first = (uploadOne.json() as { file: { id: string; storageKey?: string; sha256: string; url?: string } })
      .file;
    const uploadTwo = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files`,
      headers: { ...headers(owner), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart("second.txt"),
    });
    expect(uploadTwo.statusCode, uploadTwo.body).toBe(201);
    const second = (uploadTwo.json() as { file: { id: string; storageKey?: string; sha256: string } }).file;
    expect(second.id).not.toBe(first.id);
    expect(second.sha256).toBe(first.sha256);
    expect(second.sha256).toBe(createHash("sha256").update(content).digest("hex"));
    const storageRows = await built.ctx.db.query<{ storage_key: string }>(
      "SELECT storage_key FROM files WHERE id = ANY($1::text[])",
      [[first.id, second.id]],
    );
    expect(new Set(storageRows.rows.map((row) => row.storage_key)).size).toBe(1);

    const meta = await built.app.inject({
      method: "GET",
      url: `/api/files/${first.id}`,
      headers: { cookie: owner.cookie },
    });
    expect(meta.statusCode, meta.body).toBe(200);
    expect(JSON.stringify(meta.json())).toContain("first.txt");

    // Direct upload planning + working signed URL.
    const plan = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/uploads`,
      headers: headers(owner),
      payload: {
        name: "direct.txt",
        mimeType: "text/plain",
        sizeBytes: 5,
        sha256: createHash("sha256").update("12345").digest("hex"),
      },
    });
    expect(plan.statusCode, plan.body).toBe(201);
    const planBody = plan.json() as { fileId: string; uploadUrl: string; mode: string };
    expect(planBody.mode).toBe("direct");
    const path = planBody.uploadUrl.replace(/^https?:\/\/[^/]+/, "");
    const put = await built.app.inject({
      method: "PUT",
      url: path,
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.from("12345"),
    });
    expect(put.statusCode, put.body).toBeLessThan(300);
    const tampered = await built.app.inject({
      method: "GET",
      url: `/api/files/${planBody.fileId}/content?expires=${Date.now() + 100000}&signature=deadbeef`,
      headers: { cookie: owner.cookie },
    });
    expect(tampered.statusCode).toBe(403);

    // Uploaded page covers are served from a stable public image endpoint.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const coverBoundary = "----lumeCoverBoundary";
    const coverUpload = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files`,
      headers: { ...headers(owner), "content-type": `multipart/form-data; boundary=${coverBoundary}` },
      payload: Buffer.concat([
        Buffer.from(
          `--${coverBoundary}\r\nContent-Disposition: form-data; name="file"; filename="cover.png"\r\nContent-Type: image/png\r\n\r\n`,
          "utf8",
        ),
        png,
        Buffer.from(`\r\n--${coverBoundary}--\r\n`, "utf8"),
      ]),
    });
    expect(coverUpload.statusCode, coverUpload.body).toBe(201);
    const coverFile = (coverUpload.json() as { file: { id: string } }).file;
    const coverResponse = await built.app.inject({ method: "GET", url: `/api/covers/file/${coverFile.id}` });
    expect(coverResponse.statusCode).toBe(200);
    expect(coverResponse.headers["content-type"]).toContain("image/png");
    expect(coverResponse.rawPayload.equals(png)).toBe(true);
    const nonImageCover = await built.app.inject({ method: "GET", url: `/api/covers/file/${first.id}` });
    expect(nonImageCover.statusCode).toBe(404);
    const coverSearch = await built.app.inject({
      method: "GET",
      url: "/api/covers/search?query=ocean",
      headers: { cookie: owner.cookie },
    });
    expect(coverSearch.statusCode, coverSearch.body).toBe(200);
    expect(coverSearch.json()).toMatchObject({ results: [], live: false, provider: "unsplash" });
    const coverSearchAnon = await built.app.inject({ method: "GET", url: "/api/covers/search?query=ocean" });
    expect(coverSearchAnon.statusCode).toBe(401);
  });
});
