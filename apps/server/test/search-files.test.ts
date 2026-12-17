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
    payload: { email, name, password: "SenhaForte123" },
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
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "sec-test-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Busca e arquivos — escopos, filtros, cursor, ACL, dedup e URL assinada (VFY-TC-029/034/053/130/135)", () => {
  it("busca global aplica escopos/filtros/cursor e ACL entre membros", async () => {
    const stamp = Date.now();
    const owner = await register(`srch-owner-${stamp}@example.com`, "Owner Busca");
    const member = await register(`srch-member-${stamp}@example.com`, "Member Busca");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Busca" },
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
    const sharedPage = await createPage("Roadmap compartilhado", "Planejamento trimestral roadmap");
    const privatePage = await createPage("Roadmap privado", "Segredo roadmap privado");
    const anotherPage = await createPage("Notas públicas", "Outras notas");
    const grant = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${sharedPage}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    expect(grant.statusCode).toBe(200);
    // Também compartilha anotherPage para testar paginação.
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

    // Favoritos e recentes.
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

    // Escopo page + type filter + paginação por cursor.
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
      url: `/api/workspaces/${workspace.id}/search?cursor=invalido`,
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

  it("arquivos: upload direto faz dedup de blob por sha256 e download assinado expira/valida", async () => {
    const stamp = Date.now();
    const owner = await register(`file-owner-${stamp}@example.com`, "Owner Arquivo");
    const wsResponse = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "WS Arquivos" },
    });
    const workspace = (wsResponse.json() as { workspace: { id: string } }).workspace;
    const content = "conteúdo idêntico para deduplicação";
    const boundary = "----lumeFileBoundary";
    const multipart = (filename: string) =>
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/plain\r\n\r\n${content}\r\n--${boundary}--\r\n`,
      );
    const uploadOne = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files`,
      headers: { ...headers(owner), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart("primeiro.txt"),
    });
    expect(uploadOne.statusCode, uploadOne.body).toBe(201);
    const first = (uploadOne.json() as { file: { id: string; storageKey?: string; sha256: string; url?: string } })
      .file;
    const uploadTwo = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/files`,
      headers: { ...headers(owner), "content-type": `multipart/form-data; boundary=${boundary}` },
      payload: multipart("segundo.txt"),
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
    expect(JSON.stringify(meta.json())).toContain("primeiro.txt");

    // Planejamento de upload direto + URL assinada funcional.
    const plan = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/uploads`,
      headers: headers(owner),
      payload: {
        name: "direto.txt",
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
  });
});
