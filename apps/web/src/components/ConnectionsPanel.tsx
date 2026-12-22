import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Link } from "../navigation";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, errorMessage, IconHeading, LoadingBlock, Modal, useConfirm, useToast } from "./ui";

interface IntegrationProvider {
  id: string;
  name: string;
  category: string;
  description: string;
  actions: string[];
  events: string[];
  envVars: string[];
  configured: boolean;
  accountConnected?: boolean;
  accountEmail?: string | null;
}

interface IntegrationConnection {
  id: string;
  provider: string;
  name: string;
  status: string;
  configured: boolean;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface OAuthConnection {
  id: string;
  provider: string;
  email: string;
  scopes: string[];
  status: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface OAuthProviders {
  google: boolean;
  github: boolean;
  figma: boolean;
  zendesk: boolean;
}

interface AiConnector {
  id: string;
  provider: string;
  name: string;
  status: string;
  config: Record<string, unknown>;
  liveMode?: boolean;
  createdAt: string;
}

interface AiProviderInfo {
  provider: string;
  label: string;
  configured: boolean;
  appConfigured?: boolean;
  envVars: string[];
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface McpConnection {
  id: string;
  name: string;
  url: string;
  transport: string;
  status: string;
  hasAuthToken: boolean;
  tools: McpTool[];
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

const PROVIDER_CONFIG_FIELDS: Record<string, { key: string; label: string; placeholder: string }> = {
  github: { key: "repo", label: "Default repository (owner/repo)", placeholder: "team/repo" },
  figma: { key: "fileKey", label: "Default Figma file key", placeholder: "AbCdEf123456" },
  zendesk: { key: "subdomain", label: "Zendesk subdomain", placeholder: "company" },
  google_drive: { key: "folderId", label: "Default folder ID (optional)", placeholder: "Drive folder ID" },
};

const OAUTH_PROVIDER_BY_INTEGRATION: Record<string, keyof OAuthProviders> = {
  github: "github",
  google_drive: "google",
  figma: "figma",
  zendesk: "zendesk",
};

const OAUTH_PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  figma: "Figma",
  zendesk: "Zendesk",
};

const PROVIDER_USAGE_NOTES: Record<string, string> = {
  github:
    "Used by AI search for repos, issues and pull requests, GitHub connector properties and create_issue automations.",
  google_drive:
    "Used by Drive file properties and search_files automations. Connecting Google also enables AI search for Google Drive, Gmail and Google Calendar.",
  figma:
    "Used by Figma connector properties, get_file actions and AI search for shared Figma file links. Connecting Figma enables its AI source automatically.",
  zendesk:
    "Used by Zendesk ticket properties, search_tickets actions and AI search for tickets. Connecting Zendesk enables its AI source automatically.",
};

function statusLabel(status: string): string {
  if (status === "connected") return "Connected";
  if (status === "error") return "Needs attention";
  return "Disconnected";
}

function oauthStartUrl(workspaceId: string, providerId: string, subdomain?: string): string | null {
  const returnTo = encodeURIComponent("/app/settings?tab=connections");
  const workspace = encodeURIComponent(workspaceId);
  if (providerId === "google_drive") {
    return `/api/oauth/google/start?workspaceId=${workspace}&returnTo=${returnTo}&connect=google_drive`;
  }
  if (providerId === "github" || providerId === "figma") {
    return `/api/oauth/${providerId}/start?workspaceId=${workspace}&returnTo=${returnTo}`;
  }
  if (providerId === "zendesk") {
    const value = encodeURIComponent((subdomain ?? "").trim());
    return `/api/oauth/zendesk/start?workspaceId=${workspace}&subdomain=${value}&returnTo=${returnTo}`;
  }
  return null;
}

export function ConnectionsPanel(props: { workspaceId: string; canManage: boolean }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<IntegrationProvider[]>([]);
  const [connections, setConnections] = useState<IntegrationConnection[]>([]);
  const [oauthConnections, setOauthConnections] = useState<OAuthConnection[]>([]);
  const [, setOauthProviders] = useState<OAuthProviders>({
    google: false,
    github: false,
    figma: false,
    zendesk: false,
  });
  const [aiConnectors, setAiConnectors] = useState<AiConnector[]>([]);
  const [aiProviders, setAiProviders] = useState<AiProviderInfo[]>([]);
  const [saving, setSaving] = useState(false);
  const [zendeskModalOpen, setZendeskModalOpen] = useState(false);
  const [zendeskSubdomain, setZendeskSubdomain] = useState("");
  const [editingConnection, setEditingConnection] = useState<{
    provider: IntegrationProvider;
    connection: IntegrationConnection;
  } | null>(null);
  const [editName, setEditName] = useState("");
  const [editConfigValue, setEditConfigValue] = useState("");
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiProvider, setAiProvider] = useState("");
  const [aiName, setAiName] = useState("");
  const [mcpConnections, setMcpConnections] = useState<McpConnection[]>([]);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpToken, setMcpToken] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"streamable-http" | "sse">("streamable-http");
  const [mcpToolSession, setMcpToolSession] = useState<{
    connection: McpConnection;
    tool: McpTool;
  } | null>(null);
  const [mcpToolArgs, setMcpToolArgs] = useState("{}");
  const [mcpToolResult, setMcpToolResult] = useState<string | null>(null);
  const [mcpToolError, setMcpToolError] = useState<string | null>(null);
  const [mcpToolBusy, setMcpToolBusy] = useState(false);
  const oauthBannerHandled = useRef(false);

  const load = useCallback(async () => {
    try {
      const [catalogResult, connectionResult, oauthResult, aiResult, mcpResult] = await Promise.all([
        api.get<{ providers: IntegrationProvider[] }>(
          `/api/integrations/catalog?workspaceId=${encodeURIComponent(props.workspaceId)}`,
        ),
        api.get<{ connections: IntegrationConnection[] }>(`/api/workspaces/${props.workspaceId}/integrations`),
        api.get<{ providers: OAuthProviders; connections: OAuthConnection[] }>(
          `/api/workspaces/${props.workspaceId}/oauth-connections`,
        ),
        api.get<{ connectors: AiConnector[]; providers?: AiProviderInfo[] }>(
          `/api/workspaces/${props.workspaceId}/ai/connectors`,
        ),
        api.get<{ connections: McpConnection[] }>(`/api/workspaces/${props.workspaceId}/mcp/connections`),
      ]);
      setCatalog(catalogResult.providers);
      setConnections(connectionResult.connections);
      setOauthConnections(oauthResult.connections);
      setOauthProviders(oauthResult.providers);
      setAiConnectors(aiResult.connectors);
      setAiProviders(aiResult.providers ?? []);
      setMcpConnections(mcpResult.connections);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [notify, props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (oauthBannerHandled.current) return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get("oauth");
    const provider = params.get("provider");
    if (!status || !provider) return;
    oauthBannerHandled.current = true;
    const label = OAUTH_PROVIDER_LABELS[provider] ?? provider;
    if (status === "connected") notify(`${label} connected.`);
    else notify(`Could not connect ${label}. Please sign in and try again.`, "error");
    params.delete("oauth");
    params.delete("provider");
    const query = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, [notify]);

  const configuredProviders = aiProviders.filter((provider) => provider.configured);

  function beginOAuth(provider: IntegrationProvider) {
    if (!props.canManage) return;
    if (provider.id === "zendesk") {
      setZendeskSubdomain("");
      setZendeskModalOpen(true);
      return;
    }
    const url = oauthStartUrl(props.workspaceId, provider.id);
    if (url) window.location.assign(url);
  }

  function submitZendeskOAuth() {
    const value = zendeskSubdomain.trim();
    if (!value) return;
    setZendeskModalOpen(false);
    const url = oauthStartUrl(props.workspaceId, "zendesk", value);
    if (url) window.location.assign(url);
  }

  async function setIntegrationStatus(connection: IntegrationConnection, status: "connected" | "disconnected") {
    try {
      await api.patch(`/api/workspaces/${props.workspaceId}/integrations/${connection.id}`, { status });
      notify(status === "connected" ? `${connection.name} connected.` : `${connection.name} disconnected.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function reconnectIntegration(connection: IntegrationConnection, provider: IntegrationProvider) {
    if (!provider.accountConnected) {
      beginOAuth(provider);
      return;
    }
    await setIntegrationStatus(connection, "connected");
  }

  async function removeIntegration(connection: IntegrationConnection) {
    const ok = await confirm({
      title: `Remove ${connection.name}?`,
      message: "This removes the integration connection from the workspace. Your signed-in account stays connected.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/integrations/${connection.id}`);
      notify(`${connection.name} removed.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function disconnectOAuthAccount(provider: IntegrationProvider, connection: OAuthConnection) {
    const ok = await confirm({
      title: `Disconnect ${provider.name} account?`,
      message: `Lume will stop using ${connection.email} for ${provider.name} until you connect an account again.`,
      confirmLabel: "Disconnect account",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/oauth-connections/${connection.id}`);
      notify(`${provider.name} account disconnected.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function openEditConnection(provider: IntegrationProvider, connection: IntegrationConnection) {
    const field = PROVIDER_CONFIG_FIELDS[provider.id];
    setEditingConnection({ provider, connection });
    setEditName(connection.name);
    setEditConfigValue(field ? String(connection.config[field.key] ?? "") : "");
  }

  async function saveConnectionConfig() {
    if (!editingConnection || saving) return;
    const { provider, connection } = editingConnection;
    const field = PROVIDER_CONFIG_FIELDS[provider.id];
    setSaving(true);
    try {
      const trimmed = editConfigValue.trim();
      const config = { ...connection.config, ...(field ? { [field.key]: trimmed } : {}) };
      await api.patch(`/api/workspaces/${props.workspaceId}/integrations/${connection.id}`, {
        name: editName.trim() || provider.name,
        config,
      });
      notify(`${provider.name} settings saved.`);
      setEditingConnection(null);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  function openAiModal(provider?: string) {
    setAiProvider(provider || configuredProviders[0]?.provider || "");
    setAiName("");
    setAiModalOpen(true);
  }

  async function createAiConnector() {
    if (!aiProvider || saving) return;
    const provider = aiProviders.find((item) => item.provider === aiProvider);
    setSaving(true);
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/ai/connectors`, {
        provider: aiProvider,
        name: aiName.trim() || provider?.label || aiProvider,
        config: {},
        connect: true,
      });
      notify("AI connector connected.");
      setAiModalOpen(false);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function setAiStatus(connector: AiConnector, status: "connected" | "disconnected") {
    try {
      await api.patch(`/api/ai/connectors/${connector.id}`, { status });
      notify(status === "connected" ? `${connector.name} connected.` : `${connector.name} disconnected.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function setConnectorContentAccess(connector: AiConnector, readContent: boolean) {
    try {
      await api.patch(`/api/ai/connectors/${connector.id}`, { config: { readContent } });
      notify(readContent ? `Content access enabled for ${connector.name}.` : `${connector.name} set to metadata only.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function removeAiConnector(connector: AiConnector) {
    try {
      await api.delete(`/api/ai/connectors/${connector.id}`);
      notify(`${connector.name} removed.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function openMcpModal() {
    setMcpName("");
    setMcpUrl("");
    setMcpToken("");
    setMcpTransport("streamable-http");
    setMcpModalOpen(true);
  }

  async function createMcpConnection() {
    if (!mcpName.trim() || !mcpUrl.trim() || saving) return;
    setSaving(true);
    try {
      const token = mcpToken.trim();
      await api.post(`/api/workspaces/${props.workspaceId}/mcp/connections`, {
        name: mcpName.trim(),
        url: mcpUrl.trim(),
        transport: mcpTransport,
        ...(token ? { authToken: token } : {}),
      });
      notify("MCP connection added.");
      setMcpModalOpen(false);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function connectMcpConnection(connection: McpConnection) {
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/mcp/connections/${connection.id}/connect`, {});
      notify("MCP connection connected.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
      await load();
    }
  }

  async function removeMcpConnection(connection: McpConnection) {
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/mcp/connections/${connection.id}`);
      notify(`${connection.name} removed.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function openMcpTool(connection: McpConnection, tool: McpTool) {
    setMcpToolSession({ connection, tool });
    setMcpToolArgs("{}");
    setMcpToolResult(null);
    setMcpToolError(null);
  }

  async function runMcpTool() {
    if (!mcpToolSession || mcpToolBusy) return;
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(mcpToolArgs || "{}") as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error("Arguments must be a JSON object");
      parsed = value as Record<string, unknown>;
    } catch (caught) {
      setMcpToolError(caught instanceof Error ? caught.message : "Arguments must be valid JSON");
      return;
    }
    setMcpToolBusy(true);
    setMcpToolError(null);
    setMcpToolResult(null);
    try {
      const response = await api.post<{ ok: boolean; result: unknown }>(
        `/api/workspaces/${props.workspaceId}/mcp/connections/${mcpToolSession.connection.id}/tools/${encodeURIComponent(mcpToolSession.tool.name)}/call`,
        { arguments: parsed },
      );
      setMcpToolResult(JSON.stringify(response.result ?? null, null, 2));
    } catch (caught) {
      setMcpToolError(errorMessage(caught));
    } finally {
      setMcpToolBusy(false);
    }
  }

  if (loading) return <LoadingBlock label="Loading connections…" />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div style={{ marginBottom: 6 }}>
          <IconHeading icon="plug" style={{ fontSize: "var(--text-xl)", margin: 0 }}>
            Connections
          </IconHeading>
        </div>
        <p className="small" style={{ margin: 0 }}>
          Connect your accounts with one click using OAuth in App integrations. Connected accounts power connector
          property pickers, automations and Lume AI. Connecting GitHub, Google, Figma or Zendesk also enables its AI
          search source automatically; manage each source below. Access tokens stay encrypted on the server and are
          never returned to the browser.
        </p>
        {!props.canManage ? (
          <div className="banner" style={{ marginTop: 10, marginBottom: 0 }}>
            Only workspace owners and admins can connect or change integrations.
          </div>
        ) : null}
      </section>

      <section className="card">
        <IconHeading icon="puzzle" style={{ fontSize: "var(--text-lg)", marginBottom: 4 }}>
          App integrations
        </IconHeading>
        <p className="small" style={{ marginTop: 0, marginBottom: 12 }}>
          Each person signs in with their own account and no personal access tokens are needed. Connecting an app
          creates a workspace connection used by its actions and connector properties. Connecting any supported app also
          enables its AI search source automatically.
        </p>
        <div className="connections-grid">
          {catalog.map((provider) => {
            const providerConnections = connections.filter((connection) => connection.provider === provider.id);
            const field = PROVIDER_CONFIG_FIELDS[provider.id];
            const oauthKey = OAUTH_PROVIDER_BY_INTEGRATION[provider.id];
            const ownOAuth = oauthConnections.find(
              (connection) => connection.provider === oauthKey && connection.status === "connected",
            );
            const canConfigure = Boolean(field && provider.id !== "zendesk");
            const aiProvidersForOAuth: Record<string, string[]> = {
              github: ["github"],
              google: ["google_drive", "gmail", "calendar"],
              figma: ["figma"],
              zendesk: ["zendesk"],
            };
            const aiProviderKeys = oauthKey ? aiProvidersForOAuth[oauthKey] : undefined;
            const supportsAiSearch = Boolean(aiProviderKeys);
            const activeAiSources = aiProviderKeys
              ? aiConnectors
                  .filter(
                    (connector) => connector.status === "connected" && aiProviderKeys.includes(connector.provider),
                  )
                  .map(
                    (connector) =>
                      aiProviders.find((item) => item.provider === connector.provider)?.label ?? connector.provider,
                  )
              : [];
            const badgeLabel = !provider.configured
              ? "Sign-in unavailable"
              : provider.accountConnected || ownOAuth
                ? "Account connected"
                : "Ready to connect";
            return (
              <article key={provider.id} className="connection-card">
                <div className="row-between">
                  <strong>{provider.name}</strong>
                  <span
                    className={`badge ${provider.configured && (provider.accountConnected || ownOAuth) ? "badge-success" : "badge-muted"}`}
                  >
                    {badgeLabel}
                  </span>
                </div>
                <p className="small" style={{ margin: "6px 0" }}>
                  {provider.description}
                </p>
                <p className="small integration-use-note">{PROVIDER_USAGE_NOTES[provider.id]}</p>
                <div className="small muted">
                  Actions: {provider.actions.join(", ") || "None"}
                  {provider.events.length > 0 ? ` · Events: ${provider.events.join(", ")}` : ""}
                </div>
                {!provider.configured ? (
                  <p className="small connection-env-note">
                    This integration is not enabled on this server yet. Server setup: {provider.envVars.join(", ")}.
                  </p>
                ) : null}
                {props.canManage && provider.configured ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginTop: 8 }}
                    onClick={() => beginOAuth(provider)}
                  >
                    <Icon name="plug" size={13} />{" "}
                    {ownOAuth ? `Reconnect ${provider.name}` : `Connect ${provider.name}`}
                  </button>
                ) : null}
                {ownOAuth ? (
                  <div className="row-between" style={{ gap: 8, marginTop: 8 }}>
                    <span className="small muted" style={{ overflowWrap: "anywhere" }}>
                      Signed in as {ownOAuth.email}
                    </span>
                    {props.canManage ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => void disconnectOAuthAccount(provider, ownOAuth)}
                      >
                        <Icon name="x" size={13} /> Disconnect account
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {(provider.accountConnected || ownOAuth) && supportsAiSearch ? (
                  activeAiSources.length > 0 ? (
                    <p className="small connection-ai-ready">
                      <Icon name="sparkles" size={13} /> AI search enabled: {activeAiSources.join(", ")}
                    </p>
                  ) : (
                    <p className="small muted connection-ai-ready">
                      AI search is paused for this connection. Reconnect a source below to let Lume AI use it again.
                    </p>
                  )
                ) : null}
                {providerConnections.length > 0 ? (
                  <div className="connection-list">
                    {providerConnections.map((connection) => (
                      <div key={connection.id} className="connection-row">
                        <div className="connection-row-main">
                          <strong>{connection.name}</strong>
                          <div className="small muted">
                            {field && connection.config[field.key]
                              ? `${field.label}: ${String(connection.config[field.key])}`
                              : "No default configuration"}
                          </div>
                        </div>
                        <div className="connection-row-footer">
                          <span
                            className={`badge ${connection.status === "connected" ? "badge-success" : "badge-muted"}`}
                          >
                            {statusLabel(connection.status)}
                          </span>
                          {props.canManage ? (
                            <div className="connection-row-actions">
                              {connection.status === "connected" ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => void setIntegrationStatus(connection, "disconnected")}
                                >
                                  <Icon name="x" size={13} /> Disconnect
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => void reconnectIntegration(connection, provider)}
                                >
                                  <Icon name="refresh" size={13} /> Reconnect
                                </button>
                              )}
                              {canConfigure ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  aria-label={`Configure ${connection.name}`}
                                  onClick={() => openEditConnection(provider, connection)}
                                >
                                  <Icon name="wrench" size={13} /> Configure
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                aria-label={`Remove ${connection.name}`}
                                onClick={() => void removeIntegration(connection)}
                              >
                                <Icon name="trash" size={13} /> Remove
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted" style={{ marginBottom: 0 }}>
                    {provider.configured
                      ? "No connections yet. Connect your account to get started."
                      : "No connections yet."}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="row-between" style={{ marginBottom: 4 }}>
          <div>
            <IconHeading icon="search" style={{ fontSize: "var(--text-lg)", margin: 0 }}>
              AI search connectors
            </IconHeading>
            <p className="small" style={{ margin: "4px 0 0" }}>
              Sources Lume AI can search in Chat and Connected search. Connect an app in App integrations above and its
              source is enabled automatically; disconnect a source here to pause it without disconnecting the app. For
              every source you can choose <strong>Full content</strong> to let AI read document text, email bodies,
              Figma text layers, READMEs and ticket comments, or <strong>Metadata only</strong> to share just titles,
              types, dates and links. Custom agents only use pages explicitly granted in the Agents tab.
            </p>
          </div>
          {props.canManage && configuredProviders.length > 0 ? (
            <button type="button" className="btn btn-sm" onClick={() => openAiModal()}>
              <Icon name="plus" size={13} /> Add AI connector
            </button>
          ) : null}
        </div>
        {configuredProviders.length === 0 && aiConnectors.length === 0 ? (
          <EmptyState
            title="No connectors configured"
            hint="Connect an app in App integrations above; AI search sources are enabled automatically."
          />
        ) : null}
        <div className="connections-grid" style={{ marginTop: 12 }}>
          {aiProviders.map((provider) => {
            const providerConnectors = aiConnectors.filter((connector) => connector.provider === provider.provider);
            return (
              <article key={provider.provider} className="connection-card">
                <div className="row-between">
                  <strong>{provider.label}</strong>
                  <span className={`badge ${provider.configured ? "badge-success" : "badge-muted"}`}>
                    {provider.configured
                      ? "Account connected"
                      : provider.appConfigured
                        ? "Connect account first"
                        : "Sign-in unavailable"}
                  </span>
                </div>
                {!provider.appConfigured ? (
                  <p className="small connection-env-note">Server setup: {provider.envVars.join(", ")}.</p>
                ) : !provider.configured ? (
                  <p className="small" style={{ margin: "6px 0 0" }}>
                    Connect {provider.label} in App integrations above to enable this search source.
                  </p>
                ) : null}
                {props.canManage && provider.configured ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginTop: 8 }}
                    aria-label={`Connect ${provider.label} AI connector`}
                    onClick={() => openAiModal(provider.provider)}
                  >
                    <Icon name="plus" size={13} /> Connect {provider.label}
                  </button>
                ) : null}
                {providerConnectors.length > 0 ? (
                  <div className="connection-list">
                    {providerConnectors.map((connector) => (
                      <div key={connector.id} className="connection-row">
                        <div className="connection-row-main">
                          <strong>{connector.name}</strong>
                          <div className="small muted">
                            {connector.liveMode ? "Live search enabled" : "Waiting for account connection"}
                          </div>
                        </div>
                        <div className="connection-row-footer">
                          <span
                            className={`badge ${connector.status === "connected" ? "badge-success" : "badge-muted"}`}
                          >
                            {statusLabel(connector.status)}
                          </span>
                          {(() => {
                            const readContent = connector.config?.readContent !== false;
                            return (
                              <button
                                type="button"
                                role="switch"
                                aria-checked={readContent}
                                aria-label={`Read content for ${connector.name}`}
                                className="content-access-toggle"
                                disabled={!props.canManage}
                                onClick={() => void setConnectorContentAccess(connector, !readContent)}
                              >
                                <span className={`page-layout-switch${readContent ? " on" : ""}`} aria-hidden="true">
                                  <span />
                                </span>
                                <span>{readContent ? "Full content" : "Metadata only"}</span>
                              </button>
                            );
                          })()}
                          {props.canManage ? (
                            <div className="connection-row-actions">
                              {connector.status === "connected" ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => void setAiStatus(connector, "disconnected")}
                                >
                                  <Icon name="x" size={13} /> Disconnect
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => void setAiStatus(connector, "connected")}
                                >
                                  <Icon name="refresh" size={13} /> Reconnect
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                aria-label={`Remove ${connector.name}`}
                                onClick={() => void removeAiConnector(connector)}
                              >
                                <Icon name="trash" size={13} /> Remove
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted" style={{ marginBottom: 0 }}>
                    No search sources added yet.
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <div>
            <IconHeading icon="link" style={{ fontSize: "var(--text-lg)", margin: 0 }}>
              MCP connections
            </IconHeading>
            <p className="small" style={{ margin: "4px 0 0" }}>
              Connect external MCP servers over Streamable HTTP or SSE to discover tools and run them from Lume.
            </p>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link className="btn btn-sm" to="/app/developers?tab=mcp">
              <Icon name="plug" size={13} /> Lume MCP server
            </Link>
            {props.canManage ? (
              <button type="button" className="btn btn-sm" onClick={openMcpModal}>
                <Icon name="plus" size={13} /> Add MCP connection
              </button>
            ) : null}
          </div>
        </div>
        {mcpConnections.length === 0 ? (
          <EmptyState title="No MCP connections" hint="Add an external MCP server URL to discover and run its tools." />
        ) : (
          <div className="connections-grid">
            {mcpConnections.map((connection) => (
              <article key={connection.id} className="connection-card">
                <div className="row-between">
                  <strong>{connection.name}</strong>
                  <span className={`badge ${connection.status === "connected" ? "badge-success" : "badge-muted"}`}>
                    {connection.status === "connected"
                      ? "Connected"
                      : connection.status === "error"
                        ? "Connection failed"
                        : "Disconnected"}
                  </span>
                </div>
                <div className="small muted" style={{ overflowWrap: "anywhere" }}>
                  {connection.url}
                </div>
                <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                  <span className="badge badge-muted">
                    {connection.transport === "sse" ? "SSE" : "Streamable HTTP"}
                  </span>
                  {connection.hasAuthToken ? <span className="badge badge-muted">Bearer token stored</span> : null}
                  <span className="badge badge-muted">{connection.tools.length} tool(s)</span>
                </div>
                {connection.lastError ? (
                  <div className="banner" role="alert" style={{ marginTop: 6, marginBottom: 0 }}>
                    {connection.lastError}
                  </div>
                ) : null}
                {connection.tools.length > 0 ? (
                  <div className="mcp-tools">
                    {connection.tools.map((tool) => (
                      <button
                        key={tool.name}
                        type="button"
                        className="mcp-tool-row"
                        aria-label={`Run ${tool.name}`}
                        onClick={() => openMcpTool(connection, tool)}
                      >
                        <span className="connector-item-main">
                          <strong>{tool.name}</strong>
                          <span className="small muted">{tool.description || "MCP tool"}</span>
                        </span>
                        <Icon name="play" size={14} />
                      </button>
                    ))}
                  </div>
                ) : null}
                {props.canManage ? (
                  <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    <button type="button" className="btn btn-sm" onClick={() => void connectMcpConnection(connection)}>
                      <Icon name="refresh" size={13} />{" "}
                      {connection.status === "connected" ? "Refresh tools" : "Connect"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Remove MCP ${connection.name}`}
                      onClick={() => void removeMcpConnection(connection)}
                    >
                      <Icon name="trash" size={13} /> Remove
                    </button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      {mcpModalOpen ? (
        <Modal
          title="Add MCP connection"
          onClose={() => setMcpModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMcpModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!mcpName.trim() || !mcpUrl.trim() || saving}
                onClick={() => void createMcpConnection()}
              >
                {saving ? "Adding..." : "Add connection"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="mcp-name">
              Connection name
            </label>
            <input
              id="mcp-name"
              className="input"
              placeholder="Team MCP server"
              value={mcpName}
              onChange={(event) => setMcpName(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="mcp-transport">
              Transport
            </label>
            <SelectMenu
              id="mcp-transport"
              value={mcpTransport}
              ariaLabel="MCP transport"
              options={[
                {
                  value: "streamable-http",
                  label: "Streamable HTTP",
                  icon: "globe",
                  description: "Recommended for new MCP servers.",
                },
                {
                  value: "sse",
                  label: "SSE (legacy)",
                  icon: "message-circle",
                  description: "For servers exposing the legacy HTTP+SSE transport.",
                },
              ]}
              onChange={(value) => setMcpTransport(value === "sse" ? "sse" : "streamable-http")}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="mcp-url">
              Server URL
            </label>
            <input
              id="mcp-url"
              className="input"
              type="text"
              inputMode="url"
              autoComplete="off"
              placeholder={mcpTransport === "sse" ? "https://mcp.example.com/sse" : "https://mcp.example.com/mcp"}
              value={mcpUrl}
              onChange={(event) => setMcpUrl(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="mcp-token">
              Bearer token (optional)
            </label>
            <input
              id="mcp-token"
              className="input"
              type="password"
              autoComplete="off"
              placeholder="Stored encrypted and never shown again"
              value={mcpToken}
              onChange={(event) => setMcpToken(event.target.value)}
            />
          </div>
          <p className="small" style={{ marginBottom: 0 }}>
            {mcpTransport === "sse"
              ? "The SSE server must expose an event stream with an endpoint event and accept JSON-RPC messages on that endpoint (initialize, tools/list, tools/call)."
              : "The server must support MCP Streamable HTTP JSON-RPC methods initialize and tools/list."}
          </p>
        </Modal>
      ) : null}

      {mcpToolSession ? (
        <Modal
          title={`Run ${mcpToolSession.tool.name}`}
          onClose={() => setMcpToolSession(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setMcpToolSession(null)}>
                Close
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={mcpToolBusy}
                onClick={() => void runMcpTool()}
              >
                {mcpToolBusy ? "Running..." : "Run tool"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            {mcpToolSession.tool.description ||
              `Call ${mcpToolSession.tool.name} on ${mcpToolSession.connection.name}.`}
          </p>
          <div className="field">
            <label className="label" htmlFor="mcp-tool-args">
              Arguments (JSON)
            </label>
            <textarea
              id="mcp-tool-args"
              className="textarea"
              rows={5}
              value={mcpToolArgs}
              onChange={(event) => setMcpToolArgs(event.target.value)}
              spellCheck={false}
            />
          </div>
          {mcpToolError ? (
            <div className="banner" role="alert">
              {mcpToolError}
            </div>
          ) : null}
          {mcpToolResult !== null ? (
            <div className="field" style={{ marginBottom: 0 }}>
              <span className="label">Result</span>
              <pre className="code-block" style={{ maxHeight: 280, overflow: "auto", whiteSpace: "pre-wrap" }}>
                {mcpToolResult}
              </pre>
            </div>
          ) : null}
        </Modal>
      ) : null}

      {zendeskModalOpen ? (
        <Modal
          title="Connect Zendesk"
          onClose={() => setZendeskModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setZendeskModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!zendeskSubdomain.trim()}
                onClick={submitZendeskOAuth}
              >
                Continue to Zendesk
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="zendesk-subdomain">
              Zendesk subdomain
            </label>
            <input
              id="zendesk-subdomain"
              className="input"
              placeholder="acme"
              value={zendeskSubdomain}
              onChange={(event) => setZendeskSubdomain(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitZendeskOAuth();
                }
              }}
            />
            <p className="small" style={{ margin: "6px 0 0" }}>
              Use the part before .zendesk.com, for example acme from acme.zendesk.com. You will sign in and approve
              read-only access to tickets.
            </p>
          </div>
        </Modal>
      ) : null}

      {editingConnection ? (
        <Modal
          title={`Configure ${editingConnection.provider.name}`}
          onClose={() => setEditingConnection(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setEditingConnection(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => void saveConnectionConfig()}
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="integration-name">
              Connection name
            </label>
            <input
              id="integration-name"
              className="input"
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
            />
          </div>
          {PROVIDER_CONFIG_FIELDS[editingConnection.provider.id] ? (
            <div className="field">
              <label className="label" htmlFor="integration-config">
                {PROVIDER_CONFIG_FIELDS[editingConnection.provider.id]!.label}
              </label>
              <input
                id="integration-config"
                className="input"
                placeholder={PROVIDER_CONFIG_FIELDS[editingConnection.provider.id]!.placeholder}
                value={editConfigValue}
                onChange={(event) => setEditConfigValue(event.target.value)}
              />
            </div>
          ) : null}
          <p className="small" style={{ marginBottom: 0 }}>
            Only non-secret defaults are stored here. Your account sign-in is managed with OAuth.
          </p>
        </Modal>
      ) : null}

      {aiModalOpen ? (
        <Modal
          title="Add AI connector"
          onClose={() => setAiModalOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setAiModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!aiProvider || saving}
                onClick={() => void createAiConnector()}
              >
                {saving ? "Connecting..." : "Add connector"}
              </button>
            </>
          }
        >
          <div className="field">
            <span className="label">Provider</span>
            <SelectMenu
              value={aiProvider}
              options={configuredProviders.map((provider) => ({
                value: provider.provider,
                label: provider.label,
                icon: "sparkles" as const,
              }))}
              onChange={setAiProvider}
              ariaLabel="AI connector provider"
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="ai-connector-name">
              Connector name
            </label>
            <input
              id="ai-connector-name"
              className="input"
              placeholder="Team Google Drive"
              value={aiName}
              onChange={(event) => setAiName(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
