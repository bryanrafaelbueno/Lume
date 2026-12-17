import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Icon } from "./Icon";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, useToast } from "./ui";

const TABS = [
  ["audit", "Audit log & SIEM"],
  ["analytics", "Analytics & relatórios"],
  ["sso", "SSO / SAML"],
  ["scim", "SCIM 2.0"],
  ["domains", "Domínios"],
  ["legal", "Legal hold"],
  ["retention", "Retenção"],
  ["sessions", "Sessões"],
  ["compliance", "Postura de compliance"],
] as const;

export function AdminPage(props: { workspaceId: string }) {
  const [tab, setTab] = useState<string>("audit");
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Administração & Segurança</h1>
          <p className="page-subtitle">
            Controles enterprise da edição open source. Ações administrativas exigem papel owner/admin.
          </p>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Seções administrativas">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`tab${tab === id ? " active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "audit" ? <AuditTab workspaceId={props.workspaceId} /> : null}
      {tab === "analytics" ? <AnalyticsTab workspaceId={props.workspaceId} /> : null}
      {tab === "sso" ? <SsoTab workspaceId={props.workspaceId} /> : null}
      {tab === "scim" ? <ScimTab workspaceId={props.workspaceId} /> : null}
      {tab === "domains" ? <DomainsTab workspaceId={props.workspaceId} /> : null}
      {tab === "legal" ? <LegalHoldTab workspaceId={props.workspaceId} /> : null}
      {tab === "retention" ? <RetentionTab workspaceId={props.workspaceId} /> : null}
      {tab === "sessions" ? <SessionsTab workspaceId={props.workspaceId} /> : null}
      {tab === "compliance" ? <ComplianceTab workspaceId={props.workspaceId} /> : null}
    </div>
  );
}

function useAdminLoad<T>(path: string): {
  data: T | null;
  error: string | null;
  reload: () => Promise<void>;
} {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get<T>(path));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

function AuditTab(props: { workspaceId: string }) {
  const data = useAdminLoad<{
    events: Array<{
      id: string;
      action: string;
      actorName: string | null;
      actorType: string;
      resourceType: string;
      resourceId: string;
      createdAt: string;
      eventHash: string | null;
    }>;
  }>(`/api/workspaces/${props.workspaceId}/audit?limit=100`);
  const [verify, setVerify] = useState<{ valid: boolean; checked: number; reason?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={async () => {
            try {
              setVerify(
                await api.get<{ valid: boolean; checked: number; reason?: string }>(
                  `/api/workspaces/${props.workspaceId}/audit/verify`,
                ),
              );
            } catch (caught) {
              setError(errorMessage(caught));
            }
          }}
        >
          Verificar integridade da cadeia
        </button>
        <a
          className="btn btn-sm"
          href={`/api/workspaces/${props.workspaceId}/audit/export?format=jsonl`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Exportar JSONL (SIEM)
        </a>
        <a
          className="btn btn-sm"
          href={`/api/workspaces/${props.workspaceId}/audit/export?format=csv`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Exportar CSV
        </a>
        <span className="small">Cada evento é encadeado por hash SHA-256 ao anterior.</span>
      </div>
      {verify ? (
        <div className={`banner ${verify.valid ? "banner-success" : "banner-error"}`}>
          {verify.valid
            ? `Cadeia íntegra: ${verify.checked} eventos verificados.`
            : `Cadeia violada em ${verify.reason} (${verify.checked} verificados).`}
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} /> : null}
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : (
        <div className="table-scroll">
          <table className="table-simple">
            <thead>
              <tr>
                <th>Data</th>
                <th>Ação</th>
                <th>Ator</th>
                <th>Recurso</th>
                <th>Hash</th>
              </tr>
            </thead>
            <tbody>
              {data.data.events.map((event) => (
                <tr key={event.id}>
                  <td>{formatDate(event.createdAt)}</td>
                  <td>
                    <strong>{event.action}</strong>
                  </td>
                  <td>{event.actorName ?? event.actorType}</td>
                  <td>
                    {event.resourceType} {event.resourceId.slice(-8)}
                  </td>
                  <td>
                    <code className="small">{event.eventHash?.slice(0, 12) ?? "-"}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AnalyticsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const analytics = useAdminLoad<Record<string, unknown>>(`/api/workspaces/${props.workspaceId}/admin/analytics`);
  const reports = useAdminLoad<{
    reports: Array<{
      id: string;
      type: string;
      periodStart: string;
      periodEnd: string;
      createdAt: string;
      downloadUrl: string;
    }>;
  }>(`/api/workspaces/${props.workspaceId}/admin/analytics/reports`);
  return (
    <div className="stack">
      {analytics.error ? <ErrorBanner message={analytics.error} /> : null}
      {!analytics.data ? (
        <LoadingBlock />
      ) : (
        <div className="grid-3">
          {[
            "members",
            "activeUsers",
            "guests",
            "pages",
            "blocks",
            "databases",
            "records",
            "comments",
            "aiSessions",
            "automationRuns",
            "auditEvents",
            "storageBytes",
          ].map((key) => (
            <div key={key} className="stat-card">
              <div className="stat-label">{key}</div>
              <div className="stat-value">{String(analytics.data![key] ?? 0)}</div>
            </div>
          ))}
        </div>
      )}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <h2 style={{ fontSize: "var(--text-lg)" }}>Relatórios salvos</h2>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={async () => {
              try {
                const end = new Date();
                const start = new Date(end.getTime() - 30 * 86_400_000);
                await api.post(`/api/workspaces/${props.workspaceId}/admin/analytics/reports`, {
                  type: "usage",
                  periodStart: start.toISOString(),
                  periodEnd: end.toISOString(),
                });
                await reports.reload();
                notify("Relatório gerado.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Gerar relatório (30 dias)
          </button>
        </div>
        {reports.data?.reports.length ? (
          reports.data.reports.map((report) => (
            <div key={report.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{report.type}</strong>
                <div className="small">
                  {formatDate(report.periodStart)} <Icon name="arrow-right" size={13} /> {formatDate(report.periodEnd)}
                </div>
              </div>
              <a className="btn btn-sm" href={report.downloadUrl} target="_blank" rel="noopener noreferrer">
                Baixar JSON
              </a>
            </div>
          ))
        ) : (
          <p className="small">Nenhum relatório ainda.</p>
        )}
      </section>
    </div>
  );
}

function SsoTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const info = useAdminLoad<{
    sso: {
      provider: string;
      entityId: string | null;
      ssoUrl: string | null;
      certificateConfigured: boolean;
      enabled: boolean;
      enforceSso: boolean;
      metadata: Record<string, unknown>;
    } | null;
    serviceProvider: { entityId: string; acsUrl: string; metadataUrl: string };
  }>(`/api/workspaces/${props.workspaceId}/admin/sso`);
  const [form, setForm] = useState({
    entityId: "",
    ssoUrl: "",
    certificate: "",
    enabled: true,
    enforceSso: false,
  });
  const [testResult, setTestResult] = useState<{ samlResponse: string; acsUrl: string } | null>(null);
  const [testEmail, setTestEmail] = useState("");
  useEffect(() => {
    if (info.data?.sso)
      setForm({
        entityId: info.data.sso.entityId ?? "",
        ssoUrl: info.data.sso.ssoUrl ?? "",
        certificate: "",
        enabled: info.data.sso.enabled,
        enforceSso: info.data.sso.enforceSso,
      });
  }, [info.data]);
  async function save() {
    try {
      await api.put(`/api/workspaces/${props.workspaceId}/admin/sso`, {
        provider: "saml",
        entityId: form.entityId || null,
        ssoUrl: form.ssoUrl || null,
        certificate: form.certificate || null,
        enabled: form.enabled,
        enforceSso: form.enforceSso,
      });
      await info.reload();
      notify("SSO atualizado.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <div className="stack">
      {info.error ? <ErrorBanner message={info.error} /> : null}
      {!info.data ? (
        <LoadingBlock />
      ) : (
        <>
          <section className="card">
            <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Service Provider (SP)</h2>
            <div className="code-block">
              Entity ID: {info.data.serviceProvider.entityId}
              {"\n"}ACS URL: {info.data.serviceProvider.acsUrl}
              {"\n"}Metadata: {window.location.origin}
              {info.data.serviceProvider.metadataUrl}
            </div>
          </section>
          <section className="card">
            <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Identity Provider (SAML 2.0)</h2>
            <div className="field">
              <label className="label" htmlFor="sso-entity">
                Issuer / Entity ID do IdP
              </label>
              <input
                id="sso-entity"
                className="input"
                value={form.entityId}
                onChange={(event) => setForm({ ...form, entityId: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="sso-url">
                SSO URL (Redirect/Post)
              </label>
              <input
                id="sso-url"
                className="input"
                value={form.ssoUrl}
                onChange={(event) => setForm({ ...form, ssoUrl: event.target.value })}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="sso-cert">
                Certificado/chave pública PEM do IdP (deixe vazio para manter)
              </label>
              <textarea
                id="sso-cert"
                className="textarea"
                value={form.certificate}
                onChange={(event) => setForm({ ...form, certificate: event.target.value })}
              />
            </div>
            <div className="row">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(event) => setForm({ ...form, enabled: event.target.checked })}
                />{" "}
                SSO habilitado
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.enforceSso}
                  onChange={(event) => setForm({ ...form, enforceSso: event.target.checked })}
                />{" "}
                Exigir SSO
              </label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-primary" onClick={() => void save()}>
                Salvar SSO
              </button>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  try {
                    await api.post(`/api/workspaces/${props.workspaceId}/admin/sso/configure-test-idp`, {});
                    await info.reload();
                    notify("IdP de teste configurado (somente dev/test).");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Configurar IdP de teste
              </button>
              <a
                className="btn btn-ghost"
                href={`/api/auth/sso/${encodeURIComponent(window.localStorage.getItem("lume_workspace_slug") ?? "")}/start`}
                onClick={(event) => event.preventDefault()}
              >
                Login SSO via /api/auth/sso/:slug/start
              </a>
            </div>
          </section>
          {info.data.sso?.metadata?.testMode === true ? (
            <section className="card">
              <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Testar asserção SAML assinada</h2>
              <div className="row">
                <input
                  className="input"
                  style={{ maxWidth: 260 }}
                  type="email"
                  placeholder="email@exemplo.com"
                  aria-label="E-mail da asserção de teste"
                  value={testEmail}
                  onChange={(event) => setTestEmail(event.target.value)}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={!testEmail.trim()}
                  onClick={async () => {
                    try {
                      setTestResult(
                        await api.post<{ samlResponse: string; acsUrl: string }>(
                          `/api/workspaces/${props.workspaceId}/admin/sso/test-assertion`,
                          { email: testEmail },
                        ),
                      );
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Gerar SAMLResponse
                </button>
              </div>
              {testResult ? (
                <>
                  <p className="small" style={{ marginTop: 8 }}>
                    ACS: {testResult.acsUrl}
                  </p>
                  <textarea
                    className="textarea"
                    style={{ marginTop: 6 }}
                    readOnly
                    value={testResult.samlResponse}
                    aria-label="SAMLResponse de teste"
                  />
                  <p className="small">
                    Envie via POST application/x-www-form-urlencoded: SAMLResponse=&lt;valor acima&gt;&amp;RelayState=
                    {props.workspaceId}
                  </p>
                </>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

function ScimTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const info = useAdminLoad<{ scim: { enabled: boolean; configured: boolean; baseUrl: string } }>(
    `/api/workspaces/${props.workspaceId}/admin/scim`,
  );
  const [token, setToken] = useState<string | null>(null);
  return (
    <section className="card stack">
      {info.error ? <ErrorBanner message={info.error} /> : null}
      {!info.data ? (
        <LoadingBlock />
      ) : (
        <>
          <p>
            Status:{" "}
            <span className={`badge ${info.data.scim.enabled ? "badge-success" : "badge-muted"}`}>
              {info.data.scim.enabled ? "habilitado" : "desabilitado"}
            </span>{" "}
            · Base URL: <code>{info.data.scim.baseUrl}</code>
          </p>
          <p className="small">
            Endpoints SCIM 2.0: /scim/v2/Users, /scim/v2/Groups, /scim/v2/ServiceProviderConfig, /scim/v2/Schemas,
            /scim/v2/ResourceTypes. Autenticação: Bearer token SCIM.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                try {
                  const result = await api.post<{ token: string }>(
                    `/api/workspaces/${props.workspaceId}/admin/scim/enable`,
                    {},
                  );
                  setToken(result.token);
                  await info.reload();
                  notify("SCIM habilitado; token gerado uma única vez.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Habilitar / gerar novo token
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                await api.post(`/api/workspaces/${props.workspaceId}/admin/scim/disable`, {});
                await info.reload();
              }}
            >
              Desabilitar SCIM
            </button>
          </div>
          {token ? (
            <div className="banner">
              Token SCIM (copie agora): <code>{token}</code>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function DomainsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const data = useAdminLoad<{
    domains: Array<{
      id: string;
      domain: string;
      verifiedAt: string | null;
      autoJoin: boolean;
      verificationToken: string;
      dnsRecord: { type: string; name: string; value: string };
    }>;
  }>(`/api/workspaces/${props.workspaceId}/admin/domains`);
  const [domain, setDomain] = useState("");
  const [autoJoin, setAutoJoin] = useState(false);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Reivindicar domínio</h2>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, maxWidth: 300 }}
            placeholder="empresa.com"
            aria-label="Domínio"
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
          />
          <label className="checkbox-row">
            <input type="checkbox" checked={autoJoin} onChange={(event) => setAutoJoin(event.target.checked)} /> Entrada
            automática de contas do domínio
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!domain.trim()}
            onClick={async () => {
              try {
                await api.post(`/api/workspaces/${props.workspaceId}/admin/domains`, {
                  domain,
                  autoJoin,
                });
                setDomain("");
                await data.reload();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Adicionar domínio
          </button>
        </div>
      </section>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : data.data.domains.length === 0 ? (
        <EmptyState title="Nenhum domínio reivindicado" />
      ) : (
        data.data.domains.map((claim) => (
          <div key={claim.id} className="card">
            <div className="row-between">
              <strong>{claim.domain}</strong>
              <span className={`badge ${claim.verifiedAt ? "badge-success" : "badge-warning"}`}>
                {claim.verifiedAt ? `verificado em ${formatDate(claim.verifiedAt)}` : "pendente"}
              </span>
            </div>
            {!claim.verifiedAt ? (
              <>
                <p className="small" style={{ margin: "8px 0" }}>
                  Crie o registro DNS TXT <code>{claim.dnsRecord.name}</code> com valor{" "}
                  <code>{claim.dnsRecord.value}</code>.
                </p>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      try {
                        await api.post(`/api/workspaces/${props.workspaceId}/admin/domains/${claim.id}/verify`, {
                          sandbox: false,
                        });
                        await data.reload();
                        notify("Domínio verificado via DNS.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Verificar via DNS
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.post(`/api/workspaces/${props.workspaceId}/admin/domains/${claim.id}/verify`, {
                          sandbox: true,
                        });
                        await data.reload();
                        notify("Domínio verificado em modo sandbox.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Verificar sandbox (dev)
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ))
      )}
    </div>
  );
}

function LegalHoldTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const data = useAdminLoad<{
    legalHolds: Array<{
      id: string;
      name: string;
      description: string;
      resourceType: string;
      resourceId: string | null;
      status: string;
      createdAt: string;
      releasedAt: string | null;
    }>;
  }>(`/api/workspaces/${props.workspaceId}/admin/legal-holds`);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [resourceType, setResourceType] = useState("workspace");
  const [resourceId, setResourceId] = useState("");
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Novo legal hold</h2>
        <div className="row">
          <input
            className="input"
            placeholder="Nome do hold"
            aria-label="Nome do legal hold"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <input
            className="input"
            placeholder="Descrição / caso"
            aria-label="Descrição"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Escopo"
            value={resourceType}
            onChange={(event) => setResourceType(event.target.value)}
          >
            <option value="workspace">Workspace inteiro</option>
            <option value="page">Página específica</option>
            <option value="user">Usuário</option>
          </select>
          {resourceType !== "workspace" ? (
            <input
              className="input"
              style={{ maxWidth: 240 }}
              placeholder={resourceType === "page" ? "ID da página" : "ID do usuário"}
              aria-label="ID do recurso"
              value={resourceId}
              onChange={(event) => setResourceId(event.target.value)}
            />
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!name.trim() || (resourceType !== "workspace" && !resourceId.trim())}
            onClick={async () => {
              try {
                await api.post(`/api/workspaces/${props.workspaceId}/admin/legal-holds`, {
                  name,
                  description,
                  resourceType,
                  resourceId: resourceType === "workspace" ? null : resourceId.trim(),
                });
                setName("");
                setDescription("");
                setResourceId("");
                await data.reload();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Criar hold
          </button>
        </div>
      </section>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : data.data.legalHolds.length === 0 ? (
        <EmptyState
          title="Nenhum legal hold"
          hint="Holds ativos bloqueiam exclusão permanente e retenção automática."
        />
      ) : (
        data.data.legalHolds.map((hold) => (
          <div key={hold.id} className="card">
            <div className="row-between">
              <div>
                <strong>{hold.name}</strong>
                <div className="small">
                  {hold.resourceType} {hold.resourceId ?? ""} · criado {formatDate(hold.createdAt)} ·{" "}
                  <span className={`badge ${hold.status === "active" ? "badge-warning" : "badge-success"}`}>
                    {hold.status}
                  </span>
                </div>
              </div>
              <div className="row">
                <a
                  className="btn btn-sm"
                  href={`/api/workspaces/${props.workspaceId}/admin/legal-holds/${hold.id}/export`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Exportar conteúdo
                </a>
                {hold.status === "active" ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (!window.confirm("Liberar legal hold?")) return;
                      await api.post(`/api/workspaces/${props.workspaceId}/admin/legal-holds/${hold.id}/release`, {});
                      await data.reload();
                    }}
                  >
                    Liberar
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function RetentionTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const data = useAdminLoad<{
    retention: { trashDays: number; versionsDays: number; auditDays: number };
  }>(`/api/workspaces/${props.workspaceId}/admin/retention`);
  const [form, setForm] = useState({ trashDays: 30, versionsDays: 30, auditDays: 90 });
  useEffect(() => {
    if (data.data) setForm(data.data.retention);
  }, [data.data]);
  return (
    <section className="card stack">
      {data.error ? <ErrorBanner message={data.error} /> : null}
      <h2 style={{ fontSize: "var(--text-lg)" }}>Política de retenção</h2>
      <div className="grid-3">
        <div className="field">
          <label className="label" htmlFor="ret-trash">
            Lixeira (dias)
          </label>
          <input
            id="ret-trash"
            className="input"
            type="number"
            min={1}
            value={form.trashDays}
            onChange={(event) => setForm({ ...form, trashDays: Number(event.target.value) })}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="ret-versions">
            Versões (dias)
          </label>
          <input
            id="ret-versions"
            className="input"
            type="number"
            min={1}
            value={form.versionsDays}
            onChange={(event) => setForm({ ...form, versionsDays: Number(event.target.value) })}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="ret-audit">
            Auditoria (dias)
          </label>
          <input
            id="ret-audit"
            className="input"
            type="number"
            min={7}
            value={form.auditDays}
            onChange={(event) => setForm({ ...form, auditDays: Number(event.target.value) })}
          />
        </div>
      </div>
      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            try {
              await api.put(`/api/workspaces/${props.workspaceId}/admin/retention`, form);
              await data.reload();
              notify("Política salva.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Salvar
        </button>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              const result = await api.post<{ result: Record<string, number> }>(
                `/api/workspaces/${props.workspaceId}/admin/retention/run`,
                {},
              );
              notify(`Retenção executada: ${JSON.stringify(result.result)}`);
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Executar agora
        </button>
      </div>
    </section>
  );
}

function SessionsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const data = useAdminLoad<{
    sessions: Array<{
      id: string;
      userId: string;
      userName: string;
      email: string;
      ip: string | null;
      userAgent: string | null;
      createdAt: string;
      expiresAt: string;
    }>;
  }>(`/api/workspaces/${props.workspaceId}/admin/sessions`);
  return (
    <section className="card">
      <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Sessões ativas de membros</h2>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : data.data.sessions.length === 0 ? (
        <p className="small">Nenhuma sessão ativa.</p>
      ) : (
        data.data.sessions.map((session) => (
          <div key={session.id} className="item-row">
            <div style={{ flex: 1 }}>
              <strong>{session.userName}</strong> <span className="small">({session.email})</span>
              <div className="small">
                {session.ip ?? "IP desconhecido"} · {formatDate(session.createdAt)} · expira{" "}
                {formatDate(session.expiresAt)}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={async () => {
                try {
                  await api.delete(`/api/workspaces/${props.workspaceId}/admin/sessions/${session.id}`);
                  await data.reload();
                  notify("Sessão revogada.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Revogar sessão
            </button>
          </div>
        ))
      )}
    </section>
  );
}

function ComplianceTab(props: { workspaceId: string }) {
  const data = useAdminLoad<{
    edition: string;
    posture: Record<string, unknown>;
    certifications: Record<string, string>;
    disclaimer: string;
    generatedAt: string;
  }>(`/api/workspaces/${props.workspaceId}/admin/compliance`);
  if (data.error) return <ErrorBanner message={data.error} />;
  if (!data.data) return <LoadingBlock />;
  return (
    <div className="stack">
      <div className="banner">{data.data.disclaimer}</div>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Controles técnicos</h2>
        <pre className="code-block">{JSON.stringify(data.data.posture, null, 2)}</pre>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Certificações (declaração honesta)</h2>
        <pre className="code-block">{JSON.stringify(data.data.certifications, null, 2)}</pre>
      </section>
    </div>
  );
}
