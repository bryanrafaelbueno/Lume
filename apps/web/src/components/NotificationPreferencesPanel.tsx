import { useEffect, useState } from "react";
import { api } from "../api";
import type { CurrentUser } from "./Auth";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { errorMessage, IconHeading, Spinner, useToast } from "./ui";

type NotificationKey = "comments" | "sharing" | "reminders" | "invitations";
type NotificationPreferences = Record<NotificationKey, boolean> & {
  email: boolean;
  pageUpdatesEmail: boolean;
  workspaceDigestEmail: boolean;
  productUpdateEmails: boolean;
  digestFrequency: "daily" | "weekly";
};

const DEFAULT_PREFERENCES: NotificationPreferences = {
  comments: true,
  sharing: true,
  reminders: true,
  invitations: true,
  email: false,
  pageUpdatesEmail: false,
  workspaceDigestEmail: false,
  productUpdateEmails: false,
  digestFrequency: "weekly",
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

export function NotificationPreferencesPanel(props: {
  user: CurrentUser;
  workspaceSettings?: Record<string, unknown>;
  onUserUpdate: (user: CurrentUser) => void;
}) {
  const { notify } = useToast();
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    ...DEFAULT_PREFERENCES,
    ...props.user.notificationPreferences,
  });
  const [saving, setSaving] = useState(false);
  const allowPageUpdates = props.workspaceSettings?.allowPageUpdateEmails !== false;
  const allowWorkspaceDigest = props.workspaceSettings?.allowWorkspaceDigestEmails !== false;
  const showDigestFrequency =
    (preferences.pageUpdatesEmail && allowPageUpdates) || (preferences.workspaceDigestEmail && allowWorkspaceDigest);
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
              on this server and sends even while you are using Lume.
            </span>
          </span>
          <input
            type="checkbox"
            aria-label="Email notifications"
            checked={preferences.email}
            onChange={(event) => setPreferences((current) => ({ ...current, email: event.target.checked }))}
          />
        </label>
        <label className="notification-pref-row">
          <span className="notification-pref-copy">
            <strong>Page updates</strong>
            <span className="small muted">Receive email summaries about pages you follow or created.</span>
            {!allowPageUpdates ? <span className="small muted">Disabled by your workspace settings.</span> : null}
          </span>
          <input
            type="checkbox"
            aria-label="Page updates emails"
            disabled={!allowPageUpdates}
            checked={preferences.pageUpdatesEmail}
            onChange={(event) => setPreferences((current) => ({ ...current, pageUpdatesEmail: event.target.checked }))}
          />
        </label>
        <label className="notification-pref-row">
          <span className="notification-pref-copy">
            <strong>Workspace digest</strong>
            <span className="small muted">Receive email summaries about what is happening in your workspace.</span>
            {!allowWorkspaceDigest ? <span className="small muted">Disabled by your workspace settings.</span> : null}
          </span>
          <input
            type="checkbox"
            aria-label="Workspace digest emails"
            disabled={!allowWorkspaceDigest}
            checked={preferences.workspaceDigestEmail}
            onChange={(event) =>
              setPreferences((current) => ({ ...current, workspaceDigestEmail: event.target.checked }))
            }
          />
        </label>
        <label className="notification-pref-row">
          <span className="notification-pref-copy">
            <strong>Product updates and announcements</strong>
            <span className="small muted">Receive occasional emails about new Lume features and product updates.</span>
          </span>
          <input
            type="checkbox"
            aria-label="Product updates emails"
            checked={preferences.productUpdateEmails}
            onChange={(event) =>
              setPreferences((current) => ({ ...current, productUpdateEmails: event.target.checked }))
            }
          />
        </label>
        {showDigestFrequency ? (
          <div className="field" style={{ paddingTop: 4 }}>
            <label className="label" htmlFor="notification-digest-frequency">
              Digest frequency
            </label>
            <SelectMenu
              id="notification-digest-frequency"
              value={preferences.digestFrequency}
              ariaLabel="Digest frequency"
              options={[
                { value: "daily", label: "Daily", icon: "clock" },
                { value: "weekly", label: "Weekly", icon: "calendar" },
              ]}
              onChange={(value) =>
                setPreferences((current) => ({
                  ...current,
                  digestFrequency: value === "daily" ? "daily" : "weekly",
                }))
              }
            />
            <p className="small muted" style={{ marginTop: 4 }}>
              Digests are emailed at most once per selected period when there is new activity.
            </p>
          </div>
        ) : null}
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
