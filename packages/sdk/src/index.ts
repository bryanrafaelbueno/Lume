export interface LumeClientOptions {
  token: string;
  baseUrl?: string;
  version?: "2025-09-03" | "2026-03-11" | "2026-12-01";
  fetchImpl?: typeof fetch;
}

export class LumeApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, requestId?: string, details?: unknown) {
    super(message);
    this.name = "LumeApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export interface SdkRequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
}

/** SDK TypeScript do Lume Workspace (FUN-124). */
export class LumeClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly version: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: LumeClientOptions) {
    this.token = options.token;
    this.baseUrl = (options.baseUrl ?? "http://localhost:8787").replace(/\/$/, "");
    this.version = options.version ?? "2026-12-01";
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async request<T = unknown>(path: string, options: SdkRequestOptions = {}): Promise<T> {
    const url = new URL(`${this.baseUrl}${path.startsWith("/") ? path : `/${path}`}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      "notion-version": this.version,
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(options.headers ?? {}),
    };
    const response = await this.fetchImpl(url, {
      method: options.method ?? "GET",
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    if (!response.ok) {
      let code = "request_failed";
      let detail = `HTTP ${response.status}`;
      let requestId: string | undefined;
      let details: unknown;
      try {
        const problem = (await response.json()) as Record<string, unknown>;
        if (typeof problem.code === "string") code = problem.code;
        if (typeof problem.detail === "string") detail = problem.detail;
        if (typeof problem.request_id === "string") requestId = problem.request_id;
        details = problem.errors;
      } catch {
        // corpo não-JSON
      }
      throw new LumeApiError(response.status, code, detail, requestId, details);
    }
    if (response.status === 204) return undefined as T;
    const contentType = response.headers.get("content-type") ?? "";
    return (contentType.includes("application/json") ? await response.json() : await response.text()) as T;
  }

  readonly users = {
    me: <T = Record<string, unknown>>() => this.request<T>("/v1/users/me"),
    list: <T = Record<string, unknown>>(query?: { page_size?: number; start_cursor?: string }) =>
      this.request<T>("/v1/users", { query }),
  };

  readonly search = {
    query: <T = Record<string, unknown>>(input: {
      query: string;
      filter?: { property: "object"; value: "page" | "database" };
      page_size?: number;
      start_cursor?: string;
    }) => this.request<T>("/v1/search", { method: "POST", body: input }),
  };

  readonly pages = {
    create: <T = Record<string, unknown>>(input: Record<string, unknown>, idempotencyKey?: string) =>
      this.request<T>("/v1/pages", {
        method: "POST",
        body: input,
        headers: idempotencyKey ? { "idempotency-key": idempotencyKey } : {},
      }),
    retrieve: <T = Record<string, unknown>>(pageId: string) =>
      this.request<T>(`/v1/pages/${encodeURIComponent(pageId)}`),
    update: <T = Record<string, unknown>>(pageId: string, input: Record<string, unknown>, etag: string) =>
      this.request<T>(`/v1/pages/${encodeURIComponent(pageId)}`, {
        method: "PATCH",
        body: input,
        headers: { "if-match": etag },
      }),
    trash: <T = Record<string, unknown>>(pageId: string) =>
      this.request<T>(`/v1/pages/${encodeURIComponent(pageId)}`, { method: "DELETE" }),
    retrieveMarkdown: <T = Record<string, unknown>>(pageId: string) =>
      this.request<T>(`/v1/pages/${encodeURIComponent(pageId)}/markdown`),
    updateMarkdown: <T = Record<string, unknown>>(
      pageId: string,
      markdown: string,
      type: "replace_content" | "insert_content" | "update_content" = "replace_content",
    ) =>
      this.request<T>(`/v1/pages/${encodeURIComponent(pageId)}/markdown`, {
        method: "PATCH",
        body: { markdown, type },
      }),
  };

  readonly blocks = {
    retrieve: <T = Record<string, unknown>>(blockId: string) =>
      this.request<T>(`/v1/blocks/${encodeURIComponent(blockId)}`),
    children: <T = Record<string, unknown>>(blockId: string, query?: { page_size?: number; start_cursor?: string }) =>
      this.request<T>(`/v1/blocks/${encodeURIComponent(blockId)}/children`, { query }),
    update: <T = Record<string, unknown>>(blockId: string, input: Record<string, unknown>, etag: string) =>
      this.request<T>(`/v1/blocks/${encodeURIComponent(blockId)}`, {
        method: "PATCH",
        body: input,
        headers: { "if-match": etag },
      }),
    delete: <T = Record<string, unknown>>(blockId: string) =>
      this.request<T>(`/v1/blocks/${encodeURIComponent(blockId)}`, { method: "DELETE" }),
    appendChildren: <T = Record<string, unknown>>(blockId: string, children: unknown[]) =>
      this.request<T>(`/v1/blocks/${encodeURIComponent(blockId)}/children`, {
        method: "PATCH",
        body: { children },
      }),
  };

  readonly databases = {
    create: <T = Record<string, unknown>>(input: Record<string, unknown>) =>
      this.request<T>("/v1/databases", { method: "POST", body: input }),
    retrieve: <T = Record<string, unknown>>(databaseId: string) =>
      this.request<T>(`/v1/databases/${encodeURIComponent(databaseId)}`),
    update: <T = Record<string, unknown>>(databaseId: string, input: Record<string, unknown>) =>
      this.request<T>(`/v1/databases/${encodeURIComponent(databaseId)}`, { method: "PATCH", body: input }),
  };

  readonly dataSources = {
    create: <T = Record<string, unknown>>(input: Record<string, unknown>) =>
      this.request<T>("/v1/data_sources", { method: "POST", body: input }),
    retrieve: <T = Record<string, unknown>>(dataSourceId: string) =>
      this.request<T>(`/v1/data_sources/${encodeURIComponent(dataSourceId)}`),
    update: <T = Record<string, unknown>>(dataSourceId: string, input: Record<string, unknown>) =>
      this.request<T>(`/v1/data_sources/${encodeURIComponent(dataSourceId)}`, { method: "PATCH", body: input }),
    query: <T = Record<string, unknown>>(dataSourceId: string, input: Record<string, unknown> = {}) =>
      this.request<T>(`/v1/data_sources/${encodeURIComponent(dataSourceId)}/query`, { method: "POST", body: input }),
  };

  readonly views = {
    create: <T = Record<string, unknown>>(input: Record<string, unknown>) =>
      this.request<T>("/v1/views", { method: "POST", body: input }),
    retrieve: <T = Record<string, unknown>>(viewId: string) =>
      this.request<T>(`/v1/views/${encodeURIComponent(viewId)}`),
    update: <T = Record<string, unknown>>(viewId: string, input: Record<string, unknown>) =>
      this.request<T>(`/v1/views/${encodeURIComponent(viewId)}`, { method: "PATCH", body: input }),
    query: <T = Record<string, unknown>>(viewId: string, input: Record<string, unknown> = {}) =>
      this.request<T>(`/v1/views/${encodeURIComponent(viewId)}/query`, { method: "POST", body: input }),
  };

  readonly comments = {
    list: <T = Record<string, unknown>>(query: {
      page_id?: string;
      block_id?: string;
      page_size?: number;
      start_cursor?: string;
    }) => this.request<T>("/v1/comments", { query }),
    create: <T = Record<string, unknown>>(input: Record<string, unknown>) =>
      this.request<T>("/v1/comments", { method: "POST", body: input }),
  };

  readonly files = {
    createUpload: <T = Record<string, unknown>>(input: {
      filename: string;
      content_type?: string;
      size_bytes?: number;
      sha256?: string;
    }) => this.request<T>("/v1/files", { method: "POST", body: input }),
    retrieve: <T = Record<string, unknown>>(fileId: string) =>
      this.request<T>(`/v1/files/${encodeURIComponent(fileId)}`),
    uploadBytes: async (
      uploadUrl: string,
      data: Uint8Array,
      contentType = "application/octet-stream",
    ): Promise<void> => {
      const response = await this.fetchImpl(uploadUrl, {
        method: "PUT",
        headers: { "content-type": contentType },
        body: new Uint8Array(data),
      });
      if (!response.ok)
        throw new LumeApiError(response.status, "upload_failed", `Falha no upload HTTP ${response.status}`);
    },
  };
}

export default LumeClient;
