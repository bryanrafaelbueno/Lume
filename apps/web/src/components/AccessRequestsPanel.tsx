import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon, PageIcon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, ErrorBanner, errorMessage, IconHeading, LoadingBlock, useConfirm, useToast } from "./ui";

interface AccessRequest {
  id: string;
  pageId: string;
  pageTitle: string;
  pageIcon: string | null;
  userId: string | null;
  userName: string;
  userEmail: string;
  message: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  resolvedAt: string | null;
}

type RequestFilter = "pending" | "history";

const LEVEL_OPTIONS = [
  { value: "view", label: "Can view", icon: "file-text" as const },
  { value: "comment", label: "Can comment", icon: "pencil" as const },
  { value: "edit", label: "Can edit", icon: "pencil" as const },
];

export function AccessRequestsPanel(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RequestFilter>("pending");
  const [levels, setLevels] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.get<{ requests: AccessRequest[] }>(
        `/api/workspaces/${props.workspaceId}/access-requests`,
      );
      setRequests(response.requests);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = useMemo(() => requests.filter((request) => request.status === "pending"), [requests]);
  const history = useMemo(() => requests.filter((request) => request.status !== "pending"), [requests]);
  const visible = filter === "pending" ? pending : history;

  async function approve(request: AccessRequest) {
    if (busyId) return;
    setBusyId(request.id);
    try {
      await api.post(`/api/access-requests/${request.id}/approve`, { level: levels[request.id] ?? "view" });
      notify(`Access granted to ${request.userName}.`);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function reject(request: AccessRequest) {
    if (busyId) return;
    const approved = await confirm({
      title: "Reject access request",
      message: `Reject the access request from ${request.userName} for "${request.pageTitle}"? They will not be able to open this page.`,
      confirmLabel: "Reject request",
      danger: true,
    });
    if (!approved) return;
    setBusyId(request.id);
    try {
      await api.post(`/api/access-requests/${request.id}/reject`, {});
      notify("Access request rejected.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack access-requests-panel">
      <IconHeading icon="inbox" style={{ fontSize: "var(--text-xl)", margin: 0 }}>
        Access requests
      </IconHeading>
      <p className="small" style={{ margin: 0 }}>
        Review requests from workspace members who need access to private pages. Approving adds them to the page's
        access list with the permission you choose.
      </p>
      <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="tabs" role="tablist" aria-label="Access request status" style={{ marginBottom: 0 }}>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "pending"}
            className={`tab${filter === "pending" ? " active" : ""}`}
            onClick={() => setFilter("pending")}
          >
            <Icon name="clock" size={14} /> Pending <span className="library-tab-count">{pending.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === "history"}
            className={`tab${filter === "history" ? " active" : ""}`}
            onClick={() => setFilter("history")}
          >
            <Icon name="history" size={14} /> History <span className="library-tab-count">{history.length}</span>
          </button>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => void load()}>
          <Icon name="refresh" size={13} /> Refresh
        </button>
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && requests.length === 0 ? <LoadingBlock /> : null}
      {!loading && !error && visible.length === 0 ? (
        <EmptyState
          title={filter === "pending" ? "No pending access requests" : "No resolved access requests"}
          hint={
            filter === "pending"
              ? "When someone asks for access to a private page, their request will appear here for review."
              : "Approved and rejected requests will appear here with their decision date."
          }
        />
      ) : null}
      {visible.length > 0 ? (
        <div className="stack access-request-list">
          {visible.map((request) => (
            <article
              key={request.id}
              className="card access-request-row"
              aria-label={`Access request from ${request.userName}`}
            >
              <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
                <div className="row" style={{ gap: 8, alignItems: "flex-start", minWidth: 0 }}>
                  <PageIcon icon={request.pageIcon ?? "file-text"} size={18} />
                  <div style={{ minWidth: 0 }}>
                    <strong>{request.pageTitle}</strong>
                    <div className="small muted">
                      {request.userName}
                      {request.userEmail ? ` · ${request.userEmail}` : ""}
                    </div>
                  </div>
                </div>
                <span
                  className={`badge ${
                    request.status === "approved"
                      ? "badge-success"
                      : request.status === "rejected"
                        ? "badge-danger"
                        : "badge-warning"
                  }`}
                >
                  {request.status === "pending" ? "Pending" : request.status === "approved" ? "Approved" : "Rejected"}
                </span>
              </div>
              <p className="access-request-message">
                {request.message || <span className="muted">No message provided.</span>}
              </p>
              <div className="row-between access-request-footer">
                <span className="small muted">
                  Requested {formatDate(request.createdAt)}
                  {request.resolvedAt ? ` · Resolved ${formatDate(request.resolvedAt)}` : ""}
                </span>
                {request.status === "pending" ? (
                  <div className="row access-request-actions">
                    <div style={{ width: 160 }}>
                      <SelectMenu
                        value={levels[request.id] ?? "view"}
                        ariaLabel={`Access level for ${request.userName}`}
                        options={LEVEL_OPTIONS}
                        onChange={(value) => setLevels((current) => ({ ...current, [request.id]: value }))}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busyId === request.id}
                      onClick={() => void approve(request)}
                    >
                      <Icon name="check" size={13} /> Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busyId === request.id}
                      onClick={() => void reject(request)}
                    >
                      <Icon name="x" size={13} /> Reject
                    </button>
                  </div>
                ) : (
                  <Link className="btn btn-sm" to={`/app/page/${request.pageId}`}>
                    Open page
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}
