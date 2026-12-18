/**
 * Vercel Function: runs the Fastify API (same /api, /v1, /mcp, /scim routes)
 * using the persistent Neon PostgreSQL database (DATABASE_URL) and the project environment variables.
 * vercel.json rewrites /api/*, /v1/*, /mcp and /scim/* to /api/proxy?path=...
 * Persistent WebSocket (Yjs/realtime) requires a long-running process host; the HTTP API is complete here.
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
        aiProvider:
          process.env.LUME_AI_PROVIDER === "openai" ||
          process.env.LUME_AI_PROVIDER === "anthropic" ||
          process.env.LUME_AI_PROVIDER === "ollama"
            ? process.env.LUME_AI_PROVIDER
            : "none",
        aiApiKey: process.env.LUME_AI_API_KEY ?? null,
        aiBaseUrl: process.env.LUME_AI_BASE_URL ?? null,
        aiModel: process.env.LUME_AI_MODEL ?? "",
        transcriptionProvider: process.env.LUME_TRANSCRIPTION_PROVIDER === "openai" ? "openai" : "none",
        transcriptionApiKey: process.env.LUME_TRANSCRIPTION_API_KEY ?? null,
        transcriptionBaseUrl: process.env.LUME_TRANSCRIPTION_BASE_URL ?? null,
        transcriptionModel: process.env.LUME_TRANSCRIPTION_MODEL ?? "whisper-1",
        storageDriver: (process.env.LUME_STORAGE_DRIVER as "local" | "s3" | "db") ?? "db",
        cronSecret: process.env.CRON_SECRET ?? process.env.LUME_CRON_SECRET ?? null,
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
