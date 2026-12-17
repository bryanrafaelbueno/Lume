/**
 * Vercel Function: executa a API Fastify (mesmas rotas /api, /v1, /mcp, /scim)
 * usando PostgreSQL persistente do Neon (DATABASE_URL) e as variáveis de ambiente do projeto.
 * O vercel.json reescreve /api/*, /v1/*, /mcp e /scim/* para /api/proxy?path=...
 * WebSocket persistente (Yjs/realtime) requer host de processo persistente; HTTP API é completa aqui.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildApp } from "../apps/server/src/app";

let appPromise: Promise<Awaited<ReturnType<typeof buildApp>>["app"]> | null = null;

async function getApp() {
  if (!appPromise) {
    appPromise = buildApp({
      config: {
        nodeEnv: "production",
        databaseUrl: process.env.DATABASE_URL ?? null,
        dataDir: process.env.LUME_DATA_DIR ?? "/tmp/lume",
        uploadsDir: process.env.LUME_UPLOADS_DIR ?? "/tmp/lume/uploads",
        signingSecret: process.env.LUME_SIGNING_SECRET ?? "missing-signing-secret-configure-env",
        publicUrl: process.env.LUME_PUBLIC_URL ?? "https://lume-workspace.vercel.app",
        webOrigin: process.env.LUME_WEB_ORIGIN ?? "https://lume-workspace.vercel.app",
        aiProvider: (process.env.LUME_AI_PROVIDER as "none" | "stub" | "openai" | "anthropic" | "ollama") ?? "none",
        aiApiKey: process.env.LUME_AI_API_KEY ?? null,
        aiBaseUrl: process.env.LUME_AI_BASE_URL ?? null,
        aiModel: process.env.LUME_AI_MODEL ?? "",
        storageDriver: (process.env.LUME_STORAGE_DRIVER as "local" | "s3") ?? "local",
        allowPrivateWebhooks: process.env.LUME_ALLOW_PRIVATE_WEBHOOKS === "1",
      },
      runMigrationsOnStart: false,
    }).then((built) => built.app);
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const incoming = new URL(req.url ?? "/", "http://localhost");
  const rewrittenPath = incoming.searchParams.get("path");
  if (rewrittenPath !== null) {
    incoming.searchParams.delete("path");
    const cleanPath = rewrittenPath.startsWith("/") ? rewrittenPath : `/${rewrittenPath}`;
    const qs = incoming.searchParams.toString();
    req.url = `${cleanPath}${qs ? `?${qs}` : ""}`;
  }
  const app = await getApp();
  await app.ready();
  app.routing(req, res);
}
