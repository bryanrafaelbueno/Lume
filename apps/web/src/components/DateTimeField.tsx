import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useUserAppPreferences } from "../userPreferences";
import { Icon } from "./Icon";
import { SelectMenu, type SelectMenuOption } from "./SelectMenu";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function parseDateTime(value: string | null | undefined): { date: string | null; hour: string; minute: string } {
  if (!value) return { date: null, hour: "09", minute: "00" };
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value);
  if (!match) return { date: null, hour: "09", minute: "00" };
  return { date: match[1] ?? null, hour: match[2] ?? "09", minute: match[3] ?? "00" };
}

function parseTime(value: string | null | undefined): { hour: string; minute: string } {
  const match = value ? /^(\d{2}):(\d{2})/.exec(value) : null;
  return { hour: match?.[1] ?? "09", minute: match?.[2] ?? "00" };
}

function parseIsoDate(value: string | null): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const HOUR_OPTIONS: SelectMenuOption[] = Array.from({ length: 24 }, (_, index) => ({
  value: pad(index),
  label: pad(index),
  icon: "clock",
}));
const MINUTE_OPTIONS: SelectMenuOption[] = Array.from({ length: 60 }, (_, index) => ({
  value: pad(index),
  label: pad(index),
  icon: "clock",
}));

export function DateTimeField(props: {
  id?: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  mode?: "datetime" | "time";
  className?: string;
}) {
  const { weekStartsOn } = useUserAppPreferences();
  const mode = props.mode ?? "datetime";
  const initialTime = mode === "time" ? parseTime(props.value) : parseDateTime(props.value);
  const [open, setOpen] = useState(false);
  const [draftDate, setDraftDate] = useState<string | null>(
    mode === "datetime" ? parseDateTime(props.value).date : null,
  );
  const [hour, setHour] = useState(initialTime.hour);
  const [minute, setMinute] = useState(initialTime.minute);
  const [cursor, setCursor] = useState(() => {
    const base = parseIsoDate(parseDateTime(props.value).date) ?? new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({});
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

  const parsedDate = parseDateTime(props.value);
  const selectedDate = mode === "datetime" ? parsedDate.date : null;
  const displayText =
    mode === "time"
      ? props.value || "Select time"
      : selectedDate
        ? `${new Date(`${selectedDate}T00:00:00`).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}, ${parsedDate.hour}:${parsedDate.minute}`
        : "Select date and time";

  function openPicker() {
    if (props.disabled) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = mode === "time" ? 230 : 294;
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      const openUp = window.innerHeight - rect.bottom < 420 && rect.top > 420;
      setPopoverStyle(
        openUp
          ? { position: "fixed", left, bottom: window.innerHeight - rect.top + 6, width, zIndex: 220 }
          : { position: "fixed", left, top: rect.bottom + 6, width, zIndex: 220 },
      );
    }
    if (mode === "time") {
      const time = parseTime(props.value);
      setHour(time.hour);
      setMinute(time.minute);
    } else {
      const parsed = parseDateTime(props.value);
      setDraftDate(parsed.date);
      setHour(parsed.hour);
      setMinute(parsed.minute);
      const base = parseIsoDate(parsed.date) ?? new Date();
      setCursor(new Date(base.getFullYear(), base.getMonth(), 1));
    }
    setOpen((value) => !value);
  }

  function emitTime(nextHour: string, nextMinute: string) {
    if (mode === "time") {
      props.onChange(`${nextHour}:${nextMinute}`);
      return;
    }
    if (draftDate) props.onChange(`${draftDate}T${nextHour}:${nextMinute}`);
  }

  function chooseDate(date: Date) {
    const iso = toIsoDate(date);
    setDraftDate(iso);
    props.onChange(`${iso}T${hour}:${minute}`);
  }

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const startOffset = (new Date(year, month, 1).getDay() - weekStartsOn + 7) % 7;
  const cells = Array.from({ length: 42 }, (_, index) => new Date(year, month, 1 - startOffset + index));
  const todayIso = toIsoDate(new Date());
  const monthLabel = cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  return (
    <>
      <button
        ref={triggerRef}
        id={props.id}
        type="button"
        className={`date-field-trigger date-time-trigger${props.className ? ` ${props.className}` : ""}${props.value ? "" : " empty"}`}
        aria-label={`${props.ariaLabel}: ${displayText}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        disabled={props.disabled}
        onClick={openPicker}
      >
        <Icon name={mode === "time" ? "clock" : "calendar"} size={14} />
        <span>{displayText}</span>
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              id={dialogId}
              className="date-picker-popover date-time-popover"
              role="dialog"
              aria-label={`${props.ariaLabel} calendar`}
              style={popoverStyle}
            >
              {mode === "datetime" ? (
                <>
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
                      const isSelected = iso === draftDate;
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
                          onClick={() => chooseDate(date)}
                        >
                          {date.getDate()}
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}
              <div className="date-time-row">
                <div className="field">
                  <span className="label">Hour</span>
                  <SelectMenu
                    value={hour}
                    options={HOUR_OPTIONS}
                    ariaLabel={`${props.ariaLabel} hour`}
                    onChange={(value) => {
                      setHour(value);
                      emitTime(value, minute);
                    }}
                  />
                </div>
                <div className="field">
                  <span className="label">Minute</span>
                  <SelectMenu
                    value={minute}
                    options={MINUTE_OPTIONS}
                    ariaLabel={`${props.ariaLabel} minute`}
                    onChange={(value) => {
                      setMinute(value);
                      emitTime(hour, value);
                    }}
                  />
                </div>
              </div>
              <div className="date-picker-footer">
                {mode === "datetime" ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      const today = new Date();
                      const iso = toIsoDate(today);
                      setDraftDate(iso);
                      props.onChange(`${iso}T${hour}:${minute}`);
                    }}
                  >
                    Today
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={!props.value}
                  onClick={() => {
                    props.onChange("");
                    setOpen(false);
                  }}
                >
                  Clear
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setOpen(false)}>
                  Done
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
