import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { uploadWorkspaceFile } from "../upload";
import { encodeCustomIcon, Icon, PageIcon } from "./Icon";
import {
  EmptyState,
  ErrorBanner,
  errorMessage,
  IconHeading,
  LoadingBlock,
  Modal,
  Spinner,
  useConfirm,
  useToast,
} from "./ui";

interface WorkspaceEmoji {
  id: string;
  name: string;
  fileId: string;
  url: string;
  createdBy: string | null;
  createdByName: string;
  isOwner: boolean;
  canManage: boolean;
}

const ALLOWED_TYPES = ["image/svg+xml", "image/png", "image/jpeg", "image/webp", "image/gif"];

function suggestEmojiName(filename: string): string {
  const base = filename
    .replace(/\.[^.]+$/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base || "emoji";
}

export function EmojiSettingsPanel(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [emojis, setEmojis] = useState<WorkspaceEmoji[]>([]);
  const [restrictCreation, setRestrictCreation] = useState(false);
  const [canCreate, setCanCreate] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [newEmoji, setNewEmoji] = useState<{ fileId: string; fileName: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<WorkspaceEmoji | null>(null);
  const [editName, setEditName] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.get<{
        emojis: WorkspaceEmoji[];
        restrictCreation: boolean;
        canCreate: boolean;
      }>(`/api/workspaces/${props.workspaceId}/emojis`);
      setEmojis(response.emojis);
      setRestrictCreation(response.restrictCreation);
      setCanCreate(response.canCreate);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleFile(file: File | null) {
    if (!file || uploading) return;
    if (!ALLOWED_TYPES.includes(file.type.toLowerCase())) {
      notify("Choose an SVG, PNG, JPG, WebP or GIF image for the emoji.", "error");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      notify("Custom emojis must be 2 MB or smaller.", "error");
      return;
    }
    setUploading(true);
    try {
      const result = await uploadWorkspaceFile(props.workspaceId, file);
      setNewEmoji({ fileId: result.file.id, fileName: result.file.name ?? file.name });
      setNewName(suggestEmojiName(result.file.name ?? file.name));
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setUploading(false);
    }
  }

  async function createEmoji() {
    if (!newEmoji || !newName.trim() || saving) return;
    setSaving(true);
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/emojis`, {
        name: newName.trim(),
        fileId: newEmoji.fileId,
      });
      notify("Emoji created.");
      setNewEmoji(null);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function renameEmoji() {
    if (!editing || !editName.trim() || saving) return;
    setSaving(true);
    try {
      await api.patch(`/api/workspaces/${props.workspaceId}/emojis/${editing.id}`, { name: editName.trim() });
      notify("Emoji updated.");
      setEditing(null);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function deleteEmoji(emoji: WorkspaceEmoji) {
    const approved = await confirm({
      title: "Delete emoji",
      message: `Delete ":${emoji.name}:"? Pages that already use it keep their icon, but it will no longer be available to pick.`,
      confirmLabel: "Delete emoji",
      danger: true,
    });
    if (!approved) return;
    setBusyId(emoji.id);
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/emojis/${emoji.id}`);
      notify("Emoji deleted.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack emoji-settings-panel">
      <div>
        <IconHeading icon="smile" style={{ fontSize: "var(--text-xl)", margin: "0 0 4px" }}>
          Emoji
        </IconHeading>
        <p className="small" style={{ margin: 0 }}>
          Manage custom emojis available to everyone in this workspace as page icons.
        </p>
      </div>
      {!canCreate ? (
        <div className="banner">
          <Icon name="lock" size={15} /> Only workspace owners and admins can add custom emojis.
          {restrictCreation ? " Existing emojis can still be renamed or deleted by their creators." : ""}
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
        <span className="badge badge-muted">
          {emojis.length} custom {emojis.length === 1 ? "emoji" : "emojis"}
        </span>
        {canCreate && emojis.length > 0 ? (
          <>
            <label className={`btn btn-primary btn-sm${uploading ? " is-busy" : ""}`} htmlFor="workspace-emoji-file">
              <Icon name="upload" size={14} /> {uploading ? "Uploading…" : "Add emoji"}
            </label>
            <input
              id="workspace-emoji-file"
              type="file"
              accept="image/svg+xml,image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                event.target.value = "";
                void handleFile(file);
              }}
            />
          </>
        ) : null}
      </div>
      {loading && emojis.length === 0 ? <LoadingBlock label="Loading custom emojis…" /> : null}
      {!loading && !error && emojis.length === 0 ? (
        <EmptyState
          title="No custom emojis yet"
          hint="Upload a small SVG or PNG image to create a custom emoji for page icons across this workspace."
          action={
            canCreate ? (
              <>
                <label className="btn btn-primary" htmlFor="workspace-emoji-file-empty">
                  <Icon name="upload" size={14} /> {uploading ? "Uploading…" : "Add emoji"}
                </label>
                <input
                  id="workspace-emoji-file-empty"
                  type="file"
                  accept="image/svg+xml,image/png,image/jpeg,image/webp,image/gif"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    event.target.value = "";
                    void handleFile(file);
                  }}
                />
              </>
            ) : undefined
          }
        />
      ) : null}
      {emojis.length > 0 ? (
        <div className="emoji-grid">
          {emojis.map((emoji) => (
            <article key={emoji.id} className="card emoji-card" aria-label={`Emoji ${emoji.name}`}>
              <div className="emoji-preview">
                <PageIcon icon={encodeCustomIcon(emoji.fileId)} size={40} emojiLabel={emoji.name} />
              </div>
              <strong className="emoji-name">:{emoji.name}:</strong>
              <span className="small muted">Added by {emoji.isOwner ? "you" : emoji.createdByName}</span>
              {emoji.canManage ? (
                <div className="row emoji-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Rename ${emoji.name}`}
                    onClick={() => {
                      setEditing(emoji);
                      setEditName(emoji.name);
                    }}
                  >
                    <Icon name="pencil" size={13} /> Rename
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    aria-label={`Delete ${emoji.name}`}
                    disabled={busyId === emoji.id}
                    onClick={() => void deleteEmoji(emoji)}
                  >
                    <Icon name="trash" size={13} /> Delete
                  </button>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}

      {newEmoji ? (
        <Modal
          title="New emoji"
          onClose={() => {
            if (!saving) setNewEmoji(null);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setNewEmoji(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !newName.trim()}
                onClick={() => void createEmoji()}
              >
                {saving ? <Spinner /> : "Create emoji"}
              </button>
            </>
          }
        >
          <div className="row" style={{ gap: 12, alignItems: "center", marginBottom: 12 }}>
            <span className="emoji-preview">
              <PageIcon icon={encodeCustomIcon(newEmoji.fileId)} size={40} emojiLabel={newName || "Emoji preview"} />
            </span>
            <span className="small muted">{newEmoji.fileName}</span>
          </div>
          <div className="field">
            <label className="label" htmlFor="new-emoji-name">
              Name
            </label>
            <input
              id="new-emoji-name"
              className="input"
              data-autofocus
              placeholder="party-parrot"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Use 1-40 letters, numbers, hyphens or underscores. Everyone in the workspace can pick it as a page icon.
            </p>
          </div>
        </Modal>
      ) : null}

      {editing ? (
        <Modal
          title="Rename emoji"
          onClose={() => {
            if (!saving) setEditing(null);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !editName.trim()}
                onClick={() => void renameEmoji()}
              >
                {saving ? <Spinner /> : "Save changes"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="edit-emoji-name">
              Name
            </label>
            <input
              id="edit-emoji-name"
              className="input"
              data-autofocus
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
            />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
