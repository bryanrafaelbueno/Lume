import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { PropertyDef } from "../types";
import { Icon } from "./Icon";
import { normalizeSelectOptions, optionColor, StatusPill } from "./StatusPillSelect";
import { errorMessage, Modal, Spinner, useToast } from "./ui";

function currentValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") {
          const record = item as Record<string, unknown>;
          return String(record.id ?? record.name ?? record.value ?? record.title ?? "");
        }
        return String(item ?? "");
      })
      .filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export function MultiSelectCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  workspaceId?: string;
  ariaLabel: string;
  onChange: (next: string[]) => void;
}) {
  const { notify } = useToast();
  const isPeople = props.property.type === "people";
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [members, setMembers] = useState<Array<{ id: string; name: string; email: string }>>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const current = useMemo(() => currentValues(props.value), [props.value]);
  const currentKey = current.join("\u0000");
  const optionDefs = normalizeSelectOptions(props.property.config.options);

  useEffect(() => {
    if (!open) return;
    setSelected(current);
    setQuery("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentKey]);

  useEffect(() => {
    if (!isPeople || !props.workspaceId) return;
    let cancelled = false;
    setLoading(true);
    api
      .get<{ members: Array<{ userId: string; name: string; email: string }> }>(
        `/api/workspaces/${props.workspaceId}/members`,
      )
      .then((response) => {
        if (cancelled) return;
        setMembers(response.members.map((member) => ({ id: member.userId, name: member.name, email: member.email })));
      })
      .catch((caught) => {
        if (!cancelled) notify(errorMessage(caught), "error");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isPeople, notify, props.workspaceId]);

  const memberById = new Map(members.map((member) => [member.id, member]));
  const normalizedQuery = query.trim().toLowerCase();
  const filteredMembers = members.filter(
    (member) =>
      !normalizedQuery ||
      member.name.toLowerCase().includes(normalizedQuery) ||
      member.email.toLowerCase().includes(normalizedQuery),
  );
  const filteredOptions = optionDefs.filter(
    (option) => !normalizedQuery || option.value.toLowerCase().includes(normalizedQuery),
  );
  const canCreate =
    !isPeople &&
    Boolean(query.trim()) &&
    !optionDefs.some((option) => option.value.toLowerCase() === normalizedQuery) &&
    !selected.some((item) => item.toLowerCase() === normalizedQuery);

  function toggle(value: string) {
    setSelected((currentSelection) =>
      currentSelection.includes(value)
        ? currentSelection.filter((item) => item !== value)
        : [...currentSelection, value],
    );
  }

  function apply() {
    props.onChange(selected);
    setOpen(false);
  }

  function displayValue(value: string): string {
    if (isPeople) return memberById.get(value)?.name ?? value;
    return value;
  }

  if (!open) {
    return (
      <div className="relation-cell">
        {current.map((item) => {
          const display = displayValue(item);
          if (isPeople) {
            return (
              <span key={item} className="cell-chip" title={display}>
                {display}
              </span>
            );
          }
          return <StatusPill key={item} value={display} color={optionColor(props.property.config.options, item)} />;
        })}
        {props.canEdit ? (
          <button
            type="button"
            className="relation-cell-trigger"
            aria-label={`Edit ${props.ariaLabel}`}
            title={`Edit ${props.property.name}`}
            onClick={() => setOpen(true)}
          >
            <Icon name={current.length > 0 ? "more-horizontal" : "plus"} size={13} />
          </button>
        ) : current.length === 0 ? (
          <span className="muted">-</span>
        ) : null}
      </div>
    );
  }

  return (
    <Modal
      title={`Edit ${props.property.name}`}
      onClose={() => setOpen(false)}
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              props.onChange([]);
              setOpen(false);
            }}
          >
            Clear
          </button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={apply}>
            Apply
          </button>
        </>
      }
    >
      <div className="field">
        <input
          className="input"
          placeholder={isPeople ? "Search people..." : "Search or create an option..."}
          aria-label={`Search ${props.property.name}`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {loading ? (
        <div className="row" style={{ gap: 8 }}>
          <Spinner /> <span className="small">Loading options...</span>
        </div>
      ) : isPeople ? (
        filteredMembers.length === 0 ? (
          <p className="small muted">No people found.</p>
        ) : (
          <div
            className="relation-option-list"
            role="listbox"
            aria-label={`${props.property.name} options`}
            aria-multiselectable
          >
            {filteredMembers.map((member) => {
              const isSelected = selected.includes(member.id);
              return (
                <button
                  key={member.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`relation-option${isSelected ? " selected" : ""}`}
                  onClick={() => toggle(member.id)}
                >
                  <span className="relation-check" aria-hidden="true">
                    {isSelected ? <Icon name="check" size={12} /> : null}
                  </span>
                  <Icon name="user" size={15} />
                  <span className="relation-option-title">{member.name}</span>
                  <span className="small">{member.email}</span>
                </button>
              );
            })}
          </div>
        )
      ) : filteredOptions.length === 0 && !canCreate ? (
        <p className="small muted">No options found.</p>
      ) : (
        <div
          className="relation-option-list"
          role="listbox"
          aria-label={`${props.property.name} options`}
          aria-multiselectable
        >
          {filteredOptions.map((option) => {
            const isSelected = selected.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`relation-option${isSelected ? " selected" : ""}`}
                onClick={() => toggle(option.value)}
              >
                <span className="relation-check" aria-hidden="true">
                  {isSelected ? <Icon name="check" size={12} /> : null}
                </span>
                <StatusPill value={option.value} color={option.color} />
              </button>
            );
          })}
          {canCreate ? (
            <button
              type="button"
              role="option"
              aria-selected={false}
              className="relation-option"
              onClick={() => {
                const value = query.trim();
                setSelected((currentSelection) => [...currentSelection, value]);
                setQuery("");
              }}
            >
              <span className="relation-check" aria-hidden="true">
                <Icon name="plus" size={12} />
              </span>
              <span>Create &quot;{query.trim()}&quot;</span>
            </button>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
