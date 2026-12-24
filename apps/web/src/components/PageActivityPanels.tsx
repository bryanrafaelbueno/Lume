import { type ReactNode, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import type { Block } from "../types";
import { blockTypeLabel } from "./blockLabels";
import { Icon } from "./Icon";
import { Avatar, EmptyState, ErrorBanner, errorMessage, LoadingBlock, Modal, useConfirm, useToast } from "./ui";

export function PageInsightsPanel(props: { pageId: string; onClose: () => void }) {
  const { notify } = useToast();
  const [tab, setTab] = useState<"updates" | "metrics">("updates");
  const [data, setData] = useState<{
    updates: Array<{ id: string; action: string; actorName: string | null; summary: string; createdAt: string }>;
    metrics: {
      totalViews: number;
      days: Array<{ date: string; count: number }>;
      viewers: Array<{
        userId: string;
        name: string;
        avatarIcon: string | null;
        views: number;
        lastViewedAt: string;
        isSelf: boolean;
      }>;
      createdBy: { name: string | null; at: string };
      lastEditedBy: { name: string | null; at: string };
      editors: Array<{
        userId: string;
        name: string;
        email: string;
        avatarColor: string;
        avatarIcon: string | null;
        editCount: number;
        firstEditedAt: string;
        lastEditedAt: string;
        isSelf: boolean;
      }>;
      myShareHistory: boolean;
    };
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingShare, setSavingShare] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get(`/api/pages/${props.pageId}/insights`));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.pageId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function setShareHistory(next: boolean) {
    if (!data || savingShare) return;
    setSavingShare(true);
    try {
      await api.patch(`/api/pages/${props.pageId}/insights/preferences`, { shareHistory: next });
      setData((current) => (current ? { ...current, metrics: { ...current.metrics, myShareHistory: next } } : current));
      notify(next ? "Viewing history shared with page editors." : "Viewing history hidden from page editors.");
      if (next) await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSavingShare(false);
    }
  }
  const metrics = data?.metrics ?? null;
  const maxDaily = metrics ? Math.max(1, ...metrics.days.map((day) => day.count)) : 1;
  const rangeTotal = metrics ? metrics.days.reduce((sum, day) => sum + day.count, 0) : 0;
  return (
    <Modal title="Updates and metrics" onClose={props.onClose} wide>
      <div className="tabs" role="tablist" aria-label="Page insights">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "updates"}
          className={`tab${tab === "updates" ? " active" : ""}`}
          onClick={() => setTab("updates")}
        >
          <Icon name="history" size={14} /> Updates
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "metrics"}
          className={`tab${tab === "metrics" ? " active" : ""}`}
          onClick={() => setTab("metrics")}
        >
          <Icon name="bar-chart" size={14} /> Metrics
        </button>
      </div>
      {error ? <ErrorBanner message={error} /> : null}
      {loading && !data ? <LoadingBlock /> : null}
      {data && tab === "updates" ? (
        <section aria-label="Page updates">
          {data.updates.length === 0 ? (
            <EmptyState
              title="No updates yet"
              hint="Page activity will appear here as people create and edit the page."
            />
          ) : (
            <div className="panel" style={{ padding: 0 }}>
              {data.updates.map((update) => (
                <div key={update.id} className="item-row insights-update-row">
                  <span className="insights-update-icon" aria-hidden="true">
                    <Icon name="history" size={14} />
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div>
                      <strong>{update.actorName ?? "Someone"}</strong> {update.summary}
                    </div>
                    <div className="small">{formatDate(update.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
      {data && metrics && tab === "metrics" ? (
        <section aria-label="Page metrics" className="stack" style={{ gap: 16 }}>
          <div className="insights-stat-grid">
            <div className="panel insights-stat">
              <span className="small">Total views</span>
              <strong className="insights-stat-value">{metrics.totalViews}</strong>
            </div>
            <div className="panel insights-stat">
              <span className="small">Views in the last 28 days</span>
              <strong className="insights-stat-value">{rangeTotal}</strong>
            </div>
          </div>
          <section aria-label="Views in the last 28 days">
            <div className="row-between" style={{ marginBottom: 6 }}>
              <h3 style={{ margin: 0, fontSize: "var(--text-md)" }}>Views in the last 28 days</h3>
              <span className="small">Peak: {maxDaily}</span>
            </div>
            <div
              className="insights-chart"
              role="img"
              aria-label={`Daily views for the last 28 days: ${metrics.days.map((day) => `${day.date}: ${day.count}`).join(", ")}`}
            >
              {metrics.days.map((day) => (
                <div key={day.date} className="insights-chart-day" title={`${day.date}: ${day.count} view(s)`}>
                  <div
                    className="insights-chart-bar"
                    style={{ height: `${Math.max(2, Math.round((day.count / maxDaily) * 100))}%` }}
                  />
                </div>
              ))}
            </div>
            <div className="row-between small" style={{ marginTop: 4 }}>
              <span>{metrics.days[0]?.date}</span>
              <span>{metrics.days[metrics.days.length - 1]?.date}</span>
            </div>
          </section>
          <section aria-label="Viewers">
            <h3 style={{ margin: "0 0 6px", fontSize: "var(--text-md)" }}>Viewers</h3>
            {metrics.viewers.length === 0 ? (
              <p className="small" style={{ margin: 0 }}>
                No views recorded yet. Open this page to record the first view.
              </p>
            ) : (
              <div className="panel" style={{ padding: 0 }}>
                {metrics.viewers.map((viewer) => (
                  <div key={viewer.userId} className="item-row">
                    <Avatar name={viewer.name} icon={viewer.avatarIcon} size={24} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <strong>{viewer.name}</strong>
                      {viewer.isSelf ? (
                        <span className="badge badge-muted" style={{ marginLeft: 6 }}>
                          You
                        </span>
                      ) : null}
                      <div className="small">
                        {viewer.views} view{viewer.views === 1 ? "" : "s"} · last viewed{" "}
                        {formatDate(viewer.lastViewedAt)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
          <div className="panel insights-share-row">
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>Share my viewing history</strong>
              <div className="small">
                Page editors can see your name and when you viewed this page. When off, you still appear in your own
                viewers list and views are still counted.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={metrics.myShareHistory}
              aria-label="Share my viewing history with page editors"
              className="insights-switch"
              disabled={savingShare}
              onClick={() => void setShareHistory(!metrics.myShareHistory)}
            >
              <span>{metrics.myShareHistory ? "Allowed" : "Hidden"}</span>
              <span className={`page-layout-switch${metrics.myShareHistory ? " on" : ""}`} aria-hidden="true">
                <span />
              </span>
            </button>
          </div>
          <section aria-label="Editors">
            <h3 style={{ margin: "0 0 6px", fontSize: "var(--text-md)" }}>Editors</h3>
            <div className="panel">
              <div className="row-between insights-editor-row">
                <span className="small">Created by</span>
                <span>
                  <strong>{metrics.createdBy.name ?? "Unknown"}</strong> · {formatDate(metrics.createdBy.at)}
                </span>
              </div>
              <div className="row-between insights-editor-row">
                <span className="small">Last edited by</span>
                <span>
                  <strong>{metrics.lastEditedBy.name ?? "Unknown"}</strong> · {formatDate(metrics.lastEditedBy.at)}
                </span>
              </div>
            </div>
            <div className="panel" style={{ marginTop: 8, padding: 0 }}>
              <div className="small" style={{ padding: "8px 12px 4px", fontWeight: 600 }}>
                Page editors
              </div>
              {metrics.editors.length === 0 ? (
                <p className="small" style={{ margin: 0, padding: "4px 12px 10px" }}>
                  No edits recorded yet.
                </p>
              ) : (
                <div role="list" aria-label="Page editors">
                  {metrics.editors.map((editor) => (
                    <div key={editor.userId} className="item-row" role="listitem">
                      <Avatar name={editor.name} color={editor.avatarColor} icon={editor.avatarIcon} size={24} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <strong>{editor.name}</strong>
                        <div className="small">
                          {editor.editCount} edit{editor.editCount === 1 ? "" : "s"} · first{" "}
                          {formatDate(editor.firstEditedAt)} · last {formatDate(editor.lastEditedAt)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </section>
      ) : null}
    </Modal>
  );
}

export function HistoryPanel(props: {
  pageId: string;
  canRestore: boolean;
  onClose: () => void;
  onRestored: () => void;
  renderPreview?: (blocks: Block[], title: string) => ReactNode;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [versions, setVersions] = useState<
    Array<{
      id: string;
      version: number;
      title: string;
      label: string | null;
      createdByName: string | null;
      createdAt: string;
    }>
  >([]);
  const [diff, setDiff] = useState<{
    version: number;
    versionTitle: string;
    currentTitle: string;
    added: Array<{ text: string; type?: string }>;
    removed: Array<{ text: string; type?: string }>;
    changed: Array<{ before: string; after: string; type?: string }>;
  } | null>(null);
  const [preview, setPreview] = useState<{
    version: {
      id: string;
      version: number;
      title: string;
      label: string | null;
      createdByName: string | null;
      createdAt: string;
    };
    blocks: Block[];
  } | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [diffLoadingId, setDiffLoadingId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const load = useCallback(async () => {
    const result = await api.get<{ versions: typeof versions }>(`/api/pages/${props.pageId}/versions`);
    setVersions(result.versions);
  }, [props.pageId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load().catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  async function openPreview(version: (typeof versions)[number]) {
    setPreviewLoadingId(version.id);
    try {
      const result = await api.get<{ version: typeof version; blocks: Block[] }>(
        `/api/pages/${props.pageId}/versions/${version.id}`,
      );
      setPreview(result);
      setDiff(null);
      setSelectedVersionId(version.id);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setPreviewLoadingId(null);
    }
  }
  async function openDiff(version: (typeof versions)[number]) {
    setDiffLoadingId(version.id);
    try {
      const result = await api.get<{
        version: number;
        versionTitle: string;
        currentTitle: string;
        diff: {
          added: Array<{ text: string; type?: string }>;
          removed: Array<{ text: string; type?: string }>;
          changed: Array<{ before: string; after: string; type?: string }>;
        };
      }>(`/api/pages/${props.pageId}/versions/${version.id}/diff`);
      setDiff({
        version: result.version,
        versionTitle: result.versionTitle,
        currentTitle: result.currentTitle,
        ...result.diff,
      });
      setPreview(null);
      setSelectedVersionId(version.id);
      if (
        result.versionTitle === result.currentTitle &&
        result.diff.added.length === 0 &&
        result.diff.removed.length === 0 &&
        result.diff.changed.length === 0
      ) {
        notify("This version matches the current page.");
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDiffLoadingId(null);
    }
  }
  function typeLabel(type?: string): string {
    return blockTypeLabel(type || "paragraph");
  }
  const diffTotal = diff ? diff.added.length + diff.removed.length + diff.changed.length : 0;
  return (
    <Modal title="Version history" onClose={props.onClose} wide>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          className="input"
          style={{ flex: 1 }}
          aria-label="Version label"
          placeholder="Version label (e.g. before review)"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            try {
              await api.post(`/api/pages/${props.pageId}/versions`, { label: label || undefined });
              setLabel("");
              await load();
              notify("Version saved.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Save version
        </button>
      </div>
      {preview ? (
        <section className="version-preview-panel" aria-label={`Preview version ${preview.version.version}`}>
          <div className="row-between">
            <div>
              <strong>
                Previewing version {preview.version.version} · {preview.version.title || "Untitled"}
              </strong>
              <div className="small muted">
                {preview.version.label ? `${preview.version.label} · ` : ""}
                {preview.version.createdByName ?? "System"} · {formatDate(preview.version.createdAt)}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPreview(null);
                setSelectedVersionId(null);
              }}
            >
              Close preview
            </button>
          </div>
          <div className="version-preview">
            {preview.blocks.length > 0 ? (
              props.renderPreview ? (
                props.renderPreview(preview.blocks, preview.version.title)
              ) : (
                <HistoryTextPreview blocks={preview.blocks} />
              )
            ) : (
              <p className="small muted">This version had no content blocks.</p>
            )}
          </div>
        </section>
      ) : null}
      {diff ? (
        <div className="panel version-diff-panel" aria-label={`Diff of version ${diff.version}`}>
          <div className="row-between">
            <strong>Comparing version {diff.version} with the current page</strong>
            <button type="button" className="btn btn-sm" onClick={() => setDiff(null)}>
              Close diff
            </button>
          </div>
          <div className="small muted" style={{ marginTop: 4 }}>
            {diff.added.length} added · {diff.removed.length} removed · {diff.changed.length} changed
          </div>
          <div className="version-diff-list">
            {diff.versionTitle !== diff.currentTitle ? (
              <div className="version-diff-line">
                <span className="version-diff-type">Title</span>
                <span style={{ color: "var(--color-danger-fg)" }}>
                  <Icon name="minus" size={12} /> {diff.versionTitle || "Untitled"}
                </span>{" "}
                <Icon name="arrow-right" size={12} />{" "}
                <span style={{ color: "var(--color-success-fg)" }}>
                  <Icon name="plus" size={12} /> {diff.currentTitle || "Untitled"}
                </span>
              </div>
            ) : null}
            {diff.added.map((item, index) => (
              <div key={`a${index}`} className="version-diff-line" style={{ color: "var(--color-success-fg)" }}>
                <span className="version-diff-type">{typeLabel(item.type)}</span>
                <Icon name="plus" size={12} /> {item.text || typeLabel(item.type)}
              </div>
            ))}
            {diff.removed.map((item, index) => (
              <div key={`r${index}`} className="version-diff-line" style={{ color: "var(--color-danger-fg)" }}>
                <span className="version-diff-type">{typeLabel(item.type)}</span>
                <Icon name="minus" size={12} /> {item.text || typeLabel(item.type)}
              </div>
            ))}
            {diff.changed.map((item, index) => (
              <div key={`c${index}`} className="version-diff-line">
                <span className="version-diff-type">{typeLabel(item.type)}</span>
                <span style={{ color: "var(--color-danger-fg)" }}>
                  <Icon name="minus" size={12} /> {item.before || typeLabel(item.type)}
                </span>{" "}
                <Icon name="arrow-right" size={12} />{" "}
                <span style={{ color: "var(--color-success-fg)" }}>
                  <Icon name="plus" size={12} /> {item.after || typeLabel(item.type)}
                </span>
              </div>
            ))}
            {diff.versionTitle === diff.currentTitle && diffTotal === 0 ? (
              <p className="small">No differences from the current page.</p>
            ) : null}
          </div>
        </div>
      ) : null}
      <div className="version-list">
        {versions.length === 0 ? (
          <EmptyState title="No versions yet" hint="Save a version to keep a named checkpoint." />
        ) : null}
        {versions.map((version) => (
          <div
            key={version.id}
            className={`item-row version-row${selectedVersionId === version.id ? " is-selected" : ""}`}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>
                v{version.version} · {version.title || "Untitled"}
              </strong>
              <div className="small">
                {version.label ? `${version.label} · ` : ""}
                {version.createdByName ?? "System"} · {formatDate(version.createdAt)}
              </div>
            </div>
            <div className="version-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={previewLoadingId === version.id}
                onClick={() => void openPreview(version)}
              >
                {previewLoadingId === version.id ? "Loading..." : "Preview"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={diffLoadingId === version.id}
                onClick={() => void openDiff(version)}
              >
                {diffLoadingId === version.id ? "Loading..." : "View diff"}
              </button>
              {props.canRestore ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: "Restore version",
                        message: `Restore version ${version.version}${version.title ? ` ("${version.title}")` : ""}? The current page is saved automatically before restoring.`,
                        confirmLabel: "Restore",
                      }))
                    )
                      return;
                    try {
                      await api.post(`/api/pages/${props.pageId}/versions/${version.id}/restore`, {});
                      setPreview(null);
                      setDiff(null);
                      setSelectedVersionId(null);
                      notify("Version restored.");
                      props.onRestored();
                      await load();
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Restore
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function HistoryTextPreview(props: { blocks: Block[] }) {
  const rows = props.blocks
    .map((block) => ({
      id: block.id,
      type: block.type,
      text: (block.richText ?? []).map((span) => span.text).join(""),
    }))
    .filter((row) => row.text.trim() !== "");
  if (rows.length === 0) return <p className="small muted">This version had no text content.</p>;
  return (
    <div className="stack">
      {rows.map((row) => (
        <p key={row.id} className={`history-preview-block history-preview-${row.type}`}>
          {row.text}
        </p>
      ))}
    </div>
  );
}
