import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { composerShortcutHint, isComposerSendShortcut, useUserAppPreferences } from "../userPreferences";
import { Icon } from "./Icon";
import { MarkdownView } from "./MarkdownView";
import { EmptyState, errorMessage, Spinner, useToast } from "./ui";

interface DrawerMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Array<{ pageId: string; title: string; snippet?: string }>;
  createdAt: string;
}

const QUICK_PROMPTS = [
  "Rewrite this page in Markdown with clear headings, sections and bullet points.",
  "Add a new section with the topics I should cover.",
  "Turn this page into a checklist with Markdown checkboxes.",
];

function stripMarkdownFence(content: string): string {
  const trimmed = content.trim();
  const match = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

export function PageAiDrawer(props: {
  pageId: string;
  workspaceId: string;
  pageTitle: string;
  canEdit: boolean;
  initialQuestion?: string;
  autoSend?: boolean;
  onClose: () => void;
  onApplied: () => Promise<void> | void;
}) {
  const { notify } = useToast();
  const { enterForNewLine } = useUserAppPreferences();
  const [messages, setMessages] = useState<DrawerMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const initialSentRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const element = listRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages, asking]);

  async function send(textOverride?: string) {
    const trimmed = (textOverride ?? question).trim();
    if (!trimmed || asking) return;
    setError(null);
    setQuestion("");
    setMessages((current) => [
      ...current,
      {
        id: `tmp-${Date.now()}`,
        role: "user",
        content: trimmed,
        citations: [],
        createdAt: new Date().toISOString(),
      },
    ]);
    setAsking(true);
    try {
      const response = await api.post<{
        sessionId: string;
        message: {
          id: string;
          content: string;
          citations: Array<{ pageId: string; title: string; snippet?: string }>;
          createdAt: string;
        };
      }>(`/api/workspaces/${props.workspaceId}/ai/chat`, {
        sessionId,
        message: trimmed,
        pageId: props.pageId,
        mode: "page_edit",
        useConnectors: true,
      });
      setSessionId(response.sessionId);
      setMessages((current) => [
        ...current,
        {
          id: response.message.id,
          role: "assistant",
          content: response.message.content,
          citations: response.message.citations ?? [],
          createdAt: response.message.createdAt,
        },
      ]);
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
    } finally {
      setAsking(false);
    }
  }

  useEffect(() => {
    if (!props.autoSend || !props.initialQuestion || initialSentRef.current) return;
    initialSentRef.current = true;
    void send(props.initialQuestion);
  }, [props.autoSend, props.initialQuestion]);

  async function applyToPage(message: DrawerMessage, mode: "replace" | "append") {
    const key = `${message.id}:${mode}`;
    if (applying) return;
    setError(null);
    setApplying(key);
    try {
      await api.post(`/api/pages/${props.pageId}/ai/apply`, {
        markdown: stripMarkdownFence(message.content),
        mode,
      });
      notify(mode === "replace" ? "Page content replaced." : "Content added to the page.");
      await props.onApplied();
    } catch (caught) {
      const detail = errorMessage(caught);
      setError(detail);
      notify(detail, "error");
    } finally {
      setApplying(null);
    }
  }

  return (
    <aside className="ai-drawer" aria-label="Edit page with AI">
      <header className="ai-drawer-header">
        <div style={{ minWidth: 0 }}>
          <h2>Edit with AI</h2>
          <p
            className="small"
            style={{ margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {props.pageTitle || "Untitled page"}
          </p>
        </div>
        <button type="button" className="icon-btn" aria-label="Close AI panel" onClick={props.onClose}>
          <Icon name="x" size={16} />
        </button>
      </header>
      <div className="ai-drawer-body" ref={listRef}>
        {props.autoSend ? (
          <div className="banner" style={{ marginBottom: 10 }}>
            Review the generated Markdown below, then choose <strong>Replace page</strong> to apply it. The page stays
            unchanged until you apply.
          </div>
        ) : null}
        {messages.length === 0 ? (
          <EmptyState
            title="Edit this page with AI"
            hint="Ask for a rewrite, new sections, topics or Markdown. This page and connected apps such as GitHub and Google Drive are included as context. Apply an answer to replace or extend the whole page."
          />
        ) : (
          messages.map((message) => (
            <article key={message.id} className={`ai-drawer-message ${message.role}`}>
              <div className="comment-meta">
                <strong>{message.role === "user" ? "You" : "Lume AI"}</strong>
                <span>{formatDate(message.createdAt)}</span>
              </div>
              {message.role === "assistant" ? (
                <MarkdownView content={message.content} className="ai-drawer-content" />
              ) : (
                <div className="ai-drawer-content">{message.content}</div>
              )}
              {message.citations.length > 0 ? (
                <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }}>
                  {message.citations.map((citation, index) =>
                    citation.pageId.startsWith("connector:") ? (
                      <span key={`${citation.pageId}-${index}`} className="chip" title={citation.snippet}>
                        <Icon name="plug" size={12} /> {citation.title}
                      </span>
                    ) : (
                      <Link key={`${citation.pageId}-${index}`} className="chip" to={`/app/page/${citation.pageId}`}>
                        <Icon name="file-text" size={12} /> {citation.title}
                      </Link>
                    ),
                  )}
                </div>
              ) : null}
              {message.role === "assistant" ? (
                <div className="row" style={{ marginTop: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!props.canEdit || Boolean(applying)}
                    onClick={() => void applyToPage(message, "replace")}
                  >
                    {applying === `${message.id}:replace` ? <Spinner /> : <Icon name="refresh" size={13} />} Replace
                    page
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!props.canEdit || Boolean(applying)}
                    onClick={() => void applyToPage(message, "append")}
                  >
                    {applying === `${message.id}:append` ? <Spinner /> : <Icon name="plus" size={13} />} Add to page
                  </button>
                </div>
              ) : null}
            </article>
          ))
        )}
        {asking ? (
          <div className="ai-drawer-thinking">
            <Spinner /> Lume AI is writing…
          </div>
        ) : null}
      </div>
      {error ? (
        <div className="ai-drawer-error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="ai-drawer-quick">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="chip ai-drawer-chip"
            onClick={() => {
              setQuestion(prompt);
              inputRef.current?.focus();
            }}
          >
            {prompt}
          </button>
        ))}
      </div>
      <div className="ai-drawer-composer">
        <textarea
          ref={inputRef}
          className="textarea"
          rows={3}
          aria-label="Ask AI to edit this page"
          placeholder={`Ask AI to rewrite this page, add sections or use connected apps… (${composerShortcutHint(enterForNewLine)})`}
          value={question}
          disabled={asking}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (isComposerSendShortcut(event, enterForNewLine)) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="button"
          className="btn btn-primary"
          aria-label="Send"
          disabled={!question.trim() || asking}
          onClick={() => void send()}
        >
          {asking ? <Spinner /> : <Icon name="send" size={14} />} Send
        </button>
      </div>
      {!props.canEdit ? <p className="small ai-drawer-hint">You have read-only access to this page.</p> : null}
    </aside>
  );
}
