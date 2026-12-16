import fs from "node:fs";
import path from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { loadConfig, type AppConfig } from "./config";
import type { AppContext } from "./context";
import { createDbClient, type DbClient } from "./db/client";
import { runMigrations } from "./db/migrator";
import { assertCsrf, resolveAuth } from "./lib/auth";
import { AppError, errors, registerErrorHandlers } from "./lib/errors";
import { MetricsRegistry } from "./lib/metrics";
import { RealtimeHub } from "./lib/realtime";
import { registerAuthRoutes } from "./modules/auth";
import { registerWorkspaceRoutes } from "./modules/workspaces";
import { registerPageRoutes } from "./modules/pages";
import { registerDatabaseRoutes } from "./modules/databases";
import { registerDeveloperRoutes } from "./modules/developer";
import { registerCollabRoutes } from "./modules/collab";
import { registerFileRoutes } from "./modules/files";
import { registerSearchRoutes } from "./modules/search";
import { registerAutomationRoutes } from "./modules/automations";
import { registerProductivityRoutes } from "./modules/productivity";
import { registerAdminRoutes } from "./modules/admin";
import { registerAiRoutes } from "./modules/ai";
import { registerPublicApiRoutes } from "./modules/publicApi";
import { registerIntegrationRoutes } from "./modules/integrations";

export interface BuildAppOptions {
  config?: Partial<AppConfig>;
  db?: DbClient;
  memoryDb?: boolean;
  runMigrationsOnStart?: boolean;
}

export interface BuiltApp {
  app: FastifyInstance;
  ctx: AppContext;
  metrics: MetricsRegistry;
  close: () => Promise<void>;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<BuiltApp> {
  const config = loadConfig(options.config);
  const db = options.db ?? (await createDbClient({ databaseUrl: config.databaseUrl, dataDir: config.dataDir, memory: options.memoryDb ?? config.nodeEnv === "test" }));
  if (options.runMigrationsOnStart !== false) {
    await runMigrations(db, config.migrationsDir);
  }
  const realtime = new RealtimeHub();
  const ctx: AppContext = { db, config, realtime };
  const metrics = new MetricsRegistry();
  const app = Fastify({
    logger: config.nodeEnv === "test" ? false : { level: config.logLevel, redact: ["req.headers.authorization", "req.headers.cookie", "req.headers['x-csrf-token']"] },
    bodyLimit: 2 * 1024 * 1024,
    genReqId: () => `req_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: config.nodeEnv === "production" ? [config.webOrigin] : true,
    credentials: true,
    allowedHeaders: ["content-type", "authorization", "x-csrf-token", "x-request-id", "idempotency-key", "if-match", "if-none-match", "notion-version", "x-lume-signature", "x-lume-delivery"],
    exposedHeaders: ["x-request-id", "etag", "retry-after"],
  });
  await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
  await app.register(websocket);
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => {
    done(null, body);
  });

  // Security headers + request correlation + metrics.
  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-request-id", request.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "strict-origin-when-cross-origin");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (config.nodeEnv === "production") {
      reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
      reply.header("content-security-policy", "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'");
    }
    const started = process.hrtime.bigint();
    reply.raw.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
      metrics.observe("http_request_duration_ms", durationMs, { method: request.method });
      metrics.increment("http_requests_total", { method: request.method, status: String(reply.statusCode) });
      if (reply.statusCode >= 500) metrics.increment("http_server_errors_total", { method: request.method });
    });
  });

  // Note: public webhook/OAuth endpoints still go through resolveAuth (no auth required).
  app.addHook("preHandler", async (request) => {
    if (request.method === "OPTIONS") return;
    if (
      request.url.startsWith("/api/public/") ||
      request.url.startsWith("/api/auth/sso/") ||
      request.url.startsWith("/api/auth/saml/") ||
      request.url.startsWith("/scim/v2/") ||
      request.url.startsWith("/healthz") ||
      request.url.startsWith("/readyz") ||
      request.url.startsWith("/metrics") ||
      request.url.startsWith("/openapi")
    ) return;
    request.auth = await resolveAuth(db, request);
    if (!request.url.startsWith("/api/auth/login") && !request.url.startsWith("/api/auth/register") && !request.url.startsWith("/api/auth/password/")) {
      assertCsrf(request);
    }
  });

  registerErrorHandlers(app);

  app.get("/healthz", async () => ({ status: "ok", service: "lume-api", timestamp: new Date().toISOString() }));
  app.get("/readyz", async () => {
    await db.query("SELECT 1");
    return { status: "ready", database: db.kind };
  });
  app.get("/metrics", async (_request, reply) => {
    reply.type("text/plain; version=0.0.4");
    reply.send(metrics.render());
  });

  registerAuthRoutes(app, ctx);
  registerWorkspaceRoutes(app, ctx);
  registerPageRoutes(app, ctx);
  registerDatabaseRoutes(app, ctx);
  registerDeveloperRoutes(app, ctx);
  registerCollabRoutes(app, ctx);
  registerFileRoutes(app, ctx);
  registerSearchRoutes(app, ctx);
  registerAutomationRoutes(app, ctx);
  registerProductivityRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
  registerAiRoutes(app, ctx);
  registerPublicApiRoutes(app, ctx);
  registerIntegrationRoutes(app, ctx);

  // Static web app (production build) when present.
  const webDist = process.env.LUME_WEB_DIST ?? path.resolve(process.cwd(), "../web/dist");
  if (fs.existsSync(webDist) && fs.existsSync(path.join(webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/" });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api") && !request.url.startsWith("/v1") && !request.url.startsWith("/openapi")) {
        reply.sendFile("index.html");
        return;
      }
      const error = errors.notFound(`Rota não encontrada: ${request.method} ${request.url}`);
      reply.code(404).type("application/problem+json").send({ type: "https://lume.local/problems/object_not_found", title: error.code, status: 404, detail: error.message, code: error.code, request_id: request.id });
    });
  }

  app.setValidatorCompiler(() => (data) => ({ value: data }));
  // Keep ZodError handling reachable for modules that validate manually.
  app.decorate("zodErrorType", ZodError);

  return {
    app,
    ctx,
    metrics,
    close: async () => {
      await app.close();
      if (!options.db) await db.close();
    },
  };
}
