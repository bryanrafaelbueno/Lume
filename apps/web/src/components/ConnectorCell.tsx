import { useEffect, useState } from "react";
import { api } from "../api";
import { Link } from "../navigation";
import type { PropertyDef } from "../types";
import { Icon } from "./Icon";
import { errorMessage, Modal, Spinner } from "./ui";

export const CONNECTOR_PROPERTY_TYPES = [
  "google_drive_file",
  "figma_file",
  "github_pull_request",
  "zendesk_ticket",
] as const;

export function isConnectorPropertyType(type: string): boolean {
  return (CONNECTOR_PROPERTY_TYPES as readonly string[]).includes(type);
}

const CONNECTOR_META: Record<string, { label: string; placeholder: string; help: string }> = {
  google_drive_file: {
    label: "Google Drive file",
    placeholder: "Search Drive files...",
    help: "Search files from the connected Google Drive integration. You can also paste any Drive file link.",
  },
  figma_file: {
    label: "Figma file",
    placeholder: "Paste a Figma file URL or key",
    help: "Enter a Figma file link/key (or configure a default file key on the Figma connection) to fetch file metadata.",
  },
  github_pull_request: {
    label: "GitHub pull request",
    placeholder: "Search pull requests...",
    help: "Searches pull requests in the repository configured on the connected GitHub integration.",
  },
  zendesk_ticket: {
    label: "Zendesk ticket",
    placeholder: "Search tickets...",
    help: "Searches tickets from the connected Zendesk integration.",
  },
};

interface ConnectorItem {
  id: string;
  title: string;
  url: string;
  subtitle?: string;
  updatedAt?: string;
}

function connectorValue(raw: unknown): { id: string; title: string; url: string } | null {
  if (typeof raw === "string" && raw.trim()) return { id: "", title: "", url: raw.trim() };
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (typeof record.url !== "string" || !record.url.trim()) return null;
    return {
      id: typeof record.id === "string" ? record.id : "",
      title: typeof record.title === "string" ? record.title : "",
      url: record.url.trim(),
    };
  }
  return null;
}

export function ConnectorCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  workspaceId: string;
  ariaLabel: string;
  onChange: (next: unknown) => void;
}) {
  const meta = CONNECTOR_META[props.property.type] ?? {
    label: props.property.name,
    placeholder: "Search external items...",
    help: "Select an item from a connected integration or paste a direct link.",
  };
  const current = connectorValue(props.value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ConnectorItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualLink, setManualLink] = useState("");
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setItems([]);
  }, [open]);

  async function search(term: string) {
    setLoading(true);
    setError(null);
    try {
      const result = await api.get<{ items: ConnectorItem[] }>(
        `/api/workspaces/${props.workspaceId}/connector-items?provider=${encodeURIComponent(props.property.type)}&query=${encodeURIComponent(term)}`,
      );
      setItems(result.items);
      if (result.items.length === 0) setError(null);
    } catch (caught) {
      setItems([]);
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  function openPicker() {
    setQuery("");
    setManualLink(current?.url ?? "");
    setOpen(true);
    void search("");
  }

  function selectItem(item: ConnectorItem) {
    props.onChange({ id: item.id, title: item.title, url: item.url });
    setOpen(false);
  }

  function applyManualLink() {
    const trimmed = manualLink.trim();
    try {
      const parsed = new URL(trimmed);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid protocol");
    } catch {
      setError("Enter a valid http(s) link.");
      return;
    }
    props.onChange(trimmed);
    setOpen(false);
  }

  async function syncCurrent() {
    if (!current || syncBusy) return;
    setSyncBusy(true);
    setError(null);
    try {
      const result = await api.post<{ item: ConnectorItem }>(
        `/api/workspaces/${props.workspaceId}/connector-items/sync`,
        { provider: props.property.type, externalId: current.id, url: current.url },
      );
      props.onChange({ id: result.item.id, title: result.item.title, url: result.item.url });
      setOpen(false);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSyncBusy(false);
    }
  }

  return (
    <>
      <div className="connector-cell">
        {current ? (
          <a
            className="connector-link"
            href={current.url}
            target="_blank"
            rel="noopener noreferrer"
            title={current.url}
          >
            <Icon name="link" size={13} />
            <span>{current.title || current.url}</span>
          </a>
        ) : (
          <span className="muted">-</span>
        )}
        {props.canEdit ? (
          <button
            type="button"
            className="icon-btn connector-cell-btn"
            aria-label={props.ariaLabel}
            title={`Select ${meta.label}`}
            onClick={openPicker}
          >
            <Icon name="plug" size={13} />
          </button>
        ) : null}
      </div>
      {open ? (
        <Modal
          title={`Select ${meta.label}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              {current ? (
                <button type="button" className="btn" disabled={syncBusy} onClick={() => void syncCurrent()}>
                  {syncBusy ? "Syncing..." : "Sync now"}
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={applyManualLink}>
                Use direct link
              </button>
            </>
          }
        >
          <div className="stack" style={{ gap: 12 }}>
            {current ? (
              <div className="connector-current">
                <span className="small muted">Current item</span>
                <a href={current.url} target="_blank" rel="noopener noreferrer">
                  {current.title || current.url}
                </a>
              </div>
            ) : null}
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor={`connector-search-${props.property.id}`}>
                Search {meta.label}
              </label>
              <div className="row" style={{ gap: 6 }}>
                <input
                  id={`connector-search-${props.property.id}`}
                  className="input"
                  aria-label="Search external items"
                  placeholder={meta.placeholder}
                  value={query}
                  disabled={loading}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void search(query);
                    }
                  }}
                />
                <button type="button" className="btn" disabled={loading} onClick={() => void search(query)}>
                  {loading ? "Searching..." : "Search"}
                </button>
              </div>
              <p className="small" style={{ margin: "4px 0 0" }}>
                {meta.help}
              </p>
            </div>
            {error ? (
              <div className="banner" role="alert" style={{ margin: 0 }}>
                {error}{" "}
                <Link to="/app/settings" onClick={() => setOpen(false)}>
                  Open Settings - Connections
                </Link>
              </div>
            ) : null}
            {loading ? (
              <div className="row" style={{ gap: 8 }}>
                <Spinner /> Searching external items...
              </div>
            ) : null}
            {!loading && !error && items.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>
                No items found. Try another search, or paste a direct link below.
              </p>
            ) : null}
            {!loading && items.length > 0 ? (
              <div className="connector-item-list" role="listbox" aria-label={`${meta.label} items`}>
                {items.map((item) => (
                  <button
                    key={`${item.id}:${item.url}`}
                    type="button"
                    role="option"
                    aria-selected={current?.url === item.url}
                    className="connector-item-option"
                    onClick={() => selectItem(item)}
                  >
                    <span className="connector-item-main">
                      <strong>{item.title}</strong>
                      <span className="small muted">
                        {item.subtitle ?? ""}
                        {item.updatedAt ? `${item.subtitle ? " · " : ""}${item.updatedAt.slice(0, 10)}` : ""}
                      </span>
                    </span>
                    <Icon name="arrow-right" size={14} />
                  </button>
                ))}
              </div>
            ) : null}
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor={`connector-direct-${props.property.id}`}>
                Or paste a direct link
              </label>
              <input
                id={`connector-direct-${props.property.id}`}
                className="input"
                aria-label="Direct link"
                placeholder="https://..."
                value={manualLink}
                onChange={(event) => setManualLink(event.target.value)}
              />
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
