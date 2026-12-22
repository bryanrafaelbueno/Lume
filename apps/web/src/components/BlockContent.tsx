import katex from "katex";
import "katex/dist/katex.min.css";
import { type CSSProperties, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Block } from "../types";
import { copyTextToClipboard } from "./clipboard";
import { Icon } from "./Icon";
import { Modal } from "./ui";

/** Renders a LaTeX expression safely with KaTeX and a readable fallback for invalid input. */
export function EquationDisplay(props: { expression: string; className?: string; emptyLabel?: string }) {
  const expression = props.expression.trim();
  const result = useMemo(() => {
    if (!expression) return { ok: false, html: "", error: "" };
    try {
      const html = katex.renderToString(expression, {
        displayMode: true,
        throwOnError: true,
        strict: "ignore",
        trust: false,
        output: "htmlAndMathml",
      });
      return { ok: true, html, error: "" };
    } catch (caught) {
      return {
        ok: false,
        html: "",
        error: caught instanceof Error ? caught.message : "Invalid LaTeX expression.",
      };
    }
  }, [expression]);
  if (!expression) {
    return (
      <span className="equation-empty small muted">
        {props.emptyLabel ?? "Type a LaTeX expression to see the preview."}
      </span>
    );
  }
  if (!result.ok) {
    return (
      <span className="equation-error" title={result.error}>
        Invalid LaTeX: <code>{expression}</code>
      </span>
    );
  }
  return (
    <div
      className={`equation-display${props.className ? ` ${props.className}` : ""}`}
      role="math"
      aria-label={`Rendered equation: ${expression}`}
      dangerouslySetInnerHTML={{ __html: result.html }}
    />
  );
}

export function CopyCodeButton(props: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost code-copy-btn"
      aria-label="Copy code"
      title="Copy code"
      onClick={() => {
        void copyTextToClipboard(props.text).then((ok) => {
          if (!ok) return;
          setCopied(true);
          if (timer.current !== null) window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      <Icon name={copied ? "check" : "copy"} size={13} />
      <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

const CODE_LANGUAGE_LABELS: Record<string, string> = {
  "plain text": "Plain text",
  plaintext: "Plain text",
  text: "Plain text",
  javascript: "JavaScript",
  js: "JavaScript",
  typescript: "TypeScript",
  ts: "TypeScript",
  jsx: "JSX",
  tsx: "TSX",
  python: "Python",
  py: "Python",
  json: "JSON",
  bash: "Bash",
  sh: "Bash",
  shell: "Shell",
  sql: "SQL",
  html: "HTML",
  css: "CSS",
  markdown: "Markdown",
  md: "Markdown",
  java: "Java",
  c: "C",
  cpp: "C++",
  "c++": "C++",
  csharp: "C#",
  "c#": "C#",
  go: "Go",
  rust: "Rust",
  ruby: "Ruby",
  php: "PHP",
  swift: "Swift",
  kotlin: "Kotlin",
  yaml: "YAML",
  yml: "YAML",
  dockerfile: "Dockerfile",
  graphql: "GraphQL",
  xml: "XML",
};

export function codeLanguageLabel(value?: string): string {
  const normalized = (value ?? "").trim().toLowerCase();
  if (!normalized) return "Plain text";
  return (
    CODE_LANGUAGE_LABELS[normalized] ??
    normalized.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
  );
}

export function CodeBlockDisplay(props: { code: string; language?: string; style?: CSSProperties }) {
  return (
    <div className="code-block rich-code-block" style={props.style}>
      <div className="code-block-header">
        <span className="code-block-language">
          <Icon name="code" size={13} /> {codeLanguageLabel(props.language)}
        </span>
        <CopyCodeButton text={props.code} />
      </div>
      <pre>
        <code>{props.code}</code>
      </pre>
    </div>
  );
}

export function linkHost(url: string): string {
  try {
    const parsed = new URL(url, "https://lume.local");
    if (url.startsWith("/")) return "Lume";
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function normalizeLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return trimmed;
  } catch {
    return null;
  }
  return null;
}

export function linkDisplayTitle(url: string, explicit?: unknown): string {
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim();
  try {
    const parsed = new URL(url, "https://lume.local");
    if (!url.startsWith("/")) {
      const segment = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? "");
      const cleaned = segment
        .replace(/\.(html?|php|aspx?)$/i, "")
        .replace(/[-_]+/g, " ")
        .trim();
      if (cleaned && cleaned.length <= 80) {
        return cleaned.replace(/\b\w/g, (letter) => letter.toUpperCase());
      }
      return parsed.hostname.replace(/^www\./, "") || url;
    }
  } catch {
    return url;
  }
  return url;
}

/**
 * Maps supported providers to privacy-friendly embed URLs. Returns null for
 * arbitrary sites so the UI can fall back to a readable link card.
 */
export function resolveEmbedUrl(rawUrl: string, options: { videoOnly?: boolean } = {}): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    if (/^[A-Za-z0-9_-]{6,}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
  }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    let id = "";
    if (url.pathname === "/watch") id = url.searchParams.get("v") ?? "";
    else if (/^\/(?:embed|shorts|live)\//.test(url.pathname)) id = url.pathname.split("/")[2] ?? "";
    if (/^[A-Za-z0-9_-]{6,}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = host === "player.vimeo.com" ? parts[1] : parts[0];
    if (id && /^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
  }
  if (options.videoOnly) return null;
  if (host === "loom.com") {
    const id = url.pathname.split("/").filter(Boolean)[1];
    if (id && /^[A-Za-z0-9]+$/.test(id)) return `https://www.loom.com/embed/${id}`;
  }
  if (host === "figma.com" && /^\/(?:file|design|proto|board)\//.test(url.pathname)) {
    return `https://www.figma.com/embed?embed_host=lume&url=${encodeURIComponent(url.toString())}`;
  }
  if (host === "docs.google.com") {
    const match = /^\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]+)/.exec(url.pathname);
    if (match) return `https://docs.google.com/${match[1]}/d/${match[2]}/preview`;
  }
  if (host === "drive.google.com") {
    const match = /\/file\/d\/([A-Za-z0-9_-]+)/.exec(url.pathname) ?? /[?&]id=([A-Za-z0-9_-]+)/.exec(url.search);
    if (match) return `https://drive.google.com/file/d/${match[1]}/preview`;
  }
  if (host === "open.spotify.com") {
    const match = /^\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/.exec(url.pathname);
    if (match) return `https://open.spotify.com/embed/${match[1]}/${match[2]}`;
  }
  if (host === "codepen.io") {
    const match = /^\/([^/]+)\/(?:pen|full)\/([A-Za-z0-9]+)/.exec(url.pathname);
    if (match) return `https://codepen.io/${match[1]}/embed/${match[2]}`;
  }
  return null;
}

export function MediaEmbedFrame(props: { src: string; title: string }) {
  return (
    <div className="media-embed-frame">
      <iframe
        src={props.src}
        title={props.title}
        loading="lazy"
        allowFullScreen
        allow="encrypted-media; picture-in-picture; fullscreen"
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}

export function MediaFileCard(props: { url: string; name: string; kind?: "file" | "pdf"; style?: CSSProperties }) {
  const host = linkHost(props.url);
  const label = props.name.trim() || (props.kind === "pdf" ? "PDF document" : "File attachment");
  const openLabel = `Open ${label}`;
  return (
    <div className="media-file-card" style={props.style}>
      <span className="media-file-icon" aria-hidden="true">
        <Icon name={props.kind === "pdf" ? "file" : "paperclip"} size={18} />
      </span>
      <div className="media-file-info">
        <div className="media-file-name">{label}</div>
        {host ? <div className="small muted">{host}</div> : null}
      </div>
      <a
        className="btn btn-sm media-file-open"
        href={props.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={openLabel}
      >
        <Icon name={props.kind === "pdf" ? "file" : "download"} size={14} /> Open
      </a>
    </div>
  );
}

export function PdfPreview(props: { url: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pdf-preview-wrap">
      <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <Icon name="file" size={14} /> {open ? "Hide PDF preview" : "Preview PDF"}
      </button>
      {open ? (
        <iframe
          className="pdf-preview-frame"
          title={`PDF preview: ${props.name || "PDF"}`}
          src={props.url}
          loading="lazy"
        />
      ) : null}
    </div>
  );
}

export function PublicMediaBlock(props: { block: Block; style?: CSSProperties }) {
  const { block } = props;
  const url = typeof block.content.url === "string" ? block.content.url.trim() : "";
  const caption = typeof block.content.caption === "string" ? block.content.caption.trim() : "";
  if (!url) return null;
  if (block.type === "video") {
    const embed = resolveEmbedUrl(url, { videoOnly: true });
    return (
      <figure className="public-media-figure" style={props.style}>
        {embed ? (
          <MediaEmbedFrame src={embed} title={caption || "Embedded video"} />
        ) : (
          <video className="public-media-player" controls preload="metadata" src={url} aria-label={caption || "Video"}>
            Your browser cannot play this video. Open the file instead.
          </video>
        )}
        {caption ? <figcaption className="small">{caption}</figcaption> : null}
      </figure>
    );
  }
  if (block.type === "audio") {
    return (
      <figure className="public-media-figure" style={props.style}>
        <div className="media-audio-card">
          <span className="media-file-icon" aria-hidden="true">
            <Icon name="audio" size={18} />
          </span>
          <audio className="public-media-player" controls preload="metadata" src={url} aria-label={caption || "Audio"}>
            Your browser cannot play this audio.
          </audio>
        </div>
        {caption ? <figcaption className="small">{caption}</figcaption> : null}
      </figure>
    );
  }
  if (block.type === "file" || block.type === "pdf") {
    return (
      <figure className="public-media-figure" style={props.style}>
        <MediaFileCard url={url} name={caption} kind={block.type} />
        {block.type === "pdf" ? <PdfPreview url={url} name={caption} /> : null}
      </figure>
    );
  }
  return null;
}

function linkKindLabel(type: string): string {
  if (type === "embed") return "embed";
  if (type === "link_preview") return "link preview";
  return "bookmark";
}

export function LinkBlock(props: {
  block: Block;
  editable?: boolean;
  style?: CSSProperties;
  onUpdate?: (patch: { content?: Record<string, unknown> }) => void;
}) {
  const { block } = props;
  const editable = Boolean(props.editable && props.onUpdate);
  const url = typeof block.content.url === "string" ? block.content.url.trim() : "";
  const title = linkDisplayTitle(url, block.content.title);
  const description = typeof block.content.description === "string" ? block.content.description.trim() : "";
  const host = linkHost(url);
  const kind = linkKindLabel(block.type);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [urlDraft, setUrlDraft] = useState(url);
  const [titleDraft, setTitleDraft] = useState(typeof block.content.title === "string" ? block.content.title : "");
  const [descriptionDraft, setDescriptionDraft] = useState(description);
  const [error, setError] = useState<string | null>(null);
  const [inlineUrl, setInlineUrl] = useState("");
  const [inlineTitle, setInlineTitle] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const urlId = useId();
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!active) return;
    const onPointerDown = (event: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(event.target as Node)) setActive(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActive(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [active]);

  function openEditor() {
    setUrlDraft(url);
    setTitleDraft(typeof block.content.title === "string" ? block.content.title : "");
    setDescriptionDraft(description);
    setError(null);
    setOpen(true);
  }

  function save() {
    const normalized = normalizeLinkUrl(urlDraft);
    if (!normalized) {
      setError("Enter a valid http:// or https:// link.");
      return;
    }
    props.onUpdate?.({
      content: {
        url: normalized,
        title: titleDraft.trim(),
        description: descriptionDraft.trim(),
      },
    });
    setOpen(false);
  }

  function submitInline() {
    const normalized = normalizeLinkUrl(inlineUrl);
    if (!normalized) {
      setInlineError("Enter a valid http:// or https:// link.");
      return;
    }
    props.onUpdate?.({
      content: { url: normalized, title: inlineTitle.trim(), description: "" },
    });
    setInlineUrl("");
    setInlineTitle("");
    setInlineError(null);
  }

  if (!url) {
    if (!editable) {
      return (
        <div className="link-card link-card-empty" style={props.style}>
          <span className="media-file-icon" aria-hidden="true">
            <Icon name={block.type === "embed" ? "embed" : "link"} size={18} />
          </span>
          <div className="link-card-body">
            <div className="link-card-title">No link yet</div>
            <div className="link-card-description">This block does not have a URL.</div>
          </div>
        </div>
      );
    }
    return (
      <div className="link-block-editor" style={props.style}>
        <div className="link-editor-heading">
          <Icon name={block.type === "embed" ? "embed" : "bookmark"} size={15} />
          <span>{block.type === "embed" ? "Embed a link" : "Add a bookmark"}</span>
        </div>
        <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="field" style={{ flex: "2 1 260px", marginBottom: 0 }}>
            <label className="label" htmlFor={`${urlId}-inline`}>
              Link URL
            </label>
            <input
              id={`${urlId}-inline`}
              className="input input-sm"
              aria-label={block.type === "embed" ? "Embed URL" : "Bookmark URL"}
              placeholder="https://example.com/article"
              value={inlineUrl}
              onChange={(event) => {
                setInlineUrl(event.target.value);
                if (inlineError) setInlineError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitInline();
                }
              }}
            />
          </div>
          <div className="field" style={{ flex: "1 1 200px", marginBottom: 0 }}>
            <label className="label" htmlFor={`${titleId}-inline`}>
              Title
            </label>
            <input
              id={`${titleId}-inline`}
              className="input input-sm"
              aria-label="Link title"
              placeholder="Optional title"
              value={inlineTitle}
              onChange={(event) => setInlineTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitInline();
                }
              }}
            />
          </div>
          <button type="button" className="btn btn-sm btn-primary" onClick={submitInline}>
            {block.type === "embed" ? "Embed link" : "Add link"}
          </button>
        </div>
        {inlineError ? (
          <p className="small" role="alert" style={{ color: "var(--color-danger-fg)", margin: "6px 0 0" }}>
            {inlineError}
          </p>
        ) : (
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            {block.type === "embed"
              ? "YouTube, Vimeo, Figma, Google Docs, Loom, Spotify and CodePen links embed inline. Other links show a card."
              : "Paste any web link and we will show a clean preview card."}
          </p>
        )}
      </div>
    );
  }

  const embedSrc = block.type === "embed" ? resolveEmbedUrl(url) : null;
  const showModal =
    editable && open ? (
      <Modal
        title={`Edit ${kind}`}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={save}>
              Save link
            </button>
          </>
        }
      >
        <div className="field">
          <label className="label" htmlFor={urlId}>
            Link URL
          </label>
          <input
            id={urlId}
            className="input"
            placeholder="https://example.com/article"
            value={urlDraft}
            onChange={(event) => {
              setUrlDraft(event.target.value);
              if (error) setError(null);
            }}
          />
        </div>
        <div className="field">
          <label className="label" htmlFor={titleId}>
            Title
          </label>
          <input
            id={titleId}
            className="input"
            placeholder="Shown on the card"
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label className="label" htmlFor={descriptionId}>
            Description
          </label>
          <textarea
            id={descriptionId}
            className="input"
            rows={3}
            placeholder="Optional summary shown below the title"
            value={descriptionDraft}
            onChange={(event) => setDescriptionDraft(event.target.value)}
          />
        </div>
        {error ? (
          <p className="small" role="alert" style={{ color: "var(--color-danger-fg)", margin: "8px 0 0" }}>
            {error}
          </p>
        ) : null}
      </Modal>
    ) : null;

  if (block.type === "embed" && embedSrc) {
    return (
      <>
        <div className="link-embed-shell" style={props.style}>
          <div className="link-embed-bar">
            <span className="small muted link-embed-source">
              <Icon name="embed" size={13} /> {host || "Embedded content"}
            </span>
            <div className="row" style={{ gap: 6 }}>
              <a className="btn btn-sm btn-ghost" href={url} target="_blank" rel="noopener noreferrer">
                <Icon name="external-link" size={13} /> Open
              </a>
              {editable ? (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Edit embed"
                  title="Edit embed"
                  onClick={openEditor}
                >
                  <Icon name="pencil" size={14} />
                </button>
              ) : null}
            </div>
          </div>
          <MediaEmbedFrame src={embedSrc} title={title || `Embedded content from ${host}`} />
        </div>
        {showModal}
      </>
    );
  }

  return (
    <>
      <div
        ref={cardRef}
        className={`link-card block-bookmark${block.type === "embed" ? " link-card-embed-fallback" : ""}${
          active ? " is-active" : ""
        }`}
        style={props.style}
        onPointerDown={(event) => {
          if (!editable) return;
          if ((event.target as HTMLElement).closest("a, button")) return;
          setActive(true);
        }}
      >
        <span className="link-card-icon" aria-hidden="true">
          <Icon
            name={block.type === "embed" ? "embed" : block.type === "link_preview" ? "link" : "bookmark"}
            size={18}
          />
        </span>
        <div className="link-card-body">
          <div className="link-card-site">{host || "Link"}</div>
          <a className="link-card-title" href={url} target="_blank" rel="noopener noreferrer">
            {title}
          </a>
          {description ? <div className="link-card-description">{description}</div> : null}
          {block.type === "embed" && !embedSrc ? (
            <div className="link-card-description">Inline preview is not available for this site.</div>
          ) : null}
          <span className="link-card-url">{url}</span>
        </div>
        {editable ? (
          <button
            type="button"
            className="icon-btn link-card-edit"
            aria-label={`Edit ${kind}`}
            title={`Edit ${kind}`}
            onClick={openEditor}
          >
            <Icon name="pencil" size={14} />
          </button>
        ) : (
          <a
            className="icon-btn link-card-open"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${title}`}
            title="Open link"
          >
            <Icon name="external-link" size={14} />
          </a>
        )}
      </div>
      {showModal}
    </>
  );
}

export function MediaCaption(props: { children: ReactNode }) {
  return <figcaption className="media-caption">{props.children}</figcaption>;
}
