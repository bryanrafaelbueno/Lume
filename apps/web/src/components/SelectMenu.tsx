import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";

export interface SelectMenuOption {
  value: string;
  label: string;
  icon?: IconName;
  description?: string;
}

export function SelectMenu(props: {
  id?: string;
  value: string;
  options: readonly SelectMenuOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const selectedIndex = Math.max(
    0,
    props.options.findIndex((option) => option.value === props.value),
  );
  const selected = props.options[selectedIndex] ?? null;
  const [activeIndex, setActiveIndex] = useState(selectedIndex);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const option = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[activeIndex];
    option?.focus();
  }, [open, activeIndex]);

  function openMenu(index = selectedIndex) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) {
      setOpenUp(window.innerHeight - rect.bottom < 280 && rect.top > 280);
    }
    setActiveIndex(Math.min(Math.max(0, index), Math.max(0, props.options.length - 1)));
    setOpen(true);
  }

  function choose(option: SelectMenuOption | null) {
    if (!option) return;
    props.onChange(option.value);
    setOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (props.disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu(event.key === "ArrowDown" ? selectedIndex : props.options.length - 1);
      } else {
        setActiveIndex((index) =>
          event.key === "ArrowDown" ? Math.min(props.options.length - 1, index + 1) : Math.max(0, index - 1),
        );
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) choose(props.options[activeIndex] ?? null);
      else openMenu();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const last = props.options.length - 1;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(last, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(last);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(props.options[activeIndex] ?? null);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div
      ref={wrapRef}
      className={`select-menu${props.className ? ` ${props.className}` : ""}${props.disabled ? " disabled" : ""}`}
    >
      <button
        ref={triggerRef}
        id={props.id}
        type="button"
        className={`select-menu-trigger${open ? " open" : ""}`}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={props.ariaLabel}
        disabled={props.disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
      >
        {selected?.icon ? (
          <span className="select-menu-trigger-icon" aria-hidden="true">
            <Icon name={selected.icon} size={15} />
          </span>
        ) : null}
        <span className="select-menu-trigger-value">{selected?.label ?? props.placeholder ?? "Select…"}</span>
        <span className={`select-menu-chevron${open ? " open" : ""}`} aria-hidden="true">
          <Icon name="chevron-down" size={14} />
        </span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={listId}
          className={`select-menu-popover${openUp ? " up" : ""}`}
          role="listbox"
          aria-label={props.ariaLabel}
          onKeyDown={handleMenuKeyDown}
        >
          {props.options.map((option, index) => {
            const isSelected = option.value === props.value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                className="select-menu-option"
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option)}
              >
                {option.icon ? (
                  <span className="select-menu-option-icon" aria-hidden="true">
                    <Icon name={option.icon} size={15} />
                  </span>
                ) : null}
                <span className="select-menu-option-text">
                  <span className="select-menu-option-label">{option.label}</span>
                  {option.description ? (
                    <span className="select-menu-option-description">{option.description}</span>
                  ) : null}
                </span>
                {isSelected ? (
                  <span className="select-menu-option-check" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
