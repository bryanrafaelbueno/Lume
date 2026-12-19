import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { PropertyDef } from "../types";
import { type UploadProgressState, uploadWorkspaceFile } from "../upload";
import { Icon } from "./Icon";
import { UploadProgress } from "./UploadProgress";
import { EmptyState, errorMessage, Modal, Spinner, useToast } from "./ui";

const BASIC_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BASIC_PHONE_PATTERN = /^[+\d][\d\s().-]{4,30}$/;

/** Client-side validation messages matching the server rules for basic link-like properties. */
export function validateBasicPropertyValue(type: string, raw: string): string | null {
  const value = raw.trim();
  if (value === "") return null;
  if (type === "url") {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return null;
    } catch {
      return "Enter a valid URL starting with http:// or https://.";
    }
    return "Enter a valid URL starting with http:// or https://.";
  }
  if (type === "email") {
    return BASIC_EMAIL_PATTERN.test(value) ? null : "Enter a valid email address.";
  }
  if (type === "phone") {
    return BASIC_PHONE_PATTERN.test(value)
      ? null
      : "Enter a valid phone number using digits, spaces, +, -, or parentheses.";
  }
  return null;
}

export function basicPropertyHref(type: string, raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (type === "url") {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return value;
    } catch {
      return null;
    }
    return null;
  }
  if (type === "email") return BASIC_EMAIL_PATTERN.test(value) ? `mailto:${value}` : null;
  if (type === "phone") {
    if (!BASIC_PHONE_PATTERN.test(value)) return null;
    return `tel:${value.replace(/[^\d+]/g, "")}`;
  }
  return null;
}

export function ValidatedLinkCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  ariaLabel: string;
  onChange: (next: string | null) => void | Promise<void>;
}) {
  const saved = typeof props.value === "string" ? props.value.trim() : "";
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const skipCommitRef = useRef(false);
  const type = props.property.type;
  const placeholder =
    type === "url" ? "https://example.com" : type === "email" ? "name@example.com" : "+55 11 99999-0000";
  const inputMode = type === "url" ? "url" : type === "email" ? "email" : "tel";
  const savedHref = basicPropertyHref(type, saved);
  const openIcon = type === "url" ? "external-link" : type === "email" ? "mail" : "phone";
  const openLabel =
    type === "url"
      ? `Open ${props.property.name}`
      : type === "email"
        ? `Email ${props.property.name}`
        : `Call ${props.property.name}`;

  useEffect(() => {
    setDraft(saved);
    setError(null);
  }, [saved]);

  function commit() {
    if (skipCommitRef.current) {
      skipCommitRef.current = false;
      setDraft(saved);
      setError(null);
      return;
    }
    const raw = draft.trim();
    if (raw === saved) {
      setError(null);
      setDraft(saved);
      return;
    }
    const message = validateBasicPropertyValue(type, raw);
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setDraft(raw);
    void Promise.resolve(props.onChange(raw === "" ? null : raw));
  }

  if (!props.canEdit) {
    return saved ? (
      savedHref ? (
        <a
          className="basic-property-link"
          href={savedHref}
          {...(type === "url" ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {saved}
        </a>
      ) : (
        <span>{saved}</span>
      )
    ) : (
      <span className="muted">-</span>
    );
  }

  return (
    <div className={`basic-property-cell${error ? " has-error" : ""}`}>
      <div className="basic-property-row">
        <input
          className={`cell-input${error ? " cell-input-invalid" : ""}`}
          aria-label={props.ariaLabel}
          aria-invalid={Boolean(error)}
          type="text"
          inputMode={inputMode}
          placeholder={placeholder}
          title={error ?? undefined}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            if (error) setError(null);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              skipCommitRef.current = true;
              event.currentTarget.blur();
            }
          }}
        />
        {savedHref ? (
          <a
            className="icon-btn basic-property-open"
            href={savedHref}
            aria-label={openLabel}
            title={openLabel}
            {...(type === "url" ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            <Icon name={openIcon} size={13} />
          </a>
        ) : null}
      </div>
      {error ? (
        <span className="basic-property-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export interface FilePropertyItem {
  name: string;
  url?: string;
  fileId?: string;
}

export interface PlacePropertyValue {
  lat: number;
  lng: number;
  name?: string;
}

export function parseFilesValue(value: unknown): FilePropertyItem[] {
  if (!Array.isArray(value)) return [];
  const files: FilePropertyItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.name !== "string" || !record.name.trim()) continue;
    files.push({
      name: record.name.trim(),
      ...(typeof record.url === "string" && record.url.trim() ? { url: record.url.trim() } : {}),
      ...(typeof record.fileId === "string" && record.fileId.trim() ? { fileId: record.fileId.trim() } : {}),
    });
  }
  return files;
}

export function parsePlaceValue(value: unknown): PlacePropertyValue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const lat = Number(record.lat);
  const lng = Number(record.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat,
    lng,
    ...(typeof record.name === "string" && record.name.trim() ? { name: record.name.trim() } : {}),
  };
}

export function placeValueText(value: unknown): string {
  const place = parsePlaceValue(value);
  if (!place) return "";
  return place.name || `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}`;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function StoredFilePill(props: { file: FilePropertyItem }) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(props.file.url ?? null);
  useEffect(() => {
    if (props.file.url) {
      setResolvedUrl(props.file.url);
      return;
    }
    if (!props.file.fileId) {
      setResolvedUrl(null);
      return;
    }
    let cancelled = false;
    api
      .get<{ file: { downloadUrl: string | null } }>(`/api/files/${encodeURIComponent(props.file.fileId)}`)
      .then((result) => {
        if (!cancelled) setResolvedUrl(result.file.downloadUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.file.fileId, props.file.url]);
  if (resolvedUrl) {
    return (
      <a className="file-property-pill" href={resolvedUrl} target="_blank" rel="noopener noreferrer">
        <Icon name="paperclip" size={12} />
        <span>{props.file.name}</span>
      </a>
    );
  }
  return (
    <span className="file-property-pill file-property-pill-pending">
      <Icon name="paperclip" size={12} />
      <span>{props.file.name}</span>
    </span>
  );
}

export function FilesPropertyCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  workspaceId: string;
  ariaLabel: string;
  compact?: boolean;
  onChange: (next: FilePropertyItem[] | null) => void | Promise<void>;
}) {
  const { notify } = useToast();
  const files = parseFilesValue(props.value);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilePropertyItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadName, setUploadName] = useState("");
  const [linkName, setLinkName] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function openEditor() {
    setDraft(files.map((file) => ({ ...file })));
    setLinkName("");
    setLinkUrl("");
    setLinkError(null);
    setUploadProgress(null);
    setOpen(true);
  }

  async function save(next: FilePropertyItem[] | null) {
    setSaving(true);
    try {
      await props.onChange(next && next.length > 0 ? next : null);
      notify("Files updated.");
      setOpen(false);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function uploadFiles(fileList: File[]) {
    if (fileList.length === 0 || uploading) return;
    setUploading(true);
    try {
      for (const file of fileList) {
        setUploadName(file.name);
        setUploadProgress({ phase: "preparing", percent: 0, loadedBytes: 0, totalBytes: file.size });
        try {
          const result = await uploadWorkspaceFile(props.workspaceId, file, {
            onProgress: (progress) => setUploadProgress(progress),
          });
          setDraft((current) => [
            ...current,
            {
              name: result.file.name ?? file.name,
              fileId: result.file.id,
            },
          ]);
        } catch (caught) {
          notify(errorMessage(caught), "error");
        }
      }
    } finally {
      setUploading(false);
      setUploadName("");
      setUploadProgress(null);
    }
  }

  if (!props.canEdit && files.length === 0) return <span className="muted">-</span>;
  return (
    <>
      <div className={`files-property-cell${props.compact ? " files-property-cell-compact" : ""}`}>
        {files.length > 0 ? (
          <div className="files-property-list">
            {files.map((file) => (
              <StoredFilePill key={`${file.fileId ?? file.url ?? file.name}-${file.name}`} file={file} />
            ))}
          </div>
        ) : (
          <span className="muted">-</span>
        )}
        {props.canEdit ? (
          <button
            type="button"
            className={props.compact ? "icon-btn files-property-edit" : "btn btn-sm files-property-edit"}
            aria-label={props.ariaLabel}
            title="Edit files"
            onClick={openEditor}
          >
            <Icon name={files.length > 0 ? "paperclip" : "plus"} size={13} />
            {props.compact ? null : <span>{files.length > 0 ? "Edit files" : "Add files"}</span>}
          </button>
        ) : null}
      </div>
      {open ? (
        <Modal
          title={`Files - ${props.property.name}`}
          onClose={() => {
            if (!uploading) setOpen(false);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={uploading || saving} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={uploading || saving}
                onClick={() => void save(draft)}
              >
                {saving ? <Spinner /> : "Save changes"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Attach uploaded files or public links. Files upload directly to this workspace and stay available as signed
            downloads.
          </p>
          {draft.length === 0 ? (
            <EmptyState title="No files attached" hint="Upload a file or add a link below." />
          ) : (
            <div className="files-property-editor-list">
              {draft.map((file, index) => (
                <div key={`${file.fileId ?? file.url ?? file.name}-${index}`} className="files-property-editor-row">
                  <Icon name="paperclip" size={14} />
                  <span className="files-property-editor-name">{file.name}</span>
                  {file.url ? <span className="small muted">Link</span> : <span className="small muted">Upload</span>}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${file.name}`}
                    title="Remove file"
                    onClick={() => setDraft((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {uploading && uploadProgress ? (
            <UploadProgress progress={uploadProgress} label={`Uploading ${uploadName || "file"}`} compact />
          ) : null}
          <div className="files-property-tools">
            <label className="btn btn-sm files-property-upload">
              <Icon name="upload" size={14} /> {uploading ? "Uploading…" : "Upload files"}
              <input
                type="file"
                multiple
                className="sr-only"
                aria-label="Upload files"
                disabled={uploading}
                onChange={async (event) => {
                  const input = event.currentTarget;
                  const filesToUpload = Array.from(input.files ?? []);
                  input.value = "";
                  await uploadFiles(filesToUpload);
                }}
              />
            </label>
          </div>
          <div className="files-property-link-builder">
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor={`files-link-name-${props.property.id}`}>
                File name
              </label>
              <input
                id={`files-link-name-${props.property.id}`}
                className="input input-sm"
                placeholder="e.g. Reference PDF"
                value={linkName}
                onChange={(event) => {
                  setLinkName(event.target.value);
                  if (linkError) setLinkError(null);
                }}
              />
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label className="label" htmlFor={`files-link-url-${props.property.id}`}>
                File URL
              </label>
              <input
                id={`files-link-url-${props.property.id}`}
                className="input input-sm"
                placeholder="https://example.com/file.pdf"
                value={linkUrl}
                onChange={(event) => {
                  setLinkUrl(event.target.value);
                  if (linkError) setLinkError(null);
                }}
              />
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                const url = linkUrl.trim();
                if (!isHttpUrl(url)) {
                  setLinkError("Enter a valid http:// or https:// link.");
                  return;
                }
                const fallbackName = (() => {
                  try {
                    const pathname = new URL(url).pathname;
                    return decodeURIComponent(pathname.split("/").filter(Boolean).pop() ?? "") || url;
                  } catch {
                    return url;
                  }
                })();
                setDraft((current) => [...current, { name: linkName.trim() || fallbackName, url }]);
                setLinkName("");
                setLinkUrl("");
                setLinkError(null);
              }}
            >
              Add link
            </button>
          </div>
          {linkError ? (
            <p className="small" role="alert" style={{ color: "var(--color-danger-fg)", margin: "6px 0 0" }}>
              {linkError}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}

export function PlacePropertyCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  ariaLabel: string;
  onChange: (next: PlacePropertyValue | null) => void | Promise<void>;
}) {
  const { notify } = useToast();
  const place = parsePlaceValue(props.value);
  const [open, setOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [latDraft, setLatDraft] = useState("");
  const [lngDraft, setLngDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const display = placeValueText(props.value);

  function openEditor() {
    setNameDraft(place?.name ?? "");
    setLatDraft(place ? String(place.lat) : "");
    setLngDraft(place ? String(place.lng) : "");
    setError(null);
    setOpen(true);
  }

  async function commit(next: PlacePropertyValue | null, message: string) {
    setSaving(true);
    try {
      await props.onChange(next);
      notify(message);
      setOpen(false);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    const lat = Number(latDraft);
    const lng = Number(lngDraft);
    if (latDraft.trim() === "" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
      setError("Enter a latitude between -90 and 90.");
      return;
    }
    if (lngDraft.trim() === "" || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setError("Enter a longitude between -180 and 180.");
      return;
    }
    const name = nameDraft.trim();
    await commit({ lat, lng, ...(name ? { name } : {}) }, "Place updated.");
  }

  const previewLat = Number(latDraft);
  const previewLng = Number(lngDraft);
  const hasPreview =
    latDraft.trim() !== "" &&
    lngDraft.trim() !== "" &&
    Number.isFinite(previewLat) &&
    previewLat >= -90 &&
    previewLat <= 90 &&
    Number.isFinite(previewLng) &&
    previewLng >= -180 &&
    previewLng <= 180;
  const previewHref = hasPreview
    ? `https://www.openstreetmap.org/?mlat=${previewLat}&mlon=${previewLng}#map=14/${previewLat}/${previewLng}`
    : "";

  if (!props.canEdit) {
    return display ? <span className="place-property-text">{display}</span> : <span className="muted">-</span>;
  }

  return (
    <>
      <button
        type="button"
        className="place-property-trigger"
        aria-label={props.ariaLabel}
        title="Edit place"
        onClick={openEditor}
      >
        <Icon name="map-pin" size={14} />
        <span>{display || "Add a place"}</span>
      </button>
      {open ? (
        <Modal
          title={`Place - ${props.property.name}`}
          onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setOpen(false)}>
                Cancel
              </button>
              {place ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={saving}
                  onClick={() => void commit(null, "Place cleared.")}
                >
                  Clear place
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
                {saving ? <Spinner /> : "Save place"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Enter a place name and coordinates. Places appear on the map view and can be filtered like other properties.
          </p>
          <div className="field">
            <label className="label" htmlFor={`place-name-${props.property.id}`}>
              Place name
            </label>
            <input
              id={`place-name-${props.property.id}`}
              className="input"
              aria-label="Place name"
              placeholder="e.g. Study café"
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
            />
          </div>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <div className="field" style={{ flex: 1 }}>
              <label className={`label`} htmlFor={`place-lat-${props.property.id}`}>
                Latitude
              </label>
              <input
                id={`place-lat-${props.property.id}`}
                className="input"
                type="number"
                step="any"
                aria-label="Latitude"
                placeholder="-25.0945"
                value={latDraft}
                onChange={(event) => {
                  setLatDraft(event.target.value);
                  if (error) setError(null);
                }}
              />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label className="label" htmlFor={`place-lng-${props.property.id}`}>
                Longitude
              </label>
              <input
                id={`place-lng-${props.property.id}`}
                className="input"
                type="number"
                step="any"
                aria-label="Longitude"
                placeholder="-50.1633"
                value={lngDraft}
                onChange={(event) => {
                  setLngDraft(event.target.value);
                  if (error) setError(null);
                }}
              />
            </div>
          </div>
          {error ? (
            <p className="small" role="alert" style={{ color: "var(--color-danger-fg)", margin: "6px 0 0" }}>
              {error}
            </p>
          ) : null}
          {hasPreview ? (
            <p className="small" style={{ marginBottom: 0 }}>
              <a href={previewHref} target="_blank" rel="noopener noreferrer">
                <Icon name="map-pin" size={12} /> Preview on OpenStreetMap
              </a>
            </p>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
