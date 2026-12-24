import {
  canPerform,
  type FormButtonColor,
  type FormLogicRule,
  parseCsv,
  parseVerificationValue,
  visibleFormFieldNames,
} from "@lume/core";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { type DatabasePageLayout, DEFAULT_DATABASE_PAGE_LAYOUT, databasePageLayoutFromPage } from "../databaseLayout";
import { formatDate } from "../i18n";
import { Link, navigate } from "../navigation";
import type { DatabaseBundle, PropertyDef, RecordRow, ViewDef } from "../types";
import { isComposerSendShortcut, useUserAppPreferences } from "../userPreferences";
import { ConnectorCell, isConnectorPropertyType } from "./ConnectorCell";
import { copyTextToClipboard } from "./clipboard";
import { DatabaseLayoutModal } from "./DatabaseLayoutModal";
import { DateField } from "./DateField";
import { propertyIcon } from "./databaseIcons";
import { FormulaEditor } from "./FormulaEditor";
import { FormulaProgressCell, formatFormulaValue, formulaDisplaySettings } from "./formulaDisplay";
import { Icon, type IconName, PageIcon } from "./Icon";
import { IconPicker } from "./IconPicker";
import { MultiSelectCell } from "./MultiSelectCell";
import { HistoryPanel, PageInsightsPanel } from "./PageActivityPanels";
import { CommentsPanel } from "./PageCommentsPanel";
import {
  type FilePropertyItem,
  FilesPropertyCell,
  PlacePropertyCell,
  type PlacePropertyValue,
  ValidatedLinkCell,
  validateBasicPropertyValue,
} from "./PropertyCells";
import { RelationCell } from "./RelationCell";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu";
import {
  type SelectOptionDraft,
  SelectOptionsEditor,
  selectOptionDraftsFromConfig,
  serializeSelectOptionDrafts,
} from "./SelectOptionsEditor";
import { normalizeSelectOptions, optionColor, StatusPill, StatusPillSelect } from "./StatusPillSelect";
import { arrangeSubitemRows, type OrderedSubitemRow, readSubitemDisplayMode } from "./subitems";
import { useColumnLayout } from "./tableLayout";
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  errorMessage,
  LoadingBlock,
  Modal,
  Spinner,
  useConfirm,
  usePrompt,
  useToast,
} from "./ui";
import { VerificationCell, verificationValueText } from "./VerificationCell";

export interface RecordTemplate {
  id: string;
  name: string;
  isDefault?: boolean;
  pageId?: string | null;
}

export interface QueryResult {
  records: RecordRow[];
  total: number;
  nextCursor: string | null;
  groups: Array<{ key: string; label: string; count: number }>;
  calculations: Record<string, number | string | null>;
  errors: Record<string, Array<{ property: string; code: string; message: string }>>;
  dashboard?: Array<{
    widget: { id: string; type: string; title: string; property?: string; aggregate?: string };
    result: QueryResult;
  }>;
}

const PROPERTY_TYPES = [
  "title",
  "rich_text",
  "number",
  "select",
  "multi_select",
  "status",
  "date",
  "checkbox",
  "url",
  "email",
  "phone",
  "people",
  "files",
  "formula",
  "relation",
  "rollup",
  "created_time",
  "created_by",
  "last_edited_time",
  "last_edited_by",
  "unique_id",
  "google_drive_file",
  "figma_file",
  "github_pull_request",
  "zendesk_ticket",
  "place",
  "button",
  "verification",
];
export const PROPERTY_TYPE_LABELS: Record<string, string> = {
  title: "Title",
  rich_text: "Text",
  number: "Number",
  select: "Select",
  multi_select: "Multi-select",
  status: "Status",
  date: "Date",
  checkbox: "Checkbox",
  url: "URL",
  email: "Email",
  phone: "Phone",
  people: "People",
  files: "Files",
  formula: "Formula",
  relation: "Relation",
  rollup: "Rollup",
  created_time: "Created time",
  created_by: "Created by",
  last_edited_time: "Last edited time",
  last_edited_by: "Last edited by",
  unique_id: "Unique ID",
  google_drive_file: "Google Drive file",
  figma_file: "Figma file",
  github_pull_request: "GitHub pull request",
  zendesk_ticket: "Zendesk ticket",
  place: "Place",
  button: "Button",
  verification: "Verification",
};

const BUTTON_ACTION_OPTIONS: SelectMenuOption[] = [
  { value: "increment", label: "Increment", icon: "plus" },
  { value: "decrement", label: "Decrement", icon: "minus" },
  { value: "reset", label: "Reset", icon: "refresh" },
  { value: "set_value", label: "Set value", icon: "type" },
  { value: "toggle", label: "Toggle checkbox", icon: "check-circle" },
];

const VIEW_TYPE_LABELS: Record<string, string> = {
  table: "Table",
  board: "Board",
  gallery: "Gallery",
  list: "List",
  calendar: "Calendar",
  timeline: "Timeline",
  chart: "Chart",
  feed: "Feed",
  map: "Map",
  dashboard: "Dashboard",
  form: "Form",
};
const VIEW_TYPE_ICONS: Record<string, IconName> = {
  table: "table",
  board: "board",
  gallery: "gallery",
  list: "list",
  calendar: "calendar",
  timeline: "clock",
  chart: "bar-chart",
  feed: "inbox",
  map: "map-pin",
  dashboard: "dashboard",
  form: "form",
};

const VIEW_PICKER_OPTIONS: Array<{ type: string; label: string; icon: IconName }> = [
  { type: "table", label: "Table", icon: "table" },
  { type: "board", label: "Board", icon: "board" },
  { type: "gallery", label: "Gallery", icon: "gallery" },
  { type: "list", label: "List", icon: "list" },
  { type: "chart", label: "Chart", icon: "bar-chart" },
  { type: "dashboard", label: "Dashboard", icon: "dashboard" },
  { type: "timeline", label: "Timeline", icon: "clock" },
  { type: "feed", label: "Feed", icon: "inbox" },
  { type: "map", label: "Map", icon: "map-pin" },
  { type: "calendar", label: "Calendar", icon: "calendar" },
  { type: "form", label: "Form", icon: "form" },
];

function valueToText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value))
    return value
      .map((item) =>
        typeof item === "object" && item !== null
          ? String(
              (item as { title?: string; name?: string; id?: string }).title ??
                (item as { name?: string }).name ??
                (item as { id?: string }).id ??
                JSON.stringify(item),
            )
          : String(item),
      )
      .join(", ");
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.state === "verified" || record.state === "unverified") return verificationValueText(value);
    if (typeof record.lat === "number" && typeof record.lng === "number") {
      if (typeof record.name === "string" && record.name.trim()) return record.name.trim();
      return `${record.lat.toFixed(4)}, ${record.lng.toFixed(4)}`;
    }
    if (record.start) return String(record.start) + (record.end ? ` - ${String(record.end)}` : "");
    if (record.name) return String(record.name);
    if (record.error) return `#${String(record.code ?? "ERROR")}`;
    if (record.title) return String(record.title);
    if (record.kind === "person") return String(record.name ?? record.email ?? record.id ?? "");
    return JSON.stringify(value);
  }
  return String(value);
}

function buttonPropertyLabel(property: PropertyDef): string {
  const config = property.config ?? {};
  if (typeof config.label === "string" && config.label.trim()) return config.label.trim();
  const action = String(config.action ?? "increment");
  const step = Number(config.step ?? 1);
  if (action === "increment") return `+${Number.isFinite(step) ? step : 1}`;
  if (action === "decrement") return `-${Number.isFinite(step) ? step : 1}`;
  if (action === "reset") return "Reset";
  if (action === "toggle") return "Toggle";
  if (action === "set_value") return String(config.value ?? "Set");
  return "Run";
}

function buttonConfigSummary(property: PropertyDef): string {
  const config = property.config ?? {};
  const action = String(config.action ?? "increment");
  const target = String(config.targetProperty ?? "").trim() || "property";
  if (action === "increment" || action === "decrement") {
    return `${action === "increment" ? "+" : "-"}${Number(config.step ?? 1)} ${target}`;
  }
  if (action === "reset") return `Reset ${target}`;
  if (action === "toggle") return `Toggle ${target}`;
  if (action === "set_value") return `Set ${target} to ${String(config.value ?? "")}`;
  return `${action} ${target}`.trim();
}

function isReadOnlyType(type: string): boolean {
  return [
    "formula",
    "rollup",
    "created_time",
    "created_by",
    "last_edited_time",
    "last_edited_by",
    "unique_id",
    "button",
  ].includes(type);
}

function defaultPropertyValue(property: PropertyDef, raw: string): unknown {
  const value = raw.trim();
  switch (property.type) {
    case "number":
      return value === "" ? null : Number(value);
    case "checkbox":
      return value === "true";
    case "multi_select":
      return value === ""
        ? []
        : value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean);
    case "relation":
    case "people":
      return value === ""
        ? []
        : value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean);
    case "date":
      return value === "" ? null : value;
    default:
      return raw;
  }
}

const CSV_MERGE_MAX_BYTES = 1_500_000;
const CSV_MERGE_TARGET_TYPES = new Set([
  "title",
  "rich_text",
  "number",
  "checkbox",
  "date",
  "url",
  "email",
  "phone",
  "select",
  "status",
  "multi_select",
  "relation",
]);
const CSV_MERGE_NEW_PROPERTY_TYPES: SelectMenuOption[] = [
  { value: "rich_text", label: "Text", icon: "type" },
  { value: "number", label: "Number", icon: "hash" },
  { value: "checkbox", label: "Checkbox", icon: "check-circle" },
  { value: "date", label: "Date", icon: "calendar" },
  { value: "url", label: "URL", icon: "link" },
  { value: "email", label: "Email", icon: "mail" },
  { value: "phone", label: "Phone", icon: "phone" },
];

type CsvMergeMapping = {
  column: string;
  target: string;
  createType: string;
};

function MergeCsvModal(props: {
  dataSourceId: string;
  properties: PropertyDef[];
  canCreateProperties: boolean;
  onClose: () => void;
  onMerged: () => void | Promise<void>;
}) {
  const { notify } = useToast();
  const [fileName, setFileName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [mappings, setMappings] = useState<CsvMergeMapping[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const titleProperty = props.properties.find((property) => property.type === "title");
  const writableProperties = props.properties.filter((property) => CSV_MERGE_TARGET_TYPES.has(property.type));

  function resetFile() {
    setFileName("");
    setCsvText("");
    setHeaders([]);
    setRows([]);
    setMappings([]);
    setError(null);
  }

  async function handleFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.size > CSV_MERGE_MAX_BYTES) {
      setError("CSV files must be 1.5 MB or smaller.");
      return;
    }
    let text = "";
    try {
      text = await file.text();
    } catch {
      setError("Could not read the selected file.");
      return;
    }
    let parsed: ReturnType<typeof parseCsv>;
    try {
      parsed = parseCsv(text);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Invalid CSV file.");
      return;
    }
    if (parsed.headers.length === 0) {
      setError("The CSV file is empty.");
      return;
    }
    if (parsed.rows.length === 0) {
      setError("The CSV file has no data rows.");
      return;
    }
    if (parsed.rows.length > 5000) {
      setError("CSV files can include up to 5,000 rows.");
      return;
    }
    const initialMappings: CsvMergeMapping[] = parsed.headers.map((header) => {
      const exact = props.properties.find(
        (property) => property.name === header && CSV_MERGE_TARGET_TYPES.has(property.type),
      );
      if (exact) return { column: header, target: `existing:${exact.name}`, createType: "rich_text" };
      const loose = props.properties.find(
        (property) => property.name.toLowerCase() === header.toLowerCase() && CSV_MERGE_TARGET_TYPES.has(property.type),
      );
      if (loose) return { column: header, target: `existing:${loose.name}`, createType: "rich_text" };
      if (props.canCreateProperties) {
        const values = parsed.rows
          .slice(0, 50)
          .map((row) => (row[header] ?? "").trim())
          .filter(Boolean);
        const allNumbers = values.length > 0 && values.every((value) => Number.isFinite(Number(value)));
        const allBooleans = values.length > 0 && values.every((value) => /^(true|false|0|1|yes|no|y|n)$/i.test(value));
        return {
          column: header,
          target: "create",
          createType: allNumbers ? "number" : allBooleans ? "checkbox" : "rich_text",
        };
      }
      return { column: header, target: "skip", createType: "rich_text" };
    });
    setFileName(file.name);
    setCsvText(text);
    setHeaders(parsed.headers);
    setRows(parsed.rows);
    setMappings(initialMappings);
  }

  function updateMapping(column: string, patch: Partial<CsvMergeMapping>) {
    setMappings((current) =>
      current.map((mapping) => (mapping.column === column ? { ...mapping, ...patch } : mapping)),
    );
  }

  function mappingOptions(mapping: CsvMergeMapping): SelectMenuOption[] {
    const options: SelectMenuOption[] = writableProperties.map((property) => ({
      value: `existing:${property.name}`,
      label: `${property.name} (${PROPERTY_TYPE_LABELS[property.type] ?? property.type})`,
      icon: propertyIcon(property.type),
    }));
    if (
      props.canCreateProperties &&
      !props.properties.some((property) => property.name.toLowerCase() === mapping.column.toLowerCase())
    ) {
      options.push({ value: "create", label: `Create new property "${mapping.column}"`, icon: "plus" });
    }
    options.push({ value: "skip", label: "Skip column", icon: "x" });
    return options;
  }

  const titleMapped = Boolean(
    titleProperty && mappings.some((mapping) => mapping.target === `existing:${titleProperty.name}`),
  );
  const existingTargets = mappings
    .filter((mapping) => mapping.target.startsWith("existing:"))
    .map((mapping) => mapping.target.slice("existing:".length));
  const duplicateTarget = existingTargets.find((name, index) => existingTargets.indexOf(name) !== index);
  const newNameConflict = mappings.find(
    (mapping) =>
      mapping.target === "create" &&
      props.properties.some((property) => property.name.toLowerCase() === mapping.column.toLowerCase()),
  );
  const hasMappedColumn = mappings.some((mapping) => mapping.target !== "skip");
  const canMerge = Boolean(titleMapped) && hasMappedColumn && !duplicateTarget && !newNameConflict && !busy;

  async function submit() {
    if (!canMerge) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ merged: number; createdProperties: string[] }>(
        `/api/data-sources/${props.dataSourceId}/merge-csv`,
        {
          csv: csvText,
          columns: mappings.map((mapping) => {
            if (mapping.target === "skip") return { column: mapping.column, action: "skip" as const };
            if (mapping.target === "create") {
              return {
                column: mapping.column,
                action: "create" as const,
                propertyName: mapping.column,
                type: mapping.createType,
              };
            }
            return {
              column: mapping.column,
              action: "existing" as const,
              propertyName: mapping.target.slice("existing:".length),
            };
          }),
        },
      );
      notify(`Merged ${result.merged} ${result.merged === 1 ? "row" : "rows"} into this database.`);
      await props.onMerged();
      props.onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  const sampleRow = rows[0] ?? {};
  return (
    <Modal
      title="Merge with CSV"
      onClose={() => {
        if (!busy) props.onClose();
      }}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          {headers.length > 0 ? (
            <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={!canMerge}>
              {busy ? "Merging..." : "Merge rows"}
            </button>
          ) : null}
        </>
      }
    >
      <div className="merge-csv-modal">
        <p className="small" style={{ marginTop: 0 }}>
          Append rows from a CSV file to this database. Existing rows are not updated. Map each CSV column to an
          existing property or create a new property.
        </p>
        <ErrorBanner message={error} />
        {headers.length === 0 ? (
          <div className="merge-csv-upload">
            <label className="merge-csv-drop">
              <span className="merge-csv-drop-icon" aria-hidden="true">
                <Icon name="upload" size={20} />
              </span>
              <span className="merge-csv-drop-title">Choose a CSV file</span>
              <span className="small muted">Up to 1.5 MB. The first row is used as column headers.</span>
              <input
                type="file"
                className="sr-only"
                accept=".csv,text/csv"
                aria-label="CSV file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  void handleFile(file);
                }}
              />
            </label>
          </div>
        ) : (
          <>
            <div className="merge-csv-summary">
              <div className="row" style={{ gap: 8, alignItems: "center" }}>
                <Icon name="file-text" size={15} />
                <strong>{fileName}</strong>
                <span className="small muted">
                  {rows.length} {rows.length === 1 ? "row" : "rows"} · {headers.length}{" "}
                  {headers.length === 1 ? "column" : "columns"}
                </span>
              </div>
              <label className="btn btn-sm">
                <Icon name="upload" size={13} /> Replace file
                <input
                  type="file"
                  className="sr-only"
                  accept=".csv,text/csv"
                  aria-label="Replace CSV file"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void handleFile(file);
                  }}
                />
              </label>
            </div>
            {!titleProperty ? (
              <p className="merge-csv-warning" role="status">
                <Icon name="info" size={14} /> This database has no title property.
              </p>
            ) : !titleMapped ? (
              <p className="merge-csv-warning" role="status">
                <Icon name="info" size={14} /> Map a CSV column to the title property &quot;{titleProperty.name}&quot;.
              </p>
            ) : null}
            {duplicateTarget ? (
              <p className="merge-csv-warning" role="status">
                <Icon name="info" size={14} /> Property &quot;{duplicateTarget}&quot; is mapped from more than one
                column.
              </p>
            ) : null}
            {newNameConflict ? (
              <p className="merge-csv-warning" role="status">
                <Icon name="info" size={14} /> A property named &quot;{newNameConflict.column}&quot; already exists. Map
                that column to the existing property.
              </p>
            ) : null}
            <div className="merge-csv-mappings" role="group" aria-label="CSV column mapping">
              <div className="merge-csv-mapping-header small muted">
                <span>CSV column</span>
                <span>Database property</span>
              </div>
              {headers.map((header) => {
                const mapping = mappings.find((item) => item.column === header);
                if (!mapping) return null;
                const sample = sampleRow[header] ?? "";
                return (
                  <div className="merge-csv-mapping-row" key={header}>
                    <div className="merge-csv-column">
                      <strong>{header}</strong>
                      <span className="small muted merge-csv-sample">
                        {sample ? `Sample: ${sample}` : "Empty in first row"}
                      </span>
                    </div>
                    <div className="merge-csv-target">
                      <SelectMenu
                        value={mapping.target}
                        options={mappingOptions(mapping)}
                        onChange={(value) => updateMapping(header, { target: value })}
                        ariaLabel={`Map column ${header}`}
                      />
                      {mapping.target === "create" ? (
                        <SelectMenu
                          value={mapping.createType}
                          options={CSV_MERGE_NEW_PROPERTY_TYPES}
                          onChange={(value) => updateMapping(header, { createType: value })}
                          ariaLabel={`New property type for ${header}`}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
            {!props.canCreateProperties ? (
              <p className="small muted" style={{ margin: 0 }}>
                You can map CSV columns to existing properties. Creating new properties requires structure edit access.
              </p>
            ) : null}
            {titleMapped && !duplicateTarget && !newNameConflict ? (
              <p className="small muted" style={{ margin: 0 }}>
                Rows are appended; records with the same title are kept and duplicated.
              </p>
            ) : null}
            <button type="button" className="btn btn-sm btn-ghost" onClick={resetFile} disabled={busy}>
              <Icon name="x" size={13} /> Remove file
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

function DuplicateDatabaseModal(props: {
  databaseId: string;
  defaultName: string;
  onClose: () => void;
  onDuplicated: (databaseId: string) => void;
}) {
  const { notify } = useToast();
  const [name, setName] = useState(`${props.defaultName} (copy)`);
  const [withContent, setWithContent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ database: { database: { id: string } } }>(
        `/api/databases/${props.databaseId}/duplicate`,
        { name: name.trim(), withContent },
      );
      notify("Database duplicated.");
      props.onDuplicated(result.database.database.id);
      props.onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Duplicate database"
      onClose={() => {
        if (!busy) props.onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void submit()}
            disabled={!name.trim() || busy}
          >
            {busy ? "Duplicating..." : "Duplicate database"}
          </button>
        </>
      }
    >
      <div className="stack">
        <ErrorBanner message={error} />
        <div className="field">
          <label className="label" htmlFor="duplicate-database-name">
            Name
          </label>
          <input
            id="duplicate-database-name"
            className="input"
            maxLength={140}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <span className="label">Content</span>
          <div className="db-segmented" role="radiogroup" aria-label="Content">
            <button
              type="button"
              role="radio"
              aria-checked={withContent}
              className={`db-segment${withContent ? " selected" : ""}`}
              onClick={() => setWithContent(true)}
            >
              Duplicate with content
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!withContent}
              className={`db-segment${!withContent ? " selected" : ""}`}
              onClick={() => setWithContent(false)}
            >
              Duplicate without content
            </button>
          </div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            {withContent
              ? "Copies properties, views, templates and records with their page content."
              : "Copies properties, views and templates without regular records."}
          </p>
        </div>
      </div>
    </Modal>
  );
}

function MoveDatabaseModal(props: {
  pageId: string;
  workspaceId: string;
  currentParentId: string | null;
  onClose: () => void;
  onMoved: () => void | Promise<void>;
}) {
  const { notify } = useToast();
  const [pages, setPages] = useState<Array<{ id: string; title: string }>>([]);
  const [destination, setDestination] = useState(props.currentParentId ?? "");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ pages: Array<{ id: string; title: string; inTrash?: boolean }> }>(
        `/api/workspaces/${props.workspaceId}/pages`,
      )
      .then((result) => {
        if (cancelled) return;
        setPages(result.pages.filter((page) => page.id !== props.pageId && !page.inTrash));
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId, props.pageId]);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/pages/${props.pageId}/move`, {
        parentType: destination ? "page" : "workspace",
        parentId: destination || null,
      });
      notify("Database moved.");
      await props.onMoved();
      props.onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title="Move database"
      onClose={() => {
        if (!busy) props.onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={props.onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy || loading}>
            {busy ? "Moving..." : "Move"}
          </button>
        </>
      }
    >
      <div className="stack">
        <ErrorBanner message={error} />
        {loading ? (
          <LoadingBlock label="Loading pages..." />
        ) : (
          <div className="field">
            <label className="label" htmlFor="move-database-destination">
              Destination
            </label>
            <SelectMenu
              id="move-database-destination"
              value={destination}
              options={[
                { value: "", label: "Workspace root", icon: "home" },
                ...pages.map((page) => ({
                  value: page.id,
                  label: page.title || "Untitled",
                  icon: "file-text" as const,
                })),
              ]}
              onChange={setDestination}
              ariaLabel="Move destination"
            />
            <p className="small muted" style={{ margin: "6px 0 0" }}>
              Choose where this database page appears in the sidebar.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function DatabasePage(props: {
  databaseId: string;
  workspaceId: string;
  userId: string;
  showDeveloperTools?: boolean;
  onPagesChanged?: () => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [bundle, setBundle] = useState<DatabaseBundle | null>(null);
  const [capabilities, setCapabilities] = useState({
    canEditContent: false,
    canEditStructure: false,
    canShare: false,
    canCreate: false,
  });
  const [propertyAccess, setPropertyAccess] = useState<
    Record<string, Record<string, { level: string; ruleLevel: string; editable: boolean; valueVisible: boolean }>>
  >({});
  const [rowRestricted, setRowRestricted] = useState(false);
  const [pageInfo, setPageInfo] = useState<{
    id: string;
    title: string;
    icon: string | null;
    isLocked: boolean;
    teamspaceId: string | null;
    parentId?: string | null;
    layout?: Record<string, unknown>;
    following?: boolean;
    followMode?: "all" | "mentions" | null;
  } | null>(null);
  const [accessLevel, setAccessLevel] = useState("view");
  const [activeDsId, setActiveDsId] = useState<string>("");
  const [activeViewId, setActiveViewId] = useState<string>("");
  const [result, setResult] = useState<QueryResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [queryLoading, setQueryLoading] = useState(false);
  const [showArchivedRecords, setShowArchivedRecords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sortProperty, setSortProperty] = useState("");
  const [sortDirection, setSortDirection] = useState<"ascending" | "descending">("ascending");
  const [filterProperty, setFilterProperty] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [peekRecordId, setPeekRecordIdState] = useState<string | null>(() => {
    const requested = new URLSearchParams(window.location.search).get("record");
    return requested && requested.trim() ? requested.trim() : null;
  });
  const setPeekRecordId = useCallback((recordId: string | null) => {
    setPeekRecordIdState(recordId);
    const params = new URLSearchParams(window.location.search);
    if (recordId) params.set("record", recordId);
    else params.delete("record");
    const query = params.toString();
    window.history.replaceState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }, []);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [newRecordOpen, setNewRecordOpen] = useState(false);
  const [aiAutofillOpen, setAiAutofillOpen] = useState(false);
  const [aiAutofillProperty, setAiAutofillProperty] = useState("");
  const [aiAutofillInstruction, setAiAutofillInstruction] = useState("");
  const [aiAutofillBusy, setAiAutofillBusy] = useState(false);
  const [aiAutofillProgress, setAiAutofillProgress] = useState<{ done: number; total: number } | null>(null);
  const [aiAutofillError, setAiAutofillError] = useState<string | null>(null);
  const [propertyModal, setPropertyModal] = useState(false);
  const [viewSettingsOpen, setViewSettingsOpen] = useState(false);
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [accessRulesOpen, setAccessRulesOpen] = useState(false);
  const [databasePermissionsOpen, setDatabasePermissionsOpen] = useState(false);
  const [propertyAccessOpen, setPropertyAccessOpen] = useState(false);
  const [taskDatabaseOpen, setTaskDatabaseOpen] = useState(false);
  const [sprintSettingsOpen, setSprintSettingsOpen] = useState(false);
  const [dangerRecord, setDangerRecord] = useState<string | null>(null);
  const [templates, setTemplates] = useState<RecordTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [calendarCursor, setCalendarCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [formPreview, setFormPreview] = useState(false);
  const [viewPanelOpen, setViewPanelOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [viewPickerOpen, setViewPickerOpen] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [mergeCsvOpen, setMergeCsvOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [databasePanel, setDatabasePanel] = useState<"comments" | "history" | "insights" | null>(null);
  const [creatingView, setCreatingView] = useState<string | null>(null);
  const [newSourceOpen, setNewSourceOpen] = useState(false);
  const [newSourceName, setNewSourceName] = useState("");
  const [newSourceBusy, setNewSourceBusy] = useState(false);
  const viewPanelRef = useRef<HTMLDivElement | null>(null);
  const pageMenuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const newMenuRef = useRef<HTMLDivElement | null>(null);
  const viewPickerRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.getWithRetry<{
        database: DatabaseBundle;
        capabilities: typeof capabilities;
        accessLevel: string;
        rowRestricted?: boolean;
        propertyAccess?: Record<
          string,
          Record<string, { level: string; ruleLevel: string; editable: boolean; valueVisible: boolean }>
        >;
        page: typeof pageInfo;
      }>(`/api/databases/${props.databaseId}`);
      setBundle(response.database);
      setCapabilities({
        ...response.capabilities,
        canCreate: response.capabilities.canCreate ?? response.capabilities.canEditContent,
      });
      setAccessLevel(response.accessLevel);
      setRowRestricted(response.rowRestricted === true);
      setPropertyAccess(response.propertyAccess ?? {});
      setPageInfo(response.page);
      const dsId = activeDsId || response.database.dataSources[0]?.id || "";
      setActiveDsId(dsId);
      const requestedViewId = new URLSearchParams(window.location.search).get("view") ?? "";
      const view =
        response.database.views.find((item) => item.id === (activeViewId || requestedViewId)) ??
        response.database.views.find((item) => item.dataSourceId === dsId) ??
        response.database.views[0];
      setActiveViewId(view?.id ?? "");
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.databaseId, activeDsId, activeViewId]);

  useEffect(() => {
    setActiveDsId("");
    setActiveViewId("");
    setBundle(null);
    setPropertyAccess({});
    setRowRestricted(false);
    setLoading(true);
    void load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.databaseId]);

  const activeDs = bundle?.dataSources.find((item) => item.id === activeDsId) ?? bundle?.dataSources[0];
  const activeView: ViewDef | undefined =
    bundle?.views.find((item) => item.id === activeViewId) ??
    bundle?.views.find((item) => item.dataSourceId === activeDs?.id) ??
    bundle?.views[0];
  const properties = activeDs?.properties ?? [];
  const activePropertyAccess = activeDs ? (propertyAccess[activeDs.id] ?? {}) : {};
  const databaseLayout = useMemo(() => databasePageLayoutFromPage(pageInfo?.layout), [pageInfo?.layout]);

  const loadView = useCallback(async () => {
    if (!activeView) return;
    setQueryLoading(true);
    try {
      if (activeView.type === "form") {
        setResult({
          records: [],
          total: 0,
          nextCursor: null,
          groups: [],
          calculations: {},
          errors: {},
        });
      } else {
        const archivedParam = showArchivedRecords ? "&archived=only" : "";
        const data = await api.getWithRetry<QueryResult>(`/api/views/${activeView.id}/query?limit=100${archivedParam}`);
        setResult(data);
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setQueryLoading(false);
    }
  }, [activeView, showArchivedRecords]);

  useEffect(() => {
    void loadView();
  }, [loadView]);

  const reloadTemplates = useCallback(() => {
    if (!activeDs) return;
    api
      .get<{ templates: RecordTemplate[] }>(`/api/data-sources/${activeDs.id}/templates`)
      .then((response) => setTemplates(response.templates))
      .catch(() => undefined);
  }, [activeDs]);

  function openNewRecord() {
    const defaultTemplate = templates.find((template) => template.isDefault);
    setSelectedTemplate(defaultTemplate?.id ?? "");
    setNewRecordOpen(true);
  }

  async function updateFollowMode(mode: "all" | "mentions" | null) {
    if (!pageInfo?.id) return;
    setPageMenuOpen(false);
    try {
      if (mode) await api.post(`/api/pages/${pageInfo.id}/follow`, { mode });
      else await api.delete(`/api/pages/${pageInfo.id}/follow`);
      setPageInfo((current) => (current ? { ...current, following: Boolean(mode), followMode: mode } : current));
      notify(
        mode === "all"
          ? "You will be notified about all comments on this page."
          : mode === "mentions"
            ? "You will be notified about replies and mentions on this page."
            : "Page notifications turned off.",
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function moveDatabaseToTrash() {
    if (!bundle) return;
    setPageMenuOpen(false);
    const approved = await confirm({
      title: "Move to trash",
      message: "Move this database and its records to trash?",
      confirmLabel: "Move to trash",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/databases/${bundle.database.id}`);
      notify("Database moved to trash.");
      props.onPagesChanged?.();
      navigate("/app/trash");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  useEffect(() => {
    reloadTemplates();
  }, [reloadTemplates]);

  useEffect(() => {
    if (!viewPanelOpen && !newMenuOpen && !viewPickerOpen && !pageMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (viewPanelOpen && viewPanelRef.current && !viewPanelRef.current.contains(event.target as Node)) {
        setViewPanelOpen(false);
      }
      if (pageMenuOpen && pageMenuRef.current && !pageMenuRef.current.contains(event.target as Node)) {
        setPageMenuOpen(false);
      }
      if (newMenuOpen && newMenuRef.current && !newMenuRef.current.contains(event.target as Node)) {
        setNewMenuOpen(false);
      }
      if (viewPickerOpen && viewPickerRef.current && !viewPickerRef.current.contains(event.target as Node)) {
        setViewPickerOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setViewPanelOpen(false);
      setPageMenuOpen(false);
      setNewMenuOpen(false);
      setViewPickerOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [viewPanelOpen, newMenuOpen, viewPickerOpen, pageMenuOpen]);

  const visibleProperties = useMemo(() => {
    const configured = activeView?.config.visibleProperties;
    return properties.filter(
      (property) => !configured || configured.length === 0 || configured.includes(property.name),
    );
  }, [properties, activeView]);

  const records = useMemo(() => {
    let list = result?.records ?? [];
    const term = search.trim().toLowerCase();
    if (term) {
      list = list.filter((record) =>
        Object.values(record.properties).some((value) => valueToText(value).toLowerCase().includes(term)),
      );
    }
    if (filterProperty && filterValue.trim()) {
      const term2 = filterValue.trim().toLowerCase();
      list = list.filter((record) => valueToText(record.properties[filterProperty]).toLowerCase().includes(term2));
    }
    if (sortProperty) {
      list = [...list].sort((a, b) => {
        const left = valueToText(a.properties[sortProperty]).toLowerCase();
        const right = valueToText(b.properties[sortProperty]).toLowerCase();
        const comparison = left.localeCompare(right, "en-US", { numeric: true });
        return sortDirection === "ascending" ? comparison : -comparison;
      });
    }
    return list;
  }, [result, search, filterProperty, filterValue, sortProperty, sortDirection]);

  function titleOf(record: RecordRow): string {
    const titleProp = properties.find((property) => property.type === "title");
    return String((titleProp ? record.properties[titleProp.name] : null) ?? "Untitled");
  }

  async function createRecord(extra: Record<string, unknown> = {}) {
    if (!activeDs) return;
    try {
      const templateId = databaseLayout.databaseTemplates ? selectedTemplate || null : null;
      const titleProp = properties.find((property) => property.type === "title");
      const resultCreate = await api.post<{ record: { id: string } }>(`/api/data-sources/${activeDs.id}/records`, {
        properties: {
          ...(titleProp ? { [titleProp.name]: extra.title ?? "Untitled" } : {}),
          ...(extra.properties as Record<string, unknown> | undefined),
        },
        templateId,
        ...(extra.parentRecordId ? { parentRecordId: extra.parentRecordId } : {}),
      });
      setNewRecordOpen(false);
      setSelectedTemplate("");
      await loadView();
      setPeekRecordId(resultCreate.record.id);
      props.onPagesChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function updateRecordProperty(record: RecordRow, property: PropertyDef, value: unknown) {
    const access = activePropertyAccess[property.name];
    if (!capabilities.canEditContent || (access && !access.editable)) {
      notify("You do not have permission to edit this property.", "error");
      return;
    }
    try {
      await api.patch(`/api/records/${record.id}`, { properties: { [property.name]: value } });
      await loadView();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function runRecordButton(record: RecordRow, property: PropertyDef) {
    try {
      await api.post(`/api/records/${record.id}/buttons/${property.id}`, {});
      await loadView();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function updateViewConfig(patch: Record<string, unknown>) {
    if (!activeView) return;
    try {
      const response = await api.patch<{ view: ViewDef }>(`/api/views/${activeView.id}`, { config: patch });
      setBundle((current) =>
        current
          ? { ...current, views: current.views.map((view) => (view.id === activeView.id ? response.view : view)) }
          : current,
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function createView(type: string) {
    if (!bundle || !activeDs || creatingView) return;
    setCreatingView(type);
    try {
      const result = await api.post<{ view: ViewDef }>(`/api/databases/${bundle.database.id}/views`, {
        type,
        dataSourceId: activeDs.id,
      });
      setViewPickerOpen(false);
      await load();
      setActiveViewId(result.view.id);
      notify(`${VIEW_TYPE_LABELS[type] ?? "View"} view created.`);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setCreatingView(null);
    }
  }

  async function runAiAutofill() {
    if (!aiAutofillProperty || aiAutofillBusy || records.length === 0) return;
    setAiAutofillBusy(true);
    setAiAutofillError(null);
    setAiAutofillProgress({ done: 0, total: records.length });
    const instruction = aiAutofillInstruction.trim();
    let success = 0;
    let failed = 0;
    let firstError = "";
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index]!;
      try {
        await api.post(`/api/records/${record.id}/ai/autofill`, {
          property: aiAutofillProperty,
          ...(instruction ? { instruction } : {}),
        });
        success += 1;
      } catch (caught) {
        failed += 1;
        if (!firstError) firstError = errorMessage(caught);
        if (index === 0 && success === 0 && /not configured|provider|API key/i.test(firstError)) break;
      }
      setAiAutofillProgress({ done: index + 1, total: records.length });
    }
    setAiAutofillBusy(false);
    if (success > 0) {
      await loadView();
      notify(`AI filled ${success} record(s).${failed > 0 ? ` ${failed} failed.` : ""}`);
    }
    if (failed > 0) {
      setAiAutofillError(`${firstError}${success > 0 ? ` (${success} succeeded, ${failed} failed)` : ""}`);
    } else {
      setAiAutofillOpen(false);
      setAiAutofillProgress(null);
    }
  }

  if (error)
    return (
      <div className="page-container">
        <ErrorBanner message={error} onRetry={() => void load()} />
      </div>
    );
  if (loading || !bundle || !activeDs) return <LoadingBlock label="Loading database…" />;

  const titleProp = properties.find((property) => property.type === "title");
  const canCommentOnPage = canPerform(accessLevel as "none" | "view" | "comment" | "edit" | "full", "comment");
  const propertyMenuOptions: SelectMenuOption[] = properties.map((property) => ({
    value: property.name,
    label: property.name,
    icon: propertyIcon(property.type),
  }));

  return (
    <div className="db-layout db-notion-page">
      <header className="db-page-header">
        <div className="db-title-row">
          <button
            type="button"
            className="db-icon-btn"
            aria-label="Change database icon"
            disabled={!capabilities.canEditContent || !pageInfo?.id}
            onClick={() => setIconPickerOpen(true)}
          >
            <PageIcon icon={pageInfo?.icon ?? "database"} size={18} emojiLabel="Database icon" />
          </button>
          <input
            className="db-title-input"
            aria-label="Database name"
            defaultValue={bundle.database.name}
            disabled={!capabilities.canEditStructure}
            onBlur={async (event) => {
              const name = event.target.value.trim();
              if (!name || name === bundle.database.name) return;
              try {
                await api.patch(`/api/databases/${bundle.database.id}`, { name });
                await load();
                props.onPagesChanged?.();
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          />
          {props.showDeveloperTools ? (
            <button
              type="button"
              className="badge badge-muted dev-resource-id"
              aria-label={`Copy database ID ${bundle.database.id}`}
              title="Copy database ID"
              onClick={() => {
                void copyTextToClipboard(bundle.database.id).then((copied) => {
                  notify(copied ? "Database ID copied." : "Could not copy database ID.", copied ? undefined : "error");
                });
              }}
            >
              ID: {bundle.database.id}
            </button>
          ) : null}
          {pageInfo?.id && capabilities.canShare ? (
            <button
              type="button"
              className="icon-btn db-icon-action"
              aria-label={pageInfo.isLocked ? "Unlock database" : "Lock database"}
              title={pageInfo.isLocked ? "Unlock database" : "Lock database"}
              onClick={async () => {
                try {
                  await api.post(`/api/pages/${pageInfo.id}/${pageInfo.isLocked ? "unlock" : "lock"}`, {});
                  notify(pageInfo.isLocked ? "Database unlocked." : "Database locked.");
                  await load();
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              <Icon name={pageInfo.isLocked ? "unlock" : "lock"} size={16} />
            </button>
          ) : null}
          <div className="db-menu-wrapper" ref={pageMenuRef}>
            <button
              type="button"
              className={`icon-btn db-icon-action${pageMenuOpen ? " active" : ""}`}
              aria-label="More database actions"
              title="More database actions"
              aria-haspopup="menu"
              aria-expanded={pageMenuOpen}
              onClick={() => {
                setPageMenuOpen((open) => !open);
                setViewPanelOpen(false);
                setNewMenuOpen(false);
                setViewPickerOpen(false);
              }}
            >
              <Icon name="more-horizontal" size={16} />
            </button>
            {pageMenuOpen ? (
              <div className="db-view-popover db-page-actions-menu" role="menu" aria-label="Database actions">
                <button
                  type="button"
                  className="db-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setPageMenuOpen(false);
                    void copyTextToClipboard(`${window.location.origin}/app/db/${bundle.database.id}`).then(
                      (copied) => {
                        if (copied) notify("Link copied.");
                        else notify("Could not copy link.", "error");
                      },
                    );
                  }}
                >
                  <Icon name="link" size={14} /> Copy link
                </button>
                {capabilities.canEditContent || capabilities.canShare ? (
                  <button
                    type="button"
                    className="db-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setPageMenuOpen(false);
                      setDuplicateOpen(true);
                    }}
                  >
                    <Icon name="duplicate" size={14} /> Duplicate
                  </button>
                ) : null}
                {pageInfo?.id && capabilities.canShare && !pageInfo.isLocked ? (
                  <button
                    type="button"
                    className="db-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setPageMenuOpen(false);
                      setMoveOpen(true);
                    }}
                  >
                    <Icon name="arrow-right" size={14} /> Move to
                  </button>
                ) : null}
                {capabilities.canEditContent ? (
                  <button
                    type="button"
                    className="db-menu-item"
                    role="menuitem"
                    onClick={() => {
                      setPageMenuOpen(false);
                      setMergeCsvOpen(true);
                    }}
                  >
                    <Icon name="upload" size={14} /> Merge with CSV
                  </button>
                ) : null}
                {pageInfo?.id ? (
                  <>
                    <button
                      type="button"
                      className="db-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setPageMenuOpen(false);
                        setDatabasePanel("history");
                      }}
                    >
                      <Icon name="history" size={14} /> Version history
                    </button>
                    <button
                      type="button"
                      className="db-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setPageMenuOpen(false);
                        setDatabasePanel("insights");
                      }}
                    >
                      <Icon name="bar-chart" size={14} /> Updates and metrics
                    </button>
                    {capabilities.canEditStructure && !pageInfo.isLocked ? (
                      <button
                        type="button"
                        className="db-menu-item"
                        role="menuitem"
                        onClick={() => {
                          setPageMenuOpen(false);
                          setLayoutOpen(true);
                        }}
                      >
                        <Icon name="sliders" size={14} /> Customize layout
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="db-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setPageMenuOpen(false);
                        setDatabasePanel("comments");
                      }}
                    >
                      <Icon name="message-circle" size={14} /> Comments
                    </button>
                  </>
                ) : null}
                {pageInfo?.id ? (
                  <>
                    <div className="db-menu-divider" />
                    <div className="db-menu-label">Page notifications</div>
                    {(
                      [
                        { mode: "all" as const, label: "All comments", icon: "bell" as const },
                        { mode: "mentions" as const, label: "Replies and mentions", icon: "message-circle" as const },
                        { mode: null, label: "Off", icon: "bell-off" as const },
                      ] as const
                    ).map((option) => {
                      const currentMode = pageInfo.followMode ?? (pageInfo.following ? "all" : null);
                      const selected = currentMode === option.mode;
                      return (
                        <button
                          key={option.mode ?? "off"}
                          type="button"
                          className="db-menu-item"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => void updateFollowMode(option.mode)}
                        >
                          <Icon name={option.icon} size={14} />
                          <span style={{ flex: 1 }}>{option.label}</span>
                          {selected ? <Icon name="check" size={14} /> : null}
                        </button>
                      );
                    })}
                    <div className="db-menu-divider" />
                  </>
                ) : null}
                {pageInfo?.id ? (
                  <Link
                    to={`/app/page/${pageInfo.id}`}
                    className="db-menu-item"
                    role="menuitem"
                    onClick={() => setPageMenuOpen(false)}
                  >
                    <Icon name="file-text" size={14} /> Open as page
                  </Link>
                ) : null}
                <a
                  className="db-menu-item"
                  role="menuitem"
                  href={`/api/workspaces/${props.workspaceId}/export?databaseId=${bundle.database.id}&format=csv`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setPageMenuOpen(false)}
                >
                  <Icon name="download" size={14} /> Export CSV
                </a>
                <a
                  className="db-menu-item"
                  role="menuitem"
                  href={`/api/workspaces/${props.workspaceId}/export?databaseId=${bundle.database.id}&format=json`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setPageMenuOpen(false)}
                >
                  <Icon name="download" size={14} /> Export JSON
                </a>
                {pageInfo?.id && capabilities.canShare && !pageInfo.isLocked ? (
                  <>
                    <div className="db-menu-divider" />
                    <button
                      type="button"
                      className="db-menu-item db-menu-item-danger"
                      role="menuitem"
                      onClick={() => void moveDatabaseToTrash()}
                    >
                      <Icon name="trash" size={14} /> Move to trash
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="db-view-bar">
          <div className="db-views-bar">
            <div className="db-views" role="tablist" aria-label="Database views">
              {bundle.views
                .filter(
                  (view) => !view.dataSourceId || view.dataSourceId === activeDs.id || bundle.dataSources.length === 1,
                )
                .map((view) => (
                  <button
                    key={view.id}
                    type="button"
                    role="tab"
                    aria-selected={view.id === activeView?.id}
                    className={`view-tab${view.id === activeView?.id ? " active" : ""}`}
                    onClick={() => {
                      setActiveViewId(view.id);
                      setActiveDsId(view.dataSourceId ?? activeDs.id);
                    }}
                  >
                    <Icon name={VIEW_TYPE_ICONS[view.type] ?? "table"} size={14} /> {view.name}
                  </button>
                ))}
            </div>
            {capabilities.canEditStructure ? (
              <div className="db-view-picker-wrap" ref={viewPickerRef}>
                <button
                  type="button"
                  className={`db-add-view-btn${viewPickerOpen ? " active" : ""}`}
                  aria-label="View"
                  title="New view"
                  aria-haspopup="dialog"
                  aria-expanded={viewPickerOpen}
                  onClick={() => {
                    setViewPickerOpen((open) => !open);
                    setViewPanelOpen(false);
                    setNewMenuOpen(false);
                  }}
                >
                  <Icon name="plus" size={15} />
                </button>
                {viewPickerOpen ? (
                  <div className="db-view-picker" role="dialog" aria-label="Add a new view">
                    <span className="db-view-picker-heading">Add a new view</span>
                    <div className="db-view-picker-grid">
                      {VIEW_PICKER_OPTIONS.map((option) => (
                        <button
                          key={option.type}
                          type="button"
                          className="db-view-picker-item"
                          disabled={creatingView !== null}
                          aria-busy={creatingView === option.type}
                          onClick={() => void createView(option.type)}
                        >
                          <span className="db-view-picker-icon" aria-hidden="true">
                            <Icon name={option.icon} size={21} />
                          </span>
                          <span>{creatingView === option.type ? "Creating…" : option.label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="db-view-picker-divider" />
                    <button
                      type="button"
                      className="db-view-picker-source"
                      onClick={() => {
                        setViewPickerOpen(false);
                        setNewSourceName("");
                        setNewSourceOpen(true);
                      }}
                    >
                      <span className="db-view-picker-source-icon" aria-hidden="true">
                        <Icon name="plus" size={16} />
                      </span>
                      New data source
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="db-view-actions">
            {activeView && activeView.type !== "form" ? (
              <button
                type="button"
                className={`btn btn-sm${showArchivedRecords ? " btn-primary" : ""}`}
                aria-pressed={showArchivedRecords}
                onClick={() => setShowArchivedRecords((current) => !current)}
              >
                <Icon name="archive" size={14} /> {showArchivedRecords ? "View active pages" : "View archived pages"}
              </button>
            ) : null}
            <div className="db-menu-wrapper" ref={viewPanelRef}>
              <button
                type="button"
                className="icon-btn db-icon-action"
                aria-label="Search records"
                title="Search records"
                onClick={() => {
                  setViewPanelOpen(true);
                  setNewMenuOpen(false);
                  window.requestAnimationFrame(() => searchInputRef.current?.focus());
                }}
              >
                <Icon name="search" size={16} />
              </button>
              <button
                type="button"
                className={`icon-btn db-icon-action${viewPanelOpen ? " active" : ""}`}
                aria-label="Filter and sort"
                title="Filter and sort"
                aria-haspopup="dialog"
                aria-expanded={viewPanelOpen}
                onClick={() => {
                  setViewPanelOpen((open) => !open);
                  setNewMenuOpen(false);
                }}
              >
                <Icon name="sliders" size={16} />
              </button>
              {viewPanelOpen ? (
                <div className="db-view-popover" role="dialog" aria-label="Filter and sort">
                  <div className="db-popover-field">
                    <label className="label" htmlFor="db-search-records">
                      Search
                    </label>
                    <input
                      ref={searchInputRef}
                      id="db-search-records"
                      className="input input-sm"
                      placeholder="Search records…"
                      aria-label="Search records"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </div>
                  <div className="db-popover-grid">
                    <div className="db-popover-field">
                      <span className="label">Filter</span>
                      <SelectMenu
                        value={filterProperty}
                        options={[{ value: "", label: "Filter by…", icon: "search" }, ...propertyMenuOptions]}
                        onChange={setFilterProperty}
                        ariaLabel="Filter by property"
                      />
                      {filterProperty ? (
                        <input
                          className="input input-sm"
                          placeholder="Contains…"
                          aria-label="Filter value"
                          value={filterValue}
                          onChange={(event) => setFilterValue(event.target.value)}
                        />
                      ) : null}
                    </div>
                    <div className="db-popover-field">
                      <span className="label">Sort</span>
                      <SelectMenu
                        value={sortProperty}
                        options={[{ value: "", label: "Sort by…", icon: "sliders" }, ...propertyMenuOptions]}
                        onChange={setSortProperty}
                        ariaLabel="Sort by"
                      />
                      {sortProperty ? (
                        <button
                          type="button"
                          className="btn btn-sm db-sort-toggle"
                          onClick={() =>
                            setSortDirection((current) => (current === "ascending" ? "descending" : "ascending"))
                          }
                        >
                          <Icon name={sortDirection === "ascending" ? "arrow-up" : "arrow-down"} size={13} />
                          {sortDirection === "ascending" ? "Ascending" : "Descending"}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="db-popover-status">
                    {queryLoading ? <Spinner /> : null}
                    <span className="small muted">
                      {records.length} of {result?.total ?? 0} records
                    </span>
                  </div>
                  <div className="db-popover-divider" />
                  <div className="db-popover-actions">
                    {activeView ? (
                      <button
                        type="button"
                        className="db-menu-item"
                        onClick={() => {
                          setViewPanelOpen(false);
                          setViewSettingsOpen(true);
                        }}
                      >
                        <Icon name="settings" size={14} /> View settings
                      </button>
                    ) : null}
                    {capabilities.canEditStructure ? (
                      <button
                        type="button"
                        className="db-menu-item"
                        onClick={() => {
                          setViewPanelOpen(false);
                          setPropertyModal(true);
                        }}
                      >
                        <Icon name="type" size={14} /> Properties
                      </button>
                    ) : null}
                    {capabilities.canEditStructure && databaseLayout.databaseTemplates ? (
                      <button
                        type="button"
                        className="db-menu-item"
                        onClick={() => {
                          setViewPanelOpen(false);
                          setTemplatesModalOpen(true);
                        }}
                      >
                        <Icon name="layout-template" size={14} /> Templates
                      </button>
                    ) : null}
                    {bundle.dataSources.length > 1 ? (
                      <div className="db-popover-field">
                        <span className="label">Data source</span>
                        <SelectMenu
                          value={activeDs.id}
                          options={bundle.dataSources.map((ds) => ({
                            value: ds.id,
                            label: ds.name,
                            icon: "database" as IconName,
                          }))}
                          onChange={(dsId) => {
                            setActiveDsId(dsId);
                            const nextView = bundle.views.find((view) => view.dataSourceId === dsId);
                            if (nextView) setActiveViewId(nextView.id);
                          }}
                          ariaLabel="Data source"
                        />
                      </div>
                    ) : null}
                    {capabilities.canEditStructure ? (
                      <button
                        type="button"
                        className="db-menu-item"
                        onClick={() => {
                          setViewPanelOpen(false);
                          setNewSourceName("");
                          setNewSourceOpen(true);
                        }}
                      >
                        <Icon name="plus" size={14} /> New data source
                      </button>
                    ) : null}
                    {capabilities.canEditContent && activeView ? (
                      <button
                        type="button"
                        className="db-menu-item"
                        onClick={async () => {
                          try {
                            const resultDup = await api.post<{ view: ViewDef }>(
                              `/api/views/${activeView.id}/duplicate`,
                              {},
                            );
                            setViewPanelOpen(false);
                            await load();
                            setActiveViewId(resultDup.view.id);
                          } catch (caught) {
                            notify(errorMessage(caught), "error");
                          }
                        }}
                      >
                        <Icon name="copy" size={14} /> Duplicate view
                      </button>
                    ) : null}
                    {pageInfo?.id ? (
                      <Link to={`/app/page/${pageInfo.id}`} className="db-menu-item">
                        <Icon name="file-text" size={14} /> Open as page
                      </Link>
                    ) : null}
                    <a
                      className="db-menu-item"
                      href={`/api/workspaces/${props.workspaceId}/export?databaseId=${bundle.database.id}&format=csv`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Icon name="download" size={14} /> Export CSV
                    </a>
                    <a
                      className="db-menu-item"
                      href={`/api/workspaces/${props.workspaceId}/export?databaseId=${bundle.database.id}&format=json`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Icon name="download" size={14} /> Export JSON
                    </a>
                  </div>
                </div>
              ) : null}
            </div>
            {capabilities.canEditStructure ? (
              <button
                type="button"
                className="icon-btn db-icon-action"
                aria-label="Task database"
                title="Task database"
                onClick={() => setTaskDatabaseOpen(true)}
              >
                <Icon name="todo-list" size={16} />
              </button>
            ) : null}
            {capabilities.canEditStructure && bundle.database.taskConfig ? (
              <button
                type="button"
                className="icon-btn db-icon-action"
                aria-label="Sprints"
                title="Sprints"
                onClick={() => setSprintSettingsOpen(true)}
              >
                <Icon name="refresh" size={16} />
              </button>
            ) : null}
            <button
              type="button"
              className="icon-btn db-icon-action"
              aria-label="Database permissions"
              title="Database permissions"
              onClick={() => setDatabasePermissionsOpen(true)}
            >
              <Icon name="users" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn db-icon-action"
              aria-label="Property access"
              title="Property access"
              onClick={() => setPropertyAccessOpen(true)}
            >
              <Icon name="columns" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn db-icon-action"
              aria-label="Access rules"
              title="Access rules"
              onClick={() => setAccessRulesOpen(true)}
            >
              <Icon name="shield" size={16} />
            </button>
            <Link
              to={`/app/automations?databaseId=${encodeURIComponent(bundle.database.id)}`}
              className="icon-btn db-icon-action"
              aria-label="Automations"
              title="Automations"
            >
              <Icon name="play" size={16} />
            </Link>
            <button
              type="button"
              className="icon-btn db-icon-action"
              aria-label="AI autofill"
              title="AI autofill"
              disabled={!capabilities.canEditContent || records.length === 0}
              onClick={() => {
                const first = properties.find((property) =>
                  ["title", "rich_text", "number", "select", "status", "checkbox", "url", "email", "phone"].includes(
                    property.type,
                  ),
                );
                setAiAutofillProperty(first?.name ?? "");
                setAiAutofillInstruction("");
                setAiAutofillError(null);
                setAiAutofillProgress(null);
                setAiAutofillOpen(true);
              }}
            >
              <Icon name="sparkles" size={16} />
            </button>
            {capabilities.canCreate ? (
              <div className="db-new-split" ref={newMenuRef}>
                <button
                  type="button"
                  className="btn btn-primary db-new-btn"
                  aria-label="New record"
                  onClick={() => openNewRecord()}
                >
                  <Icon name="plus" size={15} /> New
                </button>
                <button
                  type="button"
                  className="db-new-caret"
                  aria-label="New options"
                  title="More new options"
                  aria-haspopup="menu"
                  aria-expanded={newMenuOpen}
                  onClick={() => {
                    setNewMenuOpen((open) => !open);
                    setViewPanelOpen(false);
                  }}
                >
                  <Icon name="chevron-down" size={14} />
                </button>
                {newMenuOpen ? (
                  <div className="db-new-menu" role="menu" aria-label="New options">
                    <button
                      type="button"
                      role="menuitem"
                      className="db-menu-item"
                      onClick={() => {
                        setNewMenuOpen(false);
                        setNewRecordOpen(true);
                      }}
                    >
                      <Icon name="plus" size={14} /> New record
                    </button>
                    {databaseLayout.databaseTemplates ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="db-menu-item"
                        onClick={() => {
                          setNewMenuOpen(false);
                          setTemplatesModalOpen(true);
                        }}
                      >
                        <Icon name="layout-template" size={14} /> Templates
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </header>
      {pageInfo?.isLocked ? (
        <div className="banner db-lock-banner" role="status">
          <Icon name="lock" size={14} /> Page locked - read-only.
          {capabilities.canShare && pageInfo.id ? (
            <button
              type="button"
              className="btn btn-sm"
              style={{ marginLeft: 8 }}
              onClick={async () => {
                try {
                  await api.post(`/api/pages/${pageInfo.id}/unlock`, {});
                  await load();
                  notify("Page unlocked.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Unlock page
            </button>
          ) : null}
        </div>
      ) : null}
      {rowRestricted ? (
        <div className="banner" role="status">
          <Icon name="shield" size={14} /> You are viewing only pages shared with you through page-level access rules.
        </div>
      ) : null}
      {activeView?.type === "table" ? (
        <TableView
          records={records}
          properties={visibleProperties}
          titleOf={titleOf}
          canEdit={capabilities.canEditContent}
          onOpen={setPeekRecordId}
          onUpdate={updateRecordProperty}
          onRunButton={runRecordButton}
          onAdd={() => openNewRecord()}
          calculations={result?.calculations ?? {}}
          groups={result?.groups ?? []}
          viewConfig={activeView.config}
          canEditStructure={capabilities.canEditStructure}
          onManageProperties={() => setPropertyModal(true)}
          onUpdateViewConfig={updateViewConfig}
          workspaceId={props.workspaceId}
        />
      ) : null}
      {activeView?.type === "board" ? (
        <BoardView
          records={records}
          properties={properties}
          view={activeView}
          titleOf={titleOf}
          canEdit={capabilities.canEditContent}
          onOpen={setPeekRecordId}
          onUpdate={updateRecordProperty}
          onAdd={(groupValue) => {
            const groupPropName = String(
              activeView.config.boardGroupProperty ??
                activeView.config.groupBy ??
                properties.find((property) => property.type === "select" || property.type === "status")?.name ??
                "",
            );
            const groupProp = properties.find((property) => property.name === groupPropName);
            if (groupProp && groupValue !== "__empty__")
              void createRecord({ properties: { [groupProp.name]: groupValue } });
            else void createRecord();
          }}
        />
      ) : null}
      {activeView?.type === "gallery" ? (
        <GalleryView
          records={records}
          properties={visibleProperties}
          titleOf={titleOf}
          onOpen={setPeekRecordId}
          viewConfig={activeView.config}
        />
      ) : null}
      {activeView?.type === "list" ? (
        <ListView
          records={records}
          properties={visibleProperties}
          titleOf={titleOf}
          onOpen={setPeekRecordId}
          viewConfig={activeView.config}
        />
      ) : null}
      {activeView?.type === "calendar" ? (
        <CalendarView
          records={records}
          properties={properties}
          dateProperty={String(
            activeView.config.dateProperty ?? properties.find((property) => property.type === "date")?.name ?? "",
          )}
          titleOf={titleOf}
          cursor={calendarCursor}
          setCursor={setCalendarCursor}
          onOpen={setPeekRecordId}
          onAddOnDate={(date) => {
            const prop = properties.find(
              (item) => item.name === (activeView.config.dateProperty ?? "") && item.type === "date",
            );
            if (prop) void createRecord({ properties: { [prop.name]: date } });
          }}
          canEdit={capabilities.canEditContent}
        />
      ) : null}
      {activeView?.type === "timeline" ? (
        <TimelineView
          records={records}
          properties={properties}
          startProperty={String(
            activeView.config.startDateProperty ??
              activeView.config.dateProperty ??
              properties.find((property) => property.type === "date")?.name ??
              "",
          )}
          endProperty={
            typeof activeView.config.endDateProperty === "string" ? activeView.config.endDateProperty : undefined
          }
          titleOf={titleOf}
          onOpen={setPeekRecordId}
        />
      ) : null}
      {activeView?.type === "chart" ? <ChartView records={records} view={activeView} properties={properties} /> : null}
      {activeView?.type === "map" ? (
        <MapView
          records={records}
          properties={properties}
          placeProperty={
            typeof activeView.config.placeProperty === "string" ? activeView.config.placeProperty : undefined
          }
          titleOf={titleOf}
          onOpen={setPeekRecordId}
        />
      ) : null}
      {activeView?.type === "dashboard" ? (
        <DashboardView dashboard={result?.dashboard ?? []} titleOf={titleOf} />
      ) : null}
      {activeView?.type === "feed" ? (
        <FeedView records={records} properties={visibleProperties} titleOf={titleOf} onOpen={setPeekRecordId} />
      ) : null}
      {activeView?.type === "form" && activeView ? (
        <FormView
          view={activeView}
          properties={properties}
          databaseId={bundle.database.id}
          canEdit={capabilities.canEditStructure}
          onSaved={() => void loadView()}
          preview={formPreview}
          setPreview={setFormPreview}
        />
      ) : null}
      {mergeCsvOpen && activeDs ? (
        <MergeCsvModal
          dataSourceId={activeDs.id}
          properties={properties}
          canCreateProperties={capabilities.canEditStructure}
          onClose={() => setMergeCsvOpen(false)}
          onMerged={async () => {
            await load();
            await loadView();
            props.onPagesChanged?.();
          }}
        />
      ) : null}
      {duplicateOpen ? (
        <DuplicateDatabaseModal
          databaseId={bundle.database.id}
          defaultName={bundle.database.name}
          onClose={() => setDuplicateOpen(false)}
          onDuplicated={(newDatabaseId) => {
            props.onPagesChanged?.();
            navigate(`/app/db/${newDatabaseId}`);
          }}
        />
      ) : null}
      {moveOpen && pageInfo?.id ? (
        <MoveDatabaseModal
          pageId={pageInfo.id}
          workspaceId={props.workspaceId}
          currentParentId={pageInfo.parentId ?? null}
          onClose={() => setMoveOpen(false)}
          onMoved={async () => {
            await load();
            props.onPagesChanged?.();
          }}
        />
      ) : null}
      {databasePanel === "comments" && pageInfo?.id ? (
        <CommentsPanel
          pageId={pageInfo.id}
          workspaceId={props.workspaceId}
          canComment={canCommentOnPage}
          currentUserId={props.userId}
          blocks={[]}
          anchor={null}
          revision={0}
          pageDiscussionsEnabled={databaseLayout.pageDiscussions}
          focusBlockId={null}
          onClearFocus={() => undefined}
          onClearAnchor={() => undefined}
          onJumpToBlock={() => undefined}
          onClose={() => setDatabasePanel(null)}
        />
      ) : null}
      {databasePanel === "history" && pageInfo?.id ? (
        <HistoryPanel
          pageId={pageInfo.id}
          canRestore={capabilities.canShare}
          onClose={() => setDatabasePanel(null)}
          onRestored={() => {
            void load();
            props.onPagesChanged?.();
          }}
        />
      ) : null}
      {databasePanel === "insights" && pageInfo?.id ? (
        <PageInsightsPanel pageId={pageInfo.id} onClose={() => setDatabasePanel(null)} />
      ) : null}
      {iconPickerOpen && pageInfo ? (
        <IconPicker
          title="Choose database icon"
          workspaceId={props.workspaceId}
          value={pageInfo.icon}
          onSelect={async (icon) => {
            await api.patch(`/api/pages/${pageInfo.id}`, { icon });
            setPageInfo((current) => (current ? { ...current, icon } : current));
            props.onPagesChanged?.();
          }}
          onClose={() => setIconPickerOpen(false)}
        />
      ) : null}
      {peekRecordId ? (
        <RecordPeek
          recordId={peekRecordId}
          properties={properties}
          canEdit={capabilities.canEditContent}
          canComment={canCommentOnPage}
          workspaceId={props.workspaceId}
          layout={databaseLayout}
          onClose={() => setPeekRecordId(null)}
          onChanged={() => void loadView()}
          onTemplatesChanged={reloadTemplates}
          onDelete={(id) => setDangerRecord(id)}
        />
      ) : null}
      {layoutOpen && pageInfo ? (
        <DatabaseLayoutModal
          workspaceId={props.workspaceId}
          properties={properties}
          initialLayout={databaseLayout}
          onClose={() => setLayoutOpen(false)}
          onApply={async (layout) => {
            try {
              const response = await api.patch<{ page: { layout?: Record<string, unknown> } }>(
                `/api/pages/${pageInfo.id}`,
                {
                  layout: {
                    ...(pageInfo.layout ?? {}),
                    pageDiscussions: layout.pageDiscussions,
                    inlineComments: layout.inlineComments,
                    databasePage: layout,
                  },
                },
              );
              setPageInfo((current) =>
                current
                  ? {
                      ...current,
                      layout: response.page.layout ?? { ...(current.layout ?? {}), databasePage: layout },
                    }
                  : current,
              );
              setLayoutOpen(false);
              notify("Layout applied to all pages.");
              props.onPagesChanged?.();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        />
      ) : null}
      {newRecordOpen ? (
        <Modal
          title="New record"
          onClose={() => setNewRecordOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setNewRecordOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const titleInput = document.getElementById("new-record-title") as HTMLInputElement | null;
                  void createRecord({ title: titleInput?.value || "Untitled" });
                }}
              >
                Create record
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="new-record-title">
              {titleProp?.name ?? "Title"}
            </label>
            <input id="new-record-title" className="input" autoFocus defaultValue="" placeholder="Untitled" />
          </div>
          {databaseLayout.databaseTemplates && templates.length > 0 ? (
            <div className="field">
              <label className="label" htmlFor="new-record-template">
                Use template
              </label>
              <SelectMenu
                id="new-record-template"
                value={selectedTemplate}
                options={[
                  { value: "", label: "None", icon: "x" },
                  ...templates.map((template) => ({
                    value: template.id,
                    label: `${template.name}${template.isDefault ? " (default)" : ""}`,
                    icon: "layout-template" as const,
                  })),
                ]}
                onChange={setSelectedTemplate}
                ariaLabel="Use template"
              />
            </div>
          ) : null}
        </Modal>
      ) : null}
      {aiAutofillOpen ? (
        <Modal
          title="AI autofill"
          onClose={() => {
            if (!aiAutofillBusy) setAiAutofillOpen(false);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={aiAutofillBusy} onClick={() => setAiAutofillOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!aiAutofillProperty || aiAutofillBusy || records.length === 0}
                onClick={() => void runAiAutofill()}
              >
                {aiAutofillBusy && aiAutofillProgress
                  ? `Filling ${aiAutofillProgress.done} of ${aiAutofillProgress.total}...`
                  : `Fill ${records.length} record(s)`}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Fill one property across the {records.length} record(s) currently shown using your workspace AI provider.
            Configure AI in Settings if it is not enabled yet.
          </p>
          <div className="field">
            <span className="label">Property to fill</span>
            <SelectMenu
              value={aiAutofillProperty}
              options={properties
                .filter((property) =>
                  ["title", "rich_text", "number", "select", "status", "checkbox", "url", "email", "phone"].includes(
                    property.type,
                  ),
                )
                .map((property) => ({
                  value: property.name,
                  label: property.name,
                  icon: propertyIcon(property.type),
                  description: PROPERTY_TYPE_LABELS[property.type] ?? property.type,
                }))}
              onChange={setAiAutofillProperty}
              ariaLabel="AI autofill property"
              disabled={aiAutofillBusy}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="ai-autofill-instruction">
              Instruction (optional)
            </label>
            <input
              id="ai-autofill-instruction"
              className="input"
              placeholder="For example: summarize the record in one sentence"
              value={aiAutofillInstruction}
              disabled={aiAutofillBusy}
              onChange={(event) => setAiAutofillInstruction(event.target.value)}
            />
          </div>
          {aiAutofillProgress ? (
            <p className="small" style={{ marginBottom: 8 }}>
              Processed {aiAutofillProgress.done} of {aiAutofillProgress.total} record(s).
            </p>
          ) : null}
          {aiAutofillError ? (
            <div className="banner" role="alert" style={{ marginBottom: 0 }}>
              {aiAutofillError}
            </div>
          ) : null}
        </Modal>
      ) : null}
      {newSourceOpen ? (
        <Modal
          title="New data source"
          onClose={() => setNewSourceOpen(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setNewSourceOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!newSourceName.trim() || newSourceBusy}
                onClick={async () => {
                  const name = newSourceName.trim();
                  if (!name || newSourceBusy) return;
                  setNewSourceBusy(true);
                  try {
                    await api.post(`/api/databases/${bundle.database.id}/data-sources`, { name });
                    setNewSourceOpen(false);
                    setNewSourceName("");
                    await load();
                    notify("Data source created.");
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  } finally {
                    setNewSourceBusy(false);
                  }
                }}
              >
                Create data source
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="new-source-name">
              Name
            </label>
            <input
              id="new-source-name"
              className="input"
              autoFocus
              value={newSourceName}
              onChange={(event) => setNewSourceName(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
      {propertyModal ? (
        <PropertyManager
          workspaceId={props.workspaceId}
          databaseId={bundle.database.id}
          dataSources={bundle.dataSources}
          activeDs={activeDs}
          canEdit={capabilities.canEditStructure}
          onClose={() => setPropertyModal(false)}
          onChanged={() => {
            void load();
            void loadView();
          }}
        />
      ) : null}
      {templatesModalOpen ? (
        <TemplatesManagerModal
          templates={templates}
          canEdit={capabilities.canEditContent}
          onClose={() => setTemplatesModalOpen(false)}
          onChanged={reloadTemplates}
        />
      ) : null}
      {accessRulesOpen && activeDs ? (
        <AccessRulesModal
          dataSourceId={activeDs.id}
          dataSourceName={activeDs.name}
          properties={properties}
          onClose={() => setAccessRulesOpen(false)}
        />
      ) : null}
      {databasePermissionsOpen ? (
        <DatabasePermissionsModal
          databaseId={bundle.database.id}
          onClose={() => setDatabasePermissionsOpen(false)}
          onChanged={() => void load()}
        />
      ) : null}
      {propertyAccessOpen && activeDs ? (
        <PropertyAccessModal
          dataSourceId={activeDs.id}
          dataSourceName={activeDs.name}
          onClose={() => setPropertyAccessOpen(false)}
          onChanged={() => void load()}
        />
      ) : null}
      {taskDatabaseOpen ? (
        <TaskDatabaseModal
          databaseId={bundle.database.id}
          properties={properties}
          taskConfig={bundle.database.taskConfig ?? null}
          onClose={() => setTaskDatabaseOpen(false)}
          onChanged={() => load()}
        />
      ) : null}
      {sprintSettingsOpen ? (
        <SprintSettingsModal
          databaseId={bundle.database.id}
          sprintConfig={bundle.database.sprintConfig ?? null}
          onClose={() => setSprintSettingsOpen(false)}
          onChanged={() => load()}
        />
      ) : null}
      {viewSettingsOpen && activeView ? (
        <ViewSettingsModal
          view={activeView}
          properties={properties}
          canEditContent={capabilities.canEditContent}
          canEditStructure={capabilities.canEditStructure}
          canDelete={bundle.views.length > 1}
          onClose={() => setViewSettingsOpen(false)}
          onSaved={async () => {
            setViewSettingsOpen(false);
            await load();
          }}
          onDeleted={async () => {
            setViewSettingsOpen(false);
            setActiveViewId("");
            await load();
          }}
        />
      ) : null}
      {dangerRecord ? (
        <ConfirmDialog
          title="Delete record"
          message="The record and its page will move to trash."
          danger
          confirmLabel="Delete"
          onCancel={() => setDangerRecord(null)}
          onConfirm={async () => {
            const id = dangerRecord;
            setDangerRecord(null);
            try {
              await api.delete(`/api/records/${id}`);
              setPeekRecordId(null);
              await loadView();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        />
      ) : null}
    </div>
  );
}

export function ListView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  titleOf: (record: RecordRow) => string;
  onOpen: (id: string) => void;
  viewConfig?: Record<string, unknown>;
}) {
  const colorRules = readColorRules(props.viewConfig?.colorRules);
  return (
    <div className="list-view">
      {props.records.length === 0 ? <EmptyState title="No records" /> : null}
      {props.records.map((record) => {
        const tone = recordColorTone(record, colorRules, props.properties);
        return (
          <button
            key={record.id}
            type="button"
            className={`item-row${tone ? ` db-row-color status-tone-${tone}` : ""}`}
            style={{
              width: "100%",
              border: 0,
              background: tone ? undefined : "transparent",
              textAlign: "left",
              cursor: "pointer",
            }}
            onClick={() => props.onOpen(record.id)}
          >
            {record.pageIcon ? <PageIcon icon={record.pageIcon} size={16} /> : null}
            <strong>{props.titleOf(record)}</strong>
            <span className="small" style={{ marginLeft: "auto" }}>
              {props.properties
                .filter((prop) => prop.type !== "title")
                .slice(0, 2)
                .map((prop) => `${prop.name}: ${valueToText(record.properties[prop.name]) || "-"}`)
                .join(" · ")}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function FeedView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  titleOf: (record: RecordRow) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <div className="feed-view">
      {props.records.length === 0 ? <EmptyState title="No records" /> : null}
      {props.records.map((record) => (
        <article key={record.id} className="feed-card">
          <button type="button" className="feed-card-title" onClick={() => props.onOpen(record.id)}>
            {record.pageIcon ? <PageIcon icon={record.pageIcon} size={18} /> : <Icon name="file-text" size={17} />}
            <strong>{props.titleOf(record)}</strong>
          </button>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {props.properties
              .filter((property) => property.type !== "title")
              .slice(0, 4)
              .map((property) => {
                const raw = record.properties[property.name];
                if (property.type === "select" || property.type === "status") {
                  const text = valueToText(raw);
                  return (
                    <StatusPill key={property.id} value={text} color={optionColor(property.config.options, text)} />
                  );
                }
                const text = valueToText(raw);
                return text ? (
                  <span key={property.id} className="small">
                    {property.name}: {text}
                  </span>
                ) : null;
              })}
          </div>
        </article>
      ))}
    </div>
  );
}

export function DashboardView(props: {
  dashboard: NonNullable<QueryResult["dashboard"]>;
  titleOf: (record: RecordRow) => string;
}) {
  return (
    <div className="dashboard-grid">
      {props.dashboard.map((item) => (
        <section key={item.widget.id} className="card">
          <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>{item.widget.title}</h3>
          <p className="small">
            {item.result.total} record(s) · {String(item.widget.aggregate ?? "count")}
          </p>
          {item.result.records.slice(0, 5).map((record) => (
            <div key={record.id} className="item-row">
              <span>{props.titleOf(record)}</span>
              <span className="small" style={{ marginLeft: "auto" }}>
                {valueToText(record.properties[item.widget.property ?? ""])}
              </span>
            </div>
          ))}
        </section>
      ))}
      {props.dashboard.length === 0 ? (
        <EmptyState title="No widgets yet" hint="Add widgets in View settings to see totals, charts and lists here." />
      ) : null}
    </div>
  );
}

function TableView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  titleOf: (record: RecordRow) => string;
  canEdit: boolean;
  calculations: Record<string, number | string | null>;
  groups: Array<{ key: string; label: string; count: number }>;
  viewConfig: Record<string, unknown>;
  onOpen: (id: string) => void;
  onUpdate: (record: RecordRow, property: PropertyDef, value: unknown) => void | Promise<void>;
  onRunButton: (record: RecordRow, property: PropertyDef) => Promise<void>;
  onAdd: () => void;
  canEditStructure?: boolean;
  onManageProperties?: () => void;
  onUpdateViewConfig?: (patch: Record<string, unknown>) => void | Promise<void>;
  workspaceId: string;
}) {
  const { numberFormat } = useUserAppPreferences();
  const [runningButton, setRunningButton] = useState<string | null>(null);
  const showAddProperty = Boolean(props.canEditStructure && props.onManageProperties);
  const layout = useColumnLayout({
    properties: props.properties,
    viewConfig: props.viewConfig ?? {},
    canEdit: props.canEdit,
    onUpdate: props.onUpdateViewConfig,
    extraColumnsWidth: (showAddProperty ? 140 : 0) + 36,
  });
  const colorRules = readColorRules(props.viewConfig?.colorRules);
  const subitemDisplayMode = readSubitemDisplayMode(props.viewConfig);
  const [collapsedSubitems, setCollapsedSubitems] = useState<Set<string>>(() => new Set());
  function toggleSubitems(recordId: string) {
    setCollapsedSubitems((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }
  function orderedRows(list: RecordRow[]): OrderedSubitemRow[] {
    return arrangeSubitemRows(list, subitemDisplayMode, collapsedSubitems);
  }
  const placeholderRows = props.canEdit ? Math.max(0, 4 - props.records.length) : 0;
  const groupPropertyName = typeof props.viewConfig?.groupBy === "string" ? props.viewConfig.groupBy : "";
  const groupProperty = groupPropertyName
    ? props.properties.find((property) => property.name === groupPropertyName)
    : undefined;
  const groupMap = new Map<string, { key: string; label: string; records: RecordRow[] }>();
  if (groupProperty) {
    for (const record of props.records) {
      const raw = record.properties[groupProperty.name];
      const rawKeys = Array.isArray(raw) ? raw.map((item) => valueToText(item)).filter(Boolean) : [valueToText(raw)];
      const keys = rawKeys.length > 0 ? rawKeys : ["__empty__"];
      for (const key of keys) {
        let group = groupMap.get(key);
        if (!group) {
          group = { key, label: key === "__empty__" ? "No value" : key, records: [] };
          groupMap.set(key, group);
        }
        group.records.push(record);
      }
    }
  }
  const recordGroups = [...groupMap.values()].sort((left, right) => {
    if (left.key === "__empty__") return 1;
    if (right.key === "__empty__") return -1;
    return left.label.localeCompare(right.label, "en-US", { numeric: true, sensitivity: "base" });
  });

  function renderRecordRow(row: OrderedSubitemRow) {
    const { record } = row;
    const rowTone = recordColorTone(record, colorRules, props.properties);
    return (
      <tr key={record.id} className={rowTone ? `db-row-color status-tone-${rowTone}` : undefined}>
        {props.properties.map((property) => {
          const value = record.properties[property.name];
          const key = `${record.id}:${property.id}`;
          if (property.type === "formula" && formulaDisplaySettings(property).isProgress) {
            return (
              <td key={property.id}>
                <FormulaProgressCell
                  property={property}
                  value={value}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                />
              </td>
            );
          }
          if (property.type === "title") {
            const titleText = valueToText(value);
            return (
              <td key={property.id} className="db-title-cell">
                <div className="db-title-cell-wrap" style={row.depth > 0 ? { paddingLeft: row.depth * 18 } : undefined}>
                  {row.hasChildren && subitemDisplayMode === "nested" ? (
                    <button
                      type="button"
                      className="icon-btn db-subitem-toggle"
                      aria-label={`${collapsedSubitems.has(record.id) ? "Expand" : "Collapse"} sub-items of ${props.titleOf(record)}`}
                      aria-expanded={!collapsedSubitems.has(record.id)}
                      onClick={() => toggleSubitems(record.id)}
                    >
                      <Icon name={collapsedSubitems.has(record.id) ? "chevron-right" : "chevron-down"} size={12} />
                    </button>
                  ) : row.depth > 0 ? (
                    <span className="db-subitem-spacer" aria-hidden="true" />
                  ) : null}
                  {record.pageIcon ? <PageIcon icon={record.pageIcon} size={16} /> : null}
                  {layout.wrapText ? (
                    <textarea
                      className="cell-input cell-title-input cell-textarea"
                      rows={2}
                      aria-label={`${property.name} of ${props.titleOf(record)}`}
                      defaultValue={titleText}
                      key={`${key}:${titleText}`}
                      disabled={!props.canEdit}
                      onBlur={(event) => {
                        const raw = event.target.value;
                        if (raw === titleText) return;
                        props.onUpdate(record, property, raw || null);
                      }}
                    />
                  ) : (
                    <input
                      className="cell-input cell-title-input"
                      aria-label={`${property.name} of ${props.titleOf(record)}`}
                      defaultValue={titleText}
                      key={`${key}:${titleText}`}
                      disabled={!props.canEdit}
                      onBlur={(event) => {
                        const raw = event.target.value;
                        if (raw === titleText) return;
                        props.onUpdate(record, property, raw || null);
                      }}
                    />
                  )}
                </div>
              </td>
            );
          }
          if (property.type === "button") {
            return (
              <td key={property.id}>
                <button
                  type="button"
                  className="btn btn-sm cell-action-btn"
                  aria-label={`${property.name} of ${props.titleOf(record)}`}
                  disabled={!props.canEdit || runningButton === key}
                  onClick={async () => {
                    setRunningButton(key);
                    try {
                      await props.onRunButton(record, property);
                    } finally {
                      setRunningButton(null);
                    }
                  }}
                >
                  {buttonPropertyLabel(property)}
                </button>
              </td>
            );
          }
          if (property.type === "verification") {
            return (
              <td key={property.id}>
                <VerificationCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (property.type === "files") {
            return (
              <td key={property.id}>
                <FilesPropertyCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  workspaceId={props.workspaceId}
                  compact
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (property.type === "place") {
            return (
              <td key={property.id}>
                <PlacePropertyCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (isReadOnlyType(property.type)) {
            const text =
              property.type === "formula" ? formatFormulaValue(property, value, numberFormat) : valueToText(value);
            return (
              <td key={property.id} title={text}>
                {text || <span className="muted">-</span>}
              </td>
            );
          }
          if (property.type === "checkbox") {
            return (
              <td key={property.id}>
                <input
                  type="checkbox"
                  aria-label={`${property.name} of ${props.titleOf(record)}`}
                  checked={Boolean(value)}
                  disabled={!props.canEdit}
                  onChange={(event) => props.onUpdate(record, property, event.target.checked)}
                />
              </td>
            );
          }
          if (property.type === "select" || property.type === "status") {
            const current = valueToText(value);
            return (
              <td key={property.id}>
                {props.canEdit ? (
                  <StatusPillSelect
                    value={current}
                    options={property.config.options}
                    onChange={(next) => props.onUpdate(record, property, next)}
                    ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  />
                ) : (
                  <StatusPill value={current} color={optionColor(property.config.options, current)} />
                )}
              </td>
            );
          }
          if (property.type === "relation") {
            return (
              <td key={property.id}>
                <RelationCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (property.type === "multi_select" || property.type === "people") {
            return (
              <td key={property.id}>
                <MultiSelectCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  workspaceId={props.workspaceId}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (property.type === "date") {
            const rawDate =
              typeof value === "string"
                ? value
                : typeof value === "object" && value !== null && "start" in value
                  ? String((value as { start?: unknown }).start ?? "")
                  : "";
            return (
              <td key={property.id}>
                <DateField
                  value={rawDate}
                  onChange={(next) => props.onUpdate(record, property, next)}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  disabled={!props.canEdit}
                />
              </td>
            );
          }
          if (isConnectorPropertyType(property.type)) {
            return (
              <td key={property.id}>
                <ConnectorCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  workspaceId={props.workspaceId}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (property.type === "url" || property.type === "email" || property.type === "phone") {
            return (
              <td key={property.id}>
                <ValidatedLinkCell
                  property={property}
                  value={value}
                  canEdit={props.canEdit}
                  ariaLabel={`${property.name} of ${props.titleOf(record)}`}
                  onChange={(next) => props.onUpdate(record, property, next)}
                />
              </td>
            );
          }
          if (layout.wrapText && property.type === "rich_text") {
            return (
              <td key={property.id}>
                <textarea
                  className="cell-input cell-textarea"
                  rows={2}
                  aria-label={`${property.name} of ${props.titleOf(record)}`}
                  disabled={!props.canEdit}
                  defaultValue={valueToText(value)}
                  key={`${key}:${valueToText(value)}`}
                  onBlur={(event) => {
                    const raw = event.target.value;
                    if (raw === valueToText(value)) return;
                    props.onUpdate(record, property, raw);
                  }}
                />
              </td>
            );
          }
          return (
            <td key={property.id}>
              <input
                className="cell-input"
                aria-label={`${property.name} of ${props.titleOf(record)}`}
                type={property.type === "number" ? "number" : "text"}
                step={property.type === "number" ? "any" : undefined}
                maxLength={property.type === "rich_text" ? 2000 : undefined}
                inputMode={property.type === "number" ? "decimal" : undefined}
                placeholder={
                  property.type === "number" ? "0" : property.type === "rich_text" ? "Add text..." : undefined
                }
                disabled={!props.canEdit}
                defaultValue={valueToText(value)}
                key={`${key}:${valueToText(value)}`}
                onBlur={(event) => {
                  const raw = event.target.value;
                  if (raw === valueToText(value)) return;
                  let next: unknown = raw;
                  if (property.type === "number") next = raw.trim() === "" ? null : Number(raw);
                  props.onUpdate(record, property, next);
                }}
              />
            </td>
          );
        })}
        <td className="db-row-actions-cell">
          <button
            type="button"
            className="icon-btn db-open-btn"
            aria-label="Open"
            title="Open record"
            onClick={() => props.onOpen(record.id)}
          >
            <Icon name="arrow-right" size={14} />
          </button>
        </td>
      </tr>
    );
  }

  return (
    <div className="table-scroll db-table-scroll">
      <table
        ref={layout.tableRef}
        className={`data-table db-table${layout.tableClass ? ` ${layout.tableClass}` : ""}`}
        style={layout.tableStyle}
      >
        {layout.hasWidths ? (
          <colgroup>
            {props.properties.map((property) => (
              <col
                key={property.id}
                style={{
                  width: layout.columnWidth(property.name) ? `${layout.columnWidth(property.name)}px` : undefined,
                }}
              />
            ))}
            {showAddProperty ? <col /> : null}
            <col style={{ width: 36 }} />
          </colgroup>
        ) : null}
        <thead>
          <tr>
            {props.properties.map((property) => (
              <th
                key={property.id}
                scope="col"
                style={
                  layout.columnWidth(property.name)
                    ? {
                        width: `${layout.columnWidth(property.name)}px`,
                        minWidth: `${layout.columnWidth(property.name)}px`,
                        maxWidth: `${layout.columnWidth(property.name)}px`,
                      }
                    : undefined
                }
              >
                <div className="db-th-cell">
                  <span className="db-th-content">
                    <Icon name={propertyIcon(property.type)} size={13} />
                    <span>{property.name}</span>
                  </span>
                  {props.canEdit ? (
                    <>
                      <button
                        type="button"
                        className="db-col-menu-btn"
                        aria-label={`Column options ${property.name}`}
                        aria-haspopup="menu"
                        aria-expanded={layout.menuProperty === property.name}
                        onClick={(event) => {
                          event.stopPropagation();
                          layout.toggleColumnMenu(property.name);
                        }}
                      >
                        <Icon name="more-horizontal" size={14} />
                      </button>
                      <span className="col-resize-handle" {...layout.resizeHandleProps(property)} />
                    </>
                  ) : null}
                </div>
                {layout.menuProperty === property.name ? (
                  <div className="db-col-menu" role="menu" aria-label={`Options for ${property.name}`}>
                    <button type="button" role="menuitem" onClick={() => void layout.toggleFreeze(property)}>
                      <Icon name="lock" size={13} />{" "}
                      {layout.isFrozen(property.name) ? "Unfreeze column" : "Freeze column"}
                    </button>
                    <button type="button" role="menuitem" onClick={() => layout.resetWidth(property)}>
                      <Icon name="refresh" size={13} /> Reset width
                    </button>
                    <button type="button" role="menuitem" onClick={() => void layout.toggleWrapText()}>
                      <Icon name="type" size={13} /> {layout.wrapText ? "Unwrap text" : "Wrap text"}
                    </button>
                  </div>
                ) : null}
              </th>
            ))}
            {showAddProperty ? (
              <th scope="col" className="db-add-property-head">
                <button
                  type="button"
                  className="db-add-property-btn"
                  aria-label="Add property"
                  onClick={props.onManageProperties}
                >
                  <Icon name="plus" size={13} /> Add property
                </button>
              </th>
            ) : null}
            <th scope="col" className="db-row-actions-head" aria-label="Row actions" />
          </tr>
        </thead>
        <tbody>
          {props.canEdit ? (
            <tr className="db-new-page-row">
              {props.properties.map((property, index) => (
                <td key={property.id}>
                  {index === 0 ? (
                    <button type="button" className="db-new-page-btn" onClick={props.onAdd}>
                      <Icon name="plus" size={14} /> New page
                    </button>
                  ) : null}
                </td>
              ))}
              {showAddProperty ? <td /> : null}
              <td />
            </tr>
          ) : null}
          {!props.canEdit && props.records.length === 0 ? (
            <tr>
              <td
                colSpan={props.properties.length + (showAddProperty ? 1 : 0) + 1}
                style={{ textAlign: "center", padding: 24, color: "var(--color-text-secondary)" }}
              >
                No records found.
              </td>
            </tr>
          ) : null}
          {groupProperty
            ? recordGroups.map((group) => (
                <Fragment key={group.key}>
                  <tr className="db-group-row">
                    <td
                      colSpan={Math.max(1, props.properties.length + (showAddProperty ? 1 : 0) + 1)}
                      className="db-group-cell"
                    >
                      <span className="db-group-label">
                        <Icon name="chevron-down" size={12} /> {group.label}
                        <span className="badge badge-muted">{group.records.length}</span>
                      </span>
                    </td>
                  </tr>
                  {orderedRows(group.records).map((row) => renderRecordRow(row))}
                </Fragment>
              ))
            : orderedRows(props.records).map((row) => renderRecordRow(row))}
          {Array.from({ length: placeholderRows }, (_, rowIndex) => (
            <tr key={`db-empty-row-${rowIndex}`} className="db-empty-row">
              {props.properties.map((property) => (
                <td key={property.id} />
              ))}
              {showAddProperty ? <td /> : null}
              <td />
            </tr>
          ))}
        </tbody>
        {Object.keys(props.calculations ?? {}).length > 0 ? (
          <tfoot>
            <tr>
              {props.properties.map((property) => (
                <td
                  key={property.id}
                  style={{
                    background: "var(--color-surface-sunken)",
                    fontSize: "var(--text-xs)",
                    fontWeight: 600,
                  }}
                >
                  {property.name in (props.calculations ?? {})
                    ? `${property.name}: ${String(props.calculations[property.name] ?? "-")}`
                    : ""}
                </td>
              ))}
              {showAddProperty ? <td style={{ background: "var(--color-surface-sunken)" }} /> : null}
              <td style={{ background: "var(--color-surface-sunken)" }} />
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

export function BoardView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  view: ViewDef;
  titleOf: (record: RecordRow) => string;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onUpdate: (record: RecordRow, property: PropertyDef, value: unknown) => void;
  onAdd: (groupValue: string) => void;
}) {
  const configuredGroup = String(props.view.config.boardGroupProperty ?? props.view.config.groupBy ?? "");
  const groupProperty =
    props.properties.find(
      (property) => property.name === configuredGroup && (property.type === "select" || property.type === "status"),
    ) ?? props.properties.find((property) => property.type === "select" || property.type === "status");
  const groupName = groupProperty?.name ?? "";
  const [dragId, setDragId] = useState<string | null>(null);
  if (!groupProperty) {
    return (
      <EmptyState
        title="Set up board groups"
        hint="Add a Select or Status property in Properties, then choose it in View settings."
      />
    );
  }
  const configuredOptions = Array.isArray(groupProperty.config.options)
    ? (groupProperty.config.options as Array<string | { name?: string; value?: string; label?: string }>)
        .map((option) =>
          typeof option === "string" ? option : String(option.value ?? option.name ?? option.label ?? ""),
        )
        .filter(Boolean)
    : [];
  const values = new Set<string>(configuredOptions);
  for (const record of props.records) {
    const value = valueToText(record.properties[groupName]);
    if (value) values.add(value);
  }
  const groups = [...values];
  if (props.records.some((record) => !valueToText(record.properties[groupName]))) groups.push("__empty__");
  const colorRules = readColorRules(props.view.config?.colorRules);
  return (
    <div className="kanban">
      {groups.map((groupValue) => {
        const groupRecords = props.records.filter(
          (record) => (valueToText(record.properties[groupName]) || "__empty__") === groupValue,
        );
        return (
          <section
            key={groupValue}
            className="kanban-column"
            aria-label={`Column ${groupValue === "__empty__" ? "No value" : groupValue}`}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => {
              if (dragId && groupProperty && groupValue !== "__empty__") {
                const record = props.records.find((item) => item.id === dragId);
                if (record) props.onUpdate(record, groupProperty, groupValue);
              }
              setDragId(null);
            }}
          >
            <h3>
              <span>{groupValue === "__empty__" ? "No value" : groupValue}</span>
              <span className="badge badge-muted">{groupRecords.length}</span>
            </h3>
            {groupRecords.map((record) => {
              const tone = recordColorTone(record, colorRules, props.properties);
              return (
                <article
                  key={record.id}
                  className={`kanban-card${tone ? ` db-row-color status-tone-${tone}` : ""}`}
                  draggable={props.canEdit}
                  onDragStart={() => setDragId(record.id)}
                  onClick={() => props.onOpen(record.id)}
                >
                  <strong>{props.titleOf(record)}</strong>
                  <div style={{ marginTop: 6 }}>
                    {props.properties
                      .filter((property) => property.type !== "title" && property.name !== groupName)
                      .slice(0, 3)
                      .map((property) => (
                        <div key={property.id} className="small">
                          {property.name}: {valueToText(record.properties[property.name]) || "-"}
                        </div>
                      ))}
                  </div>
                </article>
              );
            })}
            {props.canEdit ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => props.onAdd(groupValue)}>
                <Icon name="plus" size={13} /> Add
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export function GalleryView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  titleOf: (record: RecordRow) => string;
  onOpen: (id: string) => void;
  viewConfig?: Record<string, unknown>;
}) {
  if (props.records.length === 0) return <EmptyState title="Empty gallery" />;
  const colorRules = readColorRules(props.viewConfig?.colorRules);
  return (
    <div className="gallery-grid">
      {props.records.map((record) => (
        <article
          key={record.id}
          className={`gallery-card${
            recordColorTone(record, colorRules, props.properties)
              ? ` db-row-color status-tone-${recordColorTone(record, colorRules, props.properties)}`
              : ""
          }`}
          onClick={() => props.onOpen(record.id)}
          onKeyDown={(event) => {
            if (event.key === "Enter") props.onOpen(record.id);
          }}
        >
          <div className="gallery-cover" aria-hidden="true">
            {props.titleOf(record).slice(0, 1).toUpperCase()}
          </div>
          <strong>{props.titleOf(record)}</strong>
          <div style={{ marginTop: 6 }}>
            {props.properties
              .filter((property) => property.type !== "title")
              .slice(0, 3)
              .map((property) => (
                <div key={property.id} className="small">
                  {property.name}: {valueToText(record.properties[property.name]) || "-"}
                </div>
              ))}
          </div>
        </article>
      ))}
    </div>
  );
}

export function CalendarView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  dateProperty: string;
  titleOf: (record: RecordRow) => string;
  cursor: Date;
  setCursor: (date: Date) => void;
  onOpen: (id: string) => void;
  onAddOnDate: (date: string) => void;
  canEdit: boolean;
}) {
  const year = props.cursor.getFullYear();
  const month = props.cursor.getMonth();
  const firstDay = new Date(year, month, 1);
  const startOffset = firstDay.getDay();
  const _daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<{ date: Date; current: boolean; iso: string }> = [];
  for (let index = 0; index < 42; index += 1) {
    const day = new Date(year, month, 1 - startOffset + index);
    cells.push({
      date: day,
      current: day.getMonth() === month,
      iso: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`,
    });
  }
  const hasDateProperty = props.properties.some(
    (property) =>
      property.name === props.dateProperty && ["date", "created_time", "last_edited_time"].includes(property.type),
  );
  const eventsByDate = new Map<string, RecordRow[]>();
  for (const record of props.records) {
    const raw = record.properties[props.dateProperty];
    const text =
      typeof raw === "string"
        ? raw
        : typeof raw === "object" && raw !== null && "start" in (raw as Record<string, unknown>)
          ? String((raw as { start: unknown }).start)
          : "";
    if (!text) continue;
    const iso = text.slice(0, 10);
    eventsByDate.set(iso, [...(eventsByDate.get(iso) ?? []), record]);
  }
  return (
    <div>
      {!hasDateProperty ? (
        <p className="db-view-hint small">
          <Icon name="calendar" size={14} /> Choose a date property in View settings to place records on the calendar.
        </p>
      ) : null}
      <div className="row-between" style={{ marginBottom: 8 }}>
        <button type="button" className="btn btn-sm" onClick={() => props.setCursor(new Date(year, month - 1, 1))}>
          <Icon name="chevron-left" size={14} /> Previous
        </button>
        <strong>{props.cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" })}</strong>
        <button type="button" className="btn btn-sm" onClick={() => props.setCursor(new Date(year, month + 1, 1))}>
          Next <Icon name="chevron-right" size={14} />
        </button>
      </div>
      <div className="calendar-grid" role="grid" aria-label="Database calendar">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
          <div key={day} className="calendar-weekday" role="columnheader">
            {day}
          </div>
        ))}
        {cells.map((cell) => (
          <div key={cell.iso} className={`calendar-cell${cell.current ? "" : " other-month"}`} role="gridcell">
            <div className="row-between">
              <span>{cell.date.getDate()}</span>
              {props.canEdit && cell.current ? (
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 18, height: 18, fontSize: 11 }}
                  aria-label={`Add record on ${cell.iso}`}
                  onClick={() => props.onAddOnDate(cell.iso)}
                >
                  <Icon name="plus" size={11} />
                </button>
              ) : null}
            </div>
            {(eventsByDate.get(cell.iso) ?? []).map((record) => (
              <button
                key={record.id}
                type="button"
                className="calendar-event"
                title={props.titleOf(record)}
                onClick={() => props.onOpen(record.id)}
              >
                {props.titleOf(record)}
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TimelineView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  startProperty: string;
  endProperty?: string;
  titleOf: (record: RecordRow) => string;
  onOpen: (id: string) => void;
}) {
  function dateOf(record: RecordRow, propertyName: string | undefined): number | null {
    if (!propertyName) return null;
    const raw = record.properties[propertyName];
    const text =
      typeof raw === "string"
        ? raw
        : typeof raw === "object" && raw !== null && "start" in (raw as Record<string, unknown>)
          ? String((raw as { start: unknown }).start)
          : null;
    if (!text) return null;
    const time = Date.parse(text);
    return Number.isNaN(time) ? null : time;
  }
  const rows = props.records
    .map((record) => ({
      record,
      start: dateOf(record, props.startProperty),
      end: dateOf(record, props.endProperty) ?? dateOf(record, props.startProperty),
    }))
    .filter((row) => row.start !== null);
  if (rows.length === 0)
    return (
      <EmptyState
        title="No dates to show"
        hint={
          props.startProperty
            ? "Add dates to records to see them on the timeline."
            : "Choose a start date property in View settings to place records on the timeline."
        }
      />
    );
  const min = Math.min(...rows.map((row) => row.start!));
  const max = Math.max(...rows.map((row) => Math.max(row.start!, row.end ?? row.start!)));
  const span = Math.max(1, max - min);
  return (
    <div className="timeline" aria-label="Timeline">
      {rows.map((row) => {
        const left = ((row.start! - min) / span) * 100;
        const width = Math.max(2, (((row.end ?? row.start!) - row.start! + 86_400_000) / span) * 100);
        return (
          <div key={row.record.id} className="timeline-row">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ justifyContent: "flex-start", overflow: "hidden" }}
              onClick={() => props.onOpen(row.record.id)}
            >
              {props.titleOf(row.record)}
            </button>
            <div className="timeline-track">
              <div
                className="timeline-bar"
                style={{
                  left: `${Math.min(96, left)}%`,
                  width: `${Math.min(100 - Math.min(96, left), width)}%`,
                }}
                title={`${new Date(row.start!).toLocaleDateString("en-US")} - ${new Date(row.end ?? row.start!).toLocaleDateString("en-US")}`}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ChartView(props: { records: RecordRow[]; view: ViewDef; properties: PropertyDef[] }) {
  const config = props.view.config ?? {};
  const xAxis = String(
    config.xAxis ??
      props.properties.find((property) => property.type === "select" || property.type === "status")?.name ??
      props.properties.find((property) => property.type === "title")?.name ??
      props.properties[0]?.name ??
      "",
  );
  const yAxis = typeof config.yAxis === "string" && config.yAxis.trim() ? config.yAxis : undefined;
  const chartType = String(config.chartType ?? "bar");
  const chartTypeLabel =
    { bar: "Bar chart", line: "Line chart", pie: "Pie chart", donut: "Donut chart", number: "Indicator" }[chartType] ??
    "Chart";
  const buckets = new Map<string, number>();
  for (const record of props.records) {
    const key = valueToText(record.properties[xAxis]) || "No value";
    if (yAxis) {
      const raw = record.properties[yAxis];
      const numeric =
        typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
      buckets.set(key, (buckets.get(key) ?? 0) + (Number.isFinite(numeric) ? numeric : 0));
    } else {
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
  }
  const entries = [...buckets.entries()];
  const max = Math.max(1, ...entries.map(([, value]) => Math.abs(value)));
  const formatValue = (value: number) => (Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2))));
  const title = `${chartTypeLabel} - ${xAxis || "-"}${yAxis ? ` × ${yAxis}` : " (count)"}`;
  if (chartType === "number") {
    const total = entries.reduce((sum, [, value]) => sum + value, 0);
    return (
      <div className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <strong>{title}</strong>
          <span className="small">{props.records.length} record(s)</span>
        </div>
        <div className="stat-card">
          <div className="stat-value">{formatValue(total)}</div>
          <div className="stat-label">total</div>
        </div>
      </div>
    );
  }
  if ((chartType === "pie" || chartType === "donut") && entries.length > 0) {
    const positive = entries.map(([, value]) => Math.max(0, value));
    const total = positive.reduce((sum, value) => sum + value, 0);
    if (total > 0) {
      const palette = [
        "var(--color-accent-default)",
        "var(--color-success-fg)",
        "var(--color-warning-fg)",
        "var(--color-danger-fg)",
        "#a78bfa",
        "#f472b6",
      ];
      let cursor = 0;
      const stops = entries.map(([, value], index) => {
        const share = (Math.max(0, value) / total) * 100;
        const start = cursor;
        cursor += share;
        return `${palette[index % palette.length]} ${start}% ${cursor}%`;
      });
      return (
        <div className="card">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <strong>{title}</strong>
            <span className="small">{props.records.length} record(s)</span>
          </div>
          <div className="chart-pie-layout">
            <div
              className={`chart-pie${chartType === "donut" ? " donut" : ""}`}
              role="img"
              aria-label={`${chartTypeLabel} by ${xAxis}`}
              style={{ background: `conic-gradient(${stops.join(", ")})` }}
            >
              {chartType === "donut" ? <span className="chart-donut-hole" /> : null}
            </div>
            <ul className="chart-legend">
              {entries.map(([key, value], index) => (
                <li key={key}>
                  <span
                    className="chart-legend-dot"
                    style={{ background: palette[index % palette.length] }}
                    aria-hidden="true"
                  />
                  <span className="chart-legend-label">{key}</span>
                  <span className="small">{formatValue(value)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    }
  }
  if (chartType === "line") {
    const width = 560;
    const height = 270;
    const padX = 40;
    const padTop = 34;
    const padBottom = 42;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;
    const values = entries.map(([, value]) => value);
    const maxY = values.length > 0 ? Math.max(...values, 0) : 0;
    const minY = values.length > 0 ? Math.min(...values, 0) : 0;
    const span = Math.max(1e-9, maxY - minY);
    const points = entries.map(([label, value], index) => ({
      label,
      value,
      x: entries.length === 1 ? padX + plotW / 2 : padX + (index / (entries.length - 1)) * plotW,
      y: padTop + plotH - ((value - minY) / span) * plotH,
    }));
    const gridValues = [minY, minY + span / 2, maxY];
    return (
      <div className="card">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <strong>{title}</strong>
          <span className="small">{props.records.length} record(s)</span>
        </div>
        {points.length === 0 ? (
          <p className="muted chart-empty">No data to display.</p>
        ) : (
          <svg
            className="chart-line-svg"
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={`${chartTypeLabel} by ${xAxis}`}
          >
            {gridValues.map((gridValue, index) => {
              const y = padTop + plotH - ((gridValue - minY) / span) * plotH;
              return (
                <g key={index}>
                  <line className="chart-line-grid" x1={padX} y1={y} x2={width - padX} y2={y} />
                  <text className="chart-line-axis-label" x={padX - 6} y={y + 4} textAnchor="end">
                    {formatValue(gridValue)}
                  </text>
                </g>
              );
            })}
            <polyline
              className="chart-line-path"
              points={points.map((point) => `${point.x},${point.y}`).join(" ")}
              fill="none"
            />
            {points.map((point) => (
              <g key={point.label}>
                <circle className="chart-line-point" cx={point.x} cy={point.y} r={5}>
                  <title>{`${point.label}: ${formatValue(point.value)}`}</title>
                </circle>
                <text className="chart-line-value" x={point.x} y={Math.max(14, point.y - 12)} textAnchor="middle">
                  {formatValue(point.value)}
                </text>
                <text className="chart-line-axis-label" x={point.x} y={height - 12} textAnchor="middle">
                  {point.label.length > 16 ? `${point.label.slice(0, 14)}...` : point.label}
                </text>
              </g>
            ))}
          </svg>
        )}
      </div>
    );
  }
  return (
    <div className="card">
      <div className="row-between" style={{ marginBottom: 8 }}>
        <strong>{title}</strong>
        <span className="small">{props.records.length} record(s)</span>
      </div>
      <div className="chart-bars" role="img" aria-label={`${chartTypeLabel} by ${xAxis}`}>
        {entries.length === 0 ? <span className="muted chart-empty">No data to display.</span> : null}
        {entries.map(([key, value]) => (
          <div key={key} className="chart-bar-col" title={`${key}: ${formatValue(value)}`}>
            <span>{formatValue(value)}</span>
            <div className="chart-bar" style={{ height: `${Math.max(4, (Math.max(0, value) / max) * 170)}px` }} />
            <span
              style={{
                maxWidth: 80,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {key}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MapView(props: {
  records: RecordRow[];
  properties: PropertyDef[];
  placeProperty?: string;
  titleOf: (record: RecordRow) => string;
  onOpen: (id: string) => void;
}) {
  const placeProperty =
    props.properties.find((property) => property.type === "place" && property.name === props.placeProperty) ??
    props.properties.find((property) => property.type === "place");
  if (!placeProperty) {
    return (
      <EmptyState
        title="Set up map locations"
        hint="Add a Place property in Properties, then choose it in View settings."
      />
    );
  }
  const points = props.records
    .map((record) => {
      const raw = record.properties[placeProperty.name];
      const place =
        typeof raw === "object" && raw !== null ? (raw as { lat?: number; lng?: number; name?: string }) : null;
      return { record, place };
    })
    .filter((item) => item.place && typeof item.place.lat === "number" && typeof item.place.lng === "number");
  if (points.length === 0)
    return <EmptyState title="No locations yet" hint="Fill in place values on records to see them on the map." />;
  return (
    <div className="map-grid" aria-label="Records map">
      {points.map(({ record, place }) => (
        <button key={record.id} type="button" className="map-pin" onClick={() => props.onOpen(record.id)}>
          <strong>
            <Icon name="map-pin" size={14} /> {props.titleOf(record)}
          </strong>
          <div className="small">{place!.name ?? `${place!.lat!.toFixed(3)}, ${place!.lng!.toFixed(3)}`}</div>
        </button>
      ))}
    </div>
  );
}

function formConditionValueOptions(property: PropertyDef): Array<{ value: string; label: string }> {
  if (property.type === "checkbox") {
    return [
      { value: "true", label: "Checked" },
      { value: "false", label: "Unchecked" },
    ];
  }
  return normalizeSelectOptions(property.config.options).map((option) => ({
    value: option.value,
    label: option.value,
  }));
}

interface FormQuestionSettingDraft {
  description: string;
  required: boolean;
  display: "list" | "dropdown";
}

const FORM_BUTTON_COLOR_OPTIONS: SelectMenuOption[] = [
  { value: "blue", label: "Blue", icon: "palette" },
  { value: "green", label: "Green", icon: "palette" },
  { value: "yellow", label: "Yellow", icon: "palette" },
  { value: "orange", label: "Orange", icon: "palette" },
  { value: "red", label: "Red", icon: "palette" },
  { value: "purple", label: "Purple", icon: "palette" },
  { value: "pink", label: "Pink", icon: "palette" },
  { value: "brown", label: "Brown", icon: "palette" },
  { value: "gray", label: "Gray", icon: "palette" },
];

const FORM_BUTTON_PALETTES: Record<string, { background: string; color: string }> = {
  gray: { background: "var(--color-surface-sunken)", color: "var(--color-text-primary)" },
  blue: { background: "var(--color-accent-default)", color: "var(--color-text-on-accent)" },
  green: { background: "var(--color-success-fg)", color: "var(--color-text-on-accent)" },
  yellow: { background: "var(--color-block-bg-yellow)", color: "var(--color-block-text-yellow)" },
  orange: { background: "var(--color-block-bg-orange)", color: "var(--color-block-text-orange)" },
  red: { background: "var(--color-danger-fg)", color: "var(--color-text-on-accent)" },
  purple: { background: "var(--color-block-bg-purple)", color: "var(--color-block-text-purple)" },
  pink: { background: "var(--color-block-bg-pink)", color: "var(--color-block-text-pink)" },
  brown: { background: "var(--color-block-bg-brown)", color: "var(--color-block-text-brown)" },
};

function defaultFormQuestionSettings(
  properties: ReadonlyArray<{ name: string; type: string }>,
  raw: Record<string, { description?: unknown; required?: unknown; display?: unknown }> | undefined,
): Record<string, FormQuestionSettingDraft> {
  const result: Record<string, FormQuestionSettingDraft> = {};
  for (const property of properties) {
    const entry = raw?.[property.name];
    const fallbackDisplay = property.type === "multi_select" ? "list" : "dropdown";
    result[property.name] = {
      description: typeof entry?.description === "string" ? entry.description : "",
      required: typeof entry?.required === "boolean" ? entry.required : property.type === "title",
      display: entry?.display === "list" ? "list" : entry?.display === "dropdown" ? "dropdown" : fallbackDisplay,
    };
  }
  return result;
}

export function FormView(props: {
  view: ViewDef;
  properties: PropertyDef[];
  databaseId: string;
  canEdit: boolean;
  preview: boolean;
  setPreview: (value: boolean) => void;
  onSaved: () => void;
}) {
  const { notify } = useToast();
  const formConfig = props.view.config.form ?? {};
  const [fields, setFields] = useState<string[]>(
    formConfig.fields ?? props.properties.map((property) => property.name),
  );
  const [submitLabel, setSubmitLabel] = useState(formConfig.submitLabel ?? "Send");
  const [successMessage, setSuccessMessage] = useState(formConfig.successMessage ?? "Response recorded.");
  const [confirmationTitle, setConfirmationTitle] = useState(formConfig.confirmationTitle ?? "");
  const [buttonColor, setButtonColor] = useState<FormButtonColor>(formConfig.buttonColor ?? "blue");
  const [description, setDescription] = useState(String((formConfig as { description?: string }).description ?? ""));
  const [questionSettings, setQuestionSettings] = useState<Record<string, FormQuestionSettingDraft>>(() =>
    defaultFormQuestionSettings(props.properties, formConfig.fieldSettings),
  );
  const [isPublic, setIsPublic] = useState(formConfig.public !== false);
  const [logic, setLogic] = useState<FormLogicRule[]>(() =>
    Array.isArray(formConfig.logic) ? (formConfig.logic as FormLogicRule[]) : [],
  );
  const writableProperties = props.properties.filter(
    (property) => !isReadOnlyType(property.type) && property.type !== "verification",
  );
  const conditionSources = writableProperties.filter(
    (property) =>
      property.type === "checkbox" ||
      (["select", "status", "multi_select"].includes(property.type) &&
        normalizeSelectOptions(property.config.options).length > 0),
  );
  function defaultLogicTarget(sourceName: string): string {
    return (
      writableProperties.find(
        (property) => fields.includes(property.name) && property.name !== sourceName && property.type !== "title",
      )?.name ??
      writableProperties.find((property) => fields.includes(property.name) && property.name !== sourceName)?.name ??
      ""
    );
  }
  function addLogicRule() {
    const source = conditionSources.find((property) => fields.includes(property.name));
    if (!source) {
      notify(
        "Add a multiple-choice, multi-select or checkbox question to the form before adding conditional logic.",
        "error",
      );
      return;
    }
    const targetName = defaultLogicTarget(source.name);
    if (!targetName) {
      notify("Add another question to the form before adding conditional logic.", "error");
      return;
    }
    setLogic((current) => [
      ...current,
      { when: source.name, equals: formConditionValueOptions(source)[0]?.value ?? "", show: targetName },
    ]);
  }
  function updateLogicRule(index: number, patch: Partial<FormLogicRule>) {
    setLogic((current) =>
      current.map((rule, ruleIndex) => {
        if (ruleIndex !== index) return rule;
        const next = { ...rule, ...patch };
        if (patch.when && patch.when !== rule.when) {
          const source = props.properties.find((property) => property.name === next.when);
          next.equals = source ? (formConditionValueOptions(source)[0]?.value ?? "") : "";
          if (next.show === next.when) next.show = defaultLogicTarget(next.when) || next.show;
        }
        if (next.show === next.when) next.show = defaultLogicTarget(next.when) || next.show;
        return next;
      }),
    );
  }
  useEffect(() => {
    const next = props.view.config.form ?? {};
    setFields(next.fields ?? props.properties.map((property) => property.name));
    setSubmitLabel(next.submitLabel ?? "Send");
    setSuccessMessage(next.successMessage ?? "Response recorded.");
    setConfirmationTitle(next.confirmationTitle ?? "");
    setButtonColor(next.buttonColor ?? "blue");
    setDescription(String((next as { description?: string }).description ?? ""));
    setQuestionSettings(defaultFormQuestionSettings(props.properties, next.fieldSettings));
    setIsPublic(next.public !== false);
    setLogic(Array.isArray(next.logic) ? (next.logic as FormLogicRule[]) : []);
  }, [props.view.id, props.properties]);
  async function save() {
    try {
      const validLogic = logic.filter(
        (rule) => fields.includes(rule.when) && fields.includes(rule.show) && rule.when !== rule.show && rule.equals,
      );
      const fieldSettings: Record<string, { description?: string; required?: boolean; display?: "list" | "dropdown" }> =
        {};
      for (const name of fields) {
        const property = props.properties.find((item) => item.name === name);
        const draft = questionSettings[name];
        if (!property || !draft) continue;
        const entry: { description?: string; required?: boolean; display?: "list" | "dropdown" } = {};
        if (draft.description.trim()) entry.description = draft.description.trim();
        const defaultRequired = property.type === "title";
        if (draft.required !== defaultRequired) entry.required = draft.required;
        if (["select", "status"].includes(property.type) && draft.display === "list") entry.display = "list";
        if (Object.keys(entry).length > 0) fieldSettings[name] = entry;
      }
      await api.patch(`/api/views/${props.view.id}`, {
        config: {
          form: {
            fields,
            submitLabel,
            successMessage,
            confirmationTitle,
            buttonColor,
            description,
            public: isPublic,
            logic: validLogic,
            fieldSettings,
          },
        },
      });
      notify("Form updated.");
      props.onSaved();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  const formUrl = `${window.location.origin}/f/${props.view.id}`;
  return (
    <div className="stack">
      <div className="panel">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <strong>Public form link</strong>
          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(formUrl).catch(() => undefined);
                notify("Link copied.");
              }}
            >
              Copy link
            </button>
            <a className="btn btn-sm btn-primary" href={formUrl} target="_blank" rel="noopener noreferrer">
              Open form
            </a>
            <button type="button" className="btn btn-sm" onClick={() => props.setPreview(!props.preview)}>
              {props.preview ? "Edit settings" : "Preview"}
            </button>
          </div>
        </div>
        <code className="code-block">{formUrl}</code>
      </div>
      {props.preview ? (
        <PublicFormEmbed viewId={props.view.id} />
      ) : (
        <div className="panel">
          <h3 style={{ fontSize: "var(--text-lg)", marginBottom: 10 }}>Form settings</h3>
          <div className="field">
            <label className="label" htmlFor="form-desc">
              Description
            </label>
            <textarea
              id="form-desc"
              className="textarea"
              value={description}
              disabled={!props.canEdit}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div className="field" style={{ flex: "1 1 240px", marginBottom: 0 }}>
              <label className="label" htmlFor="form-submit">
                Button text
              </label>
              <input
                id="form-submit"
                className="input"
                maxLength={100}
                value={submitLabel}
                disabled={!props.canEdit}
                onChange={(event) => setSubmitLabel(event.target.value)}
              />
            </div>
            <div className="field" style={{ width: 200, marginBottom: 0 }}>
              <span className="label">Button color</span>
              <SelectMenu
                value={buttonColor}
                options={FORM_BUTTON_COLOR_OPTIONS}
                onChange={(value) => setButtonColor(value as FormButtonColor)}
                ariaLabel="Button color"
                disabled={!props.canEdit}
              />
            </div>
          </div>
          <div className="field">
            <label className="label" htmlFor="form-confirm-title">
              Confirmation title
            </label>
            <input
              id="form-confirm-title"
              className="input"
              maxLength={120}
              placeholder={props.view.name}
              value={confirmationTitle}
              disabled={!props.canEdit}
              onChange={(event) => setConfirmationTitle(event.target.value)}
            />
          </div>
          <div className="field">
            <label className="label" htmlFor="form-success">
              Confirmation message
            </label>
            <input
              id="form-success"
              className="input"
              maxLength={2000}
              value={successMessage}
              disabled={!props.canEdit}
              onChange={(event) => setSuccessMessage(event.target.value)}
            />
          </div>
          <label className="checkbox-row" style={{ marginBottom: 10 }}>
            <input
              type="checkbox"
              checked={isPublic}
              disabled={!props.canEdit}
              onChange={(event) => setIsPublic(event.target.checked)}
            />{" "}
            Public form (accessible without login)
          </label>
          <fieldset style={{ border: "1px solid var(--color-border-subtle)", borderRadius: 8, padding: 12 }}>
            <legend className="label">Displayed fields</legend>
            {props.properties
              .filter((property) => !isReadOnlyType(property.type) && property.type !== "verification")
              .map((property) => (
                <label key={property.id} className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={fields.includes(property.name)}
                    disabled={!props.canEdit}
                    onChange={(event) => {
                      setFields((current) =>
                        event.target.checked
                          ? [...current, property.name]
                          : current.filter((name) => name !== property.name),
                      );
                      if (!event.target.checked) {
                        setLogic((current) =>
                          current.filter((rule) => rule.when !== property.name && rule.show !== property.name),
                        );
                      }
                    }}
                  />
                  {property.name}{" "}
                  <span className="small">({PROPERTY_TYPE_LABELS[property.type] ?? property.type})</span>
                </label>
              ))}
          </fieldset>
          <div className="stack" style={{ marginTop: 12 }} aria-label="Question settings">
            {writableProperties
              .filter((property) => fields.includes(property.name))
              .map((property) => {
                const draft =
                  questionSettings[property.name] ?? defaultFormQuestionSettings([property], undefined)[property.name]!;
                return (
                  <section
                    key={property.name}
                    className="panel form-question-settings"
                    aria-label={`Question settings for ${property.name}`}
                  >
                    <div className="row-between" style={{ gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                      <strong>{property.name}</strong>
                      <label className="checkbox-row" style={{ margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={draft.required}
                          disabled={!props.canEdit}
                          onChange={(event) =>
                            setQuestionSettings((current) => ({
                              ...current,
                              [property.name]: { ...draft, required: event.target.checked },
                            }))
                          }
                        />
                        Required
                      </label>
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label className="label" htmlFor={`form-question-desc-${property.id}`}>
                        Description
                      </label>
                      <input
                        id={`form-question-desc-${property.id}`}
                        className="input input-sm"
                        aria-label={`Description for ${property.name}`}
                        maxLength={500}
                        placeholder="Add helpful context for respondents"
                        value={draft.description}
                        disabled={!props.canEdit}
                        onChange={(event) =>
                          setQuestionSettings((current) => ({
                            ...current,
                            [property.name]: { ...draft, description: event.target.value },
                          }))
                        }
                      />
                    </div>
                    {["select", "status"].includes(property.type) ? (
                      <div className="field" style={{ marginTop: 8, marginBottom: 0, maxWidth: 260 }}>
                        <span className="label">Show options as</span>
                        <SelectMenu
                          value={draft.display}
                          ariaLabel={`Options display for ${property.name}`}
                          options={[
                            { value: "dropdown", label: "Dropdown", icon: "list" },
                            { value: "list", label: "List", icon: "list" },
                          ]}
                          onChange={(value) =>
                            setQuestionSettings((current) => ({
                              ...current,
                              [property.name]: { ...draft, display: value === "list" ? "list" : "dropdown" },
                            }))
                          }
                          disabled={!props.canEdit}
                        />
                      </div>
                    ) : null}
                  </section>
                );
              })}
          </div>
          <div className="panel" style={{ marginTop: 12 }}>
            <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
              <strong>Conditional logic</strong>
              <button type="button" className="btn btn-sm" disabled={!props.canEdit} onClick={addLogicRule}>
                <Icon name="plus" size={13} /> Add conditional logic
              </button>
            </div>
            <p className="small" style={{ marginTop: 0 }}>
              Show follow-up questions only when a multiple-choice, multi-select or checkbox question matches one exact
              answer. Questions with conditions stay hidden until a rule matches.
            </p>
            {logic.length === 0 ? (
              <p className="small muted" style={{ marginBottom: 0 }}>
                No conditional logic yet.
              </p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {logic.map((rule, index) => {
                  const sourceProperty = props.properties.find((property) => property.name === rule.when);
                  const valueOptions = sourceProperty ? formConditionValueOptions(sourceProperty) : [];
                  return (
                    <div
                      key={`${index}-${rule.when}-${rule.show}`}
                      className="row"
                      style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
                    >
                      <div style={{ width: 170 }}>
                        <span className="label">When</span>
                        <SelectMenu
                          value={rule.when}
                          ariaLabel={`Condition ${index + 1} question`}
                          options={conditionSources
                            .filter((property) => fields.includes(property.name))
                            .map((property) => ({ value: property.name, label: property.name, icon: "list" as const }))}
                          onChange={(value) => updateLogicRule(index, { when: value })}
                        />
                      </div>
                      <div style={{ width: 170 }}>
                        <span className="label">is</span>
                        <SelectMenu
                          value={rule.equals}
                          ariaLabel={`Condition ${index + 1} answer`}
                          options={valueOptions.map((option) => ({
                            value: option.value,
                            label: option.label,
                            icon: "circle-dot" as const,
                          }))}
                          onChange={(value) => updateLogicRule(index, { equals: value })}
                        />
                      </div>
                      <div style={{ width: 190 }}>
                        <span className="label">Show</span>
                        <SelectMenu
                          value={rule.show}
                          ariaLabel={`Condition ${index + 1} show`}
                          options={writableProperties
                            .filter((property) => fields.includes(property.name) && property.name !== rule.when)
                            .map((property) => ({
                              value: property.name,
                              label: property.name,
                              icon: "file-text" as const,
                            }))}
                          onChange={(value) => updateLogicRule(index, { show: value })}
                        />
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove condition ${index + 1}`}
                        disabled={!props.canEdit}
                        onClick={() => setLogic((current) => current.filter((_, ruleIndex) => ruleIndex !== index))}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {props.canEdit ? (
            <div className="row" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void save()}
                disabled={fields.length === 0}
              >
                Save settings
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function publicFormFieldError(field: { type: string; required: boolean }, raw: string): string | null {
  const value = raw.trim();
  if (field.required && field.type === "checkbox" && value !== "true") return "This field is required.";
  if (field.required && field.type !== "checkbox" && value === "") return "This field is required.";
  if (field.type === "number" && value !== "" && !Number.isFinite(Number(value))) return "Enter a valid number.";
  if (field.type === "url" || field.type === "email" || field.type === "phone")
    return validateBasicPropertyValue(field.type, value);
  return null;
}

export function PublicFormEmbed(props: { viewId: string }) {
  const [form, setForm] = useState<{
    title: string;
    description: string;
    submitLabel: string;
    successMessage: string;
    confirmationTitle?: string;
    buttonColor?: string;
    logic?: FormLogicRule[];
    fields: Array<{
      name: string;
      type: string;
      required: boolean;
      description?: string;
      display?: "list" | "dropdown";
      config: Record<string, unknown>;
    }>;
  } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => {
    api
      .get<{ form: NonNullable<typeof form> }>(`/api/public/forms/${props.viewId}`)
      .then((response) => setForm(response.form))
      .catch((caught) => setError(errorMessage(caught)));
  }, [props.viewId]);
  function clearFieldError(name: string) {
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
    if (error) setError(null);
  }
  if (error && !form) return <ErrorBanner message={error} />;
  if (!form) return <LoadingBlock />;
  const visibleFieldNames = new Set(visibleFormFieldNames(form.fields, form.logic ?? [], values));
  const visibleFormFields = form.fields.filter((field) => visibleFieldNames.has(field.name));
  if (message)
    return (
      <div className="card form-preview">
        <h2>{form.confirmationTitle?.trim() || form.title}</h2>
        <div className="banner banner-success" role="status">
          {message}
        </div>
      </div>
    );
  return (
    <form
      className="card form-preview"
      noValidate
      onSubmit={async (event) => {
        event.preventDefault();
        const nextErrors: Record<string, string> = {};
        for (const field of visibleFormFields) {
          const message = publicFormFieldError(field, values[field.name] ?? "");
          if (message) nextErrors[field.name] = message;
        }
        const emailValue = email.trim();
        if (emailValue) {
          const emailMessage = validateBasicPropertyValue("email", emailValue);
          if (emailMessage) nextErrors.__email = emailMessage;
        }
        if (Object.keys(nextErrors).length > 0) {
          setFieldErrors(nextErrors);
          setError("Fix the highlighted fields and try again.");
          return;
        }
        setFieldErrors({});
        setSubmitting(true);
        setError(null);
        try {
          const data: Record<string, unknown> = {};
          for (const field of visibleFormFields) {
            const raw = values[field.name] ?? "";
            const config = field.config ?? {};
            if (field.type === "number") data[field.name] = raw.trim() === "" ? null : Number(raw);
            else if (field.type === "checkbox") data[field.name] = raw === "true";
            else if (field.type === "multi_select")
              data[field.name] = raw === "" ? [] : raw.split(",").map((item) => item.trim());
            else if (field.type === "select" || field.type === "status") data[field.name] = raw || null;
            else if (field.type === "date") data[field.name] = raw || null;
            else if (field.type === "email" || field.type === "url" || field.type === "phone")
              data[field.name] = raw.trim() || null;
            void config;
            data[field.name] = data[field.name] === undefined ? raw : data[field.name];
          }
          const result = await api.post<{ message: string }>(`/api/public/forms/${props.viewId}/submit`, {
            data,
            ...(emailValue ? { email: emailValue } : {}),
          });
          setMessage(result.message);
        } catch (caught) {
          setError(errorMessage(caught));
        } finally {
          setSubmitting(false);
        }
      }}
    >
      <h2 style={{ fontSize: "var(--text-2xl)", marginBottom: 6 }}>{form.title}</h2>
      {form.description ? (
        <p className="muted" style={{ marginBottom: 16 }}>
          {form.description}
        </p>
      ) : null}
      {error ? (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      ) : null}
      {visibleFormFields.map((field) => {
        const fieldError = fieldErrors[field.name];
        const placeholder =
          field.type === "url"
            ? "https://example.com"
            : field.type === "email"
              ? "name@example.com"
              : field.type === "phone"
                ? "+55 11 99999-0000"
                : field.type === "number"
                  ? "0"
                  : field.type === "rich_text"
                    ? "Type your answer..."
                    : undefined;
        const inputMode =
          field.type === "number"
            ? "decimal"
            : field.type === "url"
              ? "url"
              : field.type === "email"
                ? "email"
                : field.type === "phone"
                  ? "tel"
                  : undefined;
        return (
          <div key={field.name} className="field">
            <label className="label" htmlFor={`form-field-${field.name}`}>
              {field.name}
              {field.required ? " *" : ""}
            </label>
            {field.description ? (
              <p className="small muted form-field-description" style={{ margin: "0 0 6px" }}>
                {field.description}
              </p>
            ) : null}
            {field.type === "checkbox" ? (
              <SelectMenu
                id={`form-field-${field.name}`}
                value={values[field.name] ?? "false"}
                options={[
                  { value: "false", label: "No", icon: "x" },
                  { value: "true", label: "Yes", icon: "check" },
                ]}
                onChange={(value) => setValues({ ...values, [field.name]: value })}
                ariaLabel={field.name}
              />
            ) : field.type === "multi_select" && normalizeSelectOptions(field.config.options).length > 0 ? (
              <div
                id={`form-field-${field.name}`}
                className="row"
                role="group"
                aria-label={field.name}
                style={{ gap: 8, flexWrap: "wrap" }}
              >
                {normalizeSelectOptions(field.config.options).map((option) => {
                  const selected = (values[field.name] ?? "")
                    .split(",")
                    .map((item) => item.trim())
                    .filter(Boolean);
                  return (
                    <label key={option.value} className="checkbox-row" style={{ margin: 0 }}>
                      <input
                        type="checkbox"
                        aria-label={`${field.name}: ${option.value}`}
                        checked={selected.includes(option.value)}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...selected, option.value]
                            : selected.filter((item) => item !== option.value);
                          setValues({ ...values, [field.name]: next.join(",") });
                          clearFieldError(field.name);
                        }}
                      />
                      {option.value}
                    </label>
                  );
                })}
              </div>
            ) : (field.type === "select" || field.type === "status") && field.display === "list" ? (
              <div
                id={`form-field-${field.name}`}
                className="row"
                role="group"
                aria-label={field.name}
                style={{ gap: 8, flexWrap: "wrap" }}
              >
                {normalizeSelectOptions(field.config.options).map((option) => {
                  const selected = (values[field.name] ?? "") === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={`btn btn-sm${selected ? " btn-primary" : ""}`}
                      aria-pressed={selected}
                      onClick={() => {
                        setValues({ ...values, [field.name]: option.value });
                        clearFieldError(field.name);
                      }}
                    >
                      {option.value}
                    </button>
                  );
                })}
              </div>
            ) : field.type === "select" || field.type === "status" ? (
              <SelectMenu
                id={`form-field-${field.name}`}
                value={values[field.name] ?? ""}
                options={[
                  { value: "", label: "Select...", icon: "circle-dot" },
                  ...normalizeSelectOptions(field.config.options).map((option) => ({
                    value: option.value,
                    label: option.value,
                    icon: "circle-dot" as const,
                  })),
                ]}
                onChange={(value) => {
                  setValues({ ...values, [field.name]: value });
                  clearFieldError(field.name);
                }}
                ariaLabel={field.name}
              />
            ) : field.type === "date" ? (
              <div id={`form-field-${field.name}`}>
                <DateField
                  value={values[field.name] ?? ""}
                  onChange={(next) => {
                    setValues({ ...values, [field.name]: next ?? "" });
                    clearFieldError(field.name);
                  }}
                  ariaLabel={field.name}
                />
              </div>
            ) : (
              <input
                id={`form-field-${field.name}`}
                className={`input${fieldError ? " input-invalid" : ""}`}
                required={field.required}
                type={field.type === "number" ? "number" : "text"}
                step={field.type === "number" ? "any" : undefined}
                inputMode={inputMode}
                placeholder={placeholder}
                maxLength={field.type === "title" || field.type === "rich_text" ? 2000 : undefined}
                aria-invalid={Boolean(fieldError)}
                aria-describedby={fieldError ? `form-field-${field.name}-error` : undefined}
                value={values[field.name] ?? ""}
                onChange={(event) => {
                  setValues({ ...values, [field.name]: event.target.value });
                  clearFieldError(field.name);
                }}
              />
            )}
            {fieldError ? (
              <p
                className="small field-error"
                id={`form-field-${field.name}-error`}
                role="alert"
                style={{ color: "var(--color-danger-fg)", margin: "4px 0 0" }}
              >
                {fieldError}
              </p>
            ) : null}
          </div>
        );
      })}
      <div className="field">
        <label className="label" htmlFor="form-email">
          Your email (optional)
        </label>
        <input
          id="form-email"
          className={`input${fieldErrors.__email ? " input-invalid" : ""}`}
          type="text"
          inputMode="email"
          placeholder="you@example.com"
          aria-invalid={Boolean(fieldErrors.__email)}
          aria-describedby={fieldErrors.__email ? "form-email-error" : undefined}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            clearFieldError("__email");
          }}
        />
        {fieldErrors.__email ? (
          <p
            className="small field-error"
            id="form-email-error"
            role="alert"
            style={{ color: "var(--color-danger-fg)", margin: "4px 0 0" }}
          >
            {fieldErrors.__email}
          </p>
        ) : null}
      </div>
      <button
        type="submit"
        className={`btn${(form.buttonColor ?? "blue") === "blue" ? " btn-primary" : ""}`}
        style={
          (form.buttonColor ?? "blue") === "blue"
            ? undefined
            : (FORM_BUTTON_PALETTES[form.buttonColor ?? "blue"] ?? FORM_BUTTON_PALETTES.blue)
        }
        data-button-color={form.buttonColor ?? "blue"}
        disabled={submitting}
      >
        {submitting ? <Spinner /> : form.submitLabel}
      </button>
    </form>
  );
}

interface RecordDependency {
  id: string;
  title: string;
  dataSourceId?: string;
  pageId?: string | null;
  properties?: Record<string, unknown>;
}

function RecordDiscussions(props: {
  pageId: string;
  workspaceId: string;
  canComment: boolean;
  mode: "default" | "minimal";
}) {
  const { enterForNewLine } = useUserAppPreferences();
  const [comments, setComments] = useState<
    Array<{ id: string; content: string; authorName: string; createdAt: string; blockId: string | null }>
  >([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await api.get<{ comments: typeof comments }>(
      `/api/pages/${props.pageId}/comments?includeResolved=false`,
    );
    setComments(result.comments);
  }, [props.pageId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  async function submit() {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await api.post(`/api/pages/${props.pageId}/comments`, { content: trimmed });
      setText("");
      await load();
    } catch {
      // Keep the draft when the request fails.
    } finally {
      setBusy(false);
    }
  }
  const pageComments = comments.filter((comment) => comment.blockId === null);
  return (
    <section
      className={`record-discussions${props.mode === "minimal" ? " is-minimal" : ""}`}
      aria-label="Record discussions"
    >
      <div className="row-between">
        <strong>Discussions</strong>
        <span className="badge badge-muted">{pageComments.length}</span>
      </div>
      {pageComments.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No page discussions yet.
        </p>
      ) : (
        pageComments.map((comment) => (
          <div key={comment.id} className="comment-thread">
            <div className="comment-meta">
              <strong>{comment.authorName}</strong>
              <span>{formatDate(comment.createdAt)}</span>
            </div>
            <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{comment.content}</p>
          </div>
        ))
      )}
      {props.canComment ? (
        <div className="field" style={{ marginBottom: 0 }}>
          <textarea
            className="textarea"
            rows={2}
            aria-label="Add a record comment"
            placeholder="Add a comment…"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (isComposerSendShortcut(event, enterForNewLine)) {
                event.preventDefault();
                void submit();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!text.trim() || busy}
            onClick={() => void submit()}
          >
            {busy ? <Spinner /> : <Icon name="send" size={13} />} Post comment
          </button>
        </div>
      ) : null}
    </section>
  );
}

function SelectorDependencyField(props: {
  value: Array<{ id: string; title: string }>;
  disabled: boolean;
  onSelect: (recordId: string) => void;
}) {
  return (
    <div className="field" style={{ marginBottom: 0 }}>
      <span className="label">Add blocked by</span>
      <SelectMenu
        value=""
        options={[
          {
            value: "",
            label: props.value.length > 0 ? "Choose a record…" : "No other records available",
            icon: "search",
          },
          ...props.value.map((record) => ({ value: record.id, label: record.title, icon: "file-text" as const })),
        ]}
        onChange={props.onSelect}
        ariaLabel="Add dependency"
        disabled={props.disabled}
      />
    </div>
  );
}

export function RecordPeek(props: {
  recordId: string;
  properties: PropertyDef[];
  canEdit: boolean;
  canComment?: boolean;
  workspaceId: string;
  layout?: DatabasePageLayout;
  onClose: () => void;
  onChanged: () => void;
  onTemplatesChanged?: () => void;
  onDelete: (id: string) => void;
}) {
  const { notify } = useToast();
  const prompt = usePrompt();
  const { numberFormat } = useUserAppPreferences();
  const layout = props.layout ?? DEFAULT_DATABASE_PAGE_LAYOUT;
  const [peekTab, setPeekTab] = useState<string>(() => layout.tabs[0]?.id ?? "properties");
  const orderedProperties = useMemo(() => {
    const byName = new Map(props.properties.map((property) => [property.name, property]));
    return [
      ...layout.propertyOrder
        .map((name) => byName.get(name))
        .filter((property): property is PropertyDef => Boolean(property)),
      ...props.properties.filter((property) => !layout.propertyOrder.includes(property.name)),
    ];
  }, [layout.propertyOrder, props.properties]);
  const visibleProperties = orderedProperties.filter((property) => !layout.hiddenProperties.includes(property.name));
  const pinnedProperties = orderedProperties.filter(
    (property) => layout.headerProperties.includes(property.name) && !layout.hiddenProperties.includes(property.name),
  );
  const groupProperties = visibleProperties.filter((property) => !layout.headerProperties.includes(property.name));
  const activeTab = layout.tabs.find((tab) => tab.id === peekTab) ?? layout.tabs[0];
  const visibleModules = layout.moduleOrder.filter((moduleId) => {
    if (layout.structure === "simple") return true;
    return activeTab ? activeTab.modules.includes(moduleId) : false;
  });
  const sectionGroups = layout.propertySections
    .map((section) => ({
      section,
      properties: groupProperties.filter((property) => section.propertyNames.includes(property.name)),
    }))
    .filter((group) => group.properties.length > 0);
  const sectionedNames = new Set(sectionGroups.flatMap((group) => group.properties.map((property) => property.name)));
  const unsectionedProperties = groupProperties.filter((property) => !sectionedNames.has(property.name));
  const [currentId, setCurrentId] = useState(props.recordId);
  const [data, setData] = useState<{
    record: RecordRow;
    properties: Record<string, unknown>;
    errors: Array<{ property: string; code: string; message: string }>;
    parent?: { id: string; title: string } | null;
    subitems?: Array<{ id: string; title: string }>;
    page: { id: string; title: string } | null;
  } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [filling, setFilling] = useState<string | null>(null);
  const [dependencies, setDependencies] = useState<{
    blockedBy: RecordDependency[];
    blocking: RecordDependency[];
  }>({ blockedBy: [], blocking: [] });
  const [dependencyCandidates, setDependencyCandidates] = useState<Array<{ id: string; title: string }>>([]);
  const [dependencyBusy, setDependencyBusy] = useState(false);
  const [backlinks, setBacklinks] = useState<
    Array<{ pageId: string; title: string; icon: string | null; snippet: string }>
  >([]);
  const [panelPages, setPanelPages] = useState<Array<{ id: string; title: string; icon: string | null }>>([]);
  const panelPageKey = layout.panelPageIds.join("|");
  useEffect(() => {
    setCurrentId(props.recordId);
  }, [props.recordId]);
  const load = useCallback(async () => {
    const response = await api.get<NonNullable<typeof data>>(`/api/records/${currentId}`);
    setData(response);
    const initial: Record<string, string> = {};
    for (const property of props.properties)
      initial[property.name] = valueToText(
        response.record.properties?.[property.name] ?? response.properties?.[property.name],
      );
    setValues(initial);
    setFieldErrors({});
  }, [currentId, props.properties]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  const loadDependencies = useCallback(async () => {
    try {
      const response = await api.get<{ blockedBy: RecordDependency[]; blocking: RecordDependency[] }>(
        `/api/records/${currentId}/dependencies`,
      );
      setDependencies(response);
    } catch {
      // Keep the current dependency lists on transient errors.
    }
  }, [currentId]);
  useEffect(() => {
    void loadDependencies();
  }, [loadDependencies]);
  useEffect(() => {
    if (!props.canEdit || !data) {
      setDependencyCandidates([]);
      return;
    }
    let cancelled = false;
    const titleProperty = props.properties.find((property) => property.type === "title");
    api
      .get<{ records?: Array<{ id: string; properties?: Record<string, unknown> }> }>(
        `/api/data-sources/${data.record.dataSourceId}/records?limit=100`,
      )
      .then((response) => {
        if (cancelled) return;
        setDependencyCandidates(
          (response.records ?? [])
            .filter((record) => record.id !== currentId)
            .map((record) => ({
              id: record.id,
              title: titleProperty ? valueToText(record.properties?.[titleProperty.name]) || "Untitled" : "Untitled",
            }))
            .sort((left, right) => left.title.localeCompare(right.title, "en-US")),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [currentId, data, props.canEdit, props.properties]);
  useEffect(() => {
    if (!data?.page?.id || !layout.headerBacklinks) {
      setBacklinks([]);
      return;
    }
    const pageId = data.page.id;
    let cancelled = false;
    async function loadBacklinks() {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const result = await api.get<{ backlinks: typeof backlinks }>(`/api/pages/${pageId}/backlinks`);
          if (!cancelled) setBacklinks(result.backlinks ?? []);
          return;
        } catch {
          if (cancelled) return;
          if (attempt === 3) {
            setBacklinks([]);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    void loadBacklinks();
    return () => {
      cancelled = true;
    };
  }, [data?.page?.id, layout.headerBacklinks]);
  useEffect(() => {
    if (!panelPageKey) {
      setPanelPages([]);
      return;
    }
    let cancelled = false;
    async function loadPanelPages() {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          const result = await api.get<{
            pages: Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }>;
          }>(`/api/workspaces/${props.workspaceId}/pages`);
          if (cancelled) return;
          const byId = new Map(result.pages.map((pageItem) => [pageItem.id, pageItem]));
          const selected = panelPageKey
            .split("|")
            .map((id) => byId.get(id))
            .filter(
              (pageItem): pageItem is { id: string; title: string; icon: string | null; inTrash?: boolean } =>
                Boolean(pageItem) && !pageItem!.inTrash,
            )
            .map((pageItem) => ({ id: pageItem.id, title: pageItem.title || "Untitled", icon: pageItem.icon ?? null }));
          setPanelPages(selected);
          return;
        } catch {
          if (cancelled) return;
          if (attempt === 3) {
            setPanelPages([]);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
        }
      }
    }
    void loadPanelPages();
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId, panelPageKey]);
  useEffect(() => {
    if (layout.structure === "tabs" && !layout.tabs.some((tab) => tab.id === peekTab)) {
      setPeekTab(layout.tabs[0]?.id ?? "properties");
    }
  }, [layout.structure, layout.tabs, peekTab]);
  if (!data)
    return (
      <aside className={`record-peek${layout.fullWidth ? " record-peek-wide" : ""}`}>
        <div className="record-peek-header">
          <strong>Record</strong>
          <button type="button" className="icon-btn" onClick={props.onClose} aria-label="Close">
            <Icon name="x" size={15} />
          </button>
        </div>
        <LoadingBlock />
      </aside>
    );
  const titleProp = props.properties.find((property) => property.type === "title");
  const availableDependencies = dependencyCandidates.filter(
    (candidate) => !dependencies.blockedBy.some((dependency) => dependency.id === candidate.id),
  );
  async function addDependency(targetId: string) {
    if (!targetId || dependencyBusy) return;
    setDependencyBusy(true);
    try {
      await api.post(`/api/records/${currentId}/dependencies`, { dependsOnRecordId: targetId });
      notify("Dependency added.");
      await loadDependencies();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDependencyBusy(false);
    }
  }
  async function removeDependency(sourceId: string, dependsOnId: string) {
    if (dependencyBusy) return;
    setDependencyBusy(true);
    try {
      await api.delete(`/api/records/${sourceId}/dependencies/${dependsOnId}`);
      notify("Dependency removed.");
      await loadDependencies();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setDependencyBusy(false);
    }
  }
  const currentDataSourceId = data.record.dataSourceId;
  function renderDependencyRecord(record: RecordDependency) {
    if (record.dataSourceId && record.dataSourceId !== currentDataSourceId) {
      return record.pageId ? (
        <Link className="record-subitem-link" to={`/app/page/${record.pageId}`}>
          <span>{record.title}</span>
          <Icon name="arrow-right" size={13} />
        </Link>
      ) : (
        <span className="record-dependency-label">{record.title}</span>
      );
    }
    return (
      <button type="button" className="record-subitem-link" onClick={() => setCurrentId(record.id)}>
        <span>{record.title}</span>
        <Icon name="chevron-right" size={13} />
      </button>
    );
  }
  function renderPropertyField(property: PropertyDef) {
    if (!data) return null;
    return (
      <div
        key={property.id}
        className={`field${layout.headerProperties.includes(property.name) ? " record-pinned-property" : ""}`}
      >
        <div className="row-between">
          <label className={`label${layout.propertyLabels ? "" : " sr-only"}`} htmlFor={`peek-${property.id}`}>
            {layout.propertyIcons ? <Icon name={propertyIcon(property.type)} size={12} /> : null}
            {property.name} <span className="small">({property.type})</span>
          </label>
          {props.canEdit &&
          [
            "rich_text",
            "text",
            "number",
            "select",
            "status",
            "checkbox",
            "multi_select",
            "date",
            "url",
            "email",
            "phone",
          ].includes(property.type) ? (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-label={`Fill ${property.name} with AI`}
              title="Fill with AI"
              disabled={filling === property.name}
              onClick={async () => {
                setFilling(property.name);
                try {
                  const result = await api.post<{ value: unknown }>(`/api/records/${currentId}/ai/autofill`, {
                    property: property.name,
                  });
                  setValues((current) => ({ ...current, [property.name]: valueToText(result.value) }));
                  setFieldErrors((current) => {
                    const next = { ...current };
                    delete next[property.name];
                    return next;
                  });
                  notify("AI filled the property.");
                  await load();
                  props.onChanged();
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                } finally {
                  setFilling(null);
                }
              }}
            >
              {filling === property.name ? <Spinner /> : <Icon name="sparkles" size={12} />} AI
            </button>
          ) : null}
        </div>
        {property.type === "verification" ? (
          <div id={`peek-${property.id}`}>
            <VerificationCell
              property={property}
              value={data.properties[property.name] ?? data.record.properties?.[property.name]}
              canEdit={props.canEdit}
              ariaLabel={property.name}
              onChange={async (next) => {
                try {
                  await api.patch(`/api/records/${currentId}`, { properties: { [property.name]: next } });
                  notify("Verification updated.");
                  await load();
                  props.onChanged();
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            />
          </div>
        ) : property.type === "files" ? (
          <div id={`peek-${property.id}`}>
            <FilesPropertyCell
              property={property}
              value={data.properties[property.name] ?? data.record.properties?.[property.name]}
              canEdit={props.canEdit}
              workspaceId={props.workspaceId}
              ariaLabel={property.name}
              onChange={async (next: FilePropertyItem[] | null) => {
                await api.patch(`/api/records/${currentId}`, { properties: { [property.name]: next } });
                await load();
                props.onChanged();
              }}
            />
          </div>
        ) : property.type === "place" ? (
          <div id={`peek-${property.id}`}>
            <PlacePropertyCell
              property={property}
              value={data.properties[property.name] ?? data.record.properties?.[property.name]}
              canEdit={props.canEdit}
              ariaLabel={property.name}
              onChange={async (next: PlacePropertyValue | null) => {
                await api.patch(`/api/records/${currentId}`, { properties: { [property.name]: next } });
                await load();
                props.onChanged();
              }}
            />
          </div>
        ) : isConnectorPropertyType(property.type) ? (
          <div id={`peek-${property.id}`}>
            <ConnectorCell
              property={property}
              value={data.properties[property.name]}
              canEdit={props.canEdit}
              workspaceId={props.workspaceId}
              ariaLabel={`Select ${property.name}`}
              onChange={async (next) => {
                try {
                  await api.patch(`/api/records/${currentId}`, { properties: { [property.name]: next } });
                  notify("Linked item updated.");
                  await load();
                  props.onChanged();
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            />
          </div>
        ) : isReadOnlyType(property.type) ? (
          <div className="panel" style={{ padding: "6px 10px" }}>
            {(property.type === "formula"
              ? formatFormulaValue(property, data.properties[property.name], numberFormat)
              : valueToText(data.properties[property.name])) || <span className="muted">-</span>}
          </div>
        ) : property.type === "checkbox" ? (
          <input
            id={`peek-${property.id}`}
            type="checkbox"
            checked={values[property.name] === "Yes" || values[property.name] === "true"}
            disabled={!props.canEdit}
            onChange={(event) => setValues({ ...values, [property.name]: event.target.checked ? "true" : "false" })}
          />
        ) : property.type === "select" || property.type === "status" ? (
          <div id={`peek-${property.id}`}>
            <StatusPillSelect
              value={values[property.name] ?? ""}
              options={property.config.options}
              onChange={(next) => setValues({ ...values, [property.name]: next ?? "" })}
              ariaLabel={property.name}
              disabled={!props.canEdit}
            />
          </div>
        ) : property.type === "multi_select" || property.type === "people" ? (
          <div id={`peek-${property.id}`}>
            <MultiSelectCell
              property={property}
              value={values[property.name] ?? ""}
              canEdit={props.canEdit}
              workspaceId={props.workspaceId}
              ariaLabel={property.name}
              onChange={(next) => setValues({ ...values, [property.name]: next.join(", ") })}
            />
          </div>
        ) : property.type === "date" ? (
          <div id={`peek-${property.id}`}>
            <DateField
              value={values[property.name] ?? ""}
              onChange={(next) => setValues({ ...values, [property.name]: next ?? "" })}
              ariaLabel={property.name}
              disabled={!props.canEdit}
            />
          </div>
        ) : (
          <>
            <input
              id={`peek-${property.id}`}
              className={`input${fieldErrors[property.name] ? " input-invalid" : ""}`}
              type={property.type === "number" ? "number" : "text"}
              step={property.type === "number" ? "any" : undefined}
              inputMode={
                property.type === "number"
                  ? "decimal"
                  : property.type === "url"
                    ? "url"
                    : property.type === "email"
                      ? "email"
                      : property.type === "phone"
                        ? "tel"
                        : undefined
              }
              placeholder={
                property.type === "url"
                  ? "https://example.com"
                  : property.type === "email"
                    ? "name@example.com"
                    : property.type === "phone"
                      ? "+55 11 99999-0000"
                      : undefined
              }
              aria-invalid={Boolean(fieldErrors[property.name])}
              aria-describedby={fieldErrors[property.name] ? `peek-${property.id}-error` : undefined}
              disabled={!props.canEdit}
              value={values[property.name] ?? ""}
              onChange={(event) => {
                const nextValue = event.target.value;
                setValues({ ...values, [property.name]: nextValue });
                if (fieldErrors[property.name]) {
                  setFieldErrors((current) => {
                    const next = { ...current };
                    delete next[property.name];
                    return next;
                  });
                }
              }}
              onBlur={(event) => {
                const raw = event.target.value;
                let message: string | null = null;
                if (property.type === "url" || property.type === "email" || property.type === "phone") {
                  message = validateBasicPropertyValue(property.type, raw);
                } else if (property.type === "number" && raw.trim() !== "" && !Number.isFinite(Number(raw))) {
                  message = "Enter a valid number.";
                }
                setFieldErrors((current) => {
                  const next = { ...current };
                  if (message) next[property.name] = message;
                  else delete next[property.name];
                  return next;
                });
              }}
            />
            {fieldErrors[property.name] ? (
              <p
                className="small field-error"
                id={`peek-${property.id}-error`}
                role="alert"
                style={{ color: "var(--color-danger-fg)", margin: "4px 0 0" }}
              >
                {fieldErrors[property.name]}
              </p>
            ) : null}
          </>
        )}
      </div>
    );
  }
  return (
    <aside className={`record-peek${layout.fullWidth ? " record-peek-wide" : ""}`} aria-label="Record details">
      <div className="record-peek-header">
        <div className="row">
          <strong>{titleProp ? values[titleProp.name] || "Untitled" : data.record.id.slice(-6)}</strong>
          {data.page ? (
            <Link to={`/app/page/${data.page.id}`} className="btn btn-sm btn-ghost">
              <Icon name="file-text" size={14} /> Open page
            </Link>
          ) : null}
        </div>
        <button type="button" className="icon-btn" onClick={props.onClose} aria-label="Close panel">
          <Icon name="x" size={15} />
        </button>
      </div>
      <div className="record-peek-body">
        {data.errors.length > 0 ? (
          <div className="banner banner-error">
            {data.errors.map((item) => `${item.property}: ${item.code} - ${item.message}`).join(" · ")}
          </div>
        ) : null}
        {layout.structure === "tabs" ? (
          <div className="record-peek-tabs" role="tablist" aria-label="Record page sections">
            {layout.tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab?.id === tab.id}
                className={`view-tab${activeTab?.id === tab.id ? " active" : ""}`}
                onClick={() => setPeekTab(tab.id)}
              >
                {tab.title || "Untitled tab"}
              </button>
            ))}
          </div>
        ) : null}
        {layout.structure === "tabs" && visibleModules.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            This tab has no modules yet.
          </p>
        ) : null}
        {layout.panelPageIds.length > 0 && panelPages.length > 0 ? (
          <nav className="record-panel-links" aria-label="Record panel">
            <div className="record-module-title">Panel</div>
            {panelPages.map((pageItem) => (
              <Link key={pageItem.id} to={`/app/page/${pageItem.id}`} className="record-subitem-link">
                <PageIcon icon={pageItem.icon ?? "file-text"} size={14} />
                <span>{pageItem.title}</span>
                <Icon name="arrow-right" size={13} />
              </Link>
            ))}
          </nav>
        ) : null}
        {visibleModules.map((moduleId) => {
          if (moduleId === "header") {
            if (pinnedProperties.length === 0 && !layout.headerBacklinks) return null;
            return (
              <section key={moduleId} className="record-module record-module-header" data-module="header">
                {pinnedProperties.length > 0 ? (
                  <div className="record-pinned-properties">
                    {pinnedProperties.map((property) => renderPropertyField(property))}
                  </div>
                ) : null}
                {layout.headerBacklinks ? (
                  <div className="record-backlinks">
                    <div className="row-between">
                      <strong>Backlinks</strong>
                      <span className="badge badge-muted">{backlinks.length}</span>
                    </div>
                    {backlinks.length === 0 ? (
                      <p className="small muted" style={{ margin: 0 }}>
                        No backlinks
                      </p>
                    ) : (
                      backlinks.map((link) => (
                        <Link key={link.pageId} to={`/app/page/${link.pageId}`} className="record-backlink-link">
                          <PageIcon icon={link.icon ?? "file-text"} size={14} />
                          <span>{link.title || "Untitled"}</span>
                          {link.snippet ? <span className="small muted">{link.snippet}</span> : null}
                        </Link>
                      ))
                    )}
                  </div>
                ) : null}
              </section>
            );
          }
          if (moduleId === "properties") {
            return (
              <section key={moduleId} className="record-module record-module-properties" data-module="properties">
                {sectionGroups.map(({ section, properties: sectionProperties }) => (
                  <div key={section.id} className="record-property-section" data-section={section.id}>
                    <h3 className="record-property-section-title">{section.title || "Section"}</h3>
                    {sectionProperties.map((property) => renderPropertyField(property))}
                  </div>
                ))}
                {unsectionedProperties.map((property) => renderPropertyField(property))}
                {props.canEdit ? (
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={saving}
                      onClick={async () => {
                        const nextErrors: Record<string, string> = {};
                        for (const property of props.properties) {
                          if (
                            isReadOnlyType(property.type) ||
                            isConnectorPropertyType(property.type) ||
                            property.type === "verification" ||
                            property.type === "files" ||
                            property.type === "place"
                          )
                            continue;
                          const raw = values[property.name] ?? "";
                          const message =
                            property.type === "url" || property.type === "email" || property.type === "phone"
                              ? validateBasicPropertyValue(property.type, raw)
                              : property.type === "number" && raw.trim() !== "" && !Number.isFinite(Number(raw))
                                ? "Enter a valid number."
                                : null;
                          if (message) nextErrors[property.name] = message;
                        }
                        if (Object.keys(nextErrors).length > 0) {
                          setFieldErrors(nextErrors);
                          notify("Fix the highlighted fields before saving.", "error");
                          return;
                        }
                        setFieldErrors({});
                        setSaving(true);
                        try {
                          const changed: Record<string, unknown> = {};
                          for (const property of props.properties) {
                            if (
                              isReadOnlyType(property.type) ||
                              isConnectorPropertyType(property.type) ||
                              property.type === "verification" ||
                              property.type === "files" ||
                              property.type === "place"
                            )
                              continue;
                            const raw = values[property.name] ?? "";
                            let next: unknown;
                            if (property.type === "checkbox") next = raw === "true" || raw === "Yes";
                            else if (property.type === "url" || property.type === "email" || property.type === "phone")
                              next = raw.trim() || null;
                            else next = defaultPropertyValue(property, raw);
                            const previous = valueToText(
                              data.record.properties?.[property.name] ?? data.properties?.[property.name],
                            );
                            if (valueToText(next) !== previous) changed[property.name] = next;
                          }
                          if (Object.keys(changed).length > 0)
                            await api.patch(`/api/records/${currentId}`, { properties: changed });
                          notify("Record saved.");
                          await load();
                          props.onChanged();
                        } catch (caught) {
                          notify(errorMessage(caught), "error");
                        } finally {
                          setSaving(false);
                        }
                      }}
                    >
                      {saving ? <Spinner /> : "Save changes"}
                    </button>
                    {layout.databaseTemplates ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={async () => {
                          const suggested = `${values[titleProp?.name ?? ""] || "Record"} template`;
                          const name = await prompt({
                            title: "Template name",
                            label: "Template name",
                            defaultValue: suggested,
                            confirmLabel: "Save",
                            message:
                              "Saves this record's properties and page content. Use {{today}}, {{now}}, or {{title}} in the template page to fill values automatically for new records.",
                          });
                          if (!name?.trim()) return;
                          try {
                            const templateProperties: Record<string, unknown> = {};
                            for (const property of props.properties) {
                              if (
                                isReadOnlyType(property.type) ||
                                isConnectorPropertyType(property.type) ||
                                property.type === "verification" ||
                                property.type === "files" ||
                                property.type === "place"
                              )
                                continue;
                              const raw = values[property.name] ?? "";
                              if (raw === "") continue;
                              templateProperties[property.name] =
                                property.type === "checkbox"
                                  ? raw === "true" || raw === "Yes"
                                  : defaultPropertyValue(property, raw);
                            }
                            await api.post(`/api/data-sources/${data.record.dataSourceId}/templates`, {
                              name: name.trim(),
                              properties: templateProperties,
                              sourceRecordId: currentId,
                            });
                            notify("Template saved.");
                            props.onTemplatesChanged?.();
                          } catch (caught) {
                            notify(errorMessage(caught), "error");
                          }
                        }}
                      >
                        <Icon name="file-text" size={14} /> Save as template
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        try {
                          const result = await api.post<{ record: { id: string } }>(
                            `/api/records/${currentId}/duplicate`,
                            {},
                          );
                          notify("Record duplicated.");
                          props.onChanged();
                          await load();
                          void result;
                        } catch (caught) {
                          notify(errorMessage(caught), "error");
                        }
                      }}
                    >
                      <Icon name="copy" size={14} /> Duplicate
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => props.onDelete(currentId)}>
                      <Icon name="trash" size={14} /> Delete
                    </button>
                  </div>
                ) : null}
              </section>
            );
          }
          if (moduleId === "discussions") {
            if (!layout.pageDiscussions || !data.page) return null;
            return (
              <section key={moduleId} className="record-module record-module-discussions" data-module="discussions">
                <RecordDiscussions
                  pageId={data.page.id}
                  workspaceId={props.workspaceId}
                  canComment={props.canComment ?? props.canEdit}
                  mode={layout.inlineComments}
                />
              </section>
            );
          }
          return (
            <section key={moduleId} className="record-module record-module-content" data-module="content">
              {data.parent ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost record-parent-link"
                  onClick={() => setCurrentId(data.parent!.id)}
                >
                  <Icon name="arrow-left" size={13} /> Parent: {data.parent.title}
                </button>
              ) : null}
              {data.subitems && data.subitems.length > 0 ? (
                <div className="record-subitems">
                  <div className="row-between">
                    <strong>Sub-items</strong>
                    <span className="badge badge-muted">{data.subitems.length}</span>
                  </div>
                  {data.subitems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="record-subitem-link"
                      onClick={() => setCurrentId(item.id)}
                    >
                      <span>{item.title}</span>
                      <Icon name="chevron-right" size={13} />
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="record-dependencies">
                <div className="row-between">
                  <strong>Dependencies</strong>
                  <span className="badge badge-muted">
                    {dependencies.blockedBy.length + dependencies.blocking.length}
                  </span>
                </div>
                {dependencies.blockedBy.length === 0 && dependencies.blocking.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    No dependencies yet.
                  </p>
                ) : null}
                {dependencies.blockedBy.length > 0 ? (
                  <div className="record-dependency-group">
                    <span className="label">Blocked by</span>
                    <div className="record-dependency-list">
                      {dependencies.blockedBy.map((dependency) => (
                        <div key={dependency.id} className="record-dependency-row">
                          {renderDependencyRecord(dependency)}
                          {props.canEdit ? (
                            <button
                              type="button"
                              className="icon-btn record-dependency-remove"
                              aria-label={`Remove dependency on ${dependency.title}`}
                              title="Remove dependency"
                              disabled={dependencyBusy}
                              onClick={() => void removeDependency(currentId, dependency.id)}
                            >
                              <Icon name="x" size={13} />
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {dependencies.blocking.length > 0 ? (
                  <div className="record-dependency-group">
                    <span className="label">Blocking</span>
                    <div className="record-dependency-list">
                      {dependencies.blocking.map((dependency) => (
                        <div key={dependency.id} className="record-dependency-row">
                          {renderDependencyRecord(dependency)}
                          {props.canEdit ? (
                            <button
                              type="button"
                              className="icon-btn record-dependency-remove"
                              aria-label={`Remove blocking dependency for ${dependency.title}`}
                              title="Remove dependency"
                              disabled={dependencyBusy}
                              onClick={() => void removeDependency(dependency.id, currentId)}
                            >
                              <Icon name="x" size={13} />
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {props.canEdit ? (
                  <div className="record-dependency-add">
                    <SelectorDependencyField
                      value={availableDependencies}
                      disabled={dependencyBusy || availableDependencies.length === 0}
                      onSelect={(value) => void addDependency(value)}
                    />
                  </div>
                ) : null}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      const result = await api.post<{ record: { id: string } }>(
                        `/api/data-sources/${data.record.dataSourceId}/records`,
                        { properties: {}, parentRecordId: currentId },
                      );
                      notify("Sub-item created.");
                      props.onChanged();
                      setCurrentId(result.record.id);
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  <Icon name="plus" size={14} /> Sub-item
                </button>
                <a
                  className="btn btn-sm btn-ghost"
                  href={`/api/workspaces/${data.record.workspaceId ?? window.localStorage.getItem("lume_workspace_id") ?? ""}/export?pageId=${data.page?.id ?? ""}&format=markdown`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Export .md
                </a>
              </div>
            </section>
          );
        })}
      </div>
    </aside>
  );
}

export function PropertyManager(props: {
  workspaceId: string;
  databaseId: string;
  dataSources: DatabaseBundle["dataSources"];
  activeDs: DatabaseBundle["dataSources"][number];
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [type, setType] = useState("rich_text");
  const [optionDrafts, setOptionDrafts] = useState<SelectOptionDraft[]>([]);
  const [defaultOption, setDefaultOption] = useState("");
  const [editingOptionsId, setEditingOptionsId] = useState<string | null>(null);
  const [optionEditDrafts, setOptionEditDrafts] = useState<SelectOptionDraft[]>([]);
  const [optionDefaultDraft, setOptionDefaultDraft] = useState("");
  const [workspaceSources, setWorkspaceSources] = useState<Array<{ id: string; name: string; databaseName: string }>>(
    [],
  );
  const [expression, setExpression] = useState("");
  const [targetDs, setTargetDs] = useState("");
  const [relationName, setRelationName] = useState("");
  const [rollupRelation, setRollupRelation] = useState("");
  const [rollupTarget, setRollupTarget] = useState("");
  const [rollupFunction, setRollupFunction] = useState("count");
  const [editingFormulaId, setEditingFormulaId] = useState<string | null>(null);
  const [formulaDraft, setFormulaDraft] = useState("");
  const [formulaProgress, setFormulaProgress] = useState(false);
  const [formulaDisplayDraft, setFormulaDisplayDraft] = useState<"number" | "progress">("number");
  const [formulaFormatDraft, setFormulaFormatDraft] = useState<"number" | "percent">("number");
  const [formulaPrecisionDraft, setFormulaPrecisionDraft] = useState("");
  const [formulaMaxDraft, setFormulaMaxDraft] = useState("");
  const [formulaShowValueDraft, setFormulaShowValueDraft] = useState(true);
  const [formulaColorDraft, setFormulaColorDraft] = useState("green");
  const [buttonAction, setButtonAction] = useState("increment");
  const [buttonTarget, setButtonTarget] = useState("");
  const [buttonStep, setButtonStep] = useState("1");
  const [buttonValue, setButtonValue] = useState("");
  const [buttonLabel, setButtonLabel] = useState("");
  const [editingButtonId, setEditingButtonId] = useState<string | null>(null);
  const [buttonDraft, setButtonDraft] = useState({
    action: "increment",
    target: "",
    step: "1",
    value: "",
    label: "",
  });
  const [draggingPropertyId, setDraggingPropertyId] = useState<string | null>(null);
  const draggingPropertyRef = useRef<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [remoteRollupSchema, setRemoteRollupSchema] = useState<{
    name: string;
    properties: Array<{ name: string; type: string }>;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ databases: Array<{ id: string; name: string; dataSources?: Array<{ id: string; name: string }> }> }>(
        `/api/workspaces/${props.workspaceId}/databases`,
      )
      .then((response) => {
        if (cancelled) return;
        setWorkspaceSources(
          response.databases.flatMap((database) =>
            (database.dataSources ?? []).map((source) => ({
              id: source.id,
              name: source.name,
              databaseName: database.name,
            })),
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId]);
  async function addProperty() {
    const config: Record<string, unknown> = {};
    if (type === "select" || type === "status" || type === "multi_select") {
      const serialized = serializeSelectOptionDrafts(optionDrafts, type);
      if (serialized.length > 0) config.options = serialized;
      if ((type === "select" || type === "status") && serialized.some((option) => option.value === defaultOption)) {
        config.defaultOption = defaultOption;
      }
    }
    if (type === "formula") {
      config.expression = expression;
      config.display = formulaProgress ? "progress" : "number";
    }
    if (type === "button") {
      config.action = buttonAction;
      config.targetProperty = buttonTarget;
      if (buttonAction === "increment" || buttonAction === "decrement") {
        config.step = Number(buttonStep) || 1;
      }
      if (buttonAction === "set_value") config.value = buttonValue;
      if (buttonLabel.trim()) config.label = buttonLabel.trim();
    }
    if (type === "relation") {
      config.dataSourceId = targetDs || props.activeDs.id;
      config.type = "dual_property";
      config.relationName = relationName || undefined;
    }
    if (type === "rollup") {
      config.relationPropertyId = rollupRelation;
      config.targetPropertyId = rollupTarget;
      config.function = rollupFunction;
    }
    try {
      await api.post(`/api/data-sources/${props.activeDs.id}/properties`, {
        name: name.trim(),
        type,
        config,
      });
      notify("Property created.");
      setName("");
      setOptionDrafts([]);
      setDefaultOption("");
      setExpression("");
      setFormulaProgress(false);
      setButtonAction("increment");
      setButtonTarget("");
      setButtonStep("1");
      setButtonValue("");
      setButtonLabel("");
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function reorderProperties(order: string[]) {
    if (!props.canEdit || reordering) return;
    setReordering(true);
    try {
      await api.post(`/api/data-sources/${props.activeDs.id}/properties/reorder`, { order });
      notify("Properties reordered.");
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setReordering(false);
      setDraggingPropertyId(null);
      draggingPropertyRef.current = null;
    }
  }
  function moveProperty(propertyId: string, delta: -1 | 1) {
    const ids = props.activeDs.properties.map((property) => property.id);
    const index = ids.indexOf(propertyId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[index], next[target]] = [next[target]!, next[index]!];
    void reorderProperties(next);
  }
  const relationProps = props.activeDs.properties.filter((property) => property.type === "relation");
  const rollupRelationProperty = relationProps.find(
    (property) => property.name === rollupRelation || property.id === rollupRelation,
  );
  const rollupTargetSourceId = String(rollupRelationProperty?.config?.dataSourceId ?? props.activeDs.id);
  const bundleRollupTarget = props.dataSources.find((ds) => ds.id === rollupTargetSourceId);
  const rollupTargetSourceName = bundleRollupTarget?.name ?? remoteRollupSchema?.name ?? props.activeDs.name;
  const rollupTargetProps = rollupRelationProperty
    ? (bundleRollupTarget?.properties ?? remoteRollupSchema?.properties ?? [])
    : [];
  useEffect(() => {
    let cancelled = false;
    if (!rollupRelationProperty || bundleRollupTarget) {
      setRemoteRollupSchema(null);
      return;
    }
    api
      .get<{ schema?: { name?: string; properties?: Array<{ name: string; type: string }> } }>(
        `/api/data-sources/${rollupTargetSourceId}/records?limit=1`,
      )
      .then((response) => {
        if (cancelled) return;
        setRemoteRollupSchema({
          name: response.schema?.name ?? "linked data source",
          properties: response.schema?.properties ?? [],
        });
      })
      .catch(() => {
        if (!cancelled) setRemoteRollupSchema(null);
      });
    return () => {
      cancelled = true;
    };
  }, [bundleRollupTarget, rollupRelationProperty, rollupTargetSourceId]);
  return (
    <Modal title={`Properties - ${props.activeDs.name}`} onClose={props.onClose} wide>
      <div className="stack" style={{ marginBottom: 16 }}>
        {props.activeDs.properties.map((property, propertyIndex) => (
          <div
            key={property.id}
            className="item-row property-row"
            onDragOver={(event) => {
              if (!props.canEdit || !draggingPropertyRef.current) return;
              event.preventDefault();
            }}
            onDrop={(event) => {
              const draggedId = draggingPropertyRef.current ?? event.dataTransfer.getData("text/plain");
              if (!draggedId || draggedId === property.id) return;
              event.preventDefault();
              const ids = props.activeDs.properties.map((item) => item.id);
              const from = ids.indexOf(draggedId);
              const to = ids.indexOf(property.id);
              if (from < 0 || to < 0) return;
              const next = [...ids];
              const [moved] = next.splice(from, 1);
              if (moved) next.splice(to, 0, moved);
              void reorderProperties(next);
            }}
          >
            <span
              className="icon-btn property-drag-handle"
              role="button"
              tabIndex={props.canEdit ? 0 : -1}
              aria-label={`Drag ${property.name}`}
              title="Drag to reorder"
              draggable={props.canEdit}
              onDragStart={(event) => {
                if (!props.canEdit) return;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", property.id);
                draggingPropertyRef.current = property.id;
                setDraggingPropertyId(property.id);
              }}
              onDragEnd={() => {
                draggingPropertyRef.current = null;
                setDraggingPropertyId(null);
              }}
            >
              <Icon name="grip" size={14} />
            </span>
            <div className="row" style={{ gap: 2 }}>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move ${property.name} up`}
                title="Move up"
                disabled={!props.canEdit || propertyIndex === 0 || reordering}
                onClick={() => moveProperty(property.id, -1)}
              >
                <Icon name="arrow-up" size={12} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move ${property.name} down`}
                title="Move down"
                disabled={!props.canEdit || propertyIndex === props.activeDs.properties.length - 1 || reordering}
                onClick={() => moveProperty(property.id, 1)}
              >
                <Icon name="arrow-down" size={12} />
              </button>
            </div>
            <div style={{ flex: 1 }}>
              <input
                className="input input-sm"
                defaultValue={property.name}
                aria-label={`Rename ${property.name}`}
                disabled={!props.canEdit}
                onBlur={async (event) => {
                  const next = event.target.value.trim();
                  if (!next || next === property.name) return;
                  try {
                    await api.patch(`/api/database-properties/${property.id}`, { name: next });
                    notify("Property renamed.");
                    props.onChanged();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              />
            </div>
            <span className="badge badge-muted">{PROPERTY_TYPE_LABELS[property.type] ?? property.type}</span>
            {["select", "status", "multi_select"].includes(property.type) ? (
              editingOptionsId === property.id ? (
                <div className="option-edit-panel">
                  <SelectOptionsEditor
                    options={optionEditDrafts}
                    onChange={setOptionEditDrafts}
                    propertyType={property.type}
                    ariaLabel={`Options for ${property.name}`}
                    disabled={!props.canEdit}
                  />
                  {property.type === "select" || property.type === "status" ? (
                    <div className="field" style={{ marginBottom: 0 }}>
                      <span className="label">Default option</span>
                      <SelectMenu
                        value={
                          optionEditDrafts.some((option) => option.value.trim() === optionDefaultDraft)
                            ? optionDefaultDraft
                            : ""
                        }
                        options={[
                          { value: "", label: "No default", icon: "x" },
                          ...[...new Set(optionEditDrafts.map((option) => option.value.trim()).filter(Boolean))].map(
                            (value) => ({
                              value,
                              label: value,
                              icon: "circle-dot" as const,
                            }),
                          ),
                        ]}
                        onChange={setOptionDefaultDraft}
                        ariaLabel={`Default option for ${property.name}`}
                        disabled={!props.canEdit}
                      />
                    </div>
                  ) : null}
                  <div className="formula-edit-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!props.canEdit}
                      onClick={async () => {
                        const serialized = serializeSelectOptionDrafts(optionEditDrafts, property.type);
                        const config: Record<string, unknown> = { options: serialized };
                        if (property.type === "select" || property.type === "status") {
                          config.defaultOption = serialized.some((option) => option.value === optionDefaultDraft)
                            ? optionDefaultDraft
                            : null;
                        }
                        try {
                          await api.patch(`/api/database-properties/${property.id}`, { config });
                          notify("Options updated.");
                          setEditingOptionsId(null);
                          props.onChanged();
                        } catch (caught) {
                          notify(errorMessage(caught), "error");
                        }
                      }}
                    >
                      Save
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setEditingOptionsId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <span className="option-summary">
                    {normalizeSelectOptions(property.config.options).length === 0 ? (
                      <span className="small muted">No options</span>
                    ) : (
                      normalizeSelectOptions(property.config.options).map((option) => (
                        <StatusPill key={option.value} value={option.value} color={option.color} />
                      ))
                    )}
                  </span>
                  {props.canEdit ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Edit options ${property.name}`}
                      onClick={() => {
                        const config = props.activeDs.properties.find((item) => item.id === property.id)?.config ?? {};
                        setEditingOptionsId(property.id);
                        setOptionEditDrafts(selectOptionDraftsFromConfig(config.options));
                        setOptionDefaultDraft(typeof config.defaultOption === "string" ? config.defaultOption : "");
                      }}
                    >
                      Edit options
                    </button>
                  ) : null}
                </>
              )
            ) : null}
            {property.type === "formula" ? (
              editingFormulaId === property.id ? (
                <div className="formula-edit-panel">
                  <FormulaEditor
                    compact
                    rows={1}
                    value={formulaDraft}
                    onChange={setFormulaDraft}
                    ariaLabel={`Formula expression for ${property.name}`}
                    properties={props.activeDs.properties}
                  />
                  <div className="formula-edit-grid">
                    <div className="field">
                      <span className="label">Display</span>
                      <SelectMenu
                        value={formulaDisplayDraft}
                        options={[
                          { value: "number", label: "Number", icon: "hash" },
                          { value: "progress", label: "Progress bar", icon: "bar-chart" },
                        ]}
                        onChange={(value) => setFormulaDisplayDraft(value === "progress" ? "progress" : "number")}
                        ariaLabel={`Formula display for ${property.name}`}
                      />
                    </div>
                    <div className="field">
                      <span className="label">Number format</span>
                      <SelectMenu
                        value={formulaFormatDraft}
                        options={[
                          { value: "number", label: "Number", icon: "hash" },
                          { value: "percent", label: "Percent", icon: "trending-up" },
                        ]}
                        onChange={(value) => setFormulaFormatDraft(value === "percent" ? "percent" : "number")}
                        ariaLabel={`Formula number format for ${property.name}`}
                      />
                    </div>
                    <div className="field">
                      <span className="label">Precision</span>
                      <SelectMenu
                        value={formulaPrecisionDraft}
                        options={[
                          { value: "", label: "Automatic", icon: "sliders" },
                          { value: "0", label: "0 decimals", icon: "hash" },
                          { value: "1", label: "1 decimal", icon: "hash" },
                          { value: "2", label: "2 decimals", icon: "hash" },
                        ]}
                        onChange={setFormulaPrecisionDraft}
                        ariaLabel={`Formula precision for ${property.name}`}
                      />
                    </div>
                    {formulaDisplayDraft === "progress" ? (
                      <>
                        <div className="field">
                          <span className="label">Maximum value</span>
                          <input
                            className="input input-sm"
                            type="number"
                            min={0.0001}
                            step="any"
                            placeholder={formulaFormatDraft === "percent" ? "1" : "100"}
                            aria-label={`Progress maximum for ${property.name}`}
                            value={formulaMaxDraft}
                            onChange={(event) => setFormulaMaxDraft(event.target.value)}
                          />
                        </div>
                        <div className="field">
                          <span className="label">Bar color</span>
                          <SelectMenu
                            value={formulaColorDraft}
                            options={[
                              { value: "green", label: "Green", icon: "palette" },
                              { value: "blue", label: "Blue", icon: "palette" },
                              { value: "yellow", label: "Yellow", icon: "palette" },
                              { value: "red", label: "Red", icon: "palette" },
                              { value: "purple", label: "Purple", icon: "palette" },
                              { value: "pink", label: "Pink", icon: "palette" },
                              { value: "gray", label: "Gray", icon: "palette" },
                            ]}
                            onChange={setFormulaColorDraft}
                            ariaLabel={`Progress color for ${property.name}`}
                          />
                        </div>
                        <label className="checkbox-row formula-show-value">
                          <input
                            type="checkbox"
                            checked={formulaShowValueDraft}
                            onChange={(event) => setFormulaShowValueDraft(event.target.checked)}
                          />
                          Show value
                        </label>
                      </>
                    ) : null}
                  </div>
                  <div className="formula-edit-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={async () => {
                        const config: Record<string, unknown> = {
                          expression: formulaDraft,
                          display: formulaDisplayDraft,
                          numberFormat: formulaFormatDraft,
                          precision: formulaPrecisionDraft === "" ? null : Number(formulaPrecisionDraft),
                        };
                        if (formulaDisplayDraft === "progress") {
                          const parsedMax = Number(formulaMaxDraft);
                          config.maxValue =
                            Number.isFinite(parsedMax) && parsedMax > 0
                              ? parsedMax
                              : formulaFormatDraft === "percent"
                                ? 1
                                : 100;
                          config.showValue = formulaShowValueDraft;
                          config.color = formulaColorDraft;
                        } else {
                          config.maxValue = null;
                          config.showValue = null;
                          config.color = null;
                        }
                        try {
                          await api.patch(`/api/database-properties/${property.id}`, { config });
                          notify("Formula updated.");
                          setEditingFormulaId(null);
                          props.onChanged();
                        } catch (caught) {
                          notify(errorMessage(caught), "error");
                        }
                      }}
                    >
                      Save
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setEditingFormulaId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <code
                    className="small"
                    style={{
                      maxWidth: 260,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {String(property.config.expression ?? "")}
                  </code>
                  {props.canEdit ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Edit formula ${property.name}`}
                      onClick={() => {
                        const current = props.activeDs.properties.find((item) => item.id === property.id)?.config ?? {};
                        setEditingFormulaId(property.id);
                        setFormulaDraft(String(current.expression ?? ""));
                        setFormulaDisplayDraft(current.display === "progress" ? "progress" : "number");
                        setFormulaFormatDraft(current.numberFormat === "percent" ? "percent" : "number");
                        setFormulaPrecisionDraft(
                          current.precision === undefined || current.precision === null
                            ? ""
                            : String(current.precision),
                        );
                        setFormulaMaxDraft(
                          typeof current.maxValue === "number" || typeof current.maxValue === "string"
                            ? String(current.maxValue)
                            : "",
                        );
                        setFormulaShowValueDraft(current.showValue !== false);
                        setFormulaColorDraft(typeof current.color === "string" ? current.color : "green");
                      }}
                    >
                      Edit
                    </button>
                  ) : null}
                </>
              )
            ) : null}
            {property.type === "button" ? (
              editingButtonId === property.id ? (
                <div className="row" style={{ gap: 4, flex: 1, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <div style={{ width: 150 }}>
                    <SelectMenu
                      value={buttonDraft.action}
                      options={BUTTON_ACTION_OPTIONS}
                      ariaLabel={`Button action for ${property.name}`}
                      onChange={(value) => setButtonDraft({ ...buttonDraft, action: value })}
                    />
                  </div>
                  <div style={{ width: 170 }}>
                    <SelectMenu
                      value={buttonDraft.target}
                      options={[
                        { value: "", label: "Target property...", icon: "type" },
                        ...props.activeDs.properties
                          .filter((item) => !["button", "formula", "rollup"].includes(item.type))
                          .map((item) => ({
                            value: item.name,
                            label: item.name,
                            icon: propertyIcon(item.type),
                          })),
                      ]}
                      ariaLabel={`Button target for ${property.name}`}
                      onChange={(value) => setButtonDraft({ ...buttonDraft, target: value })}
                    />
                  </div>
                  {["increment", "decrement"].includes(buttonDraft.action) ? (
                    <input
                      className="input input-sm"
                      style={{ width: 70 }}
                      type="number"
                      min={0.01}
                      step="any"
                      aria-label={`Button step for ${property.name}`}
                      value={buttonDraft.step}
                      onChange={(event) => setButtonDraft({ ...buttonDraft, step: event.target.value })}
                    />
                  ) : null}
                  {buttonDraft.action === "set_value" ? (
                    <input
                      className="input input-sm"
                      style={{ width: 110 }}
                      aria-label={`Button value for ${property.name}`}
                      value={buttonDraft.value}
                      onChange={(event) => setButtonDraft({ ...buttonDraft, value: event.target.value })}
                    />
                  ) : null}
                  <input
                    className="input input-sm"
                    style={{ width: 110 }}
                    placeholder="Button label"
                    aria-label={`Button label for ${property.name}`}
                    value={buttonDraft.label}
                    onChange={(event) => setButtonDraft({ ...buttonDraft, label: event.target.value })}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={async () => {
                      const config: Record<string, unknown> = {
                        action: buttonDraft.action,
                        targetProperty: buttonDraft.target,
                      };
                      if (["increment", "decrement"].includes(buttonDraft.action)) {
                        config.step = Number(buttonDraft.step) || 1;
                      }
                      if (buttonDraft.action === "set_value") config.value = buttonDraft.value;
                      if (buttonDraft.label.trim()) config.label = buttonDraft.label.trim();
                      try {
                        await api.patch(`/api/database-properties/${property.id}`, { config });
                        notify("Button updated.");
                        setEditingButtonId(null);
                        props.onChanged();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Save
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setEditingButtonId(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <>
                  <span className="small">{buttonConfigSummary(property)}</span>
                  {props.canEdit ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Edit button ${property.name}`}
                      onClick={() => {
                        const cfg = property.config ?? {};
                        setEditingButtonId(property.id);
                        setButtonDraft({
                          action: String(cfg.action ?? "increment"),
                          target: String(cfg.targetProperty ?? ""),
                          step: String(cfg.step ?? 1),
                          value: String(cfg.value ?? ""),
                          label: String(cfg.label ?? ""),
                        });
                      }}
                    >
                      Edit
                    </button>
                  ) : null}
                </>
              )
            ) : null}
            {props.canEdit && property.type !== "title" ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={async () => {
                  if (
                    !(await confirm({
                      title: "Delete property",
                      message: `Delete property "${property.name}"?`,
                      confirmLabel: "Delete",
                      danger: true,
                    }))
                  )
                    return;
                  try {
                    await api.delete(`/api/database-properties/${property.id}`);
                    notify("Property removed.");
                    props.onChanged();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Delete
              </button>
            ) : null}
          </div>
        ))}
      </div>
      {props.canEdit ? (
        <section className="panel">
          <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>Add property</h3>
          <div className="row">
            <input
              className="input"
              placeholder="Name"
              aria-label="New property name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              style={{ flex: 1 }}
            />
            <div style={{ width: 180 }}>
              <SelectMenu
                value={type}
                options={PROPERTY_TYPES.map((item) => ({
                  value: item,
                  label: PROPERTY_TYPE_LABELS[item] ?? item,
                  icon: propertyIcon(item),
                }))}
                onChange={setType}
                ariaLabel="Property type"
              />
            </div>
          </div>
          {["select", "status", "multi_select"].includes(type) ? (
            <div className="field" style={{ marginTop: 8 }}>
              <span className="label">Options</span>
              <SelectOptionsEditor
                options={optionDrafts}
                onChange={setOptionDrafts}
                propertyType={type}
                ariaLabel="Property options"
                disabled={!props.canEdit}
              />
              {type === "select" || type === "status" ? (
                <div className="field" style={{ marginTop: 8, marginBottom: 0, maxWidth: 260 }}>
                  <span className="label">Default option</span>
                  <SelectMenu
                    value={optionDrafts.some((option) => option.value.trim() === defaultOption) ? defaultOption : ""}
                    options={[
                      { value: "", label: "No default", icon: "x" },
                      ...[...new Set(optionDrafts.map((option) => option.value.trim()).filter(Boolean))].map(
                        (value) => ({
                          value,
                          label: value,
                          icon: "circle-dot" as const,
                        }),
                      ),
                    ]}
                    onChange={setDefaultOption}
                    ariaLabel="Default option"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {type === "formula" ? (
            <div className="field" style={{ marginTop: 8 }}>
              <label className="label" htmlFor="prop-formula">
                Formula expression
              </label>
              <FormulaEditor
                id="prop-formula"
                value={expression}
                onChange={setExpression}
                ariaLabel="Formula expression"
                placeholder={'prop("Budget") * 1.1'}
                properties={props.activeDs.properties}
              />
              <label className="checkbox-row" style={{ marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={formulaProgress}
                  onChange={(event) => setFormulaProgress(event.target.checked)}
                />{" "}
                Show as progress bar (value from 0 to 100)
              </label>
            </div>
          ) : null}
          {type === "button" ? (
            <div className="stack" style={{ marginTop: 8, gap: 8 }}>
              <div className="row">
                <div style={{ width: 160 }}>
                  <SelectMenu
                    value={buttonAction}
                    options={BUTTON_ACTION_OPTIONS}
                    ariaLabel="Button action"
                    onChange={setButtonAction}
                  />
                </div>
                <div style={{ width: 180 }}>
                  <SelectMenu
                    value={buttonTarget}
                    options={[
                      { value: "", label: "Target property...", icon: "type" },
                      ...props.activeDs.properties
                        .filter((item) => !["button", "formula", "rollup"].includes(item.type))
                        .map((item) => ({
                          value: item.name,
                          label: item.name,
                          icon: propertyIcon(item.type),
                        })),
                    ]}
                    ariaLabel="Button target property"
                    onChange={setButtonTarget}
                  />
                </div>
                {["increment", "decrement"].includes(buttonAction) ? (
                  <input
                    className="input"
                    style={{ maxWidth: 90 }}
                    type="number"
                    min={0.01}
                    step="any"
                    aria-label="Button step"
                    value={buttonStep}
                    onChange={(event) => setButtonStep(event.target.value)}
                  />
                ) : null}
                {buttonAction === "set_value" ? (
                  <input
                    className="input"
                    style={{ maxWidth: 140 }}
                    aria-label="Button value"
                    value={buttonValue}
                    onChange={(event) => setButtonValue(event.target.value)}
                  />
                ) : null}
              </div>
              <input
                className="input"
                style={{ maxWidth: 220 }}
                placeholder="Button label (optional)"
                aria-label="Button label (optional)"
                value={buttonLabel}
                onChange={(event) => setButtonLabel(event.target.value)}
              />
            </div>
          ) : null}
          {type === "relation" ? (
            <div className="property-builder-row" style={{ marginTop: 8 }}>
              <div className="field" style={{ minWidth: 210 }}>
                <span className="label">Target data source</span>
                <SelectMenu
                  value={targetDs}
                  options={[
                    { value: "", label: "Same data source (self-relation)", icon: "database" },
                    ...props.dataSources.map((ds) => ({
                      value: ds.id,
                      label: ds.name,
                      icon: "database" as const,
                    })),
                    ...workspaceSources
                      .filter((source) => !props.dataSources.some((ds) => ds.id === source.id))
                      .map((source) => ({
                        value: source.id,
                        label: `${source.databaseName}: ${source.name}`,
                        icon: "database" as const,
                        description: "Linked database",
                      })),
                  ]}
                  onChange={setTargetDs}
                  ariaLabel="Target data source"
                />
              </div>
              <div className="field" style={{ flex: 1, minWidth: 180 }}>
                <span className="label">Reverse relation name</span>
                <input
                  className="input"
                  placeholder="Optional"
                  aria-label="Reverse relation name"
                  value={relationName}
                  onChange={(event) => setRelationName(event.target.value)}
                />
              </div>
            </div>
          ) : null}
          {type === "rollup" ? (
            <div className="property-builder-row" style={{ marginTop: 8 }}>
              <div className="field" style={{ minWidth: 170 }}>
                <span className="label">Relation property</span>
                <SelectMenu
                  value={rollupRelation}
                  options={[
                    { value: "", label: "Choose relation...", icon: "link" },
                    ...relationProps.map((property) => ({
                      value: property.name,
                      label: property.name,
                      icon: "link" as const,
                    })),
                  ]}
                  onChange={(value) => {
                    setRollupRelation(value);
                    setRollupTarget("");
                  }}
                  ariaLabel="Relation property"
                />
              </div>
              <div className="field" style={{ minWidth: 170 }}>
                <span className="label">Target property</span>
                <SelectMenu
                  value={rollupTarget}
                  options={[
                    { value: "", label: "Choose property...", icon: "type" },
                    ...rollupTargetProps.map((property) => ({
                      value: property.name,
                      label: property.name,
                      icon: propertyIcon(property.type),
                      description: property.type.replace(/_/g, " "),
                    })),
                  ]}
                  onChange={setRollupTarget}
                  ariaLabel="Rollup target property"
                  disabled={!rollupRelationProperty || rollupTargetProps.length === 0}
                />
              </div>
              <div className="field" style={{ minWidth: 160 }}>
                <span className="label">Calculate</span>
                <SelectMenu
                  value={rollupFunction}
                  options={[
                    { value: "show_original", label: "Show original values", icon: "list" },
                    { value: "count", label: "Count all", icon: "hash" },
                    { value: "count_values", label: "Count values", icon: "hash" },
                    { value: "sum", label: "Sum", icon: "sigma" },
                    { value: "average", label: "Average", icon: "sigma" },
                    { value: "median", label: "Median", icon: "sigma" },
                    { value: "min", label: "Min", icon: "arrow-down" },
                    { value: "max", label: "Max", icon: "arrow-up" },
                    { value: "unique", label: "Unique count", icon: "list" },
                    { value: "show_unique", label: "Show unique", icon: "list" },
                    { value: "earliest_date", label: "Earliest date", icon: "calendar" },
                    { value: "latest_date", label: "Latest date", icon: "calendar" },
                    { value: "checked", label: "Checked", icon: "check-circle" },
                  ]}
                  onChange={setRollupFunction}
                  ariaLabel="Rollup function"
                />
              </div>
              {rollupRelationProperty ? (
                <p className="small muted property-builder-hint">Values come from {rollupTargetSourceName}.</p>
              ) : (
                <p className="small muted property-builder-hint">
                  Choose a relation property to list its target properties.
                </p>
              )}
            </div>
          ) : null}{" "}
          <div className="row" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!name.trim() || (type === "rollup" && (!rollupRelation || !rollupTarget || !rollupFunction))}
              onClick={() => void addProperty()}
            >
              Add property
            </button>
          </div>
        </section>
      ) : null}
    </Modal>
  );
}

interface FilterRuleDraft {
  id: string;
  kind: "rule";
  property: string;
  operator: string;
  value: string;
}

interface FilterGroupDraft {
  id: string;
  kind: "group";
  logic: "and" | "or";
  children: FilterNodeDraft[];
}

type FilterNodeDraft = FilterRuleDraft | FilterGroupDraft;

let filterDraftSequence = 0;

function nextFilterDraftId(prefix: string): string {
  filterDraftSequence += 1;
  return `${prefix}-${filterDraftSequence}`;
}

function defaultFilterOperator(property?: PropertyDef): string {
  return filterOperatorsFor(property)[0]?.[0] ?? "contains";
}

function newFilterRule(properties: PropertyDef[]): FilterRuleDraft {
  const first = properties[0];
  return {
    id: nextFilterDraftId("filter"),
    kind: "rule",
    property: first?.name ?? "",
    operator: defaultFilterOperator(first),
    value: "",
  };
}

function newFilterGroup(properties: PropertyDef[]): FilterGroupDraft {
  return {
    id: nextFilterDraftId("group"),
    kind: "group",
    logic: "and",
    children: [newFilterRule(properties)],
  };
}

function filterOperatorsFor(property?: PropertyDef): Array<[string, string]> {
  const type = property?.type ?? "rich_text";
  if (["number", "formula", "rollup"].includes(type)) {
    return [
      ["equals", "="],
      ["does_not_equal", "!="],
      ["greater_than", ">"],
      ["greater_than_or_equal_to", ">="],
      ["less_than", "<"],
      ["less_than_or_equal_to", "<="],
      ["is_empty", "is empty"],
      ["is_not_empty", "is not empty"],
    ];
  }
  if (type === "checkbox") {
    return [
      ["equals", "is"],
      ["does_not_equal", "is not"],
    ];
  }
  if (type === "verification") {
    return [
      ["equals", "is"],
      ["does_not_equal", "is not"],
    ];
  }
  if (["date", "created_time", "last_edited_time"].includes(type)) {
    return [
      ["equals", "is"],
      ["before", "before"],
      ["after", "after"],
      ["on_or_before", "on or before"],
      ["on_or_after", "on or after"],
      ["is_empty", "is empty"],
      ["is_not_empty", "is not empty"],
    ];
  }
  return [
    ["contains", "contains"],
    ["does_not_contain", "does not contain"],
    ["equals", "is"],
    ["does_not_equal", "is not"],
    ["starts_with", "starts with"],
    ["ends_with", "ends with"],
    ["is_empty", "is empty"],
    ["is_not_empty", "is not empty"],
  ];
}

const COLOR_RULE_COLOR_OPTIONS: SelectMenuOption[] = [
  { value: "blue", label: "Blue", icon: "palette" },
  { value: "green", label: "Green", icon: "palette" },
  { value: "yellow", label: "Yellow", icon: "palette" },
  { value: "orange", label: "Orange", icon: "palette" },
  { value: "red", label: "Red", icon: "palette" },
  { value: "purple", label: "Purple", icon: "palette" },
  { value: "pink", label: "Pink", icon: "palette" },
  { value: "gray", label: "Gray", icon: "palette" },
];

interface ColorRuleDraft {
  id: string;
  property: string;
  operator: string;
  value: string;
  color: string;
}

let colorRuleSequence = 0;

function newColorRuleId(): string {
  colorRuleSequence += 1;
  return `color-rule-${colorRuleSequence}`;
}

function newColorRule(properties: PropertyDef[]): ColorRuleDraft {
  const first = properties[0];
  return {
    id: newColorRuleId(),
    property: first?.name ?? "",
    operator: filterOperatorsFor(first)[0]?.[0] ?? "contains",
    value: "",
    color: "blue",
  };
}

function readColorRules(raw: unknown): ColorRuleDraft[] {
  if (!Array.isArray(raw)) return [];
  const colors = new Set(COLOR_RULE_COLOR_OPTIONS.map((option) => option.value));
  const rules: ColorRuleDraft[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const record = item as Record<string, unknown>;
    const property = typeof record.property === "string" ? record.property : "";
    if (!property) return;
    const operator = typeof record.operator === "string" ? record.operator : "contains";
    const color = typeof record.color === "string" && colors.has(record.color) ? record.color : "blue";
    const id = typeof record.id === "string" ? record.id : `saved-color-rule-${index}`;
    rules.push({
      id,
      property,
      operator,
      value: record.value === null || record.value === undefined ? "" : String(record.value),
      color,
    });
  });
  return rules;
}

function serializeColorRules(rules: ColorRuleDraft[]): Array<Record<string, unknown>> {
  return rules
    .filter((rule) => rule.property && rule.operator)
    .map((rule) => ({
      property: rule.property,
      operator: rule.operator,
      value: rule.value,
      color: rule.color,
    }));
}

function colorRuleMatches(record: RecordRow, rule: ColorRuleDraft, properties: PropertyDef[]): boolean {
  const property = properties.find((item) => item.name === rule.property);
  const text = valueToText(record.properties[rule.property]).trim();
  const needle = rule.value.trim();
  const empty = text === "";
  if (rule.operator === "is_empty") return empty;
  if (rule.operator === "is_not_empty") return !empty;
  if (empty) return false;
  const type = property?.type ?? "rich_text";
  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const stringCompare = () => {
    if (rule.operator === "equals") return lowerText === lowerNeedle;
    if (rule.operator === "does_not_equal") return lowerText !== lowerNeedle;
    if (rule.operator === "does_not_contain") return !lowerText.includes(lowerNeedle);
    if (rule.operator === "starts_with") return lowerText.startsWith(lowerNeedle);
    if (rule.operator === "ends_with") return lowerText.endsWith(lowerNeedle);
    return lowerText.includes(lowerNeedle);
  };
  if (type === "verification") {
    const state = parseVerificationValue(record.properties[rule.property]).state;
    const expected = ["verified", "true", "1"].includes(needle.toLowerCase()) ? "verified" : "unverified";
    return rule.operator === "does_not_equal" ? state !== expected : state === expected;
  }
  if (type === "checkbox") {
    const checked = text === "Yes" || text === "true";
    const expected = needle === "true" || needle.toLowerCase() === "checked";
    return rule.operator === "does_not_equal" ? checked !== expected : checked === expected;
  }
  if (["number", "formula", "rollup"].includes(type) && rule.operator !== "contains") {
    const left = Number(text);
    const right = Number(needle);
    if (!Number.isFinite(left) || !Number.isFinite(right)) return stringCompare();
    if (rule.operator === "equals") return left === right;
    if (rule.operator === "does_not_equal") return left !== right;
    if (rule.operator === "greater_than") return left > right;
    if (rule.operator === "greater_than_or_equal_to") return left >= right;
    if (rule.operator === "less_than") return left < right;
    if (rule.operator === "less_than_or_equal_to") return left <= right;
  }
  if (
    ["date", "created_time", "last_edited_time"].includes(type) &&
    ["before", "after", "on_or_before", "on_or_after"].includes(rule.operator)
  ) {
    const left = text.slice(0, 10);
    const right = needle.slice(0, 10);
    if (rule.operator === "before") return left < right;
    if (rule.operator === "after") return left > right;
    if (rule.operator === "on_or_before") return left <= right;
    if (rule.operator === "on_or_after") return left >= right;
  }
  return stringCompare();
}

function recordColorTone(record: RecordRow, rules: ColorRuleDraft[], properties: PropertyDef[]): string | null {
  for (const rule of rules) {
    if (colorRuleMatches(record, rule, properties)) return rule.color;
  }
  return null;
}

function parseFilterNode(node: unknown, depth: number): FilterNodeDraft | null {
  if (!node || typeof node !== "object" || depth > 3) return null;
  const record = node as Record<string, unknown>;
  if (Array.isArray(record.and) || Array.isArray(record.or)) {
    const logic = Array.isArray(record.or) ? "or" : "and";
    const rawChildren: unknown[] = Array.isArray(record.and) ? record.and : Array.isArray(record.or) ? record.or : [];
    const children = rawChildren
      .map((child) => parseFilterNode(child, depth + 1))
      .filter((child): child is FilterNodeDraft => child !== null);
    return {
      id: nextFilterDraftId("group"),
      kind: "group",
      logic,
      children,
    };
  }
  if ("not" in record) {
    const wrapped = parseFilterNode(record.not, depth + 1);
    if (!wrapped) return null;
    return {
      id: nextFilterDraftId("group"),
      kind: "group",
      logic: "and",
      children: [wrapped],
    };
  }
  if (typeof record.property !== "string") return null;
  const entry = Object.entries(record).find(([key]) => key !== "property");
  const [operator, value] = entry ?? ["contains", ""];
  return {
    id: nextFilterDraftId("filter"),
    kind: "rule",
    property: record.property,
    operator,
    value:
      typeof value === "boolean"
        ? String(value)
        : value === null || value === undefined
          ? ""
          : Array.isArray(value)
            ? value.map(String).join(", ")
            : String(value),
  };
}

function readFilterGroup(filters: unknown): FilterGroupDraft {
  if (!filters || typeof filters !== "object") {
    return { id: nextFilterDraftId("group"), kind: "group", logic: "and", children: [] };
  }
  const record = filters as Record<string, unknown>;
  if (Array.isArray(record.and) || Array.isArray(record.or)) {
    const parsed = parseFilterNode(filters, 0);
    if (parsed && parsed.kind === "group") return parsed;
  }
  const single = parseFilterNode(filters, 0);
  return {
    id: nextFilterDraftId("group"),
    kind: "group",
    logic: "and",
    children: single ? [single] : [],
  };
}

function buildFilterNode(node: FilterNodeDraft, properties: PropertyDef[]): Record<string, unknown> | null {
  if (node.kind === "rule") {
    if (!node.property || !node.operator) return null;
    const property = properties.find((item) => item.name === node.property);
    let value: unknown = node.value;
    if (node.operator === "is_empty" || node.operator === "is_not_empty") value = true;
    else if (property?.type === "checkbox") value = node.value === "true" || node.value === "1";
    else if (["number", "formula", "rollup"].includes(property?.type ?? "")) {
      value = node.value.trim() === "" ? null : Number(node.value);
    }
    return { property: node.property, [node.operator]: value };
  }
  const children = node.children
    .map((child) => buildFilterNode(child, properties))
    .filter((child): child is Record<string, unknown> => child !== null);
  if (children.length === 0) return null;
  if (children.length === 1) return children[0]!;
  return node.logic === "and" ? { and: children } : { or: children };
}

function buildFilterGroup(group: FilterGroupDraft, properties: PropertyDef[]): Record<string, unknown> | null {
  return buildFilterNode(group, properties);
}

const FILTER_LOGIC_OPTIONS: SelectMenuOption[] = [
  { value: "and", label: "All filters (AND)", icon: "check" },
  { value: "or", label: "Any filter (OR)", icon: "list" },
];

function FilterGroupEditor(props: {
  group: FilterGroupDraft;
  path: string;
  depth: number;
  properties: PropertyDef[];
  canEdit: boolean;
  onChange: (next: FilterGroupDraft) => void;
  onRemove?: () => void;
}) {
  function updateChildren(children: FilterNodeDraft[]) {
    props.onChange({ ...props.group, children });
  }

  function addRule() {
    updateChildren([...props.group.children, newFilterRule(props.properties)]);
  }

  function addGroup() {
    updateChildren([...props.group.children, newFilterGroup(props.properties)]);
  }

  const logicLabel = props.path ? `Match filters group ${props.path}` : "Match filters";

  return (
    <div
      className={`filter-group${props.depth > 0 ? " nested" : ""}`}
      role="group"
      aria-label={props.depth === 0 ? "Filters" : `Filter group ${props.path}`}
    >
      {(props.group.children.length > 1 || props.depth > 0) && props.group.children.length > 0 ? (
        <div className="filter-group-logic">
          <SelectMenu
            value={props.group.logic}
            options={FILTER_LOGIC_OPTIONS}
            onChange={(value) => props.onChange({ ...props.group, logic: value === "or" ? "or" : "and" })}
            ariaLabel={logicLabel}
            disabled={!props.canEdit}
          />
        </div>
      ) : null}
      {props.group.children.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          {props.depth === 0 ? "No saved filters for this view." : "Empty group. Add a condition."}
        </p>
      ) : null}
      <div className="filter-group-children">
        {props.group.children.map((child, index) => {
          if (child.kind === "group") {
            const childPath = `${props.path ? `${props.path}-` : ""}${index + 1}`;
            return (
              <FilterGroupEditor
                key={child.id}
                group={child}
                path={childPath}
                depth={props.depth + 1}
                properties={props.properties}
                canEdit={props.canEdit}
                onChange={(next) =>
                  updateChildren(props.group.children.map((item, itemIndex) => (itemIndex === index ? next : item)))
                }
                onRemove={() => updateChildren(props.group.children.filter((_, itemIndex) => itemIndex !== index))}
              />
            );
          }
          const labelSuffix = props.path ? `${props.path}-${index + 1}` : `${index + 1}`;
          const property = props.properties.find((item) => item.name === child.property);
          const operators = filterOperatorsFor(property);
          const isCheckbox = property?.type === "checkbox";
          const isVerification = property?.type === "verification";
          const needsNoValue = child.operator === "is_empty" || child.operator === "is_not_empty";
          const replaceChild = (next: FilterRuleDraft) =>
            updateChildren(props.group.children.map((item, itemIndex) => (itemIndex === index ? next : item)));
          return (
            <div key={child.id} className="db-settings-row filter-rule-row">
              <SelectMenu
                value={child.property}
                options={props.properties.map((item) => ({
                  value: item.name,
                  label: item.name,
                  icon: propertyIcon(item.type),
                  description: item.type.replace(/_/g, " "),
                }))}
                onChange={(value) => {
                  const nextProperty = props.properties.find((item) => item.name === value);
                  const nextOperators = filterOperatorsFor(nextProperty);
                  const operator = nextOperators.some(([operatorValue]) => operatorValue === child.operator)
                    ? child.operator
                    : (nextOperators[0]?.[0] ?? "contains");
                  replaceChild({ ...child, property: value, operator });
                }}
                ariaLabel={`Filter property ${labelSuffix}`}
                disabled={!props.canEdit}
              />
              <SelectMenu
                value={child.operator}
                options={operators.map(([value, label]) => ({ value, label, icon: "sliders" as const }))}
                onChange={(value) => replaceChild({ ...child, operator: value })}
                ariaLabel={`Filter operator ${labelSuffix}`}
                disabled={!props.canEdit}
              />
              {needsNoValue ? null : isCheckbox ? (
                <SelectMenu
                  value={child.value === "true" ? "true" : "false"}
                  options={[
                    { value: "true", label: "Checked", icon: "check-circle" },
                    { value: "false", label: "Unchecked", icon: "x" },
                  ]}
                  onChange={(value) => replaceChild({ ...child, value })}
                  ariaLabel={`Filter value ${labelSuffix}`}
                  disabled={!props.canEdit}
                />
              ) : isVerification ? (
                <SelectMenu
                  value={child.value === "unverified" ? "unverified" : "verified"}
                  options={[
                    { value: "verified", label: "Verified", icon: "check-circle" },
                    { value: "unverified", label: "Unverified", icon: "shield" },
                  ]}
                  onChange={(value) => replaceChild({ ...child, value })}
                  ariaLabel={`Filter value ${labelSuffix}`}
                  disabled={!props.canEdit}
                />
              ) : (
                <input
                  className="input input-sm"
                  style={{ flex: 1, minWidth: 120 }}
                  aria-label={`Filter value ${labelSuffix}`}
                  placeholder="Value"
                  value={child.value}
                  disabled={!props.canEdit}
                  onChange={(event) => replaceChild({ ...child, value: event.target.value })}
                />
              )}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={`Remove filter ${labelSuffix}`}
                disabled={!props.canEdit}
                onClick={() => updateChildren(props.group.children.filter((_, itemIndex) => itemIndex !== index))}
              >
                Remove
              </button>
            </div>
          );
        })}
      </div>
      <div className="filter-group-actions">
        <button type="button" className="btn btn-sm" disabled={!props.canEdit} onClick={addRule}>
          <Icon name="plus" size={13} /> Add filter
        </button>
        {props.depth < 3 ? (
          <button type="button" className="btn btn-sm" disabled={!props.canEdit} onClick={addGroup}>
            <Icon name="plus" size={13} /> Add filter group
          </button>
        ) : null}
        {props.depth > 0 && props.onRemove ? (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            disabled={!props.canEdit}
            aria-label={`Remove filter group ${props.path}`}
            onClick={props.onRemove}
          >
            Remove group
          </button>
        ) : null}
      </div>
    </div>
  );
}

function calculationOptions(type: string): Array<[string, string]> {
  if (["number", "formula", "rollup"].includes(type)) {
    return [
      ["", "None"],
      ["count", "Count"],
      ["sum", "Sum"],
      ["average", "Average"],
      ["median", "Median"],
      ["min", "Min"],
      ["max", "Max"],
      ["range", "Range"],
    ];
  }
  if (type === "checkbox") {
    return [
      ["", "None"],
      ["checked", "Checked"],
      ["unchecked", "Unchecked"],
      ["percent_checked", "Percent checked"],
    ];
  }
  if (["date", "created_time", "last_edited_time"].includes(type)) {
    return [
      ["", "None"],
      ["earliest_date", "Earliest date"],
      ["latest_date", "Latest date"],
      ["date_range", "Date range"],
    ];
  }
  return [
    ["", "None"],
    ["count", "Count"],
    ["empty", "Empty"],
    ["not_empty", "Not empty"],
    ["percent_empty", "Percent empty"],
    ["percent_not_empty", "Percent not empty"],
    ["unique", "Unique"],
  ];
}

type PropertyAccessLevel = "view" | "comment" | "edit" | "full";

interface AccessRule {
  id: string;
  propertyId: string;
  level: PropertyAccessLevel;
}

const ACCESS_LEVEL_OPTIONS: SelectMenuOption[] = [
  { value: "view", label: "Can view", icon: "file-text", description: "Open the record page and read its content" },
  {
    value: "comment",
    label: "Can comment",
    icon: "message-circle",
    description: "View and add comments or suggestions",
  },
  { value: "edit", label: "Can edit", icon: "type", description: "Edit record properties and page content" },
  { value: "full", label: "Full access", icon: "shield", description: "Edit, share and manage the record page" },
];

function accessLevelLabel(level: string): string {
  return ACCESS_LEVEL_OPTIONS.find((option) => option.value === level)?.label ?? level;
}

function accessLevelDescription(level: string): string {
  return ACCESS_LEVEL_OPTIONS.find((option) => option.value === level)?.description ?? "";
}

const SPRINT_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SPRINT_DURATIONS = [1, 2, 3, 4, 5, 6, 7, 8];

function SprintSettingsModal(props: {
  databaseId: string;
  sprintConfig: {
    durationWeeks: number;
    startWeekday: number;
    incompleteAction: string;
    sprintDatabaseId: string;
    sprintDataSourceId: string;
    relationProperty: string;
  } | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [durationWeeks, setDurationWeeks] = useState(String(props.sprintConfig?.durationWeeks ?? 2));
  const [startWeekday, setStartWeekday] = useState(String(props.sprintConfig?.startWeekday ?? 1));
  const [incompleteAction, setIncompleteAction] = useState(props.sprintConfig?.incompleteAction ?? "next_sprint");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        durationWeeks: Number(durationWeeks),
        startWeekday: Number(startWeekday),
        incompleteAction,
      };
      if (props.sprintConfig) {
        await api.patch(`/api/databases/${props.databaseId}/sprints/settings`, payload);
        notify("Sprint settings saved.");
        await props.onChanged();
        props.onClose();
      } else {
        await api.post(`/api/databases/${props.databaseId}/sprints/enable`, payload);
        notify("Sprints enabled. Current and next sprints were created.");
        await props.onChanged();
        props.onClose();
        navigate(`/app/sprints?databaseId=${encodeURIComponent(props.databaseId)}`);
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function disableSprints() {
    if (
      !(await confirm({
        title: "Disable sprints",
        message:
          "Disable sprints for this database? The sprint board, sprint database and Sprint relation are deleted permanently. Task records are kept.",
        confirmLabel: "Disable sprints",
        danger: true,
      }))
    )
      return;
    setSaving(true);
    try {
      await api.delete(`/api/databases/${props.databaseId}/sprints`);
      notify("Sprints disabled. Task records were kept.");
      await props.onChanged();
      props.onClose();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Sprints"
      onClose={() => {
        if (!saving) props.onClose();
      }}
      footer={
        <>
          {props.sprintConfig ? (
            <>
              <button type="button" className="btn btn-danger" disabled={saving} onClick={() => void disableSprints()}>
                Disable sprints
              </button>
              <Link
                className="btn"
                to={`/app/sprints?databaseId=${encodeURIComponent(props.databaseId)}`}
                onClick={props.onClose}
              >
                Open sprint board
              </Link>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
                {saving ? <Spinner /> : "Save changes"}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn" disabled={saving} onClick={props.onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
                {saving ? <Spinner /> : "Enable sprints"}
              </button>
            </>
          )}
        </>
      }
    >
      <p className="small" style={{ marginTop: 0 }}>
        {props.sprintConfig
          ? "Adjust how future sprints are planned and what happens to incomplete tasks when you complete the current sprint."
          : "Enable sprints to create a sprint database with a current and a next sprint, plus a Sprint relation on this task database. Plan current, next and backlog work from the sprint board."}
      </p>
      <div className="field">
        <label className="label" htmlFor="sprint-duration">
          Sprint duration
        </label>
        <SelectMenu
          id="sprint-duration"
          value={durationWeeks}
          ariaLabel="Sprint duration"
          options={SPRINT_DURATIONS.map((weeks) => ({
            value: String(weeks),
            label: `${weeks} week${weeks === 1 ? "" : "s"}`,
            icon: "calendar" as const,
          }))}
          onChange={setDurationWeeks}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="sprint-start-weekday">
          Sprints start on
        </label>
        <SelectMenu
          id="sprint-start-weekday"
          value={startWeekday}
          ariaLabel="Sprints start on"
          options={SPRINT_WEEKDAYS.map((day, index) => ({
            value: String(index),
            label: day,
            icon: "calendar" as const,
          }))}
          onChange={setStartWeekday}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor="sprint-incomplete-action">
          Incomplete tasks when completing a sprint
        </label>
        <SelectMenu
          id="sprint-incomplete-action"
          value={incompleteAction}
          ariaLabel="Incomplete tasks when completing a sprint"
          options={[
            { value: "next_sprint", label: "Move to next sprint", icon: "arrow-right" },
            { value: "backlog", label: "Move to backlog", icon: "inbox" },
            { value: "keep", label: "Keep in completed sprint", icon: "archive" },
          ]}
          onChange={setIncompleteAction}
        />
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>
        Completing a sprint marks it Completed, promotes the next sprint to Current, creates a new Next sprint and keeps
        completed tasks in their sprint.
      </p>
    </Modal>
  );
}

function TaskDatabaseModal(props: {
  databaseId: string;
  properties: PropertyDef[];
  taskConfig: { statusProperty: string; assigneeProperty: string; dueProperty: string } | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const statusProperties = props.properties.filter(
    (property) => property.type === "status" || property.type === "select",
  );
  const assigneeProperties = props.properties.filter((property) => property.type === "people");
  const dueProperties = props.properties.filter((property) => property.type === "date");
  const guess = (candidates: PropertyDef[], preferredName: RegExp): string =>
    candidates.find((property) => preferredName.test(property.name))?.name ?? candidates[0]?.name ?? "";
  const [statusProperty, setStatusProperty] = useState(
    props.taskConfig?.statusProperty ?? guess(statusProperties, /status/i),
  );
  const [assigneeProperty, setAssigneeProperty] = useState(
    props.taskConfig?.assigneeProperty ?? guess(assigneeProperties, /assign|owner|respons/i),
  );
  const [dueProperty, setDueProperty] = useState(
    props.taskConfig?.dueProperty ?? guess(dueProperties, /due|prazo|date/i),
  );
  const [saving, setSaving] = useState(false);
  const ready = Boolean(statusProperty && assigneeProperty && dueProperty);

  async function save() {
    if (!ready || saving) return;
    setSaving(true);
    try {
      await api.put(`/api/databases/${props.databaseId}/task-config`, {
        statusProperty,
        assigneeProperty,
        dueProperty,
      });
      notify("Task database enabled. Assigned tasks appear in My tasks.");
      await props.onChanged();
      props.onClose();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function undo() {
    if (
      !(await confirm({
        title: "Undo task database",
        message: "Remove this database from My tasks? Records, properties and views are kept.",
        confirmLabel: "Undo task database",
      }))
    )
      return;
    setSaving(true);
    try {
      await api.delete(`/api/databases/${props.databaseId}/task-config`);
      notify("Task database removed. Records and properties were kept.");
      await props.onChanged();
      props.onClose();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Task database"
      onClose={() => {
        if (!saving) props.onClose();
      }}
      footer={
        <>
          {props.taskConfig ? (
            <button type="button" className="btn btn-danger" disabled={saving} onClick={() => void undo()}>
              Undo task database
            </button>
          ) : null}
          <button type="button" className="btn" disabled={saving} onClick={props.onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={saving || !ready} onClick={() => void save()}>
            {saving ? <Spinner /> : props.taskConfig ? "Save task settings" : "Convert to task database"}
          </button>
        </>
      }
    >
      <p className="small" style={{ marginTop: 0 }}>
        Turn this database into a task database. Choose which properties hold the task status, the assigned person and
        the due date. Tasks assigned to you appear in <strong>My tasks</strong> with quick status updates.
      </p>
      <div className="field">
        <label className="label" htmlFor="task-status-property">
          Status property
        </label>
        <SelectMenu
          id="task-status-property"
          value={statusProperty}
          ariaLabel="Status property"
          options={[
            { value: "", label: "Choose a Status or Select property", icon: "circle-dot" },
            ...statusProperties.map((property) => ({
              value: property.name,
              label: property.name,
              icon: propertyIcon(property.type),
            })),
          ]}
          onChange={setStatusProperty}
        />
        {statusProperties.length === 0 ? (
          <span className="small muted">Add a Status or Select property in Properties first.</span>
        ) : null}
      </div>
      <div className="field">
        <label className="label" htmlFor="task-assignee-property">
          Assignee property
        </label>
        <SelectMenu
          id="task-assignee-property"
          value={assigneeProperty}
          ariaLabel="Assignee property"
          options={[
            { value: "", label: "Choose a People property", icon: "users" },
            ...assigneeProperties.map((property) => ({
              value: property.name,
              label: property.name,
              icon: propertyIcon(property.type),
            })),
          ]}
          onChange={setAssigneeProperty}
        />
        {assigneeProperties.length === 0 ? (
          <span className="small muted">Add a People property in Properties first.</span>
        ) : null}
      </div>
      <div className="field">
        <label className="label" htmlFor="task-due-property">
          Due property
        </label>
        <SelectMenu
          id="task-due-property"
          value={dueProperty}
          ariaLabel="Due property"
          options={[
            { value: "", label: "Choose a Date property", icon: "calendar" },
            ...dueProperties.map((property) => ({
              value: property.name,
              label: property.name,
              icon: propertyIcon(property.type),
            })),
          ]}
          onChange={setDueProperty}
        />
        {dueProperties.length === 0 ? (
          <span className="small muted">Add a Date property in Properties first.</span>
        ) : null}
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>
        Records assigned to a person in the Assignee property show up in My tasks for that person, with status changes
        applied directly to the record.
      </p>
    </Modal>
  );
}

type DatabasePermissionLevel = "none" | "view" | "comment" | "edit" | "full";

interface DatabasePermissionRow {
  id: string;
  principalKind: "user" | "group";
  principalId: string;
  name: string;
  email: string | null;
  level: DatabasePermissionLevel;
  canCreatePages: boolean;
}

interface WorkspaceMemberRow {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface WorkspaceGroupRow {
  id: string;
  name: string;
}

const DATABASE_PERMISSION_LEVEL_OPTIONS: SelectMenuOption[] = [
  { value: "none", label: "No access", icon: "lock" },
  { value: "view", label: "Can view", icon: "file-text" },
  { value: "comment", label: "Can comment", icon: "message-circle" },
  { value: "edit", label: "Can edit content", icon: "pencil" },
  { value: "full", label: "Full access", icon: "key" },
];

function databasePermissionLevelLabel(level: string): string {
  return DATABASE_PERMISSION_LEVEL_OPTIONS.find((option) => option.value === level)?.label ?? level;
}

function DatabasePermissionsModal(props: { databaseId: string; onClose: () => void; onChanged: () => void }) {
  const { notify } = useToast();
  const [loading, setLoading] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [permissions, setPermissions] = useState<DatabasePermissionRow[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberRow[]>([]);
  const [groups, setGroups] = useState<WorkspaceGroupRow[]>([]);
  const [principalKind, setPrincipalKind] = useState<"user" | "group">("user");
  const [principalId, setPrincipalId] = useState("");
  const [level, setLevel] = useState<DatabasePermissionLevel>("view");
  const [canCreatePages, setCanCreatePages] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.getWithRetry<{
        canManage: boolean;
        permissions: DatabasePermissionRow[];
        members: WorkspaceMemberRow[];
        groups: WorkspaceGroupRow[];
      }>(`/api/databases/${props.databaseId}/permissions`);
      setCanManage(response.canManage);
      setPermissions(response.permissions);
      setMembers(response.members);
      setGroups(response.groups);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [props.databaseId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const principalOptions: SelectMenuOption[] =
    principalKind === "user"
      ? members.map((member) => ({ value: member.id, label: `${member.name} (${member.email})`, icon: "user" }))
      : groups.map((group) => ({ value: group.id, label: group.name, icon: "users" }));
  const showCreateOption = level !== "edit" && level !== "full";

  async function savePermission() {
    if (!principalId || saving) return;
    setSaving(true);
    try {
      await api.put(`/api/databases/${props.databaseId}/permissions`, {
        principalKind,
        principalId,
        level,
        canCreatePages: showCreateOption ? canCreatePages : false,
      });
      notify("Permission saved.");
      setPrincipalId("");
      setCanCreatePages(false);
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function removePermission(permission: DatabasePermissionRow) {
    try {
      await api.delete(`/api/databases/${props.databaseId}/permissions/${permission.id}`);
      notify("Permission removed.");
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  return (
    <Modal title="Database permissions" onClose={props.onClose} wide>
      <p className="small" style={{ marginTop: 0 }}>
        Set database-specific access for people and groups. Choose <strong>Can edit content</strong> to let someone edit
        records without changing views or properties, or turn on <strong>Can also create pages</strong> so someone can
        add pages without editing existing ones.
      </p>
      {loading ? (
        <LoadingBlock />
      ) : (
        <div className="stack">
          {permissions.length === 0 ? (
            <EmptyState
              title="No database permissions"
              hint="Grant Can view, Can comment, Can edit content, Full access, or Can create pages to a person or group."
            />
          ) : (
            <div className="access-rule-list">
              {permissions.map((permission) => (
                <div key={permission.id} className="item-row access-rule-row">
                  <span className="access-rule-icon" aria-hidden="true">
                    <Icon name={permission.principalKind === "group" ? "users" : "user"} size={16} />
                  </span>
                  <div className="access-rule-copy">
                    <strong>{permission.name}</strong>
                    <span className="small">
                      {permission.principalKind === "group" ? "Group" : permission.email || "Workspace member"}
                      {permission.canCreatePages ? " · Can also create pages" : ""}
                    </span>
                  </div>
                  <span
                    className={`badge ${permission.level === "full" ? "badge-success" : permission.level === "edit" ? "badge-warning" : "badge-muted"}`}
                  >
                    {permission.level === "none" && permission.canCreatePages
                      ? "Can only create"
                      : databasePermissionLevelLabel(permission.level)}
                  </span>
                  {canManage ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      aria-label={`Remove permission for ${permission.name}`}
                      onClick={() => void removePermission(permission)}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
          {canManage ? (
            <div className="access-rule-builder">
              <div className="access-rule-builder-grid">
                <div className="field" style={{ marginBottom: 0 }}>
                  <span className="label">Principal type</span>
                  <SelectMenu
                    value={principalKind}
                    options={[
                      { value: "user", label: "Person", icon: "user" },
                      { value: "group", label: "Group", icon: "users" },
                    ]}
                    onChange={(value) => {
                      setPrincipalKind(value === "group" ? "group" : "user");
                      setPrincipalId("");
                    }}
                    ariaLabel="Principal kind"
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <span className="label">{principalKind === "group" ? "Group" : "Person"}</span>
                  <SelectMenu
                    value={principalId}
                    options={[
                      {
                        value: "",
                        label: principalKind === "group" ? "Choose a group" : "Choose a person",
                        icon: principalKind === "group" ? "users" : "user",
                      },
                      ...principalOptions,
                    ]}
                    onChange={setPrincipalId}
                    ariaLabel="Permission principal"
                    disabled={principalOptions.length === 0}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <span className="label">Access level</span>
                  <SelectMenu
                    value={level}
                    options={DATABASE_PERMISSION_LEVEL_OPTIONS}
                    onChange={(value) => setLevel(value as DatabasePermissionLevel)}
                    ariaLabel="Permission access level"
                  />
                </div>
              </div>
              {showCreateOption ? (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={canCreatePages}
                    onChange={(event) => setCanCreatePages(event.target.checked)}
                  />
                  Can also create pages
                </label>
              ) : null}
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!principalId || saving}
                  onClick={() => void savePermission()}
                >
                  {saving ? <Spinner /> : "Save permission"}
                </button>
              </div>
            </div>
          ) : (
            <p className="small" style={{ marginBottom: 0 }}>
              Only people with full access to this database can change database permissions.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

type PropertyRuleValue = "inherit" | "edit_property" | "edit_values" | "view_values" | "view_property" | "none";

interface PropertyRuleExceptionDraft {
  principalKind: "user" | "group";
  principalId: string;
  principalName: string | null;
  level: PropertyRuleValue;
}

interface PropertyRuleEntry {
  id: string;
  name: string;
  type: string;
  defaultLevel: PropertyRuleValue;
  exceptions: Array<{
    id: string;
    principalKind: "user" | "group";
    principalId: string;
    principalName: string | null;
    level: PropertyRuleValue;
  }>;
}

const PROPERTY_RULE_LABELS: Record<PropertyRuleValue, string> = {
  inherit: "Inherit from database",
  edit_property: "Can edit property & values",
  edit_values: "Can edit values only",
  view_values: "Can view property & values",
  view_property: "Can view property only",
  none: "No access",
};

const PROPERTY_RULE_OPTIONS: SelectMenuOption[] = [
  { value: "inherit", label: "Inherit from database", icon: "refresh" },
  { value: "edit_property", label: "Can edit property & values", icon: "pencil" },
  { value: "edit_values", label: "Can edit values only", icon: "pencil" },
  { value: "view_values", label: "Can view property & values", icon: "file-text" },
  { value: "view_property", label: "Can view property only", icon: "lock" },
  { value: "none", label: "No access", icon: "lock" },
];

const PROPERTY_EXCEPTION_OPTIONS = PROPERTY_RULE_OPTIONS.filter((option) => option.value !== "inherit");

function PropertyAccessModal(props: {
  dataSourceId: string;
  dataSourceName: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const [loading, setLoading] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [entries, setEntries] = useState<PropertyRuleEntry[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberRow[]>([]);
  const [groups, setGroups] = useState<WorkspaceGroupRow[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const selectedRef = useRef("");
  const [draftDefault, setDraftDefault] = useState<PropertyRuleValue>("inherit");
  const [draftExceptions, setDraftExceptions] = useState<PropertyRuleExceptionDraft[]>([]);
  const [principalKind, setPrincipalKind] = useState<"user" | "group">("user");
  const [principalId, setPrincipalId] = useState("");
  const [exceptionLevel, setExceptionLevel] = useState<PropertyRuleValue>("view_values");
  const [saving, setSaving] = useState(false);

  const applyEntry = useCallback((entriesList: PropertyRuleEntry[], name: string) => {
    const entry = entriesList.find((item) => item.name === name);
    setDraftDefault(entry?.defaultLevel ?? "inherit");
    setDraftExceptions(
      entry?.exceptions.map((exception) => ({
        principalKind: exception.principalKind,
        principalId: exception.principalId,
        principalName: exception.principalName,
        level: exception.level,
      })) ?? [],
    );
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.getWithRetry<{
        canManage: boolean;
        properties: PropertyRuleEntry[];
        members: WorkspaceMemberRow[];
        groups: WorkspaceGroupRow[];
      }>(`/api/data-sources/${props.dataSourceId}/property-access`);
      setCanManage(response.canManage);
      setEntries(response.properties);
      setMembers(response.members);
      setGroups(response.groups);
      const preferred = selectedRef.current;
      const next = response.properties.find((item) => item.name === preferred) ?? response.properties[0];
      const nextName = next?.name ?? "";
      selectedRef.current = nextName;
      setSelectedName(nextName);
      applyEntry(response.properties, nextName);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [props.dataSourceId, notify, applyEntry]);

  useEffect(() => {
    void load();
  }, [load]);

  function selectProperty(name: string) {
    selectedRef.current = name;
    setSelectedName(name);
    applyEntry(entries, name);
    setPrincipalId("");
  }

  const selectedEntry = entries.find((entry) => entry.name === selectedName);
  const principalOptions: SelectMenuOption[] =
    principalKind === "user"
      ? members.map((member) => ({ value: member.id, label: `${member.name} (${member.email})`, icon: "user" }))
      : groups.map((group) => ({ value: group.id, label: group.name, icon: "users" }));

  function addException() {
    if (!principalId) return;
    const principalName =
      principalKind === "user"
        ? (members.find((member) => member.id === principalId)?.name ?? null)
        : (groups.find((group) => group.id === principalId)?.name ?? null);
    setDraftExceptions((current) => [
      ...current.filter(
        (exception) => !(exception.principalKind === principalKind && exception.principalId === principalId),
      ),
      { principalKind, principalId, principalName, level: exceptionLevel },
    ]);
    setPrincipalId("");
  }

  async function savePropertyAccess() {
    if (!selectedName || saving) return;
    setSaving(true);
    try {
      await api.put(`/api/data-sources/${props.dataSourceId}/property-access/${encodeURIComponent(selectedName)}`, {
        defaultLevel: draftDefault,
        exceptions: draftExceptions.map((exception) => ({
          principalKind: exception.principalKind,
          principalId: exception.principalId,
          level: exception.level,
        })),
      });
      notify("Property access saved.");
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function resetPropertyAccess() {
    if (!selectedName || saving) return;
    setSaving(true);
    try {
      await api.put(`/api/data-sources/${props.dataSourceId}/property-access/${encodeURIComponent(selectedName)}`, {
        defaultLevel: "inherit",
        exceptions: [],
      });
      notify("Property access reset.");
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Property access" onClose={props.onClose} wide>
      <p className="small" style={{ marginTop: 0 }}>
        Control who can see and edit each property in <strong>{props.dataSourceName}</strong>. Rules only restrict
        people without full database access; full access always sees and edits every property.
      </p>
      {loading ? (
        <LoadingBlock />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No restrictable properties"
          hint="Title, created by, created time, last edited by and last edited time properties cannot be restricted."
        />
      ) : (
        <div className="stack">
          <div role="list" aria-label="Properties with access rules" className="access-rule-list">
            {entries.map((entry) => (
              <div key={entry.name} className="item-row access-rule-row" role="listitem">
                <button
                  type="button"
                  className={`btn btn-sm${entry.name === selectedName ? " btn-primary" : ""}`}
                  aria-label={`Select property ${entry.name}`}
                  aria-pressed={entry.name === selectedName}
                  onClick={() => selectProperty(entry.name)}
                >
                  <Icon name="columns" size={14} /> {entry.name}
                </button>
                <span className="small" style={{ flex: 1 }}>
                  {PROPERTY_RULE_LABELS[entry.defaultLevel]}
                  {entry.exceptions.length > 0
                    ? ` · ${entry.exceptions.length} exception${entry.exceptions.length === 1 ? "" : "s"}`
                    : ""}
                </span>
                {entry.defaultLevel !== "inherit" ? <span className="badge badge-muted">Restricted</span> : null}
              </div>
            ))}
          </div>
          {selectedEntry ? (
            <section className="panel" aria-label={`Access settings for ${selectedEntry.name}`}>
              <h3 style={{ margin: "0 0 8px", fontSize: "var(--text-md)" }}>{selectedEntry.name}</h3>
              {canManage ? (
                <>
                  <div className="field">
                    <span className="label">Default access for everyone</span>
                    <SelectMenu
                      value={draftDefault}
                      options={PROPERTY_RULE_OPTIONS}
                      onChange={(value) => setDraftDefault(value as PropertyRuleValue)}
                      ariaLabel="Default property access"
                    />
                  </div>
                  <div className="field">
                    <span className="label">Exceptions</span>
                    {draftExceptions.length === 0 ? (
                      <p className="small" style={{ margin: 0 }}>
                        No exceptions. Everyone with database access follows the default above.
                      </p>
                    ) : (
                      <div role="list" aria-label="Property access exceptions">
                        {draftExceptions.map((exception) => (
                          <div
                            key={`${exception.principalKind}:${exception.principalId}`}
                            className="item-row access-rule-row"
                            role="listitem"
                          >
                            <span className="access-rule-icon" aria-hidden="true">
                              <Icon name={exception.principalKind === "group" ? "users" : "user"} size={16} />
                            </span>
                            <div className="access-rule-copy">
                              <strong>{exception.principalName ?? exception.principalId}</strong>
                              <span className="small">{PROPERTY_RULE_LABELS[exception.level]}</span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Remove exception for ${exception.principalName ?? exception.principalId}`}
                              onClick={() =>
                                setDraftExceptions((current) =>
                                  current.filter(
                                    (item) =>
                                      !(
                                        item.principalKind === exception.principalKind &&
                                        item.principalId === exception.principalId
                                      ),
                                  ),
                                )
                              }
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="access-rule-builder-grid">
                    <div className="field" style={{ marginBottom: 0 }}>
                      <span className="label">Exception type</span>
                      <SelectMenu
                        value={principalKind}
                        options={[
                          { value: "user", label: "Person", icon: "user" },
                          { value: "group", label: "Group", icon: "users" },
                        ]}
                        onChange={(value) => {
                          setPrincipalKind(value === "group" ? "group" : "user");
                          setPrincipalId("");
                        }}
                        ariaLabel="Exception kind"
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <span className="label">{principalKind === "group" ? "Group" : "Person"}</span>
                      <SelectMenu
                        value={principalId}
                        options={[
                          {
                            value: "",
                            label: principalKind === "group" ? "Choose a group" : "Choose a person",
                            icon: principalKind === "group" ? "users" : "user",
                          },
                          ...principalOptions,
                        ]}
                        onChange={setPrincipalId}
                        ariaLabel="Exception principal"
                        disabled={principalOptions.length === 0}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <span className="label">Exception access</span>
                      <SelectMenu
                        value={exceptionLevel}
                        options={PROPERTY_EXCEPTION_OPTIONS}
                        onChange={(value) => setExceptionLevel(value as PropertyRuleValue)}
                        ariaLabel="Exception access level"
                      />
                    </div>
                    <button
                      type="button"
                      className="btn"
                      disabled={!principalId}
                      onClick={addException}
                      style={{ alignSelf: "end" }}
                    >
                      Add exception
                    </button>
                  </div>
                  <div className="row" style={{ gap: 8, marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={saving}
                      onClick={() => void savePropertyAccess()}
                    >
                      {saving ? <Spinner /> : "Save property access"}
                    </button>
                    <button type="button" className="btn" disabled={saving} onClick={() => void resetPropertyAccess()}>
                      Reset property access
                    </button>
                  </div>
                </>
              ) : (
                <p className="small" style={{ margin: 0 }}>
                  Only people with full access to this database can change property access. Your current access is shown
                  in the database view.
                </p>
              )}
            </section>
          ) : null}
          {!canManage ? (
            <p className="small" style={{ marginBottom: 0 }}>
              Database and property access can be managed only by people with full access.
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function AccessRulesModal(props: {
  dataSourceId: string;
  dataSourceName: string;
  properties: PropertyDef[];
  onClose: () => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [rules, setRules] = useState<AccessRule[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedProperty, setSelectedProperty] = useState("");
  const [selectedLevel, setSelectedLevel] = useState<PropertyAccessLevel>("view");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<{ rules: AccessRule[]; canManage: boolean }>(
        `/api/data-sources/${props.dataSourceId}/access-rules`,
      );
      setRules(response.rules);
      setCanManage(response.canManage);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [props.dataSourceId, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const eligibleProperties = props.properties.filter(
    (property) =>
      ["people", "created_by"].includes(property.type) &&
      !rules.some((rule) => rule.propertyId === property.name || rule.propertyId === property.id),
  );
  const propertyName = (rule: AccessRule) => {
    const property = props.properties.find((item) => item.name === rule.propertyId || item.id === rule.propertyId);
    return property?.name ?? rule.propertyId;
  };

  async function addRule() {
    if (!selectedProperty || saving) return;
    setSaving(true);
    try {
      await api.post(`/api/data-sources/${props.dataSourceId}/access-rules`, {
        propertyId: selectedProperty,
        level: selectedLevel,
      });
      notify("Access rule added.");
      setSelectedProperty("");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function removeRule(rule: AccessRule) {
    const label = propertyName(rule);
    if (
      !(await confirm({
        title: "Remove access rule",
        message: `Remove ${accessLevelLabel(rule.level)} access for "${label}"?`,
        confirmLabel: "Remove",
        danger: true,
      }))
    )
      return;
    try {
      await api.delete(`/api/data-sources/${props.dataSourceId}/access-rules/${rule.id}`);
      notify("Access rule removed.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  return (
    <Modal title="Access rules" onClose={props.onClose} wide>
      <p className="small" style={{ marginTop: 0 }}>
        Grant automatic access to record pages in <strong>{props.dataSourceName}</strong> based on a person property.
        When someone is listed in the selected property, they receive that level on the matching record page.
      </p>
      {loading ? (
        <LoadingBlock />
      ) : (
        <div className="stack">
          {rules.length === 0 ? (
            <EmptyState
              title="No access rules"
              hint="Use a People or Created by property to give named people automatic access to record pages."
            />
          ) : (
            <div className="access-rule-list">
              {rules.map((rule) => (
                <div key={rule.id} className="item-row access-rule-row">
                  <span className="access-rule-icon" aria-hidden="true">
                    <Icon name="shield" size={16} />
                  </span>
                  <div className="access-rule-copy">
                    <strong>{propertyName(rule)}</strong>
                    <span className="small">
                      {props.properties.find((item) => item.name === rule.propertyId)?.type === "created_by"
                        ? "Record creator in this property"
                        : "People listed in this property"}{" "}
                      get {accessLevelLabel(rule.level).toLowerCase()} access.
                    </span>
                  </div>
                  <span
                    className={`badge ${rule.level === "full" ? "badge-success" : rule.level === "edit" ? "badge-warning" : "badge-muted"}`}
                  >
                    {accessLevelLabel(rule.level)}
                  </span>
                  {canManage ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      aria-label={`Remove access rule for ${propertyName(rule)}`}
                      onClick={() => void removeRule(rule)}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
          {canManage ? (
            <div className="access-rule-builder">
              <div className="access-rule-builder-grid">
                <div className="field" style={{ marginBottom: 0 }}>
                  <span className="label">Person property</span>
                  <SelectMenu
                    value={selectedProperty}
                    options={[
                      { value: "", label: "Choose a property", icon: "user" },
                      ...eligibleProperties.map((property) => ({
                        value: property.name,
                        label: property.name,
                        icon: propertyIcon(property.type),
                      })),
                    ]}
                    onChange={setSelectedProperty}
                    ariaLabel="Rule person property"
                    disabled={eligibleProperties.length === 0}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <span className="label">Access level</span>
                  <SelectMenu
                    value={selectedLevel}
                    options={ACCESS_LEVEL_OPTIONS}
                    onChange={(value) => setSelectedLevel(value as PropertyAccessLevel)}
                    ariaLabel="Rule access level"
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!selectedProperty || saving}
                  onClick={() => void addRule()}
                >
                  {saving ? <Spinner /> : "Add access rule"}
                </button>
              </div>
              <p className="small" style={{ marginBottom: 0 }}>
                {eligibleProperties.length === 0
                  ? "Add a People property in Properties first, or remove an existing rule to reuse its property."
                  : accessLevelDescription(selectedLevel)}
              </p>
            </div>
          ) : (
            <p className="small" style={{ marginBottom: 0 }}>
              Only workspace owners and admins with sharing permission can change access rules.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

function TemplatesManagerModal(props: {
  templates: RecordTemplate[];
  canEdit: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const [templates, setTemplates] = useState(props.templates);
  useEffect(() => {
    setTemplates(props.templates);
  }, [props.templates]);

  async function setDefault(template: RecordTemplate, isDefault: boolean) {
    try {
      const response = await api.patch<{ template: RecordTemplate }>(`/api/records/${template.id}/template`, {
        isDefault,
      });
      setTemplates((current) =>
        current.map((item) =>
          item.id === template.id
            ? { ...item, ...response.template }
            : { ...item, isDefault: isDefault ? false : item.isDefault },
        ),
      );
      notify(
        isDefault ? `"${template.name}" is now the default template.` : `"${template.name}" is no longer the default.`,
      );
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function rename(template: RecordTemplate) {
    const name = await prompt({
      title: "Rename template",
      label: "Template name",
      defaultValue: template.name,
      confirmLabel: "Save",
    });
    if (!name?.trim() || name.trim() === template.name) return;
    try {
      const response = await api.patch<{ template: RecordTemplate }>(`/api/records/${template.id}/template`, {
        name: name.trim(),
      });
      setTemplates((current) =>
        current.map((item) => (item.id === template.id ? { ...item, ...response.template } : item)),
      );
      notify("Template renamed.");
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  return (
    <Modal title="Record templates" onClose={props.onClose}>
      <p className="small" style={{ marginTop: 0 }}>
        Templates include saved properties and page content. In a template page, use <code>{"{{today}}"}</code>,{" "}
        <code>{"{{now}}"}</code>, or <code>{"{{title}}"}</code> to fill values automatically for each new record. The
        default template is preselected when creating a record and applied when adding rows inline.
      </p>
      {templates.length === 0 ? (
        <EmptyState
          title="No templates"
          hint="Open a record and use Save as template to create a reusable template with properties and page content."
        />
      ) : (
        <div className="stack">
          {templates.map((template) => (
            <div key={template.id} className="item-row" style={{ flexWrap: "wrap" }}>
              <strong style={{ flex: 1, minWidth: 140 }}>{template.name}</strong>
              {template.isDefault ? <span className="badge badge-success">Default</span> : null}
              {props.canEdit ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void setDefault(template, !template.isDefault)}
                  >
                    {template.isDefault ? "Unset default" : "Set default"}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => void rename(template)}>
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: "Delete template",
                          message: `Delete template "${template.name}"?`,
                          confirmLabel: "Delete",
                          danger: true,
                        }))
                      )
                        return;
                      try {
                        await api.delete(`/api/records/${template.id}/template`);
                        setTemplates((current) => current.filter((item) => item.id !== template.id));
                        notify("Template deleted.");
                        props.onChanged();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    Delete
                  </button>
                </>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

type DashboardWidgetDraft = {
  id: string;
  type: string;
  title: string;
  property: string;
  aggregate: string;
};

export function ViewSettingsModal(props: {
  view: ViewDef;
  properties: PropertyDef[];
  canEditContent: boolean;
  canEditStructure: boolean;
  canDelete: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onDeleted: () => void | Promise<void>;
}) {
  const { notify } = useToast();
  const config = props.view.config ?? {};
  const [filterGroup, setFilterGroup] = useState<FilterGroupDraft>(() => readFilterGroup(config.filters));
  const [colorRules, setColorRules] = useState<ColorRuleDraft[]>(() => readColorRules(config.colorRules));
  const [name, setName] = useState(props.view.name);
  const [viewType, setViewType] = useState(props.view.type);
  const [visible, setVisible] = useState<string[]>(() => {
    const configured = config.visibleProperties;
    if (Array.isArray(configured) && configured.length > 0) return configured.map(String);
    return props.properties.map((property) => property.name);
  });
  const [sorts, setSorts] = useState<Array<{ property: string; direction: "ascending" | "descending" }>>(() => {
    const configured = config.sorts;
    if (!Array.isArray(configured)) return [];
    return configured
      .filter((sort): sort is { property: string; direction: "ascending" | "descending" } => {
        if (!sort || typeof sort !== "object") return false;
        const item = sort as Record<string, unknown>;
        return typeof item.property === "string" && (item.direction === "ascending" || item.direction === "descending");
      })
      .map((sort) => ({ property: sort.property, direction: sort.direction }));
  });
  const [calculations, setCalculations] = useState<Record<string, string>>(() => {
    const configured = config.calculations;
    if (!configured || typeof configured !== "object") return {};
    return Object.fromEntries(
      Object.entries(configured as Record<string, unknown>)
        .filter(([, value]) => typeof value === "string" && value !== "")
        .map(([key, value]) => [key, String(value)]),
    );
  });

  const [groupBy, setGroupBy] = useState(() => (typeof config.groupBy === "string" ? config.groupBy : ""));
  const [subitemFilterScope, setSubitemFilterScope] = useState(() => {
    const configured = config.subitemFilterScope;
    return configured === "parents_only" || configured === "subitems_only" ? configured : "parents_and_subitems";
  });
  const [subitemDisplayMode, setSubitemDisplayMode] = useState(() =>
    config.subitemDisplayMode === "flattened" ? "flattened" : "nested",
  );
  const groupProperties = props.properties.filter(
    (property) => property.type === "select" || property.type === "status",
  );
  const dateProperties = props.properties.filter((property) =>
    ["date", "created_time", "last_edited_time"].includes(property.type),
  );
  const endDateProperties = props.properties.filter((property) => property.type === "date");
  const placeProperties = props.properties.filter((property) => property.type === "place");
  const numberProperties = props.properties.filter((property) => property.type === "number");

  const [boardGroup, setBoardGroup] = useState(() => {
    const configured = config.boardGroupProperty ?? config.groupBy;
    if (typeof configured === "string") return configured;
    return groupProperties[0]?.name ?? "";
  });
  const [dateProperty, setDateProperty] = useState(() => {
    const configured = config.dateProperty;
    if (typeof configured === "string") return configured;
    return dateProperties[0]?.name ?? "";
  });
  const [startDateProperty, setStartDateProperty] = useState(() => {
    const configured = config.startDateProperty ?? config.dateProperty;
    if (typeof configured === "string") return configured;
    return dateProperties[0]?.name ?? "";
  });
  const [endDateProperty, setEndDateProperty] = useState(() =>
    typeof config.endDateProperty === "string" ? config.endDateProperty : "",
  );
  const [placeProperty, setPlaceProperty] = useState(() => {
    const configured = config.placeProperty;
    if (typeof configured === "string") return configured;
    return placeProperties[0]?.name ?? "";
  });
  const [chartType, setChartType] = useState(() => String(config.chartType ?? "bar"));
  const [xAxis, setXAxis] = useState(() => {
    const configured = config.xAxis;
    if (typeof configured === "string" && configured) return configured;
    return (
      groupProperties[0]?.name ??
      props.properties.find((property) => property.type === "title")?.name ??
      props.properties[0]?.name ??
      ""
    );
  });
  const [yAxis, setYAxis] = useState(() => (typeof config.yAxis === "string" ? config.yAxis : ""));
  const [widgets, setWidgets] = useState<DashboardWidgetDraft[]>(() => {
    if (!Array.isArray(config.widgets)) return [];
    const rawWidgets: unknown[] = config.widgets;
    return rawWidgets
      .filter((widget): widget is Record<string, unknown> => Boolean(widget) && typeof widget === "object")
      .map((widget, index) => ({
        id: typeof widget.id === "string" ? widget.id : `widget-${index + 1}`,
        type: typeof widget.type === "string" ? widget.type : "count",
        title: typeof widget.title === "string" ? widget.title : "Widget",
        property: typeof widget.property === "string" ? widget.property : "",
        aggregate: typeof widget.aggregate === "string" ? widget.aggregate : "count",
      }));
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function propertyOptions(list: PropertyDef[]): SelectMenuOption[] {
    return list.map((property) => ({
      value: property.name,
      label: property.name,
      icon: propertyIcon(property.type),
      description: property.type.replace(/_/g, " "),
    }));
  }

  const chartTypeOptions: SelectMenuOption[] = [
    { value: "bar", label: "Bar chart", icon: "bar-chart" },
    { value: "line", label: "Line chart", icon: "trending-up" },
    { value: "pie", label: "Pie chart", icon: "circle-dot" },
    { value: "donut", label: "Donut chart", icon: "circle-dot" },
    { value: "number", label: "Indicator", icon: "hash" },
  ];
  const sortDirectionOptions: SelectMenuOption[] = [
    { value: "ascending", label: "Ascending", icon: "arrow-up" },
    { value: "descending", label: "Descending", icon: "arrow-down" },
  ];
  const widgetTypeOptions: SelectMenuOption[] = [
    { value: "count", label: "Count", icon: "hash" },
    { value: "list", label: "List", icon: "list" },
    { value: "chart", label: "Chart", icon: "bar-chart" },
  ];
  const aggregateOptions: SelectMenuOption[] = [
    { value: "count", label: "Count", icon: "hash" },
    { value: "sum", label: "Sum", icon: "sigma" },
    { value: "average", label: "Average", icon: "sigma" },
    { value: "min", label: "Min", icon: "sigma" },
    { value: "max", label: "Max", icon: "sigma" },
  ];

  const subitemScopeOptions: SelectMenuOption[] = [
    {
      value: "parents_and_subitems",
      label: "Parents and sub-items",
      icon: "list",
      description: "Show top-level rows together with their sub-items",
    },
    {
      value: "parents_only",
      label: "Top-level only",
      icon: "list",
      description: "Hide sub-items in this view",
    },
    {
      value: "subitems_only",
      label: "Sub-items only",
      icon: "list",
      description: "Show only child rows in this view",
    },
  ];
  const subitemDisplayOptions: SelectMenuOption[] = [
    {
      value: "nested",
      label: "Nested under parent",
      icon: "list",
      description: "Indent sub-items and allow expanding or collapsing them",
    },
    {
      value: "flattened",
      label: "Flat list",
      icon: "list",
      description: "Show sub-items as ordinary rows",
    },
  ];

  async function save() {
    if (saving || !props.canEditContent) return;
    setSaving(true);
    try {
      const nextConfig: Record<string, unknown> = {
        visibleProperties: visible.length > 0 ? visible : props.properties.map((property) => property.name),
        filters: buildFilterGroup(filterGroup, props.properties),
        colorRules: serializeColorRules(colorRules),
        sorts: sorts
          .filter((sort) => sort.property)
          .map((sort) => ({ property: sort.property, direction: sort.direction })),
        calculations: Object.fromEntries(Object.entries(calculations).filter(([, value]) => value !== "")),
        subitemFilterScope,
        subitemDisplayMode,
      };
      if (props.canEditStructure) {
        if (viewType !== props.view.type) nextConfig.type = viewType;
        if (["table", "list", "gallery", "feed"].includes(props.view.type)) {
          nextConfig.groupBy = groupBy || null;
        }
        if (props.view.type === "board") nextConfig.boardGroupProperty = boardGroup || null;
        if (props.view.type === "calendar") nextConfig.dateProperty = dateProperty || null;
        if (props.view.type === "timeline") {
          nextConfig.startDateProperty = startDateProperty || null;
          nextConfig.endDateProperty = endDateProperty || null;
        }
        if (props.view.type === "map") nextConfig.placeProperty = placeProperty || null;
        if (props.view.type === "chart") {
          nextConfig.chartType = chartType;
          nextConfig.xAxis = xAxis || null;
          nextConfig.yAxis = yAxis || null;
        }
        if (props.view.type === "dashboard") {
          nextConfig.widgets = widgets.map((widget) => ({
            id: widget.id,
            type: widget.type,
            title: widget.title.trim() || "Widget",
            ...(widget.property ? { property: widget.property } : {}),
            aggregate: widget.aggregate,
          }));
        }
      }
      await api.patch(`/api/views/${props.view.id}`, { name: name.trim() || props.view.name, config: nextConfig });
      notify("View updated.");
      await props.onSaved();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function removeView() {
    if (saving || !props.canDelete || !props.canEditStructure) return;
    setConfirmDelete(false);
    setSaving(true);
    try {
      await api.delete(`/api/views/${props.view.id}`);
      notify("View deleted.");
      await props.onDeleted();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Modal
        title={`View settings - ${props.view.name}`}
        onClose={props.onClose}
        wide
        footer={
          <>
            <button
              type="button"
              className="btn"
              style={{ marginRight: props.canEditStructure && props.canDelete ? undefined : "auto" }}
              onClick={() => {
                const url = `${window.location.origin}/app/db/${props.view.databaseId}?view=${props.view.id}`;
                void copyTextToClipboard(url).then((copied) => {
                  if (copied) notify("View link copied.");
                  else notify("Could not copy view link.", "error");
                });
              }}
            >
              <Icon name="link" size={14} /> Copy view link
            </button>
            {props.canEditStructure && props.canDelete ? (
              <button
                type="button"
                className="btn btn-danger"
                style={{ marginRight: "auto" }}
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
              >
                Delete view
              </button>
            ) : null}
            <button type="button" className="btn" onClick={props.onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !props.canEditContent}
              onClick={() => void save()}
            >
              Save view
            </button>
          </>
        }
      >
        <div className="stack">
          <div className="field">
            <label className="label" htmlFor="view-settings-name">
              View name
            </label>
            <input
              id="view-settings-name"
              className="input"
              aria-label="View settings name"
              value={name}
              disabled={!props.canEditContent}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {props.canEditStructure ? (
            <div className="field">
              <span className="label">View type</span>
              <SelectMenu
                value={viewType}
                options={VIEW_PICKER_OPTIONS.map((option) => ({
                  value: option.type,
                  label: option.label,
                  icon: option.icon,
                }))}
                onChange={setViewType}
                ariaLabel="View type"
              />
            </div>
          ) : null}

          {["board", "calendar", "timeline", "map", "chart", "dashboard"].includes(props.view.type) ? (
            <section>
              <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Layout</h3>
              <div className="stack" style={{ gap: 10 }}>
                {props.view.type === "board" ? (
                  groupProperties.length > 0 ? (
                    <div className="field">
                      <span className="label">Board group property</span>
                      <SelectMenu
                        value={boardGroup}
                        options={propertyOptions(groupProperties)}
                        onChange={setBoardGroup}
                        ariaLabel="Board group property"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                  ) : (
                    <p className="small muted">
                      Add a Select or Status property in Properties to group cards on this board.
                    </p>
                  )
                ) : null}
                {props.view.type === "calendar" ? (
                  dateProperties.length > 0 ? (
                    <div className="field">
                      <span className="label">Date property</span>
                      <SelectMenu
                        value={dateProperty}
                        options={propertyOptions(dateProperties)}
                        onChange={setDateProperty}
                        ariaLabel="Date property"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                  ) : (
                    <p className="small muted">Add a Date property in Properties to place records on the calendar.</p>
                  )
                ) : null}
                {props.view.type === "timeline" ? (
                  <>
                    {dateProperties.length > 0 ? (
                      <div className="field">
                        <span className="label">Start date property</span>
                        <SelectMenu
                          value={startDateProperty}
                          options={propertyOptions(dateProperties)}
                          onChange={setStartDateProperty}
                          ariaLabel="Start date property"
                          disabled={!props.canEditStructure}
                        />
                      </div>
                    ) : (
                      <p className="small muted">Add a Date property in Properties to place records on the timeline.</p>
                    )}
                    <div className="field">
                      <span className="label">End date property</span>
                      <SelectMenu
                        value={endDateProperty}
                        options={[
                          { value: "", label: "No end date", icon: "x" },
                          ...propertyOptions(endDateProperties),
                        ]}
                        onChange={setEndDateProperty}
                        ariaLabel="End date property"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                  </>
                ) : null}
                {props.view.type === "map" ? (
                  placeProperties.length > 0 ? (
                    <div className="field">
                      <span className="label">Location property</span>
                      <SelectMenu
                        value={placeProperty}
                        options={propertyOptions(placeProperties)}
                        onChange={setPlaceProperty}
                        ariaLabel="Location property"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                  ) : (
                    <p className="small muted">Add a Place property in Properties to show records on the map.</p>
                  )
                ) : null}
                {props.view.type === "chart" ? (
                  <>
                    <div className="field">
                      <span className="label">Chart type</span>
                      <SelectMenu
                        value={chartType}
                        options={chartTypeOptions}
                        onChange={setChartType}
                        ariaLabel="Chart type"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                    <div className="field">
                      <span className="label">X axis</span>
                      <SelectMenu
                        value={xAxis}
                        options={propertyOptions(props.properties)}
                        onChange={setXAxis}
                        ariaLabel="X axis property"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                    <div className="field">
                      <span className="label">Y axis</span>
                      <SelectMenu
                        value={yAxis}
                        options={[
                          { value: "", label: "Count (records)", icon: "hash" },
                          ...propertyOptions(numberProperties),
                        ]}
                        onChange={setYAxis}
                        ariaLabel="Y axis property"
                        disabled={!props.canEditStructure}
                      />
                    </div>
                  </>
                ) : null}
                {props.view.type === "dashboard" ? (
                  <div>
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <h4 style={{ fontSize: "var(--text-sm)" }}>Widgets</h4>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!props.canEditStructure}
                        onClick={() =>
                          setWidgets((current) => [
                            ...current,
                            {
                              id: `widget-${Date.now().toString(36)}-${current.length + 1}`,
                              type: "count",
                              title: current.length === 0 ? "Total records" : `Widget ${current.length + 1}`,
                              property: "",
                              aggregate: "count",
                            },
                          ])
                        }
                      >
                        <Icon name="plus" size={13} /> Add widget
                      </button>
                    </div>
                    {widgets.length === 0 ? (
                      <p className="small muted">No widgets yet. Add one to show totals, lists or charts here.</p>
                    ) : null}
                    <div className="stack" style={{ gap: 10 }}>
                      {widgets.map((widget, index) => (
                        <div key={widget.id} className="panel" style={{ padding: 10 }}>
                          <div className="row" style={{ gap: 6, marginBottom: 8 }}>
                            <input
                              className="input input-sm"
                              style={{ flex: 1 }}
                              aria-label={`Widget title ${index + 1}`}
                              placeholder="Widget title"
                              value={widget.title}
                              disabled={!props.canEditStructure}
                              onChange={(event) =>
                                setWidgets((current) =>
                                  current.map((item) =>
                                    item.id === widget.id ? { ...item, title: event.target.value } : item,
                                  ),
                                )
                              }
                            />
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-label={`Remove widget ${index + 1}`}
                              disabled={!props.canEditStructure}
                              onClick={() => setWidgets((current) => current.filter((item) => item.id !== widget.id))}
                            >
                              <Icon name="x" size={13} />
                            </button>
                          </div>
                          <div className="db-settings-grid">
                            <div className="db-popover-field">
                              <span className="label">Widget type</span>
                              <SelectMenu
                                value={widget.type}
                                options={widgetTypeOptions}
                                onChange={(value) =>
                                  setWidgets((current) =>
                                    current.map((item) => (item.id === widget.id ? { ...item, type: value } : item)),
                                  )
                                }
                                ariaLabel={`Widget type ${index + 1}`}
                                disabled={!props.canEditStructure}
                              />
                            </div>
                            <div className="db-popover-field">
                              <span className="label">Show</span>
                              <SelectMenu
                                value={widget.aggregate}
                                options={aggregateOptions}
                                onChange={(value) =>
                                  setWidgets((current) =>
                                    current.map((item) =>
                                      item.id === widget.id ? { ...item, aggregate: value } : item,
                                    ),
                                  )
                                }
                                ariaLabel={`Widget aggregate ${index + 1}`}
                                disabled={!props.canEditStructure}
                              />
                            </div>
                            <div className="db-popover-field">
                              <span className="label">Property</span>
                              <SelectMenu
                                value={widget.property}
                                options={[
                                  { value: "", label: "No property", icon: "x" },
                                  ...propertyOptions(props.properties),
                                ]}
                                onChange={(value) =>
                                  setWidgets((current) =>
                                    current.map((item) =>
                                      item.id === widget.id ? { ...item, property: value } : item,
                                    ),
                                  )
                                }
                                ariaLabel={`Widget property ${index + 1}`}
                                disabled={!props.canEditStructure}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          {["table", "list", "gallery", "feed"].includes(props.view.type) ? (
            <section>
              <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Grouping</h3>
              <div className="field">
                <span className="label">Group by</span>
                <SelectMenu
                  value={groupBy}
                  options={[{ value: "", label: "No grouping", icon: "x" }, ...propertyOptions(props.properties)]}
                  onChange={setGroupBy}
                  ariaLabel="Group by"
                  disabled={!props.canEditStructure}
                />
              </div>
            </section>
          ) : null}

          <section>
            <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Sub-items</h3>
            <p className="small muted" style={{ marginTop: 0 }}>
              Choose how child records created with Sub-item appear in this view.
            </p>
            <div className={viewType === "table" ? "db-settings-grid" : undefined}>
              <div className="field">
                <span className="label">Show</span>
                <SelectMenu
                  value={subitemFilterScope}
                  options={subitemScopeOptions}
                  onChange={(value) =>
                    setSubitemFilterScope(
                      value === "parents_only" || value === "subitems_only" ? value : "parents_and_subitems",
                    )
                  }
                  ariaLabel="Sub-item scope"
                  disabled={!props.canEditContent}
                />
              </div>
              {viewType === "table" ? (
                <div className="field">
                  <span className="label">Display</span>
                  <SelectMenu
                    value={subitemDisplayMode}
                    options={subitemDisplayOptions}
                    onChange={(value) => setSubitemDisplayMode(value === "flattened" ? "flattened" : "nested")}
                    ariaLabel="Sub-item display"
                    disabled={!props.canEditContent}
                  />
                </div>
              ) : null}
            </div>
          </section>

          <section>
            <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Visible properties</h3>
            <div className="row" style={{ gap: 10 }}>
              {props.properties.map((property) => (
                <label key={property.id} className="checkbox-row">
                  <input
                    type="checkbox"
                    aria-label={`Show ${property.name}`}
                    checked={visible.includes(property.name)}
                    disabled={!props.canEditContent}
                    onChange={(event) =>
                      setVisible((current) =>
                        event.target.checked
                          ? [...new Set([...current, property.name])]
                          : current.filter((item) => item !== property.name),
                      )
                    }
                  />
                  {property.name}
                </label>
              ))}
            </div>
          </section>

          <section>
            <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Filters</h3>
            <FilterGroupEditor
              group={filterGroup}
              path=""
              depth={0}
              properties={props.properties}
              canEdit={props.canEditContent}
              onChange={setFilterGroup}
            />
          </section>

          <section>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <h3 style={{ fontSize: "var(--text-md)" }}>Conditional color</h3>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!props.canEditContent || props.properties.length === 0}
                onClick={() => setColorRules((current) => [...current, newColorRule(props.properties)])}
              >
                <Icon name="plus" size={13} /> Add color rule
              </button>
            </div>
            {colorRules.length === 0 ? (
              <p className="small muted">No color rules. Rows that match a rule are tinted in the selected color.</p>
            ) : null}
            <div className="stack" style={{ gap: 6 }}>
              {colorRules.map((rule, index) => {
                const property = props.properties.find((item) => item.name === rule.property);
                const operators = filterOperatorsFor(property);
                const needsNoValue = rule.operator === "is_empty" || rule.operator === "is_not_empty";
                const updateRule = (patch: Partial<ColorRuleDraft>) =>
                  setColorRules((current) =>
                    current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
                  );
                return (
                  <div key={rule.id} className="db-settings-row">
                    <SelectMenu
                      value={rule.property}
                      options={props.properties.map((item) => ({
                        value: item.name,
                        label: item.name,
                        icon: propertyIcon(item.type),
                      }))}
                      onChange={(value) => {
                        const nextProperty = props.properties.find((item) => item.name === value);
                        const nextOperators = filterOperatorsFor(nextProperty);
                        const operator = nextOperators.some(([operatorValue]) => operatorValue === rule.operator)
                          ? rule.operator
                          : (nextOperators[0]?.[0] ?? "contains");
                        updateRule({ property: value, operator });
                      }}
                      ariaLabel={`Color rule property ${index + 1}`}
                      disabled={!props.canEditContent}
                    />
                    <SelectMenu
                      value={rule.operator}
                      options={operators.map(([value, label]) => ({
                        value,
                        label,
                        icon: "sliders" as const,
                      }))}
                      onChange={(value) => updateRule({ operator: value })}
                      ariaLabel={`Color rule operator ${index + 1}`}
                      disabled={!props.canEditContent}
                    />
                    {needsNoValue ? null : property?.type === "checkbox" ? (
                      <SelectMenu
                        value={rule.value === "true" ? "true" : "false"}
                        options={[
                          { value: "true", label: "Checked", icon: "check-circle" },
                          { value: "false", label: "Unchecked", icon: "x" },
                        ]}
                        onChange={(value) => updateRule({ value })}
                        ariaLabel={`Color rule value ${index + 1}`}
                        disabled={!props.canEditContent}
                      />
                    ) : (
                      <input
                        className="input input-sm"
                        aria-label={`Color rule value ${index + 1}`}
                        placeholder="Value"
                        value={rule.value}
                        disabled={!props.canEditContent}
                        onChange={(event) => updateRule({ value: event.target.value })}
                      />
                    )}
                    <div className="color-rule-color-menu">
                      <SelectMenu
                        value={rule.color}
                        options={COLOR_RULE_COLOR_OPTIONS}
                        onChange={(value) => updateRule({ color: value })}
                        ariaLabel={`Color rule color ${index + 1}`}
                        disabled={!props.canEditContent}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      aria-label={`Remove color rule ${index + 1}`}
                      disabled={!props.canEditContent}
                      onClick={() => setColorRules((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <section>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <h3 style={{ fontSize: "var(--text-md)" }}>Sorts</h3>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!props.canEditContent}
                onClick={() => {
                  const first = props.properties[0];
                  if (!first) return;
                  setSorts((current) => [...current, { property: first.name, direction: "ascending" }]);
                }}
              >
                <Icon name="plus" size={13} /> Add sort
              </button>
            </div>
            {sorts.length === 0 ? <p className="small muted">No saved sorts for this view.</p> : null}
            <div className="stack" style={{ gap: 6 }}>
              {sorts.map((sort, index) => (
                <div key={index} className="db-settings-row">
                  <SelectMenu
                    value={sort.property}
                    options={propertyOptions(props.properties)}
                    onChange={(value) =>
                      setSorts((current) =>
                        current.map((item, itemIndex) => (itemIndex === index ? { ...item, property: value } : item)),
                      )
                    }
                    ariaLabel={`Sort property ${index + 1}`}
                    disabled={!props.canEditContent}
                  />
                  <SelectMenu
                    value={sort.direction}
                    options={sortDirectionOptions}
                    onChange={(value) =>
                      setSorts((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, direction: value === "descending" ? "descending" : "ascending" }
                            : item,
                        ),
                      )
                    }
                    ariaLabel={`Sort direction ${index + 1}`}
                    disabled={!props.canEditContent}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`Remove sort ${index + 1}`}
                    disabled={!props.canEditContent}
                    onClick={() => setSorts((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section>
            <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Column calculations</h3>
            <div className="stack" style={{ gap: 6 }}>
              {props.properties.map((property) => (
                <div key={property.id} className="db-settings-row">
                  <span style={{ minWidth: 120 }}>{property.name}</span>
                  <SelectMenu
                    value={calculations[property.name] ?? ""}
                    options={calculationOptions(property.type).map(([value, label]) => ({
                      value,
                      label,
                      icon: value ? ("sigma" as const) : ("x" as const),
                    }))}
                    onChange={(value) => setCalculations((current) => ({ ...current, [property.name]: value }))}
                    ariaLabel={`Calculation for ${property.name}`}
                    disabled={!props.canEditContent}
                  />
                </div>
              ))}
            </div>
          </section>
        </div>
      </Modal>
      {confirmDelete ? (
        <ConfirmDialog
          title="Delete view"
          message={`Delete view "${props.view.name}"? Records in the database will not be deleted.`}
          danger
          confirmLabel="Delete"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void removeView()}
        />
      ) : null}
    </>
  );
}
