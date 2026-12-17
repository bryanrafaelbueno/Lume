import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { runJobTickExclusive, runJobTickThrottled } from "../services/jobs";

export function registerSystemRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Serverless heartbeat: authenticated clients trigger due reminders, webhooks, jobs and automations.
  app.post("/api/system/tick", async (request) => {
    const auth = requireAuth(request);
    if (!auth.userId) throw errors.unauthorized();
    return runJobTickThrottled(ctx);
  });

  // Vercel Cron / external scheduler endpoint. Accepts Vercel's cron header or CRON_SECRET bearer token.
  app.get("/api/cron/tick", async (request) => {
    const secret = ctx.config.cronSecret;
    const authorization = request.headers.authorization;
    const vercelCron = request.headers["x-vercel-cron"];
    const authorized =
      Boolean(vercelCron) || (secret ? authorization === `Bearer ${secret}` : ctx.config.nodeEnv !== "production");
    if (!authorized) throw errors.unauthorized("Invalid cron credentials");
    return runJobTickExclusive(ctx);
  });
}
