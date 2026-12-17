import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;
let fakeProvider: http.Server;
let fakeBaseUrl = "";
const received: Array<{ auth?: string; body: string }> = [];

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "ai-config-test-secret" },
    memoryDb: true,
  });
  fakeProvider = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push({ auth: req.headers.authorization, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ choices: [{ message: { content: "Resposta do provedor configurado pelo usuário." } }] }),
      );
    });
  });
  await new Promise<void>((resolve) => fakeProvider.listen(0, "127.0.0.1", () => resolve()));
  const address = fakeProvider.address();
  if (!address || typeof address === "string") throw new Error("sem porta");
  fakeBaseUrl = `http://127.0.0.1:${address.port}/v1`;
});
afterAll(async () => {
  await built.close();
  await new Promise<void>((resolve) => fakeProvider.close(() => resolve()));
});

describe("IA opcional configurável pelo usuário — sem API configurada retorna 503 (VFY-TC-059/099/109)", () => {
  it("funciona sem IA por padrão, exige provedor configurado e usa a API informada pelo workspace", async () => {
    const stamp = Date.now();
    const reg = await built.app.inject({
      method: "POST",
      url: "/api/auth/register",
      payload: { email: `ai-config-${stamp}@example.com`, name: "Owner IA", password: "SenhaForte123" },
    });
    expect(reg.statusCode, reg.body).toBe(201);
    const setCookie = reg.headers["set-cookie"];
    const cookie = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(";")[0]!;
    const csrf = (reg.json() as { csrfToken: string }).csrfToken;
    const headers = { cookie, "x-csrf-token": csrf };
    const wsRes = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers,
      payload: { name: "WS IA" },
    });
    const workspace = (wsRes.json() as { workspace: { id: string } }).workspace;

    // Sem configuração a plataforma funciona, mas IA responde 503 ai_not_configured.
    const initialConfig = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers: { cookie },
    });
    expect(initialConfig.statusCode, initialConfig.body).toBe(200);
    expect((initialConfig.json() as { config: { configured: boolean; provider: string } }).config).toMatchObject({
      configured: false,
      provider: "none",
    });
    const unconfigured = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Texto simples" },
    });
    expect(unconfigured.statusCode, unconfigured.body).toBe(503);
    expect((unconfigured.json() as { code: string }).code).toBe("ai_not_configured");

    // Validação de configuração: openai exige chave.
    const invalid = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: { provider: "openai" },
    });
    expect(invalid.statusCode).toBe(400);

    const saved = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: {
        provider: "openai",
        apiKey: "sk-test-user-key",
        baseUrl: fakeBaseUrl,
        model: "gpt-test",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const savedConfig = (saved.json() as { config: Record<string, unknown> }).config;
    expect(savedConfig).toMatchObject({ provider: "openai", configured: true, hasApiKey: true, model: "gpt-test" });
    expect(JSON.stringify(savedConfig)).not.toContain("sk-test-user-key");

    const status = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspace.id}/ai/status`,
      headers: { cookie },
    });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json() as { configured: boolean; liveProviderConfigured: boolean; source: string }).toMatchObject({
      configured: true,
      liveProviderConfigured: true,
      source: "workspace",
    });

    const write = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Contato: pessoa@example.com" },
    });
    expect(write.statusCode, write.body).toBe(200);
    const writeBody = write.json() as { text: string; provider: string; model: string };
    expect(writeBody.text).toBe("Resposta do provedor configurado pelo usuário.");
    expect(writeBody.provider).toBe("openai");
    expect(writeBody.model).toBe("gpt-test");
    expect(received.at(-1)?.auth).toBe("Bearer sk-test-user-key");
    // PII foi redigida antes de sair para o provedor externo.
    expect(received.at(-1)?.body).not.toContain("pessoa@example.com");

    // Desativar volta ao estado opcional (IA desligada).
    const cleared = await built.app.inject({
      method: "PUT",
      url: `/api/workspaces/${workspace.id}/ai/config`,
      headers,
      payload: { provider: "none" },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    const afterClear = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace.id}/ai/write`,
      headers,
      payload: { action: "improve", text: "Outro texto" },
    });
    expect(afterClear.statusCode).toBe(503);
  });
});
