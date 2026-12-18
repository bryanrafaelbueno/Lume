import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, errorMessage, LoadingBlock, Modal, useToast } from "./ui";

interface IntegrationProvider {
  id: string;
  name: string;
  category: string;
  description: string;
  actions: string[];
  events: string[];
  envVars: string[];
  configured: boolean;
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
  status: string;
  hasAuthToken: boolean;
  tools: McpTool[];
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

const PROVIDER_CONFIG_FIELDS: Record<string, { key: string; label: string; placeholder: string }> = {
  github: { key: "repo", label: "Repository (owner/repo)", placeholder: "team/repo" },
  figma: { key: "fileKey", label: "Default Figma file key", placeholder: "AbCdEf123456" },
  zendesk: { key: "subdomain", label: "Zendesk subdomain", placeholder: "company" },
  google_drive: { key: "folderId", label: "Default folder ID (optional)", placeholder: "Drive folder ID" },
};

function statusLabel(status: string): string {
  if (status === "connected") return "Connected";
  if (status === "error") return "Needs credentials";
  return "Disconnected";
}

export function ConnectionsPanel(props: { workspaceId: string; canManage: boolean }) {
  const { notify } = useToast();
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<IntegrationProvider[]>([]);
  const [connections, setConnections] = useState<IntegrationConnection[]>([]);
  const [aiConnectors, setAiConnectors] = useState<AiConnector[]>([]);
  const [aiProviders, setAiProviders] = useState<AiProviderInfo[]>([]);
  const [integrationModal, setIntegrationModal] = useState<IntegrationProvider | null>(null);
  const [connectionName, setConnectionName] = useState("");
  const [configValue, setConfigValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiProvider, setAiProvider] = useState("");
  const [aiName, setAiName] = useState("");
  const [mcpConnections, setMcpConnections] = useState<McpConnection[]>([]);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpToken, setMcpToken] = useState("");
  const [mcpToolSession, setMcpToolSession] = useState<{
    connection: McpConnection;
    tool: McpTool;
  } | null>(null);
  const [mcpToolArgs, setMcpToolArgs] = useState("{}");
  const [mcpToolResult, setMcpToolResult] = useState<string | null>(null);
  const [mcpToolError, setMcpToolError] = useState<string | null>(null);
  const [mcpToolBusy, setMcpToolBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [catalogResult, connectionResult, aiResult, mcpResult] = await Promise.all([
        api.get<{ providers: IntegrationProvider[] }>(
          `/api/integrations/catalog?workspaceId=${encodeURIComponent(props.workspaceId)}`,
        ),
        api.get<{ connections: IntegrationConnection[] }>(`/api/workspaces/${props.workspaceId}/integrations`),
        api.get<{ connectors: AiConnector[]; providers?: AiProviderInfo[] }>(
          `/api/workspaces/${props.workspaceId}/ai/connectors`,
        ),
        api.get<{ connections: McpConnection[] }>(`/api/workspaces/${props.workspaceId}/mcp/connections`),
      ]);
      setCatalog(catalogResult.providers);
      setConnections(connectionResult.connections);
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

  const configuredProviders = aiProviders.filter((provider) => provider.configured);

  function openIntegrationModal(provider: IntegrationProvider) {
    setIntegrationModal(provider);
    setConnectionName(provider.name);
    setConfigValue("");
  }

  async function createIntegration() {
    if (!integrationModal || saving) return;
    setSaving(true);
    try {
      const field = PROVIDER_CONFIG_FIELDS[integrationModal.id];
      const trimmedConfig = configValue.trim();
      await api.post(`/api/workspaces/${props.workspaceId}/integrations`, {
        provider: integrationModal.id,
        name: connectionName.trim() || integrationModal.name,
        config: field && trimmedConfig ? { [field.key]: trimmedConfig } : {},
      });
      notify(`${integrationModal.name} connected.`);
      setIntegrationModal(null);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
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

  async function removeIntegration(connection: IntegrationConnection) {
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/integrations/${connection.id}`);
      notify(`${connection.name} removed.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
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
        <div className="row" style={{ gap: 8, marginBottom: 6 }}>
          <Icon name="plug" size={18} />
          <h2 style={{ fontSize: "var(--text-xl)", margin: 0 }}>Connections</h2>
        </div>
        <p className="small" style={{ margin: 0 }}>
          Connect apps for outbound actions and inbound events, and choose the external sources Lume AI can search.
          Credentials stay in server environment variables and are never returned to the browser.
        </p>
        {!props.canManage ? (
          <div className="banner" style={{ marginTop: 10, marginBottom: 0 }}>
            Only workspace owners and admins can connect or change integrations.
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 4 }}>App integrations</h2>
        <p className="small" style={{ marginTop: 0, marginBottom: 12 }}>
          Actions Lume can run on connected apps and inbound events those apps can send back.
        </p>
        <div className="connections-grid">
          {catalog.map((provider) => {
            const providerConnections = connections.filter((connection) => connection.provider === provider.id);
            const field = PROVIDER_CONFIG_FIELDS[provider.id];
            return (
              <article key={provider.id} className="connection-card">
                <div className="row-between">
                  <strong>{provider.name}</strong>
                  <span className={`badge ${provider.configured ? "badge-success" : "badge-muted"}`}>
                    {provider.configured ? "Server configured" : "Server credentials required"}
                  </span>
                </div>
                <p className="small" style={{ margin: "6px 0" }}>
                  {provider.description}
                </p>
                <div className="small muted">
                  Actions: {provider.actions.join(", ") || "None"}
                  {provider.events.length > 0 ? ` · Events: ${provider.events.join(", ")}` : ""}
                </div>
                {!provider.configured ? (
                  <p className="small connection-env-note">
                    Set {provider.envVars.join(", ")} on the server to enable this integration.
                  </p>
                ) : null}
                {props.canManage && provider.configured ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginTop: 8 }}
                    onClick={() => openIntegrationModal(provider)}
                  >
                    <Icon name="plus" size={13} /> Connect {provider.name}
                  </button>
                ) : null}
                {providerConnections.length > 0 ? (
                  <div className="connection-list">
                    {providerConnections.map((connection) => (
                      <div key={connection.id} className="connection-row">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <strong>{connection.name}</strong>
                          <div className="small muted">
                            {field && connection.config[field.key]
                              ? `${field.label}: ${String(connection.config[field.key])}`
                              : "No default configuration"}
                          </div>
                        </div>
                        <span
                          className={`badge ${connection.status === "connected" ? "badge-success" : "badge-muted"}`}
                        >
                          {statusLabel(connection.status)}
                        </span>
                        {props.canManage ? (
                          <div className="row" style={{ gap: 4 }}>
                            {connection.status === "connected" ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => void setIntegrationStatus(connection, "disconnected")}
                              >
                                Disconnect
                              </button>
                            ) : provider.configured ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => void setIntegrationStatus(connection, "connected")}
                              >
                                Reconnect
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-label={`Remove ${connection.name}`}
                              onClick={() => void removeIntegration(connection)}
                            >
                              Remove
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="small muted" style={{ marginBottom: 0 }}>
                    No connections yet.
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
            <h2 style={{ fontSize: "var(--text-lg)", margin: 0 }}>AI search connectors</h2>
            <p className="small" style={{ margin: "4px 0 0" }}>
              Sources Lume AI can search when connected search is enabled for the workspace.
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
            hint="Set server credentials for Google Drive, GitHub, Gmail or Google Calendar to connect AI search sources."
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
                    {provider.configured ? "Server configured" : "Server credentials required"}
                  </span>
                </div>
                {!provider.configured ? (
                  <p className="small connection-env-note">
                    Set {provider.envVars.join(", ")} on the server to enable this source.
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
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <strong>{connector.name}</strong>
                          <div className="small muted">
                            {connector.liveMode ? "Live search enabled" : "Waiting for credentials"}
                          </div>
                        </div>
                        <span className={`badge ${connector.status === "connected" ? "badge-success" : "badge-muted"}`}>
                          {statusLabel(connector.status)}
                        </span>
                        {props.canManage ? (
                          <div className="row" style={{ gap: 4 }}>
                            {connector.status === "connected" ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => void setAiStatus(connector, "disconnected")}
                              >
                                Disconnect
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                onClick={() => void setAiStatus(connector, "connected")}
                              >
                                Reconnect
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-label={`Remove ${connector.name}`}
                              onClick={() => void removeAiConnector(connector)}
                            >
                              Remove
                            </button>
                          </div>
                        ) : null}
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
            <h2 style={{ fontSize: "var(--text-lg)", margin: 0 }}>MCP connections</h2>
            <p className="small" style={{ margin: "4px 0 0" }}>
              Connect external Streamable HTTP MCP servers to discover tools and run them from Lume.
            </p>
          </div>
          {props.canManage ? (
            <button type="button" className="btn btn-sm" onClick={openMcpModal}>
              <Icon name="plus" size={13} /> Add MCP connection
            </button>
          ) : null}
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
                      Remove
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
            <label className="label" htmlFor="mcp-url">
              Server URL
            </label>
            <input
              id="mcp-url"
              className="input"
              type="url"
              placeholder="https://mcp.example.com/mcp"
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
            The server must support MCP Streamable HTTP JSON-RPC methods initialize and tools/list.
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

      {integrationModal ? (
        <Modal
          title={`Connect ${integrationModal.name}`}
          onClose={() => setIntegrationModal(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setIntegrationModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving}
                onClick={() => void createIntegration()}
              >
                {saving ? "Connecting..." : "Connect"}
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
              value={connectionName}
              onChange={(event) => setConnectionName(event.target.value)}
            />
          </div>
          {PROVIDER_CONFIG_FIELDS[integrationModal.id] ? (
            <div className="field">
              <label className="label" htmlFor="integration-config">
                {PROVIDER_CONFIG_FIELDS[integrationModal.id]!.label}
              </label>
              <input
                id="integration-config"
                className="input"
                placeholder={PROVIDER_CONFIG_FIELDS[integrationModal.id]!.placeholder}
                value={configValue}
                onChange={(event) => setConfigValue(event.target.value)}
              />
            </div>
          ) : null}
          <p className="small" style={{ marginBottom: 0 }}>
            Credentials come from the server environment. Do not paste secrets here.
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
