import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { PropertyDef, RecordRow } from "../types";
import { readableValue } from "./formulaDisplay";
import { Icon, PageIcon } from "./Icon";
import { errorMessage, Modal, Spinner, useToast } from "./ui";

interface RelationOption {
  id: string;
  title: string;
  icon?: string | null;
}

interface RelationItem {
  id: string;
  title: string;
  icon?: string | null;
}

function relationItems(value: unknown): RelationItem[] {
  if (!Array.isArray(value)) return [];
  const items: RelationItem[] = [];
  for (const raw of value) {
    if (typeof raw === "string") {
      if (raw) items.push({ id: raw, title: raw });
    } else if (raw && typeof raw === "object") {
      const record = raw as { id?: unknown; title?: unknown; name?: unknown };
      const id = String(record.id ?? "");
      if (id) items.push({ id, title: String(record.title ?? record.name ?? id) });
    }
  }
  return items;
}

export function RelationCell(props: {
  property: PropertyDef;
  value: unknown;
  canEdit: boolean;
  ariaLabel: string;
  onChange: (next: string[]) => void;
}) {
  const { notify } = useToast();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<RelationOption[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const current = useMemo(() => relationItems(props.value), [props.value]);
  const single = props.property.config?.type === "single_property";

  useEffect(() => {
    if (!open) return;
    setSelected(current.map((item) => item.id));
    setQuery("");
  }, [open, current]);

  async function openEditor() {
    if (!props.canEdit) return;
    setOpen(true);
    const targetId = typeof props.property.config?.dataSourceId === "string" ? props.property.config.dataSourceId : "";
    if (!targetId) {
      setOptions([]);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<{
        records: Array<RecordRow>;
        schema?: { properties?: Array<{ name?: string; type?: string }> };
      }>(`/api/data-sources/${targetId}/records?limit=100`);
      const titleProperty = response.schema?.properties?.find((property) => property.type === "title")?.name;
      const mapped = response.records.map((record) => ({
        id: record.id,
        title: titleProperty
          ? readableValue(record.properties[titleProperty]) || "Untitled"
          : readableValue(record.properties.Name ?? record.properties.Title ?? record.properties.title) || "Untitled",
        icon: record.pageIcon ?? null,
      }));
      setOptions(mapped);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }

  const filtered = options.filter((option) =>
    query.trim() ? option.title.toLowerCase().includes(query.trim().toLowerCase()) : true,
  );

  function toggle(id: string) {
    setSelected((currentSelection) => {
      if (single) return currentSelection.includes(id) ? [] : [id];
      return currentSelection.includes(id) ? currentSelection.filter((item) => item !== id) : [...currentSelection, id];
    });
  }

  function apply() {
    props.onChange(selected);
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="relation-cell">
        {current.map((item) => (
          <span key={item.id} className="cell-chip" title={item.title}>
            {item.title}
          </span>
        ))}
        {props.canEdit ? (
          <button
            type="button"
            className="relation-cell-trigger"
            aria-label={`Edit ${props.ariaLabel}`}
            title={`Edit ${props.property.name}`}
            onClick={() => void openEditor()}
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
          placeholder="Search records..."
          aria-label={`Search ${props.property.name} records`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {loading ? (
        <div className="row" style={{ gap: 8 }}>
          <Spinner /> <span className="small">Loading records...</span>
        </div>
      ) : filtered.length === 0 ? (
        <p className="small muted">No records found.</p>
      ) : (
        <div
          className="relation-option-list"
          role="listbox"
          aria-label={`${props.property.name} records`}
          aria-multiselectable={single ? undefined : true}
        >
          {filtered.map((option) => {
            const isSelected = selected.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`relation-option${isSelected ? " selected" : ""}`}
                onClick={() => toggle(option.id)}
              >
                <span className="relation-check" aria-hidden="true">
                  {isSelected ? <Icon name="check" size={12} /> : null}
                </span>
                {option.icon ? <PageIcon icon={option.icon} size={16} /> : <Icon name="file-text" size={15} />}
                <span className="relation-option-title">{option.title}</span>
              </button>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
