import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { DateTimeField } from "./DateTimeField";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, Spinner, useConfirm, useToast } from "./ui";

const TABS = [
  ["audit", "Audit log & SIEM", "history"],
  ["analytics", "Analytics & reports", "bar-chart"],
  ["sso", "SSO / SAML", "key"],
  ["scim", "SCIM 2.0", "users"],
  ["domains", "Domains", "globe"],
  ["legal", "Legal hold", "lock"],
  ["retention", "Retention", "archive"],
  ["sessions", "Sessions", "clock"],
  ["updates", "Product updates", "mail"],
  ["compliance", "Compliance posture", "shield"],
] as const;

export function AdminPage(props: { workspaceId: string }) {
  const [tab, setTab] = useState<string>("audit");
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Administration & Security</h1>
          <p className="page-subtitle">
            Administration and security controls. Administrative actions require owner/admin role.
          </p>
        </div>
      </div>
      <div className="tabs" role="tablist" aria-label="Admin sections">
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
      {tab === "audit" ? <AuditTab workspaceId={props.workspaceId} /> : null}
      {tab === "analytics" ? <AnalyticsTab workspaceId={props.workspaceId} /> : null}
      {tab === "sso" ? <SsoTab workspaceId={props.workspaceId} /> : null}
      {tab === "scim" ? <ScimTab workspaceId={props.workspaceId} /> : null}
      {tab === "domains" ? <DomainsTab workspaceId={props.workspaceId} /> : null}
      {tab === "legal" ? <LegalHoldTab workspaceId={props.workspaceId} /> : null}
      {tab === "retention" ? <RetentionTab workspaceId={props.workspaceId} /> : null}
      {tab === "sessions" ? <SessionsTab workspaceId={props.workspaceId} /> : null}
      {tab === "updates" ? <ProductUpdatesTab workspaceId={props.workspaceId} /> : null}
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
          Verify chain integrity
        </button>
        <a
          className="btn btn-sm"
          href={`/api/workspaces/${props.workspaceId}/audit/export?format=jsonl`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Export JSONL (SIEM)
        </a>
        <a
          className="btn btn-sm"
          href={`/api/workspaces/${props.workspaceId}/audit/export?format=csv`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Export CSV
        </a>
        <span className="small">Each event is hash-chained with SHA-256 to the previous one.</span>
      </div>
      {verify ? (
        <div className={`banner ${verify.valid ? "banner-success" : "banner-error"}`}>
          {verify.valid
            ? `Chain intact: ${verify.checked} events verified.`
            : `Chain broken at ${verify.reason} (${verify.checked} verified).`}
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
                <th>Date</th>
                <th>Action</th>
                <th>Actor</th>
                <th>Resource</th>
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
          <h2 style={{ fontSize: "var(--text-lg)" }}>Saved reports</h2>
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
                notify("Report generated.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Generate report (30 days)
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
                Download JSON
              </a>
            </div>
          ))
        ) : (
          <p className="small">No reports yet.</p>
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
      notify("SSO updated.");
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
                IdP Issuer / Entity ID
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
                IdP PEM certificate/public key (leave empty to keep)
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
                SSO enabled
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.enforceSso}
                  onChange={(event) => setForm({ ...form, enforceSso: event.target.checked })}
                />{" "}
                Enforce SSO
              </label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-primary" onClick={() => void save()}>
                Save SSO
              </button>
            </div>
          </section>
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
              {info.data.scim.enabled ? "enabled" : "disabled"}
            </span>{" "}
            · Base URL: <code>{info.data.scim.baseUrl}</code>
          </p>
          <p className="small">
            SCIM 2.0 endpoints: /scim/v2/Users, /scim/v2/Groups, /scim/v2/ServiceProviderConfig, /scim/v2/Schemas,
            /scim/v2/ResourceTypes. Authentication: SCIM Bearer token.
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
                  notify("SCIM enabled; token generated only once.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Enable / generate new token
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                await api.post(`/api/workspaces/${props.workspaceId}/admin/scim/disable`, {});
                await info.reload();
              }}
            >
              Disable SCIM
            </button>
          </div>
          {token ? (
            <div className="banner">
              SCIM token (copy now): <code>{token}</code>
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
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Claim domain</h2>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1, maxWidth: 300 }}
            placeholder="company.com"
            aria-label="Domain"
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
          />
          <label className="checkbox-row">
            <input type="checkbox" checked={autoJoin} onChange={(event) => setAutoJoin(event.target.checked)} />{" "}
            Auto-join accounts from this domain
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
            Add domain
          </button>
        </div>
      </section>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : data.data.domains.length === 0 ? (
        <EmptyState title="No domains claimed" />
      ) : (
        data.data.domains.map((claim) => (
          <div key={claim.id} className="card">
            <div className="row-between">
              <strong>{claim.domain}</strong>
              <span className={`badge ${claim.verifiedAt ? "badge-success" : "badge-warning"}`}>
                {claim.verifiedAt ? `verified on ${formatDate(claim.verifiedAt)}` : "pending"}
              </span>
            </div>
            {!claim.verifiedAt ? (
              <>
                <p className="small" style={{ margin: "8px 0" }}>
                  Create the DNS TXT record <code>{claim.dnsRecord.name}</code> with value{" "}
                  <code>{claim.dnsRecord.value}</code>.
                </p>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      try {
                        await api.post(`/api/workspaces/${props.workspaceId}/admin/domains/${claim.id}/verify`, {});
                        await data.reload();
                        notify("Domain verified via DNS.");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Verify via DNS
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
  const confirm = useConfirm();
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
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New legal hold</h2>
        <div className="row">
          <input
            className="input"
            placeholder="Hold name"
            aria-label="Legal hold name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <input
            className="input"
            placeholder="Description / case"
            aria-label="Description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <div style={{ width: 190 }}>
            <SelectMenu
              value={resourceType}
              ariaLabel="Scope"
              options={[
                { value: "workspace", label: "Entire workspace", icon: "database" },
                { value: "page", label: "Specific page", icon: "file-text" },
                { value: "user", label: "User", icon: "user" },
              ]}
              onChange={setResourceType}
            />
          </div>
          {resourceType !== "workspace" ? (
            <input
              className="input"
              style={{ maxWidth: 240 }}
              placeholder={resourceType === "page" ? "Page ID" : "User ID"}
              aria-label="Resource ID"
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
            Create hold
          </button>
        </div>
      </section>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : data.data.legalHolds.length === 0 ? (
        <EmptyState title="No legal holds" hint="Active holds block permanent deletion and automatic retention." />
      ) : (
        data.data.legalHolds.map((hold) => (
          <div key={hold.id} className="card">
            <div className="row-between">
              <div>
                <strong>{hold.name}</strong>
                <div className="small">
                  {hold.resourceType} {hold.resourceId ?? ""} · created {formatDate(hold.createdAt)} ·{" "}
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
                  Export content
                </a>
                {hold.status === "active" ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: "Release legal hold",
                          message: "Release this legal hold?",
                          confirmLabel: "Release",
                          danger: true,
                        }))
                      )
                        return;
                      await api.post(`/api/workspaces/${props.workspaceId}/admin/legal-holds/${hold.id}/release`, {});
                      await data.reload();
                    }}
                  >
                    Release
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
      <h2 style={{ fontSize: "var(--text-lg)" }}>Retention policy</h2>
      <div className="grid-3">
        <div className="field">
          <label className="label" htmlFor="ret-trash">
            Trash (days)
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
            Versions (days)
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
            Audit (days)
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
              notify("Policy saved.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Save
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
              notify(`Retention executed: ${JSON.stringify(result.result)}`);
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Run now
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
      <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Active member sessions</h2>
      {data.error ? <ErrorBanner message={data.error} /> : null}
      {!data.data ? (
        <LoadingBlock />
      ) : data.data.sessions.length === 0 ? (
        <p className="small">No active sessions.</p>
      ) : (
        data.data.sessions.map((session) => (
          <div key={session.id} className="item-row">
            <div style={{ flex: 1 }}>
              <strong>{session.userName}</strong> <span className="small">({session.email})</span>
              <div className="small">
                {session.ip ?? "Unknown IP"} · {formatDate(session.createdAt)} · expires {formatDate(session.expiresAt)}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={async () => {
                try {
                  await api.delete(`/api/workspaces/${props.workspaceId}/admin/sessions/${session.id}`);
                  await data.reload();
                  notify("Session revoked.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Revoke session
            </button>
          </div>
        ))
      )}
    </section>
  );
}

function ProductUpdatesTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<{
    emailConfigured: boolean;
    campaigns: Array<{
      id: string;
      subject: string;
      body: string;
      creatorName: string | null;
      createdAt: string;
      scheduledAt: string | null;
      canceledAt: string | null;
      segment: {
        roles?: string[];
        groupIds?: string[];
        emailDomains?: string[];
        excludeUserIds?: string[];
      } | null;
      recipientCount: number;
      sentCount: number;
      failedCount: number;
      pendingCount: number;
      canceledCount: number;
    }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [groups, setGroups] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [emailDomains, setEmailDomains] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [expandedCampaignId, setExpandedCampaignId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<
    Array<{
      id: string;
      email: string;
      userName: string | null;
      status: string;
      attempts: number;
      error: string | null;
      sentAt: string | null;
    }>
  >([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const [updates, groupResponse] = await Promise.all([
        api.get<NonNullable<typeof data>>(`/api/workspaces/${props.workspaceId}/product-updates`),
        api.get<{ groups: Array<{ id: string; name: string }> }>(`/api/workspaces/${props.workspaceId}/groups`),
      ]);
      setData(updates);
      setGroups(groupResponse.groups);
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);
  useEffect(() => {
    void reload();
  }, [reload]);
  async function sendUpdate() {
    if (!subject.trim() || !body.trim() || sending) return;
    setSending(true);
    setError(null);
    setStatus(null);
    try {
      const scheduledIso = scheduledAt ? new Date(scheduledAt).toISOString() : null;
      const domains = emailDomains
        .split(/[\s,;]+/)
        .map((domain) => domain.trim().toLowerCase().replace(/^@+/, ""))
        .filter(Boolean);
      const segment = {
        ...(selectedRoles.length > 0 ? { roles: selectedRoles } : {}),
        ...(selectedGroupIds.length > 0 ? { groupIds: selectedGroupIds } : {}),
        ...(domains.length > 0 ? { emailDomains: domains } : {}),
      };
      const result = await api.post<{ campaign: { recipientCount: number; scheduledAt: string | null } }>(
        `/api/workspaces/${props.workspaceId}/product-updates`,
        {
          subject: subject.trim(),
          body: body.trim(),
          ...(scheduledIso ? { scheduledAt: scheduledIso } : {}),
          ...(Object.keys(segment).length > 0 ? { segment } : {}),
        },
      );
      setSubject("");
      setBody("");
      setScheduledAt("");
      setSelectedRoles([]);
      setSelectedGroupIds([]);
      setEmailDomains("");
      setStatus(
        result.campaign.scheduledAt
          ? `Product update scheduled for ${result.campaign.recipientCount} member(s).`
          : `Product update queued for ${result.campaign.recipientCount} member(s).`,
      );
      notify(result.campaign.scheduledAt ? "Product update scheduled." : "Product update queued.");
      await reload();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSending(false);
    }
  }
  async function loadDeliveries(campaignId: string) {
    setDeliveriesLoading(true);
    try {
      const result = await api.get<{ deliveries: typeof deliveries }>(
        `/api/workspaces/${props.workspaceId}/product-updates/${campaignId}/deliveries`,
      );
      setDeliveries(result.deliveries);
    } catch (caught) {
      setError(errorMessage(caught));
      setExpandedCampaignId(null);
      setDeliveries([]);
    } finally {
      setDeliveriesLoading(false);
    }
  }
  async function toggleDeliveries(campaignId: string) {
    if (expandedCampaignId === campaignId) {
      setExpandedCampaignId(null);
      setDeliveries([]);
      return;
    }
    setExpandedCampaignId(campaignId);
    setDeliveries([]);
    await loadDeliveries(campaignId);
  }
  async function cancelCampaign(campaign: { id: string; subject: string; pendingCount: number }) {
    const approved = await confirm({
      title: "Cancel product update",
      message: `Cancel ${campaign.pendingCount} pending delivery(ies) for "${campaign.subject}"?`,
      confirmLabel: "Cancel update",
      danger: true,
    });
    if (!approved) return;
    setError(null);
    setStatus(null);
    try {
      const result = await api.post<{ canceled: number }>(
        `/api/workspaces/${props.workspaceId}/product-updates/${campaign.id}/cancel`,
        {},
      );
      const message = `Canceled ${result.canceled} pending delivery(ies).`;
      setStatus(message);
      notify(message);
      await reload();
      if (expandedCampaignId === campaign.id) await loadDeliveries(campaign.id);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }
  async function retryFailed(campaignId: string) {
    setRetryingId(campaignId);
    setError(null);
    setStatus(null);
    try {
      const result = await api.post<{ retried: number }>(
        `/api/workspaces/${props.workspaceId}/product-updates/${campaignId}/retry`,
        {},
      );
      const message = `Retry queued for ${result.retried} delivery(ies).`;
      setStatus(message);
      notify(message);
      await reload();
      if (expandedCampaignId === campaignId) await loadDeliveries(campaignId);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRetryingId(null);
    }
  }
  if (loading) return <LoadingBlock />;
  if (!data) return error ? <ErrorBanner message={error} /> : <LoadingBlock />;
  return (
    <div className="stack">
      <section className="card stack">
        <div>
          <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 4 }}>Send product update</h2>
          <p className="small" style={{ margin: 0 }}>
            Send an email announcement about new features to workspace members who enabled Product updates and
            announcements in their notification settings. Delivery runs through the server email queue.
          </p>
        </div>
        {!data.emailConfigured ? (
          <div className="banner" role="status">
            Email delivery is not configured on this server.
          </div>
        ) : null}
        {error ? <ErrorBanner message={error} /> : null}
        <div className="field">
          <label className="label" htmlFor="product-update-subject">
            Subject
          </label>
          <input
            id="product-update-subject"
            className="input"
            aria-label="Product update subject"
            placeholder="What's new in Lume"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="product-update-message">
            Message
          </label>
          <textarea
            id="product-update-message"
            className="textarea"
            rows={6}
            aria-label="Product update message"
            placeholder="Describe the new features and improvements..."
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </div>
        <div className="field">
          <span className="label">Schedule for (optional)</span>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <DateTimeField
              id="product-update-schedule"
              value={scheduledAt || null}
              onChange={setScheduledAt}
              ariaLabel="Schedule for"
            />
            {scheduledAt ? (
              <button type="button" className="btn btn-sm" onClick={() => setScheduledAt("")}>
                Clear schedule
              </button>
            ) : null}
            <span className="small muted">
              {scheduledAt
                ? "Deliveries are held until the selected time."
                : "Leave empty to send on the next job tick."}
            </span>
          </div>
        </div>
        <div className="field">
          <span className="label">Audience segment (optional)</span>
          <p className="small muted" style={{ marginTop: 0 }}>
            Leave everything empty to reach every opted-in member. Selected filters combine with AND.
          </p>
          <fieldset
            aria-label="Audience roles"
            style={{ border: "1px solid var(--color-border-subtle)", borderRadius: 8, padding: 10, marginBottom: 8 }}
          >
            <legend className="label">Roles</legend>
            <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
              {(
                [
                  ["owner", "Owner"],
                  ["admin", "Admin"],
                  ["member", "Member"],
                  ["restricted", "Restricted"],
                  ["guest", "Guest"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="checkbox-row" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={selectedRoles.includes(value)}
                    onChange={(event) =>
                      setSelectedRoles((current) =>
                        event.target.checked ? [...current, value] : current.filter((role) => role !== value),
                      )
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {groups.length > 0 ? (
            <fieldset
              aria-label="Audience groups"
              style={{ border: "1px solid var(--color-border-subtle)", borderRadius: 8, padding: 10, marginBottom: 8 }}
            >
              <legend className="label">Groups (match any)</legend>
              <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
                {groups.map((group) => (
                  <label key={group.id} className="checkbox-row" style={{ margin: 0 }}>
                    <input
                      type="checkbox"
                      checked={selectedGroupIds.includes(group.id)}
                      onChange={(event) =>
                        setSelectedGroupIds((current) =>
                          event.target.checked ? [...current, group.id] : current.filter((id) => id !== group.id),
                        )
                      }
                    />
                    {group.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="field" style={{ marginBottom: 0 }}>
            <label className="label" htmlFor="product-update-domains">
              Email domains
            </label>
            <input
              id="product-update-domains"
              className="input"
              aria-label="Audience email domains"
              placeholder="example.com, partner.org"
              value={emailDomains}
              onChange={(event) => setEmailDomains(event.target.value)}
            />
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              Only opted-in members whose email domain matches one of these values.
            </p>
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!data.emailConfigured || sending || !subject.trim() || !body.trim()}
            onClick={() => void sendUpdate()}
          >
            {sending ? <Spinner /> : <Icon name="mail" size={14} />} Send product update
          </button>
          {status ? (
            <span className="small" role="status">
              {status}
            </span>
          ) : null}
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Sent updates</h2>
        {data.campaigns.length === 0 ? (
          <EmptyState
            title="No product updates sent yet"
            hint="Queued announcements will appear here with delivery counts."
          />
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {data.campaigns.map((campaign) => (
              <div key={campaign.id} className="item-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong>{campaign.subject}</strong>
                  <div className="small muted">
                    {formatDate(campaign.createdAt)}
                    {campaign.scheduledAt ? ` · Scheduled for ${formatDate(campaign.scheduledAt)}` : ""}
                    {campaign.canceledAt ? ` · Canceled ${formatDate(campaign.canceledAt)}` : ""}
                    {campaign.creatorName ? ` · ${campaign.creatorName}` : ""}
                  </div>
                  {campaign.segment ? (
                    <div className="small muted">
                      Audience:{" "}
                      {[
                        campaign.segment.roles?.length ? `roles ${campaign.segment.roles.join(", ")}` : null,
                        campaign.segment.groupIds?.length
                          ? `groups ${campaign.segment.groupIds
                              .map((id) => groups.find((group) => group.id === id)?.name ?? id)
                              .join(", ")}`
                          : null,
                        campaign.segment.emailDomains?.length
                          ? `domains ${campaign.segment.emailDomains.join(", ")}`
                          : null,
                        campaign.segment.excludeUserIds?.length
                          ? `${campaign.segment.excludeUserIds.length} excluded`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  ) : null}
                  <p className="small" style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>
                    {campaign.body}
                  </p>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {campaign.failedCount > 0 && !campaign.canceledAt ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!data.emailConfigured || retryingId === campaign.id}
                        aria-label={`Retry failed deliveries for ${campaign.subject}`}
                        onClick={() => void retryFailed(campaign.id)}
                      >
                        {retryingId === campaign.id ? <Spinner /> : <Icon name="refresh" size={13} />} Retry failed
                      </button>
                    ) : null}
                    {campaign.pendingCount > 0 && !campaign.canceledAt ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={`Cancel product update ${campaign.subject}`}
                        onClick={() => void cancelCampaign(campaign)}
                      >
                        <Icon name="x" size={13} /> Cancel update
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={
                        expandedCampaignId === campaign.id
                          ? `Hide deliveries for ${campaign.subject}`
                          : `View deliveries for ${campaign.subject}`
                      }
                      onClick={() => void toggleDeliveries(campaign.id)}
                    >
                      <Icon name="list" size={13} />{" "}
                      {expandedCampaignId === campaign.id ? "Hide deliveries" : "View deliveries"}
                    </button>
                  </div>
                  {expandedCampaignId === campaign.id ? (
                    <div style={{ marginTop: 8 }}>
                      {deliveriesLoading ? (
                        <p className="small">Loading deliveries...</p>
                      ) : deliveries.length === 0 ? (
                        <p className="small">No deliveries found.</p>
                      ) : (
                        <div className="stack" style={{ gap: 4 }}>
                          {deliveries.map((delivery) => (
                            <div
                              key={delivery.id}
                              className="small"
                              style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}
                            >
                              <span>
                                {delivery.userName ? `${delivery.userName} (${delivery.email})` : delivery.email}
                              </span>
                              <span className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                                <span
                                  className={`badge ${
                                    delivery.status === "sent"
                                      ? "badge-success"
                                      : delivery.status === "failed"
                                        ? "badge-danger"
                                        : "badge-muted"
                                  }`}
                                >
                                  {delivery.status}
                                </span>
                                {delivery.error ? <span className="muted">{delivery.error}</span> : null}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <span className="badge badge-muted">{campaign.recipientCount} recipient(s)</span>
                  {campaign.scheduledAt && campaign.pendingCount > 0 && !campaign.canceledAt ? (
                    <span className="badge badge-muted">Scheduled</span>
                  ) : null}
                  <span className="badge badge-success">{campaign.sentCount} sent</span>
                  {campaign.pendingCount > 0 ? (
                    <span className="badge badge-muted">{campaign.pendingCount} pending</span>
                  ) : null}
                  {campaign.failedCount > 0 ? (
                    <span className="badge badge-danger">{campaign.failedCount} failed</span>
                  ) : null}
                  {campaign.canceledCount > 0 ? (
                    <span className="badge badge-muted">{campaign.canceledCount} canceled</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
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
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Technical controls</h2>
        <pre className="code-block">{JSON.stringify(data.data.posture, null, 2)}</pre>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Certifications (honest statement)</h2>
        <pre className="code-block">{JSON.stringify(data.data.certifications, null, 2)}</pre>
      </section>
    </div>
  );
}
