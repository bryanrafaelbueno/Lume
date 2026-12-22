import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { EmptyState, ErrorBanner, errorMessage, IconHeading, LoadingBlock, Spinner, useConfirm, useToast } from "./ui";

type ChannelProvider = "discord" | "teams" | "generic";
type NotificationCategory = "comments" | "sharing" | "reminders" | "invitations";

interface NotificationChannel {
  id: string;
  name: string;
  provider: ChannelProvider;
  categories: NotificationCategory[];
  active: boolean;
  urlHost: string;
  createdBy: string | null;
  lastDeliveryAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

const CATEGORY_OPTIONS: Array<{ key: NotificationCategory; label: string }> = [
  { key: "comments", label: "Comments and mentions" },
  { key: "sharing", label: "Page sharing and access" },
  { key: "reminders", label: "Reminders and automations" },
  { key: "invitations", label: "Invitations" },
];

const PROVIDER_OPTIONS = [
  {
    value: "discord",
    label: "Discord",
    icon: "message-circle" as const,
    description: "Incoming webhook URL from a Discord channel",
  },
  {
    value: "teams",
    label: "Microsoft Teams",
    icon: "users" as const,
    description: "Incoming webhook URL from a Teams channel",
  },
  {
    value: "generic",
    label: "Custom webhook",
    icon: "code" as const,
    description: "JSON POST to any HTTPS endpoint",
  },
];

const PROVIDER_LABELS: Record<ChannelProvider, string> = {
  discord: "Discord",
  teams: "Microsoft Teams",
  generic: "Custom webhook",
};

export function NotificationChannelsPanel(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [provider, setProvider] = useState<ChannelProvider>("discord");
  const [url, setUrl] = useState("");
  const [categories, setCategories] = useState<NotificationCategory[]>(CATEGORY_OPTIONS.map((option) => option.key));
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.getWithRetry<{ channels: NotificationChannel[] }>(
        `/api/workspaces/${props.workspaceId}/notification-channels`,
      );
      setChannels(response.channels);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setEditingId(null);
    setName("");
    setProvider("discord");
    setUrl("");
    setCategories(CATEGORY_OPTIONS.map((option) => option.key));
    setActive(true);
  }

  function openCreate() {
    resetForm();
    setFormOpen(true);
  }

  function openEdit(channel: NotificationChannel) {
    setEditingId(channel.id);
    setName(channel.name);
    setProvider(channel.provider);
    setUrl("");
    setCategories(channel.categories);
    setActive(channel.active);
    setFormOpen(true);
  }

  function toggleCategory(category: NotificationCategory) {
    setCategories((current) =>
      current.includes(category) ? current.filter((item) => item !== category) : [...current, category],
    );
  }

  async function save() {
    if (saving) return;
    if (!name.trim()) {
      notify("Enter a channel name.", "error");
      return;
    }
    if (!editingId && !url.trim()) {
      notify("Enter a webhook URL.", "error");
      return;
    }
    if (categories.length === 0) {
      notify("Choose at least one notification category.", "error");
      return;
    }
    setSaving(true);
    try {
      const base = `/api/workspaces/${props.workspaceId}/notification-channels`;
      if (editingId) {
        await api.patch(`${base}/${editingId}`, {
          name: name.trim(),
          provider,
          ...(url.trim() ? { url: url.trim() } : {}),
          categories,
          active,
        });
        notify("Notification channel updated.");
      } else {
        await api.post(base, {
          name: name.trim(),
          provider,
          url: url.trim(),
          categories,
        });
        notify("Notification channel added.");
      }
      setFormOpen(false);
      resetForm();
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(channel: NotificationChannel) {
    if (busyId) return;
    setBusyId(`toggle:${channel.id}`);
    try {
      await api.patch(`/api/workspaces/${props.workspaceId}/notification-channels/${channel.id}`, {
        active: !channel.active,
      });
      notify(channel.active ? "Notification channel disabled." : "Notification channel enabled.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function sendTest(channel: NotificationChannel) {
    if (busyId) return;
    setBusyId(`test:${channel.id}`);
    try {
      const result = await api.post<{ delivered: boolean; error: string | null }>(
        `/api/workspaces/${props.workspaceId}/notification-channels/${channel.id}/test`,
      );
      if (result.delivered) notify(`Test notification sent to ${channel.name}.`);
      else notify(`Test delivery failed: ${result.error ?? "Unknown error"}`, "error");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(channel: NotificationChannel) {
    if (busyId) return;
    const confirmed = await confirm({
      title: "Delete notification channel?",
      message: `Notifications will stop being sent to "${channel.name}". This cannot be undone.`,
      confirmLabel: "Delete channel",
      danger: true,
    });
    if (!confirmed) return;
    setBusyId(`delete:${channel.id}`);
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/notification-channels/${channel.id}`);
      notify("Notification channel deleted.");
      if (editingId === channel.id) {
        setFormOpen(false);
        resetForm();
      }
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <div>
        <IconHeading icon="plug" style={{ fontSize: "var(--text-xl)", margin: "0 0 4px" }}>
          Connected notification channels
        </IconHeading>
        <p className="small" style={{ margin: 0 }}>
          Send new workspace notifications to Discord, Microsoft Teams or a custom webhook. Slack is not supported in
          Lume.
        </p>
      </div>
      <section className="card stack">
        <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
          <IconHeading as="h3" icon="send" size={16} style={{ margin: 0 }}>
            Notification channels
          </IconHeading>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => (formOpen && !editingId ? setFormOpen(false) : openCreate())}
          >
            <Icon name="plus" size={14} /> New channel
          </button>
        </div>
        <ErrorBanner message={error} onRetry={() => void load()} />
        {loading ? (
          <LoadingBlock label="Loading notification channels" />
        ) : channels.length === 0 && !formOpen ? (
          <EmptyState
            title="No notification channels connected"
            hint="Connect a Discord channel, a Microsoft Teams channel or a custom webhook to receive workspace notifications."
            action={
              <button type="button" className="btn btn-sm btn-primary" onClick={openCreate}>
                <Icon name="plus" size={14} /> New channel
              </button>
            }
          />
        ) : (
          <div className="stack" style={{ gap: 0 }}>
            {channels.map((channel) => (
              <div key={channel.id} className="item-row" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <strong>{channel.name}</strong>
                    <span className="badge">{PROVIDER_LABELS[channel.provider]}</span>
                    <span className="badge">{channel.active ? "Active" : "Disabled"}</span>
                  </div>
                  <div className="small muted" style={{ marginTop: 2 }}>
                    {channel.urlHost}
                    {channel.lastDeliveryAt ? ` - Last delivery ${formatDate(channel.lastDeliveryAt)}` : ""}
                  </div>
                  <div className="small" style={{ marginTop: 2 }}>
                    Categories:{" "}
                    {channel.categories
                      .map((category) => CATEGORY_OPTIONS.find((option) => option.key === category)?.label ?? category)
                      .join(", ")}
                  </div>
                  {channel.lastError ? (
                    <div className="small" role="status" style={{ marginTop: 4, color: "var(--color-danger)" }}>
                      Last error: {channel.lastError}
                    </div>
                  ) : null}
                </div>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Send test notification to ${channel.name}`}
                    disabled={busyId !== null}
                    onClick={() => void sendTest(channel)}
                  >
                    {busyId === `test:${channel.id}` ? <Spinner /> : <Icon name="send" size={13} />} Test
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`${channel.active ? "Disable" : "Enable"} ${channel.name}`}
                    disabled={busyId !== null}
                    onClick={() => void toggleActive(channel)}
                  >
                    {busyId === `toggle:${channel.id}` ? (
                      <Spinner />
                    ) : (
                      <Icon name={channel.active ? "bell-off" : "bell"} size={13} />
                    )}{" "}
                    {channel.active ? "Disable" : "Enable"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Edit ${channel.name}`}
                    disabled={busyId !== null}
                    onClick={() => openEdit(channel)}
                  >
                    <Icon name="pencil" size={13} /> Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Delete ${channel.name}`}
                    disabled={busyId !== null}
                    onClick={() => void remove(channel)}
                  >
                    {busyId === `delete:${channel.id}` ? <Spinner /> : <Icon name="trash" size={13} />} Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {formOpen ? (
          <form
            className="stack"
            aria-label="Notification channel form"
            style={{ gap: 10, borderTop: "1px solid var(--color-border-subtle)", paddingTop: 12 }}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="row-between" style={{ gap: 8 }}>
              <strong>{editingId ? "Edit notification channel" : "New notification channel"}</strong>
            </div>
            <div className="field">
              <label className="label" htmlFor="notification-channel-name">
                Channel name
              </label>
              <input
                id="notification-channel-name"
                className="input"
                aria-label="Channel name"
                placeholder="For example, Design team alerts"
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="notification-channel-provider">
                Provider
              </label>
              <SelectMenu
                id="notification-channel-provider"
                value={provider}
                ariaLabel="Channel provider"
                options={PROVIDER_OPTIONS}
                onChange={(value) => setProvider(value as ChannelProvider)}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="notification-channel-url">
                Webhook URL
              </label>
              <input
                id="notification-channel-url"
                className="input"
                aria-label="Webhook URL"
                type="text"
                inputMode="url"
                autoComplete="off"
                placeholder={editingId ? "Leave blank to keep the current webhook URL" : "https://example.com/webhook"}
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
              <p className="small muted" style={{ marginTop: 4 }}>
                The webhook URL is encrypted at rest and never shown again after saving.
              </p>
            </div>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="label">Notify me about</legend>
              <div className="stack" style={{ gap: 0 }}>
                {CATEGORY_OPTIONS.map((option) => (
                  <label key={option.key} className="notification-pref-row">
                    <span className="notification-pref-copy">
                      <strong>{option.label}</strong>
                    </span>
                    <input
                      type="checkbox"
                      aria-label={option.label}
                      checked={categories.includes(option.key)}
                      onChange={() => toggleCategory(option.key)}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
            {editingId ? (
              <label className="notification-pref-row">
                <span className="notification-pref-copy">
                  <strong>Channel enabled</strong>
                  <span className="small muted">Disable to pause deliveries without deleting the channel.</span>
                </span>
                <input
                  type="checkbox"
                  aria-label="Channel enabled"
                  checked={active}
                  onChange={(event) => setActive(event.target.checked)}
                />
              </label>
            ) : null}
            <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setFormOpen(false);
                  resetForm();
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? <Spinner /> : <Icon name="check" size={14} />} {editingId ? "Save changes" : "Add channel"}
              </button>
            </div>
          </form>
        ) : null}
      </section>
    </div>
  );
}
