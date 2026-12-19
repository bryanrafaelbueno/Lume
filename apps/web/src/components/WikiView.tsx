import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link, navigate } from "../navigation";
import type { DatabaseBundle, PropertyDef, RecordRow } from "../types";
import { Icon, PageIcon } from "./Icon";
import { MultiSelectCell } from "./MultiSelectCell";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock, useToast } from "./ui";
import { VerificationCell } from "./VerificationCell";

export interface WikiInfo {
  databaseId: string;
  dataSourceId: string;
  allPagesViewId: string;
  ownedByViewId: string;
}

interface WikiQueryResult {
  records: RecordRow[];
}

function wikiValueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map((item) => wikiValueText(item)).join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.name === "string") return record.name;
    if (typeof record.start === "string") return record.start;
    if (record.state === "verified") return "Verified";
    if (record.state === "unverified") return "Unverified";
  }
  return String(value);
}

export function WikiView(props: {
  pageId: string;
  workspaceId: string;
  userId: string;
  wiki: WikiInfo;
  scope: "all" | "mine";
  canEdit: boolean;
}) {
  const { notify } = useToast();
  const [bundle, setBundle] = useState<DatabaseBundle | null>(null);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const viewId = props.scope === "mine" ? props.wiki.ownedByViewId : props.wiki.allPagesViewId;

  const load = useCallback(async () => {
    setError(null);
    try {
      const [databaseResponse, queryResponse] = await Promise.all([
        api.get<{ database: DatabaseBundle }>(`/api/databases/${props.wiki.databaseId}`),
        api.get<WikiQueryResult>(`/api/views/${viewId}/query?limit=100`),
      ]);
      setBundle(databaseResponse.database);
      setRecords(queryResponse.records ?? []);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.wiki.databaseId, viewId]);

  useEffect(() => {
    setSearch("");
    void load();
  }, [load]);

  const properties = useMemo(
    () => bundle?.dataSources.find((source) => source.id === props.wiki.dataSourceId)?.properties ?? [],
    [bundle, props.wiki.dataSourceId],
  );
  const titleProperty = properties.find((property) => property.type === "title");
  const ownerProperty = properties.find((property) => property.name === "Owner" && property.type === "people");
  const verificationProperty = properties.find(
    (property) => property.name === "Verification" && property.type === "verification",
  );
  const titleOf = useCallback(
    (record: RecordRow) =>
      (titleProperty
        ? wikiValueText(record.properties[titleProperty.name])
        : wikiValueText(record.properties[Object.keys(record.properties)[0] ?? ""])) || "Untitled",
    [titleProperty],
  );
  const term = search.trim().toLowerCase();
  const visibleRecords = term
    ? records.filter((record) => {
        const haystack = [
          titleOf(record),
          ...properties.map((property) => wikiValueText(record.properties[property.name])),
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(term);
      })
    : records;

  async function updateProperty(record: RecordRow, property: PropertyDef, value: unknown) {
    try {
      await api.patch(`/api/records/${record.id}`, { properties: { [property.name]: value } });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function createWikiPage() {
    if (!props.canEdit || creating) return;
    setCreating(true);
    try {
      const result = await api.post<{ page: { id: string; title: string } }>(
        `/api/pages/${encodeURIComponent(props.pageId)}/wiki/pages`,
        { title: "Untitled" },
      );
      notify("Wiki page created.");
      navigate(`/app/page/${result.page.id}`);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setCreating(false);
    }
  }

  if (loading && !bundle) return <LoadingBlock />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  return (
    <section className="wiki-view" aria-label={props.scope === "mine" ? "Pages I own" : "All pages"}>
      <div className="row-between wiki-view-toolbar">
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <strong>{props.scope === "mine" ? "Pages I own" : "All pages"}</strong>
          <span className="badge badge-muted">{records.length} page(s)</span>
        </div>
        <div className="row wiki-view-actions" style={{ gap: 8, flexWrap: "wrap" }}>
          <input
            className="input input-sm wiki-search-input"
            placeholder="Search wiki pages"
            aria-label="Search wiki pages"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {props.canEdit ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={creating}
              onClick={() => void createWikiPage()}
            >
              <Icon name="plus" size={14} /> New wiki page
            </button>
          ) : null}
        </div>
      </div>
      {records.length === 0 ? (
        <EmptyState
          title={props.scope === "mine" ? "You do not own any wiki pages yet" : "No wiki pages yet"}
          hint={
            props.canEdit
              ? "Create a new wiki page to start building this workspace knowledge base."
              : "Pages added to this wiki will appear here."
          }
          action={
            props.canEdit ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={creating}
                onClick={() => void createWikiPage()}
              >
                <Icon name="plus" size={14} /> New wiki page
              </button>
            ) : null
          }
        />
      ) : visibleRecords.length === 0 ? (
        <p className="muted">No wiki pages match your search.</p>
      ) : (
        <div className="table-scroll">
          <table className="data-table wiki-table" aria-label="Wiki pages">
            <thead>
              <tr>
                <th scope="col">Page</th>
                <th scope="col">Owner</th>
                <th scope="col">Verification</th>
                <th scope="col">Last edited</th>
                <th scope="col">Created</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map((record) => {
                const title = titleOf(record);
                return (
                  <tr key={record.id}>
                    <td className="wiki-title-cell">
                      <PageIcon icon={record.pageIcon ?? "file-text"} size={15} />
                      {record.pageId ? (
                        <Link className="wiki-page-link" to={`/app/page/${record.pageId}`}>
                          {title}
                        </Link>
                      ) : (
                        <span>{title}</span>
                      )}
                    </td>
                    <td>
                      {ownerProperty ? (
                        <MultiSelectCell
                          property={ownerProperty}
                          value={record.properties[ownerProperty.name]}
                          canEdit={props.canEdit}
                          workspaceId={props.workspaceId}
                          ariaLabel={`Owner for ${title}`}
                          onChange={(next) => void updateProperty(record, ownerProperty, next)}
                        />
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td>
                      {verificationProperty ? (
                        <VerificationCell
                          property={verificationProperty}
                          value={record.properties[verificationProperty.name]}
                          canEdit={props.canEdit}
                          ariaLabel={`Verification for ${title}`}
                          onChange={(next) => updateProperty(record, verificationProperty, next)}
                        />
                      ) : (
                        <span className="muted">-</span>
                      )}
                    </td>
                    <td className="small">{formatDate(record.updatedAt)}</td>
                    <td className="small">{formatDate(record.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
