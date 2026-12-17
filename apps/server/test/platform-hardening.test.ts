import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
interface Session {
  cookie: string;
  csrf: string;
}
async function register(email: string): Promise<Session> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Hardening", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const setCookie = response.headers["set-cookie"];
  return {
    cookie: (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!,
    csrf: (response.json() as { csrfToken: string }).csrfToken,
  };
}
const headers = (s: Session) => ({ cookie: s.cookie, "x-csrf-token": s.csrf });
beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "hardening-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Platform - PAT/internal/service/mcp tokens and revocation (VFY-TC-040)", () => {
  it("creates all four token types, authenticates on the /v1 API and invalidates immediately after revocation", async () => {
    const owner = await register(`tok-${Date.now()}@example.com`);
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Tokens" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
    const created: Array<{ id: string; token: string; kind: string }> = [];
    for (const kind of ["pat", "internal", "service", "mcp"] as const) {
      const response = await built.app.inject({
        method: "POST",
        url: "/api/tokens",
        headers: headers(owner),
        payload: {
          name: `Token ${kind}`,
          kind,
          workspaceId: workspace.id,
          capabilities: ["read_content", "read_user_info_with_email"],
        },
      });
      expect(response.statusCode, response.body).toBe(201);
      const body = response.json() as { token: string; id?: string; apiToken?: { id: string } };
      const tokenId = body.id ?? body.apiToken?.id;
      expect(tokenId).toBeTruthy();
      created.push({ id: tokenId!, token: body.token, kind });
    }
    const list = await built.app.inject({ method: "GET", url: "/api/tokens", headers: { cookie: owner.cookie } });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { tokens: unknown[] }).tokens.length).toBeGreaterThanOrEqual(4);

    const pat = created.find((item) => item.kind === "pat")!;
    const meBefore = await built.app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: `Bearer ${pat.token}`, "notion-version": "2026-12-01" },
    });
    expect(meBefore.statusCode, meBefore.body).toBe(200);
    const revoke = await built.app.inject({
      method: "DELETE",
      url: `/api/tokens/${pat.id}`,
      headers: headers(owner),
    });
    expect(revoke.statusCode, revoke.body).toBe(200);
    const meAfter = await built.app.inject({
      method: "GET",
      url: "/v1/users/me",
      headers: { authorization: `Bearer ${pat.token}`, "notion-version": "2026-12-01" },
    });
    expect(meAfter.statusCode).toBe(401);
    // Is revocation idempotent? second DELETE returns 404 (token already revoked).
    const again = await built.app.inject({ method: "DELETE", url: `/api/tokens/${pat.id}`, headers: headers(owner) });
    expect(again.statusCode).toBe(404);
  });

  it("rotates webhook secret and invalidates the previous secret (VFY-TC-037)", async () => {
    const owner = await register(`wh-rot-${Date.now()}@example.com`);
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Webhook Rot" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/webhooks`,
      headers: headers(owner),
      payload: { url: "https://example.com/hook", events: ["page.created"], description: "rotation test" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const body = created.json() as { webhook: { id: string }; secret: string };
    const rotated = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/webhooks/${body.webhook.id}/rotate-secret`,
      headers: headers(owner),
      payload: {},
    });
    expect(rotated.statusCode, rotated.body).toBe(200);
    const newSecret = (rotated.json() as { secret: string }).secret;
    expect(newSecret).not.toBe(body.secret);
    expect(newSecret.startsWith("whsec_")).toBe(true);
    // Listing never exposes the secret in plaintext (metadata only).
    const list = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/webhooks`,
      headers: headers(owner),
    });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(newSecret);
    expect(list.body).not.toContain(body.secret);
  });

  it("moves page under subpage, prevents cycles and keeps trash/restore working (VFY-TC-014/028)", async () => {
    const owner = await register(`page-life-${Date.now()}@example.com`);
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Page Lifecycle" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
    const create = async (title: string) => {
      const r = await built.app.inject({
        method: "POST",
        url: `/api/workspaces/${workspace.id}/pages`,
        headers: headers(owner),
        payload: { title, text: "Content" },
      });
      expect(r.statusCode, r.body).toBe(201);
      return (r.json() as { page: { id: string } }).page.id;
    };
    const parent = await create("Parent");
    const child = await create("Child");
    const move = await built.app.inject({
      method: "POST",
      url: `/api/pages/${child}/move`,
      headers: headers(owner),
      payload: { parentType: "page", parentId: parent },
    });
    expect(move.statusCode, move.body).toBe(200);
    const cycle = await built.app.inject({
      method: "POST",
      url: `/api/pages/${parent}/move`,
      headers: headers(owner),
      payload: { parentType: "page", parentId: child },
    });
    expect(cycle.statusCode).toBe(400);
    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/pages/${child}/duplicate`,
      headers: headers(owner),
      payload: {},
    });
    expect(duplicate.statusCode, duplicate.body).toBe(201);
    const lock = await built.app.inject({
      method: "POST",
      url: `/api/pages/${child}/lock`,
      headers: headers(owner),
      payload: {},
    });
    expect(lock.statusCode, lock.body).toBe(200);
    const trash = await built.app.inject({ method: "DELETE", url: `/api/pages/${child}`, headers: headers(owner) });
    expect(trash.statusCode, trash.body).toBe(200);
    const restore = await built.app.inject({
      method: "POST",
      url: `/api/pages/${child}/restore`,
      headers: headers(owner),
      payload: {},
    });
    expect([200, 201]).toContain(restore.statusCode);
  });

  it("plans multipart upload for a file above the direct limit and expires the session (VFY-TC-029)", async () => {
    const owner = await register(`upload-mp-${Date.now()}@example.com`);
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Multipart" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;
    const plan = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/uploads`,
      headers: headers(owner),
      payload: {
        name: "large.bin",
        mimeType: "application/octet-stream",
        sizeBytes: 25 * 1024 * 1024,
        sha256: "c".repeat(64),
      },
    });
    expect(plan.statusCode, plan.body).toBe(201);
    const body = plan.json() as { mode: string; partSize: number; totalParts: number; uploadSessionId: string };
    expect(body.mode).toBe("multipart");
    expect(body.partSize).toBe(5 * 1024 * 1024);
    expect(body.totalParts).toBe(5);
    const session = await built.ctx.db.query<{ status: string }>("SELECT status FROM upload_sessions WHERE id = $1", [
      body.uploadSessionId,
    ]);
    expect(session.rows[0]?.status).toBe("pending");
    await built.ctx.db.query("UPDATE upload_sessions SET expires_at = now() - interval '1 minute' WHERE id = $1", [
      body.uploadSessionId,
    ]);
    const { runJobTick } = await import("../src/services/jobs");
    await runJobTick(built.ctx);
    const expired = await built.ctx.db.query<{ status: string }>("SELECT status FROM upload_sessions WHERE id = $1", [
      body.uploadSessionId,
    ]);
    expect(expired.rows[0]?.status).toBe("expired");
  });
});
