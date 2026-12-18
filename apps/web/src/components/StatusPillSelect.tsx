import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";

const SELECT_COLORS = new Set([
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
  "default",
]);

export interface NormalizedSelectOption {
  value: string;
  color?: string;
  group?: string;
}

export function normalizeSelectOptions(options: unknown): NormalizedSelectOption[] {
  if (!Array.isArray(options)) return [];
  const seen = new Set<string>();
  const result: NormalizedSelectOption[] = [];
  for (const option of options) {
    let value = "";
    let color: string | undefined;
    let group: string | undefined;
    if (typeof option === "string") value = option;
    else if (option && typeof option === "object") {
      const record = option as Record<string, unknown>;
      value = String(record.value ?? record.name ?? record.label ?? "").trim();
      if (typeof record.color === "string") color = record.color.trim().toLowerCase();
      if (typeof record.group === "string" && record.group.trim()) group = record.group.trim().toLowerCase();
    }
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push({ value, ...(color ? { color } : {}), ...(group ? { group } : {}) });
  }
  return result;
}

export function optionColor(options: unknown, value: string): string | undefined {
  return normalizeSelectOptions(options).find((option) => option.value === value)?.color;
}

export function parseSelectOptionInput(input: string): Array<string | { name: string; color: string }> {
  return input
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const index = item.lastIndexOf(":");
      if (index > 0) {
        const name = item.slice(0, index).trim();
        const color = item
          .slice(index + 1)
          .trim()
          .toLowerCase();
        if (name && SELECT_COLORS.has(color)) return { name, color: color === "default" ? "gray" : color };
      }
      return item;
    });
}

export function statusTone(value: string, color?: string): string {
  if (color) {
    const normalizedColor = color.trim().toLowerCase();
    if (normalizedColor === "default") return "gray";
    if (SELECT_COLORS.has(normalizedColor)) return normalizedColor;
  }
  const normalized = value.toLowerCase();
  if (
    /(done|complete|conclu|atingiu|atingido|aprovad|paid|pago|active|ativo|success|concluído|meta)/.test(normalized)
  ) {
    return "green";
  }
  if (/(progress|doing|andamento|em progresso|in progress)/.test(normalized)) {
    return "blue";
  }
  if (/(review|análise|analise|pending|pendente|warning|atenção|atencao)/.test(normalized)) {
    return "yellow";
  }
  if (
    /(not started|não iniciou|nao iniciou|não iniciada|nao iniciada|to-do|todo|to do|backlog|blocked|bloquead|error|erro|atrasad|late|urgent|failed)/.test(
      normalized,
    )
  ) {
    return "red";
  }
  if (/(blue|info|novo|new|em andamento)/.test(normalized)) return "blue";
  if (/(purple|roxo|design)/.test(normalized)) return "purple";
  if (/(pink|rosa|rose)/.test(normalized)) return "pink";
  if (/(orange|laranja)/.test(normalized)) return "orange";
  if (/(brown|marrom)/.test(normalized)) return "brown";
  return "gray";
}

function toneStyle(value: string, color?: string): CSSProperties {
  return { "--status-tone": statusTone(value, color) } as CSSProperties;
}

export function StatusPill(props: { value: string; className?: string; color?: string }) {
  const value = props.value || "-";
  const tone = statusTone(props.value, props.color);
  return (
    <span
      className={`status-pill status-tone-${tone}${props.className ? ` ${props.className}` : ""}`}
      style={toneStyle(props.value, props.color)}
    >
      {value}
    </span>
  );
}

export function StatusPillSelect(props: {
  value: string;
  options: unknown;
  onChange: (value: string | null) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const normalized = normalizeSelectOptions(props.options);
  const currentColor = normalized.find((option) => option.value === props.value)?.color;
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const selected = menuRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]');
    (selected ?? first)?.focus();
  }, [open]);

  function openMenu() {
    if (props.disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(Math.max(220, rect.width), 300);
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const openUp = window.innerHeight - rect.bottom < 260 && rect.top > 260;
      setMenuStyle(
        openUp
          ? { position: "fixed", left, bottom: window.innerHeight - rect.top + 6, width, zIndex: 210 }
          : { position: "fixed", left, top: rect.bottom + 6, width, zIndex: 210 },
      );
    }
    setOpen((value) => !value);
  }

  function choose(value: string | null) {
    props.onChange(value);
    setOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (props.disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) setOpen(false);
      else openMenu();
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const options = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      options[Math.min(options.length - 1, index + 1)]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      options[Math.max(0, index - 1)]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      options[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      options[options.length - 1]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  function renderOption(option: NormalizedSelectOption) {
    const selected = option.value === props.value;
    return (
      <button
        key={option.value}
        type="button"
        role="option"
        aria-selected={selected}
        className="status-pill-option"
        onClick={() => choose(option.value)}
      >
        <StatusPill value={option.value} color={option.color} />
        {selected ? (
          <span className="status-pill-option-check" aria-hidden="true">
            <Icon name="check" size={13} />
          </span>
        ) : null}
      </button>
    );
  }

  const tone = statusTone(props.value, currentColor);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`status-pill-trigger status-tone-${tone}`}
        style={toneStyle(props.value, currentColor)}
        role="combobox"
        aria-label={props.ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={props.disabled}
        onClick={openMenu}
        onKeyDown={handleTriggerKeyDown}
      >
        <StatusPill value={props.value} color={currentColor} />
        <span className="status-pill-chevron" aria-hidden="true">
          <Icon name="chevron-down" size={12} />
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={listId}
              className="status-pill-menu"
              role="listbox"
              aria-label={props.ariaLabel}
              style={menuStyle}
              onKeyDown={handleMenuKeyDown}
            >
              {normalized.some((option) => option.group)
                ? [
                    ["todo", "To do"],
                    ["in_progress", "In progress"],
                    ["complete", "Complete"],
                    ["", "Other"],
                  ].map(([groupValue, groupLabel]) => {
                    const groupOptions = normalized.filter((option) => (option.group ?? "") === groupValue);
                    if (groupOptions.length === 0) return null;
                    return (
                      <div
                        key={groupValue || "other"}
                        className="status-pill-group"
                        role="group"
                        aria-label={groupLabel}
                      >
                        <span className="status-pill-group-label" aria-hidden="true">
                          {groupLabel}
                        </span>
                        {groupOptions.map((option) => renderOption(option))}
                      </div>
                    );
                  })
                : normalized.map((option) => renderOption(option))}
              {props.value ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="status-pill-option"
                  onClick={() => choose(null)}
                >
                  <span className="status-pill-clear">
                    <Icon name="x" size={12} /> Clear
                  </span>
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
