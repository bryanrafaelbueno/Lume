import { Icon } from "./Icon";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu";
import { StatusPill } from "./StatusPillSelect";

export interface SelectOptionDraft {
  id: string;
  value: string;
  color: string;
  group: string;
}

const SELECT_COLOR_VALUES = [
  "",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

export const SELECT_COLOR_OPTIONS: SelectMenuOption[] = [
  { value: "", label: "Auto color", icon: "palette" },
  { value: "gray", label: "Gray", icon: "palette" },
  { value: "brown", label: "Brown", icon: "palette" },
  { value: "orange", label: "Orange", icon: "palette" },
  { value: "yellow", label: "Yellow", icon: "palette" },
  { value: "green", label: "Green", icon: "palette" },
  { value: "blue", label: "Blue", icon: "palette" },
  { value: "purple", label: "Purple", icon: "palette" },
  { value: "pink", label: "Pink", icon: "palette" },
  { value: "red", label: "Red", icon: "palette" },
];

export const STATUS_GROUP_OPTIONS: SelectMenuOption[] = [
  { value: "", label: "No group", icon: "circle-dot" },
  { value: "todo", label: "To do", icon: "circle-dot" },
  { value: "in_progress", label: "In progress", icon: "sliders" },
  { value: "complete", label: "Complete", icon: "check-circle" },
];

let optionDraftSequence = 0;

export function makeSelectOptionDraft(initial?: Partial<Omit<SelectOptionDraft, "id">>): SelectOptionDraft {
  optionDraftSequence += 1;
  const color =
    initial?.color && SELECT_COLOR_VALUES.includes(initial.color as (typeof SELECT_COLOR_VALUES)[number])
      ? initial.color
      : "";
  return {
    id: `option-draft-${optionDraftSequence}`,
    value: initial?.value ?? "",
    color,
    group: initial?.group ?? "",
  };
}

export function selectOptionDraftsFromConfig(options: unknown): SelectOptionDraft[] {
  if (!Array.isArray(options)) return [];
  const drafts: SelectOptionDraft[] = [];
  for (const item of options) {
    if (typeof item === "string") {
      drafts.push(makeSelectOptionDraft({ value: item }));
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const value = String(record.value ?? record.name ?? record.label ?? "").trim();
    const rawColor = typeof record.color === "string" ? record.color.trim().toLowerCase() : "";
    const color = rawColor === "default" ? "gray" : rawColor;
    const group = typeof record.group === "string" ? record.group.trim().toLowerCase() : "";
    drafts.push(makeSelectOptionDraft({ value, color, group }));
  }
  return drafts;
}

export function serializeSelectOptionDrafts(
  drafts: SelectOptionDraft[],
  propertyType: string,
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const result: Array<Record<string, unknown>> = [];
  for (const draft of drafts) {
    const value = draft.value.trim();
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    result.push({
      value,
      ...(draft.color ? { color: draft.color } : {}),
      ...(propertyType === "status" && draft.group ? { group: draft.group } : {}),
    });
  }
  return result;
}

export function SelectOptionsEditor(props: {
  options: SelectOptionDraft[];
  onChange: (next: SelectOptionDraft[]) => void;
  propertyType: string;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const isStatus = props.propertyType === "status";

  function updateOption(id: string, patch: Partial<Omit<SelectOptionDraft, "id">>) {
    props.onChange(props.options.map((option) => (option.id === id ? { ...option, ...patch } : option)));
  }

  function removeOption(id: string) {
    props.onChange(props.options.filter((option) => option.id !== id));
  }

  function addOption() {
    props.onChange([...props.options, makeSelectOptionDraft()]);
  }

  return (
    <div className="option-editor" role="group" aria-label={props.ariaLabel}>
      {props.options.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          No options yet. Add the choices available for this property.
        </p>
      ) : null}
      {props.options.map((option, index) => (
        <div className="option-editor-row" key={option.id}>
          <div className="option-editor-preview" aria-hidden="true">
            <StatusPill value={option.value.trim() || "Option"} color={option.color || undefined} />
          </div>
          <input
            className="input input-sm option-editor-name"
            aria-label={`Option ${index + 1} name`}
            placeholder="Option name"
            value={option.value}
            disabled={props.disabled}
            onChange={(event) => updateOption(option.id, { value: event.target.value })}
          />
          <div className="option-editor-select">
            <SelectMenu
              value={option.color}
              options={SELECT_COLOR_OPTIONS}
              onChange={(value) => updateOption(option.id, { color: value })}
              ariaLabel={`Option ${index + 1} color`}
              disabled={props.disabled}
            />
          </div>
          {isStatus ? (
            <div className="option-editor-select option-editor-group">
              <SelectMenu
                value={option.group}
                options={STATUS_GROUP_OPTIONS}
                onChange={(value) => updateOption(option.id, { group: value })}
                ariaLabel={`Option ${index + 1} group`}
                disabled={props.disabled}
              />
            </div>
          ) : null}
          <button
            type="button"
            className="icon-btn option-editor-remove"
            aria-label={`Remove option ${index + 1}`}
            title="Remove option"
            disabled={props.disabled}
            onClick={() => removeOption(option.id)}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm option-editor-add" disabled={props.disabled} onClick={addOption}>
        <Icon name="plus" size={13} /> Add option
      </button>
    </div>
  );
}
