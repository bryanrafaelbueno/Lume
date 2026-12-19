import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { brandIconProxyUrl, Icon, type IconName, PageIcon, parsePageIcon } from "./Icon";

export interface ToastMessage {
  id: number;
  text: string;
  kind: "info" | "error";
}

interface ToastContextValue {
  notify: (text: string, kind?: "info" | "error") => void;
}

const ToastContext = createContext<ToastContextValue>({ notify: () => undefined });

export function ToastProvider(props: { children: ReactNode }) {
  const [messages, setMessages] = useState<ToastMessage[]>([]);
  const counter = useRef(0);
  const notify = useCallback((text: string, kind: "info" | "error" = "info") => {
    counter.current += 1;
    const id = counter.current;
    setMessages((current) => [...current, { id, text, kind }]);
    window.setTimeout(() => setMessages((current) => current.filter((message) => message.id !== id)), 4500);
  }, []);
  return (
    <ToastContext.Provider value={{ notify }}>
      {props.children}
      <div className="toast-container" role="status" aria-live="polite">
        {messages.map((message) => (
          <div key={message.id} className={`toast${message.kind === "error" ? " toast-error" : ""}`}>
            {message.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptOptions {
  title: string;
  message?: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
}

interface DialogContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  prompt: (options: PromptOptions) => Promise<string | null>;
}

const DialogContext = createContext<DialogContextValue>({
  confirm: async () => false,
  prompt: async () => null,
});

export function DialogProvider(props: { children: ReactNode }) {
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (value: boolean) => void;
  } | null>(null);
  const [promptState, setPromptState] = useState<{
    options: PromptOptions;
    resolve: (value: string | null) => void;
    value: string;
  } | null>(null);
  const confirm = useCallback(
    (options: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmState({ options, resolve })),
    [],
  );
  const prompt = useCallback(
    (options: PromptOptions) =>
      new Promise<string | null>((resolve) => setPromptState({ options, resolve, value: options.defaultValue ?? "" })),
    [],
  );
  function finishConfirm(value: boolean) {
    confirmState?.resolve(value);
    setConfirmState(null);
  }
  function finishPrompt(value: string | null) {
    promptState?.resolve(value);
    setPromptState(null);
  }
  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {props.children}
      {confirmState ? (
        <ConfirmDialog
          title={confirmState.options.title}
          message={confirmState.options.message}
          confirmLabel={confirmState.options.confirmLabel}
          danger={confirmState.options.danger}
          onCancel={() => finishConfirm(false)}
          onConfirm={() => finishConfirm(true)}
        />
      ) : null}
      {promptState ? (
        <Modal
          title={promptState.options.title}
          onClose={() => finishPrompt(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => finishPrompt(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => finishPrompt(promptState.value.trim())}>
                {promptState.options.confirmLabel ?? "Save"}
              </button>
            </>
          }
        >
          {promptState.options.message ? <p style={{ marginBottom: 10 }}>{promptState.options.message}</p> : null}
          <div className="field">
            <label className="label" htmlFor="lume-dialog-prompt-input">
              {promptState.options.label ?? "Value"}
            </label>
            <input
              id="lume-dialog-prompt-input"
              className="input"
              autoFocus
              aria-label={promptState.options.label ?? promptState.options.title}
              placeholder={promptState.options.placeholder}
              value={promptState.value}
              onChange={(event) =>
                setPromptState((current) => (current ? { ...current, value: event.target.value } : current))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  finishPrompt(promptState.value.trim());
                }
              }}
            />
          </div>
        </Modal>
      ) : null}
    </DialogContext.Provider>
  );
}

export function useConfirm(): (options: ConfirmOptions) => Promise<boolean> {
  return useContext(DialogContext).confirm;
}

export function usePrompt(): (options: PromptOptions) => Promise<string | null> {
  return useContext(DialogContext).prompt;
}

export function IconHeading(props: {
  as?: "h1" | "h2" | "h3";
  icon: IconName;
  size?: number;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const Tag = props.as ?? "h2";
  return (
    <Tag className={`icon-heading${props.className ? ` ${props.className}` : ""}`} style={props.style}>
      <span className="icon-heading-icon" aria-hidden="true">
        <Icon name={props.icon} size={props.size ?? 18} />
      </span>
      <span>{props.children}</span>
    </Tag>
  );
}

export function Spinner() {
  return <span className="spinner" role="status" aria-label="Loading" />;
}

export function LoadingBlock(props: { label?: string }) {
  return (
    <div className="loading-block">
      <Spinner />
      <span>{props.label ?? "Loading…"}</span>
    </div>
  );
}

export function ErrorBanner(props: { message: string | null; onRetry?: () => void }) {
  if (!props.message) return null;
  return (
    <div className="banner banner-error" role="alert">
      <div className="row-between">
        <span>{props.message}</span>
        {props.onRetry ? (
          <button type="button" className="btn btn-sm" onClick={props.onRetry}>
            Try again
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function Avatar(props: {
  name: string;
  color?: string;
  icon?: string | null;
  size?: number;
  title?: string;
  className?: string;
}) {
  const initials =
    props.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?";
  const size = props.size ?? 26;
  const hasIcon = Boolean(props.icon);
  const parsed = hasIcon ? parsePageIcon(props.icon) : null;
  let iconContent: ReactNode = initials;
  if (parsed?.kind === "custom" && parsed.customFileId) {
    iconContent = (
      <img
        className="page-icon page-custom-icon avatar-image-icon"
        src={`/api/icons/file/${encodeURIComponent(parsed.customFileId)}`}
        width={size}
        height={size}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    );
  } else if (parsed?.kind === "brand" && parsed.brandUrl) {
    iconContent = (
      <img
        className="page-icon page-brand-icon avatar-image-icon"
        src={brandIconProxyUrl(parsed.brandUrl, parsed.tint)}
        width={size}
        height={size}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    );
  } else if (hasIcon) {
    iconContent = <PageIcon icon={props.icon} size={Math.max(12, Math.round(size * 0.62))} />;
  }
  return (
    <span
      className={`avatar${hasIcon ? " avatar-with-icon" : ""}${props.className ? ` ${props.className}` : ""}`}
      style={{
        background: hasIcon ? undefined : (props.color ?? "#2352D8"),
        width: size,
        height: size,
        fontSize: Math.max(9, size * 0.38),
      }}
      title={props.title ?? props.name}
      aria-hidden="true"
    >
      {iconContent}
    </span>
  );
}

export function Modal(props: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") onCloseRef.current();
      if (event.key === "Tab") {
        const focusable = ref.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0]!;
        const last = focusable[focusable.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey && (active === first || !ref.current?.contains(active))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    const previous = document.activeElement as HTMLElement | null;
    const preferred = ref.current?.querySelector<HTMLElement>("[data-autofocus]");
    const first = ref.current?.querySelector<HTMLElement>("input, textarea, select, button");
    (preferred ?? first)?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div
        className={`modal${props.wide ? " modal-wide" : ""}${props.className ? ` ${props.className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        ref={ref}
      >
        <div className="modal-header">
          <h2 style={{ fontSize: "var(--text-xl)" }}>{props.title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={props.onClose}>
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer ? <div className="modal-footer">{props.footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
}) {
  return (
    <Modal
      title={props.title}
      onClose={props.onCancel}
      footer={
        <>
          <button type="button" className="btn" onClick={props.onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={`btn ${props.danger ? "btn-danger" : "btn-primary"}`}
            onClick={props.onConfirm}
          >
            {props.confirmLabel ?? "Confirm"}
          </button>
        </>
      }
    >
      <p>{props.message}</p>
    </Modal>
  );
}

export function EmptyState(props: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <h3 style={{ fontSize: "var(--text-lg)", marginBottom: 6 }}>{props.title}</h3>
      {props.hint ? (
        <p className="muted" style={{ marginBottom: 12 }}>
          {props.hint}
        </p>
      ) : null}
      {props.action}
    </div>
  );
}

export function Toggle(props: { checked: boolean; onChange: (value: boolean) => void; label: string; id?: string }) {
  return (
    <label className="checkbox-row" htmlFor={props.id}>
      <input
        id={props.id}
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Unexpected error";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}
