import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  unauthorized: (message = "Authentication required") => new AppError(401, "unauthorized", message),
  forbidden: (message = "Access denied") => new AppError(403, "restricted_resource", message),
  notFound: (message = "Resource not found") => new AppError(404, "object_not_found", message),
  conflict: (message = "Data conflict") => new AppError(409, "conflict_error", message),
  validation: (message = "Invalid data", details?: unknown) => new AppError(400, "validation_error", message, details),
  rateLimited: (message = "Rate limit exceeded") => new AppError(429, "rate_limited", message),
  payloadTooLarge: (message = "Payload too large") => new AppError(413, "payload_too_large", message),
  preconditionFailed: (message = "Resource modified by another user") => new AppError(412, "conflict_error", message),
  preconditionRequired: () => new AppError(428, "validation_error", "If-Match header is required"),
};

export function problemBody(error: AppError, requestId: string): Record<string, unknown> {
  return {
    type: `https://lume.local/problems/${error.code}`,
    title: error.code,
    status: error.status,
    detail: error.message,
    code: error.code,
    request_id: requestId,
    ...(error.details !== undefined ? { errors: error.details } : {}),
  };
}

export function registerErrorHandlers(app: FastifyInstance, spaRoot: string | null = null): void {
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    if (
      spaRoot &&
      request.method === "GET" &&
      !request.url.startsWith("/api") &&
      !request.url.startsWith("/v1") &&
      !request.url.startsWith("/scim") &&
      !request.url.startsWith("/mcp") &&
      !request.url.startsWith("/openapi")
    ) {
      reply.header("cache-control", "no-cache");
      return reply.sendFile("index.html");
    }
    const error = new AppError(404, "object_not_found", `Route not found: ${request.method} ${request.url}`);
    reply.code(404).type("application/problem+json").send(problemBody(error, request.id));
  });
  app.setErrorHandler(
    (error: FastifyError | AppError | ZodError | Error, request: FastifyRequest, reply: FastifyReply) => {
      if (error instanceof AppError) {
        reply.code(error.status).type("application/problem+json").send(problemBody(error, request.id));
        return;
      }
      if (error instanceof ZodError) {
        const details = error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        }));
        const wrapped = errors.validation("Invalid input data", details);
        reply.code(400).type("application/problem+json").send(problemBody(wrapped, request.id));
        return;
      }
      const fastifyError = error as FastifyError;
      if (fastifyError.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE" || fastifyError.statusCode === 415) {
        const wrapped = new AppError(415, "invalid_content_type", "Unsupported Content-Type");
        reply.code(415).type("application/problem+json").send(problemBody(wrapped, request.id));
        return;
      }
      if (fastifyError.code === "FST_ERR_CTP_BODY_TOO_LARGE" || fastifyError.statusCode === 413) {
        reply.code(413).type("application/problem+json").send(problemBody(errors.payloadTooLarge(), request.id));
        return;
      }
      const databaseCode = (error as { code?: string }).code;
      if (databaseCode === "23505") {
        const conflict = errors.conflict("Duplicate record");
        reply.code(409).type("application/problem+json").send(problemBody(conflict, request.id));
        return;
      }
      if (databaseCode === "23503") {
        const invalid = errors.validation("Nonexistent reference");
        reply.code(400).type("application/problem+json").send(problemBody(invalid, request.id));
        return;
      }
      if (fastifyError.statusCode && fastifyError.statusCode < 500) {
        const wrapped = new AppError(fastifyError.statusCode, "invalid_request", fastifyError.message);
        reply.code(wrapped.status).type("application/problem+json").send(problemBody(wrapped, request.id));
        return;
      }
      request.log.error({ err: error, requestId: request.id }, "unhandled_error");
      const internal = new AppError(500, "internal_server_error", "Internal server error");
      reply.code(500).type("application/problem+json").send(problemBody(internal, request.id));
    },
  );
}
