import fs from "node:fs";
import path from "node:path";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { type AppConfig, loadConfig } from "./config";
import type { AppContext } from "./context";
import { createDbClient, type DbClient } from "./db/client";
import { runMigrations } from "./db/migrator";
import { assertCsrf, resolveAuth } from "./lib/auth";
import { errors, registerErrorHandlers } from "./lib/errors";
import { MetricsRegistry } from "./lib/metrics";
import { RealtimeHub } from "./lib/realtime";
import { registerAccessRequestRoutes } from "./modules/accessRequests";
import { registerAdminRoutes } from "./modules/admin";
import { registerAiRoutes } from "./modules/ai";
import { registerAuthRoutes } from "./modules/auth";
import { registerAutomationRoutes } from "./modules/automations";
import { registerCollabRoutes } from "./modules/collab";
import { registerContactRoutes } from "./modules/contacts";
import { registerCoverRoutes } from "./modules/covers";
import { registerDatabaseRoutes } from "./modules/databases";
import { registerDeveloperRoutes } from "./modules/developer";
import { registerEmojiRoutes } from "./modules/emojis";
import { registerFileRoutes } from "./modules/files";
import { registerFormRoutes } from "./modules/forms";
import { registerIconRoutes } from "./modules/icons";
import { registerIntegrationRoutes } from "./modules/integrations";
import { registerMailRoutes } from "./modules/mail";
import { registerMcpConnectionRoutes } from "./modules/mcpConnections";
import { registerNotificationChannelRoutes } from "./modules/notificationChannels";
import { registerOAuthRoutes } from "./modules/oauth";
import { registerPageRoutes } from "./modules/pages";
import { registerPageVerificationRoutes } from "./modules/pageVerification";
import { registerPeopleRoutes } from "./modules/people";
import { registerProductivityRoutes } from "./modules/productivity";
import { registerProductUpdateRoutes } from "./modules/productUpdates";
import { registerPublicApiRoutes } from "./modules/publicApi";
import { registerRoutineRoutes } from "./modules/routines";
import { registerSearchRoutes } from "./modules/search";
import { registerSiteRoutes } from "./modules/sites";
import { registerSprintRoutes } from "./modules/sprints";
import { registerSystemRoutes } from "./modules/system";
import { registerTaskRoutes } from "./modules/tasks";
import { registerWikiRoutes } from "./modules/wiki";
import { registerWorkspaceRoutes } from "./modules/workspaces";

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
  const db =
    options.db ??
    (await createDbClient({
      databaseUrl: config.databaseUrl,
      dataDir: config.dataDir,
      memory: options.memoryDb ?? config.nodeEnv === "test",
    }));
  if (options.runMigrationsOnStart !== false) {
    await runMigrations(db, config.migrationsDir);
  }
  const realtime = new RealtimeHub();
  const ctx: AppContext = { db, config, realtime };
  const metrics = new MetricsRegistry();
  const app = Fastify({
    logger:
      config.nodeEnv === "test"
        ? false
        : {
            level: config.logLevel,
            redact: ["req.headers.authorization", "req.headers.cookie", "req.headers['x-csrf-token']"],
          },
    bodyLimit: 2 * 1024 * 1024,
    genReqId: () => `req_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`,
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: config.nodeEnv === "production" ? [config.webOrigin] : true,
    credentials: true,
    allowedHeaders: [
      "content-type",
      "authorization",
      "x-csrf-token",
      "x-request-id",
      "idempotency-key",
      "if-match",
      "if-none-match",
      "lume-version",
      "x-lume-version",
      "x-lume-signature",
      "x-lume-delivery",
    ],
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
    reply.header(
      "content-security-policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; connect-src 'self' ws: wss: https:; font-src 'self' data:; frame-src 'self' blob: https:; base-uri 'self'; form-action 'self'",
    );
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (config.nodeEnv === "production") {
      reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
      reply.header(
        "content-security-policy",
        "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss: https:; font-src 'self' data:; frame-src 'self' blob: https:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
    const started = process.hrtime.bigint();
    reply.raw.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
      metrics.observe("http_request_duration_ms", durationMs, { method: request.method });
      metrics.increment("http_requests_total", {
        method: request.method,
        status: String(reply.statusCode),
      });
      if (reply.statusCode >= 500) metrics.increment("http_server_errors_total", { method: request.method });
    });
  });

  // Note: public webhook/OAuth endpoints still go through resolveAuth (no auth required).
  app.addHook("preHandler", async (request) => {
    if (request.method === "OPTIONS") return;
    if (
      request.url.startsWith("/api/public/") ||
      request.url.startsWith("/api/icons/") ||
      request.url.startsWith("/api/covers/file/") ||
      request.url.startsWith("/api/auth/sso/") ||
      request.url.startsWith("/api/auth/saml/") ||
      request.url.startsWith("/scim/v2/") ||
      request.url.startsWith("/healthz") ||
      request.url.startsWith("/readyz") ||
      request.url.startsWith("/metrics") ||
      request.url.startsWith("/openapi.yaml")
    )
      return;
    request.auth = await resolveAuth(db, request);
    // Workspace-pinned tokens can only act inside their workspace.
    if (request.auth?.kind === "token" && request.auth.workspaceId) {
      const pathMatch = /^\/api\/workspaces\/([^/]+)/.exec(request.url);
      const params = request.params as Record<string, string> | undefined;
      const requestedWorkspace = pathMatch?.[1] ?? params?.wid ?? params?.workspaceId;
      if (requestedWorkspace && requestedWorkspace !== request.auth.workspaceId) {
        const error = errors.notFound("Workspace not found");
        throw error;
      }
    }
    if (
      !request.url.startsWith("/api/auth/login") &&
      !request.url.startsWith("/api/auth/register") &&
      !request.url.startsWith("/api/auth/password/") &&
      !request.url.startsWith("/v1/oauth/") &&
      !request.url.startsWith("/.well-known/")
    ) {
      assertCsrf(request);
    }
  });

  const webDist = process.env.LUME_WEB_DIST ?? path.resolve(process.cwd(), "../web/dist");
  const hasWebDist = fs.existsSync(webDist) && fs.existsSync(path.join(webDist, "index.html"));
  registerErrorHandlers(app, hasWebDist && fs.existsSync(webDist) ? webDist : null);

  app.get("/healthz", async () => ({
    status: "ok",
    service: "lume-api",
    timestamp: new Date().toISOString(),
  }));
  app.get("/readyz", async () => {
    await db.query("SELECT 1");
    return { status: "ready", database: db.kind };
  });
  app.get("/openapi.yaml", async (_request, reply) => {
    const candidates = [
      process.env.LUME_OPENAPI_PATH,
      path.resolve(process.cwd(), "api/openapi.yaml"),
      path.resolve(process.cwd(), "../../api/openapi.yaml"),
      path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../api/openapi.yaml"),
    ].filter((item): item is string => Boolean(item));
    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (!found) throw errors.notFound("OpenAPI not found");
    reply.header("content-type", "application/yaml; charset=utf-8");
    return reply.send(fs.readFileSync(found, "utf8"));
  });
  app.get("/metrics", async (_request, reply) => {
    reply.type("text/plain; version=0.0.4");
    reply.send(metrics.render());
  });

  registerIconRoutes(app);
  registerAuthRoutes(app, ctx);
  registerWorkspaceRoutes(app, ctx);
  registerContactRoutes(app, ctx);
  registerPageRoutes(app, ctx);
  registerPageVerificationRoutes(app, ctx);
  registerDatabaseRoutes(app, ctx);
  registerWikiRoutes(app, ctx);
  registerDeveloperRoutes(app, ctx);
  registerCollabRoutes(app, ctx);
  registerFileRoutes(app, ctx);
  registerCoverRoutes(app, ctx);
  registerSearchRoutes(app, ctx);
  registerAutomationRoutes(app, ctx);
  registerProductivityRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
  registerAiRoutes(app, ctx);
  registerRoutineRoutes(app, ctx);
  registerTaskRoutes(app, ctx);
  registerSprintRoutes(app, ctx);
  registerAccessRequestRoutes(app, ctx);
  registerSiteRoutes(app, ctx);
  registerPeopleRoutes(app, ctx);
  registerFormRoutes(app, ctx);
  registerEmojiRoutes(app, ctx);
  registerProductUpdateRoutes(app, ctx);
  registerPublicApiRoutes(app, ctx);
  registerIntegrationRoutes(app, ctx);
  registerMailRoutes(app, ctx);
  registerMcpConnectionRoutes(app, ctx);
  registerNotificationChannelRoutes(app, ctx);
  registerOAuthRoutes(app, ctx);
  registerSystemRoutes(app, ctx);

  // Static web app (production build) when present.
  if (hasWebDist) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/" });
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
