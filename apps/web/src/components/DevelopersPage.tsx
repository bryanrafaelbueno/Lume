import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { copyTextToClipboard } from "./clipboard";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, errorMessage, Modal, Spinner, useConfirm, useToast } from "./ui";

const TABS = [
  ["tokens", "Tokens & API", "key"],
  ["mcp", "MCP server", "plug"],
  ["webhooks", "Webhooks", "zap"],
  ["oauth", "OAuth 2.1", "shield"],
  ["workers", "Workers", "code"],
  ["custom", "Custom Blocks", "puzzle"],
  ["jobs", "Jobs", "refresh"],
  ["docs", "OpenAPI · SDK · CLI · MCP", "file-text"],
] as const;
const CAPS = [
  "read_content",
  "insert_content",
  "update_content",
  "read_comments",
  "insert_comments",
  "read_user_info_with_email",
  "read_user_info_without_email",
  "view_agents",
  "edit_agents",
];

export function DevelopersPage(props: { workspaceId: string }) {
  const [tab, setTabState] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return TABS.some(([id]) => id === requested) ? (requested as string) : "tokens";
  });
  function setTab(next: string) {
    setTabState(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Developer platform</h1>
          <p className="page-subtitle">
            REST API /v1, OAuth 2.1 + PKCE, signed webhooks, Workers, Custom Blocks, MCP and tools.
          </p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {TABS.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`tab${tab === id ? " active" : ""}`}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} size={14} /> {label}
          </button>
        ))}
      </div>
      {tab === "tokens" ? <TokensTab workspaceId={props.workspaceId} /> : null}
      {tab === "mcp" ? <McpServerTab workspaceId={props.workspaceId} /> : null}
      {tab === "webhooks" ? <WebhooksTab workspaceId={props.workspaceId} /> : null}
      {tab === "oauth" ? <OAuthTab /> : null}
      {tab === "workers" ? <WorkersTab workspaceId={props.workspaceId} /> : null}
      {tab === "custom" ? <CustomBlocksTab workspaceId={props.workspaceId} /> : null}
      {tab === "jobs" ? <JobsTab workspaceId={props.workspaceId} /> : null}
      {tab === "docs" ? <DocsTab /> : null}
    </div>
  );
}

function TokensTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [tokens, setTokens] = useState<
    Array<{
      id: string;
      name: string;
      kind: string;
      workspaceId: string | null;
      prefix: string;
      capabilities: string[];
      createdAt: string;
      lastUsedAt: string | null;
      revokedAt: string | null;
    }>
  >([]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("pat");
  const [capabilities, setCapabilities] = useState<string[]>(["read_content", "insert_content", "update_content"]);
  const [created, setCreated] = useState<string | null>(null);
  const load = useCallback(async () => {
    setTokens((await api.get<{ tokens: typeof tokens }>("/api/tokens")).tokens);
  }, []);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New API token</h2>
        <div className="row" style={{ marginBottom: 8 }}>
          <input
            className="input"
            style={{ maxWidth: 240 }}
            placeholder="Token name"
            aria-label="Token name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <div style={{ width: 260 }}>
            <SelectMenu
              value={kind}
              ariaLabel="Token type"
              options={[
                { value: "pat", label: "PAT (acts as the user)", icon: "shield" },
                { value: "internal", label: "Internal connection (per-connection ACL)", icon: "link" },
                { value: "service", label: "Service token", icon: "shield" },
                { value: "mcp", label: "MCP", icon: "plug" },
              ]}
              onChange={setKind}
            />
          </div>
        </div>
        <div className="row" style={{ marginBottom: 8 }}>
          {CAPS.map((cap) => (
            <label key={cap} className="checkbox-row">
              <input
                type="checkbox"
                checked={capabilities.includes(cap)}
                onChange={(event) =>
                  setCapabilities((current) =>
                    event.target.checked ? [...current, cap] : current.filter((item) => item !== cap),
                  )
                }
              />{" "}
              {cap}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim() || capabilities.length === 0}
          onClick={async () => {
            try {
              const result = await api.post<{ token: string }>("/api/tokens", {
                name,
                kind,
                workspaceId: props.workspaceId,
                capabilities,
              });
              setCreated(result.token);
              setName("");
              await load();
              notify("Token created; copy it now.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Create token
        </button>
        {created ? (
          <div className="banner" style={{ marginTop: 10 }}>
            Token (shown only once): <code className="code-block">{created}</code>
          </div>
        ) : null}
        <p className="small" style={{ marginTop: 8 }}>
          Example:{" "}
          <code>
            curl -H "Authorization: Bearer YOUR_TOKEN" -H "Lume-Version: 2026-12-01" {window.location.origin}
            /v1/users/me
          </code>
        </p>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>My tokens</h2>
        {tokens.length === 0 ? (
          <p className="small">No tokens.</p>
        ) : (
          tokens.map((token) => (
            <div key={token.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{token.name}</strong> <span className="badge badge-muted">{token.kind}</span>{" "}
                <span className="small">{token.prefix}…</span>
                <div className="small">
                  {token.capabilities.join(", ")} · created {formatDate(token.createdAt)}
                  {token.lastUsedAt ? ` · used ${formatDate(token.lastUsedAt)}` : ""}
                  {token.revokedAt ? " · revoked" : ""}
                </div>
              </div>
              {!token.revokedAt ? (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    await api.delete(`/api/tokens/${token.id}`);
                    await load();
                  }}
                >
                  Revoke
                </button>
              ) : null}
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function WebhooksTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [hooks, setHooks] = useState<
    Array<{
      id: string;
      url: string;
      events: string[];
      description: string;
      active: boolean;
      createdAt: string;
      lastTriggeredAt: string | null;
    }>
  >([]);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<
    Record<
      string,
      Array<{
        id: string;
        eventType: string;
        status: string;
        attempts: number;
        lastStatusCode: number | null;
        lastError: string | null;
        createdAt: string;
      }>
    >
  >({});
  const load = useCallback(async () => {
    const [hooksResult, eventsResult] = await Promise.all([
      api.get<{ webhooks: typeof hooks }>(`/api/workspaces/${props.workspaceId}/webhooks`),
      api.get<{ events: string[] }>(`/api/workspaces/${props.workspaceId}/webhooks/events`),
    ]);
    setHooks(hooksResult.webhooks);
    setCatalog(eventsResult.events);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  async function loadDeliveries(id: string) {
    try {
      const result = await api.get<{ deliveries: (typeof deliveries)[string] }>(
        `/api/workspaces/${props.workspaceId}/webhooks/${id}/deliveries`,
      );
      setDeliveries({ ...deliveries, [id]: result.deliveries });
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New webhook</h2>
        <div className="field">
          <label className="label" htmlFor="wh-url">
            Destination URL (https)
          </label>
          <input
            id="wh-url"
            className="input"
            placeholder="https://hooks.example.com/lume"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="wh-desc">
            Description
          </label>
          <input
            id="wh-desc"
            className="input"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
        <div className="field">
          <span className="label">Events (none selected = all)</span>
          <div
            className="row"
            style={{
              maxHeight: 160,
              overflowY: "auto",
              border: "1px solid var(--color-border-subtle)",
              borderRadius: 8,
              padding: 8,
            }}
          >
            {catalog.map((event) => (
              <label key={event} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={events.includes(event)}
                  onChange={(changeEvent) =>
                    setEvents((current) =>
                      changeEvent.target.checked ? [...current, event] : current.filter((item) => item !== event),
                    )
                  }
                />{" "}
                {event}
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!url.trim()}
          onClick={async () => {
            try {
              const result = await api.post<{ webhook: { id: string }; secret: string }>(
                `/api/workspaces/${props.workspaceId}/webhooks`,
                { url, events, description },
              );
              setSecret(result.secret);
              setUrl("");
              setEvents([]);
              setDescription("");
              await load();
              notify("Webhook created; save the secret.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Create webhook
        </button>
        {secret ? (
          <div className="banner" style={{ marginTop: 10 }}>
            Secret (shown once): <code>{secret}</code>
          </div>
        ) : null}
        <p className="small" style={{ marginTop: 8 }}>
          Signature: <code>x-lume-signature: sha256=hex(HMAC_SHA256(secret, "&lt;timestamp&gt;.&lt;rawBody&gt;"))</code>
          , timestamp in <code>x-lume-timestamp</code>. Retries with exponential backoff and DLQ after 8 attempts.
        </p>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Configured webhooks</h2>
        {hooks.length === 0 ? (
          <EmptyState title="No webhooks" />
        ) : (
          hooks.map((hook) => (
            <div key={hook.id} className="panel" style={{ marginBottom: 8 }}>
              <div className="row-between">
                <div>
                  <strong>{hook.url}</strong>
                  <div className="small">
                    {hook.description || "No description"} ·{" "}
                    {hook.events.length ? hook.events.join(", ") : "all events"} ·{" "}
                    <span className={`badge ${hook.active ? "badge-success" : "badge-muted"}`}>
                      {hook.active ? "active" : "inactive"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="row" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={async () => {
                    try {
                      await api.post(`/api/workspaces/${props.workspaceId}/webhooks/${hook.id}/test`, {});
                      notify("Test delivery queued.");
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Send test
                </button>
                <button type="button" className="btn btn-sm" onClick={() => void loadDeliveries(hook.id)}>
                  Deliveries
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      const result = await api.post<{ secret: string }>(
                        `/api/workspaces/${props.workspaceId}/webhooks/${hook.id}/rotate-secret`,
                        {},
                      );
                      setSecret(result.secret);
                      notify("Secret rotated.");
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Rotate secret
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    await api.patch(`/api/workspaces/${props.workspaceId}/webhooks/${hook.id}`, {
                      active: !hook.active,
                    });
                    await load();
                  }}
                >
                  {hook.active ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: "Delete webhook",
                        message: "Delete this webhook?",
                        confirmLabel: "Delete",
                        danger: true,
                      }))
                    )
                      return;
                    await api.delete(`/api/workspaces/${props.workspaceId}/webhooks/${hook.id}`);
                    await load();
                  }}
                >
                  Delete
                </button>
              </div>
              {(deliveries[hook.id] ?? []).length > 0 ? (
                <div style={{ marginTop: 8 }}>
                  {deliveries[hook.id]!.map((delivery) => (
                    <div key={delivery.id} className="small">
                      {formatDate(delivery.createdAt)} · {delivery.eventType} ·{" "}
                      <span
                        className={`badge ${delivery.status === "delivered" ? "badge-success" : delivery.status === "dlq" ? "badge-danger" : "badge-warning"}`}
                      >
                        {delivery.status}
                      </span>{" "}
                      attempts {delivery.attempts} · HTTP {delivery.lastStatusCode ?? "-"} {delivery.lastError ?? ""}{" "}
                      {delivery.status !== "delivered" ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={async () => {
                            await api.post(
                              `/api/workspaces/${props.workspaceId}/webhooks/deliveries/${delivery.id}/replay`,
                              {},
                            );
                            await loadDeliveries(hook.id);
                          }}
                        >
                          Replay
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function OAuthTab() {
  const { notify } = useToast();
  const [clients, setClients] = useState<
    Array<{
      id: string;
      name: string;
      clientId: string;
      redirectUris: string[];
      scopes: string[];
      revokedAt: string | null;
    }>
  >([]);
  const [name, setName] = useState("");
  const [redirectUris, setRedirectUris] = useState("");
  const [scopes, setScopes] = useState<string[]>(["read_content"]);
  const [created, setCreated] = useState<{ clientId: string; clientSecret: string } | null>(null);
  const load = useCallback(async () => {
    setClients((await api.get<{ clients: typeof clients }>("/api/oauth/clients")).clients);
  }, []);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  const authorizeExample = created
    ? `${window.location.origin}/v1/oauth/authorize?client_id=${created.clientId}&redirect_uri=${encodeURIComponent(redirectUris.split(/[\s,]+/)[0] ?? "https://example.com/callback")}&response_type=code&code_challenge=CHALLENGE_S256&code_challenge_method=S256&scope=${encodeURIComponent(scopes.join(" "))}&workspace_id=${window.localStorage.getItem("lume_workspace_id") ?? ""}`
    : "";
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New OAuth 2.1 client (PKCE required)</h2>
        <div className="field">
          <label className="label" htmlFor="oa-name">
            Name
          </label>
          <input id="oa-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="oa-redirect">
            Redirect URIs (one per line)
          </label>
          <textarea
            id="oa-redirect"
            className="textarea"
            value={redirectUris}
            onChange={(event) => setRedirectUris(event.target.value)}
            placeholder="https://app.example.com/callback"
          />
        </div>
        <div className="field">
          <span className="label">Scopes</span>
          <div className="row">
            {CAPS.slice(0, 5).map((cap) => (
              <label key={cap} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={scopes.includes(cap)}
                  onChange={(event) =>
                    setScopes((current) =>
                      event.target.checked ? [...current, cap] : current.filter((item) => item !== cap),
                    )
                  }
                />{" "}
                {cap}
              </label>
            ))}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim() || !redirectUris.trim() || scopes.length === 0}
          onClick={async () => {
            try {
              const result = await api.post<{ client: { clientId: string; clientSecret: string } }>(
                "/api/oauth/clients",
                { name, redirectUris: redirectUris.split(/[\s,]+/).filter(Boolean), scopes },
              );
              setCreated(result.client);
              setName("");
              setRedirectUris("");
              await load();
              notify("OAuth client created.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Create client
        </button>
        {created ? (
          <div className="banner" style={{ marginTop: 10 }}>
            client_id: <code>{created.clientId}</code>
            <br />
            client_secret (once): <code>{created.clientSecret}</code>
            <br />
            <span className="small">Authorize: {authorizeExample}</span>
          </div>
        ) : null}
        <p className="small" style={{ marginTop: 8 }}>
          Endpoints: <code>/v1/oauth/authorize</code>, <code>/v1/oauth/token</code> (authorization_code + PKCE S256 and
          refresh_token), <code>/v1/oauth/introspect</code>, <code>/v1/oauth/revoke</code>.
        </p>
      </section>
      <section className="card">
        {clients.length === 0 ? (
          <EmptyState title="No OAuth clients" />
        ) : (
          clients.map((client) => (
            <div key={client.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{client.name}</strong>
                <div className="small">
                  client_id: <code>{client.clientId}</code> · redirects: {client.redirectUris.join(", ")} · scopes:{" "}
                  {client.scopes.join(", ")}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={Boolean(client.revokedAt)}
                onClick={async () => {
                  await api.delete(`/api/oauth/clients/${client.id}`);
                  await load();
                }}
              >
                Revoke
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function WorkersTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [workers, setWorkers] = useState<
    Array<{ id: string; name: string; code: string; triggers: string[]; enabled: boolean }>
  >([]);
  const [name, setName] = useState("");
  const [code, setCode] = useState(
    "const items = input.items || [];\nreturn { total: items.reduce((a, b) => a + b, 0) };",
  );
  const [runInput, setRunInput] = useState('{"items":[1,2,3]}');
  const [output, setOutput] = useState<string | null>(null);
  const load = useCallback(async () => {
    setWorkers((await api.get<{ workers: typeof workers }>(`/api/workspaces/${props.workspaceId}/workers`)).workers);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New Worker (isolated script, 500 ms timeout)</h2>
        <div className="field">
          <label className="label" htmlFor="wrk-name">
            Name
          </label>
          <input id="wrk-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="wrk-code">
            Code (function body; `input` available; use `return`)
          </label>
          <textarea
            id="wrk-code"
            className="textarea"
            style={{ fontFamily: "var(--font-mono)" }}
            rows={6}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim() || !code.trim()}
          onClick={async () => {
            try {
              await api.post(`/api/workspaces/${props.workspaceId}/workers`, { name, code });
              setName("");
              await load();
              notify("Worker created.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Create worker
        </button>
      </section>
      <section className="card">
        {workers.length === 0 ? (
          <p className="small">No workers.</p>
        ) : (
          workers.map((worker) => (
            <div key={worker.id} className="panel" style={{ marginBottom: 8 }}>
              <div className="row-between">
                <strong>{worker.name}</strong>
                <span className={`badge ${worker.enabled ? "badge-success" : "badge-muted"}`}>
                  {worker.enabled ? "active" : "paused"}
                </span>
              </div>
              <pre className="code-block" style={{ marginTop: 6 }}>
                {worker.code}
              </pre>
              <div className="row" style={{ marginTop: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  aria-label="Worker JSON input"
                  value={runInput}
                  onChange={(event) => setRunInput(event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={async () => {
                    try {
                      const parsed = JSON.parse(runInput) as unknown;
                      const result = await api.post<{
                        output: unknown;
                        logs: string[];
                        durationMs: number;
                      }>(`/api/workspaces/${props.workspaceId}/workers/${worker.id}/run`, {
                        input: parsed,
                      });
                      setOutput(
                        JSON.stringify(
                          {
                            output: result.output,
                            logs: result.logs,
                            durationMs: result.durationMs,
                          },
                          null,
                          2,
                        ),
                      );
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Run
                </button>
              </div>
            </div>
          ))
        )}
        {output ? <pre className="code-block">{output}</pre> : null}
      </section>
    </div>
  );
}

function CustomBlocksTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [blocks, setBlocks] = useState<
    Array<{ id: string; name: string; code: string; manifest: Record<string, unknown> }>
  >([]);
  const [name, setName] = useState("");
  const [code, setCode] = useState(
    '<style>body{font-family:system-ui;padding:12px;margin:0;background:#E8EEFF;color:#1A3FA8;border-radius:8px}</style><strong>{{props.title}}</strong><p>Counter: <span id="c">0</span></p><button onclick="document.getElementById(\'c\').textContent=++window.n||(window.n=1)">+1</button>',
  );
  const load = useCallback(async () => {
    setBlocks(
      (await api.get<{ customBlocks: typeof blocks }>(`/api/workspaces/${props.workspaceId}/custom-blocks`))
        .customBlocks,
    );
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <div className="banner">
        Custom Blocks run in an isolated iframe with no access to the host page, with no external scripts and no host
        access. Use a <code>custom_block</code> block with content <code>{'{"customBlockId":"…","props":{…}}'}</code>{" "}
        via the API or editor insertion.
      </div>
      <section className="card">
        <div className="field">
          <label className="label" htmlFor="cb-name">
            Name
          </label>
          <input id="cb-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="cb-code">
            HTML/CSS/JS
          </label>
          <textarea
            id="cb-code"
            className="textarea"
            style={{ fontFamily: "var(--font-mono)" }}
            rows={6}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim() || !code.trim()}
          onClick={async () => {
            try {
              await api.post(`/api/workspaces/${props.workspaceId}/custom-blocks`, {
                name,
                code,
                manifest: { props: [{ name: "title", type: "string", default: "Hello" }] },
              });
              setName("");
              await load();
              notify("Custom block created.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Create custom block
        </button>
      </section>
      <section className="card">
        {blocks.length === 0 ? (
          <p className="small">No custom blocks.</p>
        ) : (
          blocks.map((block) => (
            <div key={block.id} className="panel" style={{ marginBottom: 8 }}>
              <div className="row-between">
                <strong>{block.name}</strong>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={async () => {
                    await api.delete(`/api/workspaces/${props.workspaceId}/custom-blocks/${block.id}`);
                    await load();
                  }}
                >
                  Delete
                </button>
              </div>
              <div className="small">
                ID: <code>{block.id}</code>
              </div>
              <iframe
                title={`Preview ${block.name}`}
                sandbox="allow-scripts"
                srcDoc={block.code.replace(/\{\{\s*props\.title\s*\}\}/g, "Hello")}
                style={{
                  width: "100%",
                  minHeight: 120,
                  border: "1px solid var(--color-border-subtle)",
                  borderRadius: 8,
                  marginTop: 6,
                }}
              />
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function JobsTab(props: { workspaceId: string }) {
  const [jobs, setJobs] = useState<
    Array<{
      id: string;
      type: string;
      status: string;
      attempts: number;
      error: string | null;
      createdAt: string;
      result: Record<string, unknown> | null;
    }>
  >([]);
  useEffect(() => {
    api
      .get<{ jobs: typeof jobs }>(`/api/workspaces/${props.workspaceId}/jobs`)
      .then((result) => setJobs(result.jobs))
      .catch(() => undefined);
  }, [props.workspaceId]);
  return (
    <section className="card">
      <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Async jobs</h2>
      {jobs.length === 0 ? (
        <p className="small">No jobs recorded. Imports, exports and reindexes appear here.</p>
      ) : (
        jobs.map((job) => (
          <div key={job.id} className="item-row">
            <div style={{ flex: 1 }}>
              <strong>{job.type}</strong>{" "}
              <span
                className={`badge ${job.status === "done" ? "badge-success" : job.status === "failed" ? "badge-danger" : "badge-warning"}`}
              >
                {job.status}
              </span>
              <div className="small">
                {formatDate(job.createdAt)} · attempts {job.attempts} {job.error ? `· ${job.error}` : ""}
              </div>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

function McpServerTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [server, setServer] = useState<{
    endpoint: string;
    transport: string;
    protocolVersion: string;
    authentication: string;
    instructions: string;
    recommendedCapabilities: string[];
    requiresConfirmation: string[];
    skipApprovals?: boolean;
    canManage?: boolean;
    connectionTypes?: Array<{ id: string; label: string; description: string }>;
    clients?: Array<{ id: string; name: string; description: string; configStyle: string }>;
    oauth?: {
      authorizationServerMetadata: string;
      protectedResourceMetadata: string;
      registrationEndpoint: string;
      authorizationEndpoint: string;
      tokenEndpoint: string;
      pkce: string;
      publicClients: boolean;
      dynamicClientRegistration: boolean;
    };
    tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  } | null>(null);
  const [tokens, setTokens] = useState<
    Array<{
      id: string;
      name: string;
      kind: string;
      workspaceId: string | null;
      prefix: string;
      capabilities: string[];
      createdAt: string;
      lastUsedAt: string | null;
      revokedAt: string | null;
    }>
  >([]);
  const [tokenName, setTokenName] = useState("");
  const [capabilities, setCapabilities] = useState<string[]>(["read_content", "insert_content", "update_content"]);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clientSearch, setClientSearch] = useState("");
  const [activatingClient, setActivatingClient] = useState<string | null>(null);
  const [connectionType, setConnectionType] = useState<"streamable-http" | "stdio">("streamable-http");
  const [activation, setActivation] = useState<{
    client: { id: string; name: string; description: string; configStyle: string };
    token: string;
    tokenId: string;
    tokenPrefix: string;
    endpoint: string;
    endpointUrl: string;
    capabilities: string[];
    configs: Record<"streamable-http" | "stdio", string>;
  } | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const load = useCallback(async () => {
    const [serverResult, tokenResult] = await Promise.all([
      api.get<NonNullable<typeof server>>(`/api/workspaces/${props.workspaceId}/mcp/server`),
      api.get<{ tokens: typeof tokens }>("/api/tokens"),
    ]);
    setServer(serverResult);
    setTokens(tokenResult.tokens);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  const endpointUrl = server ? `${window.location.origin}${server.endpoint}` : `${window.location.origin}/mcp`;
  const clientConfig = JSON.stringify(
    {
      mcpServers: {
        lume: {
          type: "http",
          url: endpointUrl,
          headers: { Authorization: "Bearer YOUR_MCP_TOKEN" },
        },
      },
    },
    null,
    2,
  );
  const clients = server?.clients ?? [];
  const normalizedClientSearch = clientSearch.trim().toLowerCase();
  const filteredClients = clients.filter((client) => {
    if (!normalizedClientSearch) return true;
    return `${client.name} ${client.description} ${client.id}`.toLowerCase().includes(normalizedClientSearch);
  });
  function placeholderClientConfig(client: { configStyle: string }): string {
    if (client.configStyle === "url") return endpointUrl;
    if (client.configStyle === "servers") {
      return JSON.stringify(
        {
          servers: {
            lume: {
              type: "http",
              url: endpointUrl,
              headers: { Authorization: "Bearer YOUR_MCP_TOKEN" },
            },
          },
        },
        null,
        2,
      );
    }
    return clientConfig;
  }
  const mcpClients = tokens.filter(
    (token) => token.kind === "mcp" && token.workspaceId === props.workspaceId && !token.revokedAt,
  );
  const capabilityOptions = [
    "read_content",
    "insert_content",
    "update_content",
    "read_comments",
    "insert_comments",
    "read_user_info_with_email",
    "view_agents",
    "edit_agents",
  ];
  async function copyValue(value: string, message: string) {
    const copied = await copyTextToClipboard(value);
    notify(copied ? message : "Could not copy to the clipboard.", copied ? undefined : "error");
  }
  async function createMcpToken() {
    if (!tokenName.trim() || capabilities.length === 0 || busy) return;
    setBusy(true);
    try {
      const result = await api.post<{ token: string }>("/api/tokens", {
        name: tokenName.trim(),
        kind: "mcp",
        workspaceId: props.workspaceId,
        capabilities,
      });
      setCreatedToken(result.token);
      setTokenName("");
      await load();
      notify("MCP token created; copy it now.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  async function activateClient(clientId: string) {
    if (activatingClient) return;
    setActivatingClient(clientId);
    try {
      const result = await api.post<NonNullable<typeof activation>>(
        `/api/workspaces/${props.workspaceId}/mcp/clients/activate`,
        { clientId },
      );
      setConnectionType("streamable-http");
      setActivation(result);
      await load();
      notify(`${result.client.name} activated; copy the token or configuration now.`);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setActivatingClient(null);
    }
  }
  async function disconnectAllClients() {
    const approved = await confirm({
      title: "Disconnect all MCP clients",
      message:
        "Revoke all active MCP tokens in this workspace? Clients using them must authenticate again to reconnect.",
      confirmLabel: "Disconnect all",
      danger: true,
    });
    if (!approved) return;
    setDisconnecting(true);
    try {
      const result = await api.delete<{ revoked: number }>(`/api/workspaces/${props.workspaceId}/mcp/clients`);
      notify(result.revoked === 1 ? "Disconnected 1 MCP client." : `Disconnected ${result.revoked} MCP clients.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDisconnecting(false);
    }
  }
  async function revokeToken(token: { id: string; name: string }) {
    const approved = await confirm({
      title: "Revoke MCP token",
      message: `Revoke "${token.name}"? External MCP clients using this token will lose access.`,
      confirmLabel: "Revoke token",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/tokens/${token.id}`);
      notify("MCP token revoked.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="stack mcp-server-tab">
      <section className="card">
        <div className="row-between" style={{ alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>MCP server</h2>
            <p className="small" style={{ margin: 0 }}>
              Use Lume inside external MCP clients. The Streamable HTTP endpoint accepts JSON-RPC 2.0 requests with a
              workspace-scoped Bearer token. Write tools require <code>confirm: true</code> and matching capabilities.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void copyValue(endpointUrl, "MCP endpoint copied.")}
          >
            <Icon name="copy" size={13} /> Copy endpoint
          </button>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          <span className="badge badge-muted">Streamable HTTP</span>
          <span className="badge badge-muted">Protocol {server?.protocolVersion ?? "2025-06-18"}</span>
          <span className="badge badge-muted">Bearer token</span>
          <span className={`badge ${server?.skipApprovals ? "badge-warning" : "badge-muted"}`}>
            {server?.skipApprovals ? "Approvals skipped" : "Confirm required"}
          </span>
        </div>
        <div className="panel" style={{ marginTop: 10, overflowWrap: "anywhere" }}>
          <code>{endpointUrl}</code>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>OAuth 2.1 for MCP clients</h2>
        <p className="small" style={{ marginTop: 0 }}>
          MCP clients that support OAuth can discover the authorization server, register dynamically with PKCE S256 and
          obtain workspace-scoped access tokens. Bearer MCP tokens remain available as a simpler alternative.
        </p>
        <div className="stack" style={{ gap: 6 }}>
          <div className="panel" style={{ overflowWrap: "anywhere" }}>
            <span className="small muted">Authorization server metadata</span>
            <br />
            <code>
              {window.location.origin}
              {server?.oauth?.authorizationServerMetadata ?? "/.well-known/oauth-authorization-server"}
            </code>
          </div>
          <div className="panel" style={{ overflowWrap: "anywhere" }}>
            <span className="small muted">Protected resource metadata</span>
            <br />
            <code>
              {window.location.origin}
              {server?.oauth?.protectedResourceMetadata ?? "/.well-known/oauth-protected-resource"}
            </code>
          </div>
          <div className="panel" style={{ overflowWrap: "anywhere" }}>
            <span className="small muted">Dynamic client registration</span>
            <br />
            <code>
              {window.location.origin}
              {server?.oauth?.registrationEndpoint ?? "/v1/oauth/register"}
            </code>
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <span className="badge badge-muted">PKCE S256</span>
          <span className="badge badge-muted">Public clients</span>
          <span className="badge badge-muted">Refresh tokens</span>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Create MCP token</h2>
        <p className="small" style={{ marginTop: 0 }}>
          Create a dedicated MCP client token. It is shown only once and can be revoked below.
        </p>
        <div className="field">
          <label className="label" htmlFor="mcp-client-name">
            MCP client name
          </label>
          <input
            id="mcp-client-name"
            className="input"
            placeholder="e.g. Claude Desktop"
            value={tokenName}
            onChange={(event) => setTokenName(event.target.value)}
          />
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          {capabilityOptions.map((cap) => (
            <label key={cap} className="checkbox-row">
              <input
                type="checkbox"
                checked={capabilities.includes(cap)}
                onChange={(event) =>
                  setCapabilities((current) =>
                    event.target.checked ? [...current, cap] : current.filter((item) => item !== cap),
                  )
                }
              />{" "}
              {cap}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!tokenName.trim() || capabilities.length === 0 || busy}
          onClick={() => void createMcpToken()}
        >
          <Icon name="key" size={14} /> Create MCP token
        </button>
        {createdToken ? (
          <div className="banner" style={{ marginTop: 10 }}>
            <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
              <span>MCP token (shown only once)</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyValue(createdToken, "MCP token copied.")}
              >
                <Icon name="copy" size={13} /> Copy token
              </button>
            </div>
            <code className="code-block mcp-created-token">{createdToken}</code>
          </div>
        ) : null}
      </section>
      <section className="card">
        <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <h2 style={{ fontSize: "var(--text-lg)", margin: 0 }}>Client configuration</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void copyValue(clientConfig, "MCP client configuration copied.")}
          >
            <Icon name="copy" size={13} /> Copy config
          </button>
        </div>
        <p className="small" style={{ marginTop: 0 }}>
          Add this entry to an MCP client configuration and replace <code>YOUR_MCP_TOKEN</code> with a token created
          above.
        </p>
        <pre className="code-block mcp-client-config">{clientConfig}</pre>
      </section>
      <section className="card">
        <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <h2 style={{ fontSize: "var(--text-lg)", margin: 0 }}>Client catalog</h2>
          <span className="badge badge-muted">{clients.length} clients</span>
        </div>
        <p className="small" style={{ marginTop: 0 }}>
          Activate a client to generate a dedicated token and a ready-to-use configuration for Streamable HTTP or STDIO
          (via <code>mcp-remote</code>). Copy the tokenless configuration to connect through OAuth 2.1 instead.
        </p>
        <div className="field" style={{ marginBottom: 10 }}>
          <label className="label" htmlFor="mcp-client-search">
            Search MCP clients
          </label>
          <input
            id="mcp-client-search"
            className="input"
            placeholder="Search by name or description"
            value={clientSearch}
            onChange={(event) => setClientSearch(event.target.value)}
          />
        </div>
        {filteredClients.length === 0 ? (
          <p className="small" style={{ margin: 0 }}>
            No MCP clients match your search.
          </p>
        ) : (
          <div className="connections-grid">
            {filteredClients.map((client) => (
              <article key={client.id} className="connection-card" aria-label={client.name}>
                <div className="row-between" style={{ gap: 8 }}>
                  <strong>{client.name}</strong>
                  <span className="badge badge-muted">
                    {client.configStyle === "url"
                      ? "Connector URL"
                      : client.configStyle === "servers"
                        ? "servers"
                        : "mcpServers"}
                  </span>
                </div>
                <p className="small muted" style={{ margin: "6px 0 8px" }}>
                  {client.description}
                </p>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    aria-label={`Activate ${client.name}`}
                    disabled={activatingClient !== null}
                    onClick={() => void activateClient(client.id)}
                  >
                    {activatingClient === client.id ? <Spinner /> : <Icon name="zap" size={13} />} Activate
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Copy ${client.name} config`}
                    onClick={() =>
                      void copyValue(placeholderClientConfig(client), `${client.name} configuration copied.`)
                    }
                  >
                    <Icon name="copy" size={13} /> Copy
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
          <h2 style={{ fontSize: "var(--text-lg)", margin: 0 }}>Enabled MCP clients</h2>
          {server?.canManage && mcpClients.length > 0 ? (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={disconnecting}
              onClick={() => void disconnectAllClients()}
            >
              {disconnecting ? <Spinner /> : <Icon name="x" size={13} />} Disconnect all clients
            </button>
          ) : null}
        </div>
        {mcpClients.length === 0 ? (
          <EmptyState
            title="No MCP clients yet"
            hint="Create an MCP token to connect Claude, Cursor, VS Code or another MCP-compatible client."
          />
        ) : (
          <div className="stack">
            {mcpClients.map((token) => (
              <div key={token.id} className="item-row mcp-client-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong>{token.name}</strong>
                  <div className="small muted">
                    {token.prefix}… · Created {formatDate(token.createdAt)}
                    {token.lastUsedAt ? ` · Last used ${formatDate(token.lastUsedAt)}` : " · Never used"}
                  </div>
                  <div className="row" style={{ gap: 4, flexWrap: "wrap", marginTop: 4 }}>
                    {token.capabilities.map((cap) => (
                      <span key={cap} className="badge badge-muted">
                        {cap}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  aria-label={`Revoke ${token.name}`}
                  onClick={() => void revokeToken(token)}
                >
                  <Icon name="x" size={13} /> Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Available tools</h2>
        {!server ? (
          <p className="small muted">Loading tools…</p>
        ) : (
          <div className="stack">
            {server.tools.map((tool) => (
              <div key={tool.name} className="mcp-tool-item">
                <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <code>{tool.name}</code>
                  {server.requiresConfirmation.includes(tool.name) ? (
                    <span className="badge badge-warning">confirm required</span>
                  ) : null}
                </div>
                <p className="small muted" style={{ margin: "4px 0 0" }}>
                  {tool.description}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
      {activation ? (
        <Modal
          title={`Connect ${activation.client.name}`}
          onClose={() => setActivation(null)}
          wide
          footer={
            <button type="button" className="btn" onClick={() => setActivation(null)}>
              Done
            </button>
          }
        >
          <div className="stack">
            <p className="small" style={{ margin: 0 }}>
              Use these steps to add Lume as an MCP server in {activation.client.name} and connect it to this workspace.
            </p>
            <ol className="mcp-connect-steps">
              <li>
                <strong>Open {activation.client.name}</strong> and find its MCP server or connector settings.
              </li>
              <li>
                <strong>Choose a connection type.</strong>
                <div className="tabs" role="tablist" aria-label="Connection type" style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={connectionType === "streamable-http"}
                    className={`tab${connectionType === "streamable-http" ? " active" : ""}`}
                    onClick={() => setConnectionType("streamable-http")}
                  >
                    Streamable HTTP
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={connectionType === "stdio"}
                    className={`tab${connectionType === "stdio" ? " active" : ""}`}
                    onClick={() => setConnectionType("stdio")}
                  >
                    STDIO (via mcp-remote)
                  </button>
                </div>
                <p className="small muted" style={{ margin: "6px 0 0" }}>
                  {connectionType === "streamable-http"
                    ? "Recommended for new clients."
                    : "Use this when the client does not support remote HTTP connections."}
                </p>
              </li>
              <li>
                <strong>Copy this configuration into {activation.client.name}.</strong>
                <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void copyValue(activation.configs[connectionType], "MCP client configuration copied.")
                    }
                  >
                    <Icon name="copy" size={13} /> Copy configuration
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void copyValue(activation.endpointUrl, "MCP endpoint copied.")}
                  >
                    <Icon name="copy" size={13} /> Copy endpoint
                  </button>
                </div>
                <pre className="code-block mcp-client-config">{activation.configs[connectionType]}</pre>
              </li>
              <li>
                <strong>Start the client.</strong> It connects with the Bearer token included in the configuration.
              </li>
            </ol>
            <div className="banner">
              <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <span>MCP token for {activation.client.name} (shown only once)</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void copyValue(activation.token, "MCP token copied.")}
                >
                  <Icon name="copy" size={13} /> Copy token
                </button>
              </div>
              <code className="code-block mcp-created-token">{activation.token}</code>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              Capabilities: {activation.capabilities.join(", ")}. OAuth-capable clients can also connect through OAuth
              2.1 without a token.
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function DocsTab() {
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>OpenAPI 3.1</h2>
        <p className="small">
          Complete specification of the independent, compatible API:{" "}
          <a href="/openapi.yaml" target="_blank" rel="noopener noreferrer">
            /openapi.yaml
          </a>
          . Headers: <code>Authorization: Bearer …</code>, <code>Lume-Version: 2026-12-01</code> (also 2026-03-11,
          2025-09-03), <code>Idempotency-Key</code>, <code>If-Match</code>.
        </p>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>TypeScript SDK and CLI</h2>
        <pre className="code-block">{`# SDK (@lume/sdk)\nimport { LumeClient } from "@lume/sdk";\nconst lume = new LumeClient({ token: process.env.LUME_TOKEN, baseUrl: "${window.location.origin}" });\nconst me = await lume.users.me();\nawait lume.pages.create({ parent: { type: "page_id", page_id: "…" }, title: "Hello" });\n\n# CLI (@lume/cli)\nlume pages list --workspace <id>\nlume pages create --title "My page" --parent <pageId>\nlume search "roadmap"\nlume export <pageId> --format markdown > page.md`}</pre>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>MCP (Streamable HTTP)</h2>
        <p className="small">
          POST <code>{window.location.origin}/mcp</code> with JSON-RPC 2.0 (<code>initialize</code>,{" "}
          <code>tools/list</code>, <code>tools/call</code>) and a workspace Bearer token. Writes require{" "}
          <code>confirm: true</code>.
        </p>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Web Clipper</h2>
        <p className="small">
          Extension in <code>apps/clipper</code>: configure the instance URL and a PAT token with{" "}
          <code>insert_content</code>; clipping uses <code>POST /api/workspaces/:wid/clipper/clip</code>.
        </p>
      </section>
    </div>
  );
}
