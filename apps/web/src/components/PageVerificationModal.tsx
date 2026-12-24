import { useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import type { PageVerification, PageVerificationOwner } from "../types";
import { DateField } from "./DateField";
import { Icon } from "./Icon";
import { SelectMenu } from "./SelectMenu";
import { errorMessage, Modal, Spinner, useToast } from "./ui";

type ExpiryMode = "indefinite" | "30" | "90" | "custom";

export function PageVerificationModal(props: {
  workspaceId: string;
  pageId: string;
  pageTitle: string;
  verification: PageVerification;
  onClose: () => void;
  onSaved: (verification: PageVerification) => void;
}) {
  const { notify } = useToast();
  const [state, setState] = useState<"verified" | "unverified">(props.verification.state);
  const [expiryMode, setExpiryMode] = useState<ExpiryMode>(() =>
    props.verification.expiresAt ? "custom" : "indefinite",
  );
  const [customDate, setCustomDate] = useState(() =>
    props.verification.expiresAt ? props.verification.expiresAt.slice(0, 10) : "",
  );
  const [owners, setOwners] = useState<PageVerificationOwner[]>(props.verification.owners);
  const [members, setMembers] = useState<Array<{ userId: string; name: string; email: string }>>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadingMembers(true);
    api
      .get<{ members: Array<{ userId: string; name: string; email: string }> }>(
        `/api/workspaces/${props.workspaceId}/members`,
      )
      .then((result) => {
        if (!cancelled) setMembers(result.members);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoadingMembers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [props.workspaceId]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      let expiresAt: string | null | undefined;
      if (state === "verified") {
        if (expiryMode === "indefinite") expiresAt = null;
        else if (expiryMode === "30") expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        else if (expiryMode === "90") expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
        else {
          if (!customDate) {
            setError("Choose a verification expiration date.");
            setSaving(false);
            return;
          }
          expiresAt = new Date(`${customDate}T23:59:59`).toISOString();
        }
      }
      const result = await api.patch<{ verification: PageVerification }>(`/api/pages/${props.pageId}/verification`, {
        state,
        ...(state === "verified"
          ? { expiresAt, ...(owners.length > 0 ? { ownerIds: owners.map((owner) => owner.userId) } : {}) }
          : {}),
      });
      props.onSaved(result.verification);
      notify(result.verification.state === "verified" ? "Page verified." : "Verification removed.");
      props.onClose();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  const availableMembers = members.filter((member) => !owners.some((owner) => owner.userId === member.userId));

  return (
    <Modal
      title={`Verification - ${props.pageTitle}`}
      onClose={() => {
        if (!saving) props.onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" disabled={saving} onClick={props.onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? <Spinner /> : "Save verification"}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="verification-choice-grid" role="group" aria-label="Verification state">
          <button
            type="button"
            className="verification-choice"
            aria-pressed={state === "verified"}
            aria-label="Verified"
            onClick={() => setState("verified")}
          >
            <Icon name="check-circle" size={18} />
            <strong>Verified</strong>
            <span className="small muted">Shows a verified badge on the page and in search results.</span>
          </button>
          <button
            type="button"
            className="verification-choice"
            aria-pressed={state === "unverified"}
            aria-label="Unverified"
            onClick={() => setState("unverified")}
          >
            <Icon name="shield" size={18} />
            <strong>Unverified</strong>
            <span className="small muted">Removes the verified badge from this page.</span>
          </button>
        </div>
        {state === "verified" ? (
          <>
            <div className="field" style={{ marginBottom: 0 }}>
              <span className="label">Expiration</span>
              <SelectMenu
                value={expiryMode}
                ariaLabel="Verification expiration"
                options={[
                  { value: "indefinite", label: "Indefinite", icon: "check-circle" },
                  { value: "30", label: "30 days", icon: "clock" },
                  { value: "90", label: "90 days", icon: "clock" },
                  { value: "custom", label: "Custom date", icon: "calendar" },
                ]}
                onChange={(value) => setExpiryMode(value as ExpiryMode)}
              />
              {expiryMode === "custom" ? (
                <div style={{ marginTop: 8 }}>
                  <DateField
                    value={customDate || null}
                    onChange={(next) => setCustomDate(next ?? "")}
                    ariaLabel="Verification expiration date"
                  />
                </div>
              ) : null}
              <p className="small muted" style={{ margin: "6px 0 0" }}>
                {props.verification.expired && props.verification.expiresAt
                  ? `Previous verification expired ${formatDate(props.verification.expiresAt, "en-US", { dateStyle: "medium" })}. `
                  : ""}
                Owners are notified in their inbox when verification expires.
              </p>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <span className="label">Owners</span>
              <p className="small muted" style={{ margin: "0 0 6px" }}>
                Verified pages need at least one owner. If none are listed, the page creator is used.
              </p>
              {owners.length > 0 ? (
                <div className="row" style={{ gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {owners.map((owner) => (
                    <span key={owner.userId} className="chip">
                      <Icon name="user" size={12} /> {owner.name}
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove owner ${owner.name}`}
                        disabled={owners.length <= 1}
                        onClick={() => setOwners((current) => current.filter((item) => item.userId !== owner.userId))}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              <SelectMenu
                value=""
                ariaLabel="Add verification owner"
                disabled={loadingMembers}
                options={[
                  { value: "", label: loadingMembers ? "Loading members..." : "Add owner...", icon: "user-plus" },
                  ...availableMembers.map((member) => ({
                    value: member.userId,
                    label: member.name,
                    icon: "user" as const,
                  })),
                ]}
                onChange={(value) => {
                  const member = members.find((item) => item.userId === value);
                  if (!member) return;
                  setOwners((current) =>
                    current.some((owner) => owner.userId === member.userId)
                      ? current
                      : [...current, { userId: member.userId, name: member.name, email: member.email }],
                  );
                }}
              />
            </div>
          </>
        ) : null}
        {error ? (
          <p className="small field-error" role="alert" style={{ color: "var(--color-danger-fg)", margin: 0 }}>
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
