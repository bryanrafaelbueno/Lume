import type { FastifyReply, FastifyRequest } from "fastify";
import type { DbClient } from "../db/client";
import { errors } from "./errors";

export interface IdempotentResult {
  statusCode: number;
  body: unknown;
  replayed: boolean;
}

/**
 * Executes a mutating handler at most once per (workspace, Idempotency-Key) pair.
 * Stored responses are replayed for 24 hours with an `Idempotent-Replayed: true` header.
 */
export async function runIdempotent(
  db: DbClient,
  request: FastifyRequest,
  reply: FastifyReply,
  workspaceId: string,
  work: () => Promise<{ statusCode?: number; body: unknown }>,
): Promise<unknown> {
  const header = request.headers["idempotency-key"];
  const key = Array.isArray(header) ? header[0] : header;
  if (!key) return finish(reply, await work());
  if (key.length < 8 || key.length > 200)
    throw errors.validation("Idempotency-Key must be between 8 and 200 characters");
  const path = request.url.split("?")[0]!;
  const existing = await db.query<{
    method: string;
    path: string;
    status_code: number;
    response_body: unknown;
  }>(
    "SELECT method, path, status_code, response_body FROM idempotency_keys WHERE workspace_id = $1 AND key = $2 AND expires_at > now()",
    [workspaceId, key],
  );
  if (existing.rows[0]) {
    const row = existing.rows[0];
    if (row.method !== request.method || row.path !== path) {
      throw errors.conflict("Idempotency-Key already used with a different method/route");
    }
    reply.header("idempotent-replayed", "true");
    reply.code(row.status_code);
    return row.response_body;
  }
  const result = await work();
  const statusCode = result.statusCode ?? 200;
  if (statusCode < 500) {
    await db.query(
      `INSERT INTO idempotency_keys (workspace_id, key, method, path, status_code, response_body, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, now() + interval '24 hours')
       ON CONFLICT (workspace_id, key) DO NOTHING`,
      [workspaceId, key, request.method, path, statusCode, JSON.stringify(result.body)],
    );
  }
  return finish(reply, { statusCode, body: result.body });
}

function finish(reply: FastifyReply, result: { statusCode?: number; body: unknown }): unknown {
  reply.code(result.statusCode ?? 200);
  return result.body;
}
