import { parseVerificationValue, type VerificationState } from "@lume/core";
import { useState } from "react";
import { formatDate } from "../i18n";
import type { PropertyDef } from "../types";
import { DateField } from "./DateField";
import { Icon } from "./Icon";
import { Modal, Spinner } from "./ui";

export function verificationValueText(value: unknown): string {
  const parsed = parseVerificationValue(value);
  if (parsed.state !== "verified") return "Unverified";
  if (!parsed.date) return "Verified";
  const expiry = formatDate(parsed.date, "en-US", { dateStyle: "medium" });
  return expiry === "-" ? "Verified" : `Verified until ${expiry}`;
}

export function VerificationCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  ariaLabel: string;
  onChange: (next: Record<string, unknown>) => void | Promise<void>;
}) {
  const parsed = parseVerificationValue(props.value);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftState, setDraftState] = useState<VerificationState>("unverified");
  const [draftDate, setDraftDate] = useState("");
  const label = parsed.state === "verified" ? "Verified" : "Unverified";
  const expiry = parsed.date ? formatDate(parsed.date, "en-US", { dateStyle: "medium" }) : "";
  const pillClass = `verification-pill ${parsed.state === "verified" ? "verification-verified" : "verification-unverified"}`;
  const pillContent = (
    <>
      <Icon name={parsed.state === "verified" ? "check-circle" : "shield"} size={13} />
      <span>{label}</span>
      {parsed.date ? <span className="verification-expiry">until {expiry}</span> : null}
    </>
  );

  function openEditor() {
    const current = parseVerificationValue(props.value);
    setDraftState(current.state);
    setDraftDate(current.date ?? "");
    setOpen(true);
  }

  async function save() {
    setSaving(true);
    try {
      await props.onChange({
        state: draftState,
        ...(draftState === "verified" && draftDate ? { date: draftDate } : {}),
      });
      setOpen(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {props.canEdit ? (
        <button
          type="button"
          className={pillClass}
          aria-label={props.ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={parsed.date ? `Expires ${expiry}` : label}
          onClick={openEditor}
        >
          {pillContent}
        </button>
      ) : (
        <span className={pillClass} aria-label={props.ariaLabel} title={parsed.date ? `Expires ${expiry}` : label}>
          {pillContent}
        </span>
      )}
      {open ? (
        <Modal
          title={`Verification - ${props.property.name}`}
          onClose={() => {
            if (!saving) setOpen(false);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setOpen(false)}>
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
                aria-pressed={draftState === "verified"}
                aria-label="Verified"
                onClick={() => setDraftState("verified")}
              >
                <Icon name="check-circle" size={18} />
                <strong>Verified</strong>
                <span className="small muted">Shows a verified badge on records, cards and tables.</span>
              </button>
              <button
                type="button"
                className="verification-choice"
                aria-pressed={draftState === "unverified"}
                aria-label="Unverified"
                onClick={() => setDraftState("unverified")}
              >
                <Icon name="shield" size={18} />
                <strong>Unverified</strong>
                <span className="small muted">Removes the verified badge from this record.</span>
              </button>
            </div>
            {draftState === "verified" ? (
              <div className="field" style={{ marginBottom: 0 }}>
                <span className="label">Expiration date (optional)</span>
                <div className="row" style={{ gap: 6 }}>
                  <div style={{ flex: 1 }}>
                    <DateField
                      value={draftDate || null}
                      onChange={(next) => setDraftDate(next ?? "")}
                      ariaLabel="Expiration date"
                    />
                  </div>
                  {draftDate ? (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDraftDate("")}>
                      Clear date
                    </button>
                  ) : null}
                </div>
                <p className="small muted" style={{ margin: "6px 0 0" }}>
                  Leave empty for a permanent verification badge.
                </p>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
