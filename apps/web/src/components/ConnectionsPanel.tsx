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

  const load = useCallback(async () => {
    try {
      const [catalogResult, connectionResult, aiResult] = await Promise.all([
        api.get<{ providers: IntegrationProvider[] }>("/api/integrations/catalog"),
        api.get<{ connections: IntegrationConnection[] }>(`/api/workspaces/${props.workspaceId}/integrations`),
        api.get<{ connectors: AiConnector[]; providers?: AiProviderInfo[] }>(
          `/api/workspaces/${props.workspaceId}/ai/connectors`,
        ),
      ]);
      setCatalog(catalogResult.providers);
      setConnections(connectionResult.connections);
      setAiConnectors(aiResult.connectors);
      setAiProviders(aiResult.providers ?? []);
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
