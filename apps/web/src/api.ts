export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  formData?: FormData;
  binary?: Blob | ArrayBuffer;
  contentType?: string;
  skipCsrf?: boolean;
  signal?: AbortSignal;
}

async function parseError(response: Response): Promise<ApiError> {
  let code = "request_failed";
  let message = `HTTP error ${response.status}`;
  let details: unknown;
  try {
    const data = (await response.json()) as Record<string, unknown>;
    if (typeof data.code === "string") code = data.code;
    if (typeof data.detail === "string") message = data.detail;
    else if (typeof data.message === "string") message = data.message;
    details = data.errors;
  } catch {
    // Non-JSON error body.
  }
  return new ApiError(response.status, code, message, details);
}

export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (!["GET", "HEAD"].includes(method) && csrfToken && !options.skipCsrf) headers["x-csrf-token"] = csrfToken;
  let body: BodyInit | undefined;
  if (options.formData) body = options.formData;
  else if (options.binary) {
    body = options.binary;
    headers["content-type"] = options.contentType ?? "application/octet-stream";
  } else if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(path, { method, headers, body, credentials: "include", signal: options.signal });
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

/**
 * Retries transient network/server failures for idempotent reads (for example
 * `net::ERR_NETWORK_CHANGED` on mobile or unstable connections). Client errors
 * such as 400/403/404 are returned immediately.
 */
export async function retryRequest<T>(
  operation: () => Promise<T>,
  options: { attempts?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const attempts = options.attempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 250;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (caught) {
      lastError = caught;
      if (caught instanceof ApiError && caught.status >= 400 && caught.status < 500) throw caught;
      if (attempt < attempts - 1) {
        await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

export const api = {
  get: <T = unknown>(path: string) => apiRequest<T>(path),
  getWithRetry: <T = unknown>(path: string) => retryRequest(() => apiRequest<T>(path)),
  post: <T = unknown>(path: string, body?: unknown, headers?: Record<string, string>) =>
    apiRequest<T>(path, { method: "POST", body: body ?? {}, headers }),
  put: <T = unknown>(path: string, body?: unknown) => apiRequest<T>(path, { method: "PUT", body: body ?? {} }),
  patch: <T = unknown>(path: string, body?: unknown, headers?: Record<string, string>) =>
    apiRequest<T>(path, { method: "PATCH", body: body ?? {}, headers }),
  delete: <T = unknown>(path: string) => apiRequest<T>(path, { method: "DELETE" }),
  upload: <T = unknown>(path: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return apiRequest<T>(path, { method: "POST", formData: form });
  },
  tokenRequest: <T = unknown>(path: string, body: unknown) =>
    apiRequest<T>(path, { method: "POST", body, skipCsrf: true }),
};
