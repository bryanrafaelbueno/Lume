import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon, PageIcon } from "./Icon";
import { MarkdownView } from "./MarkdownView";
import { EmptyState, errorMessage, LoadingBlock, Modal, Spinner, useToast } from "./ui";

const TABS = [
  ["chat", "Chat & Q&A"],
  ["writing", "Writing"],
  ["search", "Connected search"],
  ["meetings", "Meeting Notes"],
  ["agents", "Agents"],
  ["skills", "Skills"],
  ["connectors", "Connectors"],
  ["external", "External Agents"],
  ["usage", "Usage & policies"],
] as const;

interface Citation {
  pageId: string;
  title: string;
  snippet: string;
}

export function AiPage(props: { workspaceId: string }) {
  const [tab, setTab] = useState<string>("chat");
  const [configured, setConfigured] = useState<boolean | null>(null);
  useEffect(() => {
    api
      .get<{ configured: boolean }>(`/api/workspaces/${props.workspaceId}/ai/status`)
      .then((result) => setConfigured(result.configured))
      .catch(() => setConfigured(false));
  }, [props.workspaceId]);
  return (
    <div className="page-container">
      <div className="page-header">
        <div>
          <h1>Lume AI</h1>
          <p className="page-subtitle">
            Ask questions, draft content, search your connected apps and build agents with Lume AI.
          </p>
        </div>
        <span className={`badge ${configured ? "badge-success" : "badge-muted"}`}>
          {configured ? "AI ready" : "AI off"}
        </span>
      </div>
      {configured === false ? (
        <div className="banner" role="status" style={{ marginBottom: 14 }}>
          <Icon name="info" size={15} /> Lume AI is off. Enable it in <Link to="/app/settings">Settings, AI</Link> to
          use chat, writing and agents.
        </div>
      ) : null}
      <div className="tabs" role="tablist" aria-label="AI features">
        {TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`tab${tab === id ? " active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "chat" ? <ChatTab workspaceId={props.workspaceId} /> : null}
      {tab === "writing" ? <WritingTab workspaceId={props.workspaceId} /> : null}
      {tab === "search" ? <SearchTab workspaceId={props.workspaceId} /> : null}
      {tab === "meetings" ? <MeetingsTab workspaceId={props.workspaceId} /> : null}
      {tab === "agents" ? <AgentsTab workspaceId={props.workspaceId} /> : null}
      {tab === "skills" ? <SkillsTab workspaceId={props.workspaceId} /> : null}
      {tab === "connectors" ? <ConnectorsTab workspaceId={props.workspaceId} /> : null}
      {tab === "external" ? <ExternalAgentsTab workspaceId={props.workspaceId} /> : null}
      {tab === "usage" ? <UsageTab workspaceId={props.workspaceId} /> : null}
    </div>
  );
}

function WritingTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [action, setAction] = useState("improve");
  const [text, setText] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section className="card stack">
      <div className="row">
        <select
          className="select"
          style={{ width: "auto" }}
          aria-label="Writing action"
          value={action}
          onChange={(event) => setAction(event.target.value)}
        >
          <option value="improve">Improve</option>
          <option value="fix">Fix</option>
          <option value="summarize">Summarize</option>
          <option value="translate">Translate</option>
          <option value="tone">Adjust tone</option>
          <option value="continue">Continue</option>
        </select>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!text.trim() || busy}
          onClick={async () => {
            setBusy(true);
            setResult(null);
            try {
              const response = await api.post<{ text: string }>(`/api/workspaces/${props.workspaceId}/ai/write`, {
                action,
                text,
              });
              setResult(response.text);
            } catch (caught) {
              notify(errorMessage(caught), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? (
            <Spinner />
          ) : (
            <>
              <Icon name="sparkles" size={14} /> Generate
            </>
          )}
        </button>
      </div>
      <div className="field">
        <label className="label" htmlFor="ai-write-text">
          Text
        </label>
        <textarea
          id="ai-write-text"
          className="textarea"
          rows={6}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {result ? (
        <div className="panel">
          <div className="row-between" style={{ marginBottom: 6 }}>
            <strong>Result</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(result);
                notify("Copied.");
              }}
            >
              Copy
            </button>
          </div>
          <MarkdownView content={result} />
        </div>
      ) : null}
    </section>
  );
}

function ChatTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [sessions, setSessions] = useState<
    Array<{ id: string; title: string; agentId: string | null; updatedAt: string }>
  >([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<
    Array<{ id: string; role: string; content: string; citations: Citation[]; createdAt: string }>
  >([]);
  const [input, setInput] = useState("");
  const [agentId, setAgentId] = useState("");
  const [busy, setBusy] = useState(false);
  const loadSessions = useCallback(async () => {
    const [sessionResult, agentResult] = await Promise.all([
      api.get<{ sessions: typeof sessions }>(`/api/workspaces/${props.workspaceId}/ai/sessions`),
      api.get<{ agents: typeof agents }>(`/api/workspaces/${props.workspaceId}/ai/agents`),
    ]);
    setSessions(sessionResult.sessions);
    setAgents(agentResult.agents);
  }, [props.workspaceId]);
  useEffect(() => {
    void loadSessions().catch(() => undefined);
  }, [loadSessions]);
  async function openSession(id: string) {
    setSessionId(id);
    try {
      const result = await api.get<{ messages: typeof messages }>(`/api/ai/sessions/${id}/messages`);
      setMessages(result.messages);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function send() {
    if (!input.trim() || busy) return;
    setBusy(true);
    const text = input;
    setInput("");
    setMessages((current) => [
      ...current,
      {
        id: `tmp-${Date.now()}`,
        role: "user",
        content: text,
        citations: [],
        createdAt: new Date().toISOString(),
      },
    ]);
    try {
      const result = await api.post<{
        sessionId: string;
        message: { id: string; content: string; citations: Citation[]; createdAt: string };
      }>(`/api/workspaces/${props.workspaceId}/ai/chat`, {
        sessionId,
        message: text,
        ...(agentId ? { agentId } : {}),
      });
      setSessionId(result.sessionId);
      setMessages((current) => [
        ...current,
        {
          id: result.message.id,
          role: "assistant",
          content: result.message.content,
          citations: result.message.citations ?? [],
          createdAt: result.message.createdAt,
        },
      ]);
      await loadSessions();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid-2" style={{ gridTemplateColumns: "260px minmax(0,1fr)", alignItems: "start" }}>
      <aside className="card" style={{ padding: 0 }}>
        <div style={{ padding: 10 }}>
          <button
            type="button"
            className="btn btn-primary btn-block btn-sm"
            onClick={() => {
              setSessionId(null);
              setMessages([]);
            }}
          >
            <Icon name="plus" size={14} /> New conversation
          </button>
        </div>
        {sessions.map((session) => (
          <button
            key={session.id}
            type="button"
            className={`menu-item${session.id === sessionId ? " active" : ""}`}
            onClick={() => void openSession(session.id)}
          >
            <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{session.title}</span>
          </button>
        ))}
        {sessions.length === 0 ? (
          <p className="small" style={{ padding: 10 }}>
            No conversations yet.
          </p>
        ) : null}
      </aside>
      <section className="card stack">
        <div className="field" style={{ marginBottom: 0 }}>
          <div className="row">
            <label className="label" htmlFor="ai-agent">
              Agent
            </label>
            <select
              id="ai-agent"
              className="select"
              style={{ width: "auto" }}
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
            >
              <option value="">Personal AI (user permissions)</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  Agent: {agent.name}
                </option>
              ))}
            </select>
          </div>
          {agentId ? (
            <p className="small" style={{ margin: 0 }}>
              This agent only uses pages granted to it in the Agents tab (Page access).
            </p>
          ) : null}
        </div>
        <div className="stack" style={{ minHeight: 220, maxHeight: 440, overflowY: "auto" }}>
          {messages.length === 0 ? (
            <EmptyState
              title="Ask the workspace something"
              hint="Answers use only pages and sources you can access, with citations."
            />
          ) : null}
          {messages.map((message) => (
            <div
              key={message.id}
              className="comment"
              style={{
                background: message.role === "user" ? "var(--color-surface-sunken)" : "var(--color-accent-subtle)",
              }}
            >
              <div className="comment-meta">
                <strong>{message.role === "user" ? "You" : "Lume AI"}</strong>
                <span>{formatDate(message.createdAt)}</span>
              </div>
              {message.role === "assistant" ? (
                <MarkdownView content={message.content} />
              ) : (
                <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
              )}
              {message.citations?.length ? (
                <div className="row" style={{ marginTop: 8 }}>
                  {message.citations.map((citation) => (
                    <Link key={citation.pageId} className="chip" to={`/app/page/${citation.pageId}`}>
                      <Icon name="file-text" size={14} /> {citation.title}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          {busy ? <div className="small">Lume AI is responding…</div> : null}
        </div>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <textarea
            className="textarea"
            style={{ flex: 1, minHeight: 60 }}
            placeholder="Ask about your pages… (Enter sends, Shift+Enter adds a line break)"
            aria-label="Message to Lume AI"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!input.trim() || busy}
            onClick={() => void send()}
          >
            Send
          </button>
        </div>
      </section>
    </div>
  );
}

function SearchTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{
    answer: string;
    citations: Citation[];
    sources: Array<{ id: string; title: string; snippet: string; connector: string | null }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section className="card stack">
      <div className="row">
        <input
          className="input"
          style={{ flex: 1 }}
          placeholder="Ask with search across connected sources…"
          aria-label="AI search query"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-primary"
          disabled={!query.trim() || busy}
          onClick={async () => {
            setBusy(true);
            setResult(null);
            try {
              setResult(await api.post(`/api/workspaces/${props.workspaceId}/ai/search`, { query }));
            } catch (caught) {
              notify(errorMessage(caught), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Spinner /> : "Search with AI"}
        </button>
      </div>
      {result ? (
        <>
          <div className="panel">
            <strong>Answer</strong>
            <MarkdownView content={result.answer} />
          </div>
          <div>
            <strong>Sources</strong>
            <div className="stack" style={{ marginTop: 6 }}>
              {result.sources.map((source) => (
                <div key={source.id} className="item-row">
                  <div style={{ flex: 1 }}>
                    <strong>{source.title}</strong>
                    <div className="small">{source.snippet}</div>
                  </div>
                  {source.connector ? <span className="badge badge-muted">{source.connector}</span> : null}
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}

function MeetingsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [notes, setNotes] = useState<
    Array<{
      id: string;
      title: string;
      pageId: string | null;
      status: string;
      summary: string;
      createdAt: string;
    }>
  >([]);
  const [title, setTitle] = useState("");
  const [transcript, setTranscript] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setNotes(
      (await api.get<{ meetingNotes: typeof notes }>(`/api/workspaces/${props.workspaceId}/ai/meeting-notes`))
        .meetingNotes,
    );
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New meeting note</h2>
        <div className="field">
          <label className="label" htmlFor="meet-title">
            Title
          </label>
          <input id="meet-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="meet-transcript">
            Transcript (or upload audio via API)
          </label>
          <textarea
            id="meet-transcript"
            className="textarea"
            rows={5}
            value={transcript}
            onChange={(event) => setTranscript(event.target.value)}
            placeholder="Paste the meeting transcript…"
          />
        </div>
        <label className="checkbox-row" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> I confirm
          that participants consented to recording/transcription
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!title.trim() || !transcript.trim() || !consent || busy}
          onClick={async () => {
            setBusy(true);
            try {
              const _result = await api.post<{ meetingNote: { pageId: string } }>(
                `/api/workspaces/${props.workspaceId}/ai/meeting-notes`,
                { title, transcript, consent },
              );
              notify("Meeting note created.");
              setTitle("");
              setTranscript("");
              setConsent(false);
              await load();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Spinner /> : "Generate summary and page"}
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Saved notes</h2>
        {notes.length === 0 ? (
          <p className="small">No notes yet.</p>
        ) : (
          notes.map((note) => (
            <div key={note.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{note.title}</strong>
                <div className="small">
                  {formatDate(note.createdAt)} · {note.status}
                </div>
                <p className="small" style={{ whiteSpace: "pre-wrap" }}>
                  {note.summary.slice(0, 260)}
                </p>
              </div>
              {note.pageId ? (
                <Link className="btn btn-sm" to={`/app/page/${note.pageId}`}>
                  Open page
                </Link>
              ) : null}
            </div>
          ))
        )}
      </section>
    </div>
  );
}

const GRANT_LEVELS: Array<[string, string]> = [
  ["view", "Can view"],
  ["comment", "Can comment"],
  ["edit", "Can edit"],
  ["full", "Full access"],
];

interface AgentPageGrant {
  id: string;
  pageId: string;
  level: string;
  title: string | null;
  icon?: string | null;
}

function AgentAccessModal(props: { workspaceId: string; agent: { id: string; name: string }; onClose: () => void }) {
  const { notify } = useToast();
  const [grants, setGrants] = useState<AgentPageGrant[]>([]);
  const [pages, setPages] = useState<Array<{ id: string; title: string; icon: string | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [level, setLevel] = useState("view");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [grantResult, pageResult] = await Promise.all([
        api.get<{ grants: AgentPageGrant[] }>(`/api/ai/agents/${props.agent.id}/grants`),
        api.get<{ pages: Array<{ id: string; title: string; icon: string | null }> }>(
          `/api/workspaces/${props.workspaceId}/pages`,
        ),
      ]);
      setGrants(grantResult.grants);
      setPages(
        pageResult.pages.map((page) => ({
          id: page.id,
          title: page.title || "Untitled",
          icon: page.icon ?? null,
        })),
      );
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [notify, props.agent.id, props.workspaceId]);
  useEffect(() => {
    void load();
  }, [load]);
  const grantedIds = new Set(grants.map((grant) => grant.pageId));
  const normalizedQuery = query.trim().toLowerCase();
  const available = pages.filter((page) => {
    if (grantedIds.has(page.id)) return false;
    return !normalizedQuery || page.title.toLowerCase().includes(normalizedQuery);
  });
  async function grantPages(pageIds: string[]) {
    if (pageIds.length === 0 || busy) return;
    setBusy(true);
    try {
      for (const pageId of pageIds) {
        await api.post(`/api/ai/agents/${props.agent.id}/grants`, { pageId, level });
      }
      setSelected([]);
      setQuery("");
      notify(pageIds.length === 1 ? "Page access granted." : "Page access granted to selected pages.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  async function updateGrant(grant: AgentPageGrant, nextLevel: string) {
    try {
      await api.post(`/api/ai/agents/${props.agent.id}/grants`, { pageId: grant.pageId, level: nextLevel });
      await load();
      notify("Agent permission updated.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
      await load();
    }
  }
  async function removeGrant(grant: AgentPageGrant) {
    try {
      await api.delete(`/api/ai/agents/${props.agent.id}/grants/${grant.id}`);
      await load();
      notify("Agent permission removed.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <Modal title={`Page access for ${props.agent.name}`} onClose={props.onClose} wide>
      <div className="stack">
        <p className="small" style={{ margin: 0 }}>
          This agent only uses the pages granted here. It does not inherit permissions from its creator or from the
          people chatting with it.
        </p>
        <section>
          <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Granted pages ({grants.length})</h3>
          {loading ? (
            <LoadingBlock />
          ) : grants.length === 0 ? (
            <p className="small" style={{ margin: 0 }}>
              No pages granted yet. Choose pages below to give this agent access.
            </p>
          ) : (
            <div className="stack" style={{ gap: 0 }}>
              {grants.map((grant) => (
                <div key={grant.id} className="item-row agent-grant-row">
                  <span className="agent-grant-page">
                    <PageIcon icon={grant.icon} size={18} />
                    <strong>{grant.title || "Untitled"}</strong>
                  </span>
                  <select
                    className="select input-sm"
                    style={{ width: "auto" }}
                    aria-label={`Permission for ${grant.title || "Untitled"}`}
                    value={grant.level}
                    onChange={(event) => void updateGrant(grant, event.target.value)}
                  >
                    {GRANT_LEVELS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`Remove access to ${grant.title || "Untitled"}`}
                    onClick={() => void removeGrant(grant)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
        <section>
          <h3 style={{ fontSize: "var(--text-md)", marginBottom: 6 }}>Add pages</h3>
          <div className="row" style={{ marginBottom: 8 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Search pages…"
              aria-label="Search pages to grant"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <select
              className="select"
              style={{ width: "auto" }}
              aria-label="Permission level"
              value={level}
              onChange={(event) => setLevel(event.target.value)}
            >
              {GRANT_LEVELS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary"
              disabled={selected.length === 0 || busy}
              onClick={() => void grantPages(selected)}
            >
              Grant selected{selected.length > 0 ? ` (${selected.length})` : ""}
            </button>
          </div>
          {loading ? null : available.length === 0 ? (
            <p className="small" style={{ margin: 0 }}>
              {pages.length === 0 ? "No pages available." : "No pages match this search."}
            </p>
          ) : (
            <div className="agent-page-list">
              {available.map((page) => {
                const checked = selected.includes(page.id);
                return (
                  <label key={page.id} className="agent-page-option checkbox-row">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) =>
                        setSelected((current) =>
                          event.target.checked ? [...current, page.id] : current.filter((id) => id !== page.id),
                        )
                      }
                    />
                    <PageIcon icon={page.icon} size={16} />
                    <span>{page.title}</span>
                  </label>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}

function AgentsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [agents, setAgents] = useState<
    Array<{
      id: string;
      name: string;
      description: string;
      instructions: string;
      enabled: boolean;
      shareLevel: string;
    }>
  >([]);
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [accessAgent, setAccessAgent] = useState<{ id: string; name: string } | null>(null);
  const load = useCallback(async () => {
    setAgents((await api.get<{ agents: typeof agents }>(`/api/workspaces/${props.workspaceId}/ai/agents`)).agents);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New Custom Agent</h2>
        <p className="small" style={{ marginBottom: 8 }}>
          Agents have their own permissions: grant access to specific pages with the Page access button on each agent.
          They never automatically inherit the creator's access.
        </p>
        <div className="field">
          <label className="label" htmlFor="agent-name">
            Name
          </label>
          <input id="agent-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="agent-instructions">
            Instructions
          </label>
          <textarea
            id="agent-instructions"
            className="textarea"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
          />
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim()}
          onClick={async () => {
            try {
              await api.post(`/api/workspaces/${props.workspaceId}/ai/agents`, {
                name,
                instructions,
                description: "",
              });
              setName("");
              setInstructions("");
              await load();
              notify("Agent created.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Create agent
        </button>
      </section>
      <section className="card">
        {agents.length === 0 ? (
          <EmptyState title="No agents" />
        ) : (
          agents.map((agent) => (
            <div key={agent.id} className="item-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{agent.name}</strong>{" "}
                <span className={`badge ${agent.enabled ? "badge-success" : "badge-muted"}`}>
                  {agent.enabled ? "active" : "paused"}
                </span>
                <div className="small">
                  {agent.description || agent.instructions.slice(0, 140) || "No instructions"}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Page access for ${agent.name}`}
                onClick={() => setAccessAgent({ id: agent.id, name: agent.name })}
              >
                <Icon name="shield" size={14} /> Page access
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await api.patch(`/api/ai/agents/${agent.id}`, { enabled: !agent.enabled });
                  await load();
                }}
              >
                {agent.enabled ? "Pause" : "Enable"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!window.confirm(`Delete agent ${agent.name}?`)) return;
                  await api.delete(`/api/ai/agents/${agent.id}`);
                  await load();
                }}
              >
                Delete
              </button>
            </div>
          ))
        )}
      </section>
      {accessAgent ? (
        <AgentAccessModal workspaceId={props.workspaceId} agent={accessAgent} onClose={() => setAccessAgent(null)} />
      ) : null}
    </div>
  );
}

function SkillsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [skills, setSkills] = useState<Array<{ id: string; name: string; description: string; instructions: string }>>(
    [],
  );
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [runSkillId, setRunSkillId] = useState("");
  const [runInput, setRunInput] = useState("");
  const [runOutput, setRunOutput] = useState<string | null>(null);
  const load = useCallback(async () => {
    setSkills((await api.get<{ skills: typeof skills }>(`/api/workspaces/${props.workspaceId}/ai/skills`)).skills);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>New Skill</h2>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div style={{ flex: 1 }}>
            <div className="field">
              <label className="label" htmlFor="skill-name">
                Name
              </label>
              <input id="skill-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="field">
              <label className="label" htmlFor="skill-instructions">
                Instructions
              </label>
              <textarea
                id="skill-instructions"
                className="textarea"
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!name.trim() || !instructions.trim()}
              onClick={async () => {
                try {
                  await api.post(`/api/workspaces/${props.workspaceId}/ai/skills`, {
                    name,
                    instructions,
                  });
                  setName("");
                  setInstructions("");
                  await load();
                  notify("Skill created.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Create skill
            </button>
          </div>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Available skills</h2>
        {skills.length === 0 ? (
          <p className="small">No skills.</p>
        ) : (
          skills.map((skill) => (
            <div key={skill.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{skill.name}</strong>
                <div className="small">{skill.instructions.slice(0, 180)}</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setRunSkillId(skill.id)}>
                Run
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/ai/skills/${skill.id}`);
                  await load();
                }}
              >
                Delete
              </button>
            </div>
          ))
        )}
        {runSkillId ? (
          <div className="panel" style={{ marginTop: 10 }}>
            <div className="field">
              <label className="label" htmlFor="skill-run">
                Input for the skill
              </label>
              <textarea
                id="skill-run"
                className="textarea"
                value={runInput}
                onChange={(event) => setRunInput(event.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!runInput.trim()}
              onClick={async () => {
                try {
                  const result = await api.post<{ output: string }>(`/api/ai/skills/${runSkillId}/run`, {
                    input: runInput,
                  });
                  setRunOutput(result.output);
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Run skill
            </button>
            {runOutput ? (
              <pre className="code-block" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>
                {runOutput}
              </pre>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function ConnectorsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [connectors, setConnectors] = useState<
    Array<{
      id: string;
      provider: string;
      name: string;
      status: string;
      config: Record<string, unknown>;
    }>
  >([]);
  const [provider, setProvider] = useState("slack");
  const [name, setName] = useState("");
  const load = useCallback(async () => {
    setConnectors(
      (await api.get<{ connectors: typeof connectors }>(`/api/workspaces/${props.workspaceId}/ai/connectors`))
        .connectors,
    );
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <div className="banner">
        Bring content from Slack, Google Drive, GitHub, Gmail and Calendar into AI answers and search. Connected apps
        use credentials configured securely on the server.
      </div>
      <section className="card">
        <div className="row">
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Connector provider"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            {["slack", "google_drive", "github", "gmail", "calendar"].map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <input
            className="input"
            placeholder="Connector name"
            aria-label="Connector name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                await api.post(`/api/workspaces/${props.workspaceId}/ai/connectors`, {
                  provider,
                  name,
                  connect: true,
                });
                setName("");
                await load();
                notify("Connector added.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Add connector
          </button>
        </div>
      </section>
      <section className="card">
        {connectors.length === 0 ? (
          <EmptyState
            title="No connectors"
            hint="Add Slack, Google Drive, GitHub, Gmail or Calendar to enrich AI answers and searches."
          />
        ) : (
          connectors.map((connector) => (
            <div key={connector.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{connector.name}</strong>
                <div className="small">
                  {connector.provider} ·{" "}
                  <span className="badge badge-muted">
                    {connector.status === "disconnected"
                      ? "Not connected"
                      : connector.status === "connected"
                        ? "Connected"
                        : "Unavailable"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  try {
                    await api.patch(`/api/ai/connectors/${connector.id}`, {
                      status: connector.status === "disconnected" ? "connected" : "disconnected",
                    });
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                {connector.status === "disconnected" ? "Reconnect" : "Disconnect"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/ai/connectors/${connector.id}`);
                  await load();
                }}
              >
                Delete
              </button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

function ExternalAgentsTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [agents, setAgents] = useState<
    Array<{ id: string; name: string; clientId: string; scopes: string[]; status: string }>
  >([]);
  const [name, setName] = useState("");
  const load = useCallback(async () => {
    setAgents(
      (await api.get<{ externalAgents: typeof agents }>(`/api/workspaces/${props.workspaceId}/ai/external-agents`))
        .externalAgents,
    );
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Register External Agent</h2>
        <p className="small" style={{ marginBottom: 8 }}>
          External agents operate via API/MCP with their own token (create one in Developers, Tokens tab, type
          mcp/service) and human confirmation for writes.
        </p>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="External agent name"
            aria-label="External agent name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                await api.post(`/api/workspaces/${props.workspaceId}/ai/external-agents`, { name });
                setName("");
                await load();
                notify("External agent registered.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Register
          </button>
        </div>
      </section>
      <section className="card">
        {agents.length === 0 ? (
          <p className="small">No external agents.</p>
        ) : (
          agents.map((agent) => (
            <div key={agent.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{agent.name}</strong>
                <div className="small">
                  clientId: <code>{agent.clientId}</code> · scopes: {agent.scopes.join(", ")}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/ai/external-agents/${agent.id}`);
                  await load();
                }}
              >
                Remove
              </button>
            </div>
          ))
        )}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>MCP Server</h2>
        <p className="small">
          Streamable HTTP endpoint: <code>{window.location.origin}/mcp</code> - JSON-RPC 2.0 with Bearer token. Tools:
          search_pages, fetch_page, create_page, append_blocks, list_databases, query_database, list_comments,
          create_comment, list_skills.
        </p>
      </section>
    </div>
  );
}

function UsageTab(props: { workspaceId: string }) {
  const { notify } = useToast();
  const [usage, setUsage] = useState<{
    requests: number;
    units: number;
    sessions: Array<{ id: string; title: string; units: number; createdAt: string }>;
  } | null>(null);
  const [policy, setPolicy] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<{
    provider: string;
    model: string;
    liveProviderConfigured: boolean;
    policy: Record<string, unknown>;
  } | null>(null);
  const load = useCallback(async () => {
    const [usageResult, statusResult] = await Promise.all([
      api.get<NonNullable<typeof usage>>(`/api/workspaces/${props.workspaceId}/ai/usage`),
      api.get<NonNullable<typeof status>>(`/api/workspaces/${props.workspaceId}/ai/status`),
    ]);
    setUsage(usageResult);
    setStatus(statusResult);
    setPolicy({
      enabled: statusResult.policy.enabled !== false,
      allowConnectedSearch: statusResult.policy.allowConnectedSearch !== false,
      requireConsentForMeetingNotes: statusResult.policy.requireConsentForMeetingNotes !== false,
      redactPii: statusResult.policy.redactPii !== false,
      agentIntersectionPolicy: Boolean(statusResult.policy.agentIntersectionPolicy),
    });
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  if (!usage || !status) return <LoadingBlock />;
  return (
    <div className="stack">
      <div className="banner">
        AI uses the API configured by the user. Provider costs are the user's responsibility; Lume does not intermediate
        payment.
      </div>
      <div className="grid-3">
        <div className="stat-card">
          <div className="stat-label">AI sessions</div>
          <div className="stat-value">{usage.requests}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Usage units (informational)</div>
          <div className="stat-value">{usage.units}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Provider</div>
          <div className="stat-value" style={{ fontSize: "var(--text-xl)" }}>
            {status.provider}
          </div>
          <div className="small">
            {status.liveProviderConfigured
              ? "external provider configured"
              : "not configured - configure in Settings, AI tab (optional)"}
          </div>
        </div>
      </div>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>AI administrative policies</h2>
        <div className="stack">
          {(
            [
              ["enabled", "AI enabled in workspace"],
              ["allowConnectedSearch", "Allow connected search"],
              ["requireConsentForMeetingNotes", "Require consent for recordings"],
              ["redactPii", "Redact PII before sending to the provider"],
              ["agentIntersectionPolicy", "Agents answer only within the intersection of user permissions"],
            ] as Array<[string, string]>
          ).map(([key, label]) => (
            <label key={key} className="checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(policy[key])}
                onChange={(event) => setPolicy({ ...policy, [key]: event.target.checked })}
              />{" "}
              {label}
            </label>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          style={{ marginTop: 10 }}
          onClick={async () => {
            try {
              await api.patch(`/api/workspaces/${props.workspaceId}/ai/policies`, policy);
              notify("Policies saved.");
              await load();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Save policies
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Recent sessions</h2>
        {usage.sessions.length === 0 ? (
          <p className="small">No sessions.</p>
        ) : (
          usage.sessions.map((session) => (
            <div key={session.id} className="item-row">
              <span style={{ flex: 1 }}>{session.title}</span>
              <span className="small">
                {formatDate(session.createdAt)} · {session.units} units
              </span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
