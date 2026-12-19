import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useUserAppPreferences } from "../userPreferences";
import { Icon } from "./Icon";

function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDisplay(value: Date | null): string {
  if (!value) return "Select date";
  return value.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function DateField(props: {
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  /** Keep focus in the current editor while using the picker (for inline mention menus). */
  preserveFocus?: boolean;
}) {
  const { weekStartsOn } = useUserAppPreferences();
  const selected = parseIsoDate(props.value);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(() => {
    const base = selected ?? new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const dialogId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  function openPicker() {
    if (props.disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = 286;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const openUp = window.innerHeight - rect.bottom < 360 && rect.top > 360;
      setMenuStyle(
        openUp
          ? { position: "fixed", left, bottom: window.innerHeight - rect.top + 6, width, zIndex: 220 }
          : { position: "fixed", left, top: rect.bottom + 6, width, zIndex: 220 },
      );
    }
    const base = selected ?? new Date();
    setCursor(new Date(base.getFullYear(), base.getMonth(), 1));
    setOpen((value) => !value);
  }

  function choose(date: Date) {
    props.onChange(toIsoDate(date));
    setOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const startOffset = (new Date(year, month, 1).getDay() - weekStartsOn + 7) % 7;
  const cells = Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - startOffset + index));
  const todayIso = toIsoDate(new Date());
  const monthLabel = cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const displayText = selected ? formatDisplay(selected) : props.value || "Select date";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`date-field-trigger${props.className ? ` ${props.className}` : ""}${selected ? "" : " empty"}`}
        aria-label={`${props.ariaLabel}: ${displayText}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        disabled={props.disabled}
        onMouseDown={props.preserveFocus ? (event) => event.preventDefault() : undefined}
        onClick={openPicker}
      >
        <Icon name="calendar" size={14} />
        <span>{displayText}</span>
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              id={dialogId}
              className="date-picker-popover"
              role="dialog"
              aria-label={`${props.ariaLabel} calendar`}
              style={menuStyle}
              onMouseDown={props.preserveFocus ? (event) => event.preventDefault() : undefined}
            >
              <div className="date-picker-header">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Previous month"
                  onClick={() => setCursor(new Date(year, month - 1, 1))}
                >
                  <Icon name="chevron-left" size={15} />
                </button>
                <strong>{monthLabel}</strong>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Next month"
                  onClick={() => setCursor(new Date(year, month + 1, 1))}
                >
                  <Icon name="chevron-right" size={15} />
                </button>
              </div>
              <div className="date-picker-weekdays" aria-hidden="true">
                {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]
                  .map((_, index, days) => days[(index + weekStartsOn) % 7])
                  .map((day) => (
                    <span key={day}>{day}</span>
                  ))}
              </div>
              <div className="date-picker-grid">
                {cells.map((date) => {
                  const iso = toIsoDate(date);
                  const inMonth = date.getMonth() === month;
                  const isSelected = iso === toIsoDate(selected ?? new Date(0));
                  const isToday = iso === todayIso;
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={`date-picker-day${inMonth ? "" : " outside"}${isSelected ? " selected" : ""}${isToday ? " today" : ""}`}
                      aria-label={date.toLocaleDateString("en-US", {
                        weekday: "long",
                        month: "long",
                        day: "numeric",
                        year: "numeric",
                      })}
                      aria-pressed={isSelected}
                      onClick={() => choose(date)}
                    >
                      {date.getDate()}
                    </button>
                  );
                })}
              </div>
              <div className="date-picker-footer">
                <button type="button" className="btn btn-sm" onClick={() => choose(new Date())}>
                  Today
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={!props.value}
                  onClick={() => {
                    props.onChange(null);
                    setOpen(false);
                  }}
                >
                  Clear
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>
                  Close
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
