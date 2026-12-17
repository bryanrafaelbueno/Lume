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
    payload: { email, name: "Hardening", password: "SenhaForte123" },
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

describe("Plataforma — tokens PAT/internal/service/mcp e revogação (VFY-TC-040)", () => {
  it("cria os quatro tipos de token, autentica na API /v1 e invalida imediatamente após revogação", async () => {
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
    // Revogação é idempotente? segundo DELETE retorna 404 (token já revogado).
    const again = await built.app.inject({ method: "DELETE", url: `/api/tokens/${pat.id}`, headers: headers(owner) });
    expect(again.statusCode).toBe(404);
  });

  it("rotaciona segredo de webhook e invalida o segredo anterior (VFY-TC-037)", async () => {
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
      payload: { url: "https://example.com/hook", events: ["page.created"], description: "teste rotação" },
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
    // Listagem nunca expõe segredo em claro (apenas metadados).
    const list = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/webhooks`,
      headers: headers(owner),
    });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(newSecret);
    expect(list.body).not.toContain(body.secret);
  });
});
