import { useEffect, useState } from "react";
import { api } from "../api";
import type { CurrentUser } from "./Auth";
import { Icon } from "./Icon";
import { errorMessage, IconHeading, Spinner, useToast } from "./ui";

type NotificationKey = "comments" | "sharing" | "reminders" | "invitations";
type NotificationPreferences = Record<NotificationKey, boolean> & { email: boolean };

const DEFAULT_PREFERENCES: NotificationPreferences = {
  comments: true,
  sharing: true,
  reminders: true,
  invitations: true,
  email: false,
};

const CATEGORIES: Array<{ key: NotificationKey; title: string; description: string }> = [
  {
    key: "comments",
    title: "Comments and mentions",
    description: "New comments, replies, mentions and suggestion decisions on pages you can access.",
  },
  {
    key: "sharing",
    title: "Page sharing and access",
    description: "Pages shared with you, access requests and decisions on access requests.",
  },
  {
    key: "reminders",
    title: "Reminders and automations",
    description: "Due reminders, automation notifications and button notifications.",
  },
  {
    key: "invitations",
    title: "Invitations",
    description: "Invitations to join workspaces and collaborate on pages.",
  },
];

export function NotificationPreferencesPanel(props: { user: CurrentUser; onUserUpdate: (user: CurrentUser) => void }) {
  const { notify } = useToast();
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    ...DEFAULT_PREFERENCES,
    ...props.user.notificationPreferences,
  });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setPreferences({ ...DEFAULT_PREFERENCES, ...props.user.notificationPreferences });
  }, [props.user.notificationPreferences]);

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const result = await api.patch<{ user: CurrentUser }>("/api/users/me", {
        notificationPreferences: preferences,
      });
      props.onUserUpdate(result.user);
      notify("Notification preferences saved.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack notification-preferences-panel">
      <div>
        <IconHeading icon="bell" style={{ fontSize: "var(--text-xl)", margin: "0 0 4px" }}>
          Notifications
        </IconHeading>
        <p className="small" style={{ margin: 0 }}>
          Choose which in-app notifications appear in your Inbox. These preferences apply to you across workspaces.
        </p>
      </div>
      <section className="card stack">
        <IconHeading as="h3" icon="inbox" size={16} style={{ margin: 0 }}>
          In-app notifications
        </IconHeading>
        {CATEGORIES.map((category) => (
          <label key={category.key} className="notification-pref-row">
            <span className="notification-pref-copy">
              <strong>{category.title}</strong>
              <span className="small muted">{category.description}</span>
            </span>
            <input
              type="checkbox"
              checked={preferences[category.key]}
              onChange={(event) => setPreferences((current) => ({ ...current, [category.key]: event.target.checked }))}
            />
          </label>
        ))}
      </section>
      <section className="card stack">
        <IconHeading as="h3" icon="mail" size={16} style={{ margin: 0 }}>
          Email notifications
        </IconHeading>
        <label className="notification-pref-row">
          <span className="notification-pref-copy">
            <strong>Email notifications</strong>
            <span className="small muted">
              Receive an email for new mentions, comments, shares and invitations. Uses the email transport configured
              on this server.
            </span>
          </span>
          <input
            type="checkbox"
            aria-label="Email notifications"
            checked={preferences.email}
            onChange={(event) => setPreferences((current) => ({ ...current, email: event.target.checked }))}
          />
        </label>
      </section>
      <div className="settings-save-bar">
        <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? (
            <Spinner />
          ) : (
            <>
              <Icon name="check" size={14} /> Save notification preferences
            </>
          )}
        </button>
      </div>
    </div>
  );
}
