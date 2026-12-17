import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon } from "./Icon";
import { EmptyState, errorMessage, LoadingBlock, Spinner, useToast } from "./ui";

const TABS = [
  ["chat", "Chat & Q&A"],
  ["writing", "Escrita"],
  ["search", "Busca conectada"],
  ["meetings", "Meeting Notes"],
  ["agents", "Agentes"],
  ["skills", "Skills"],
  ["connectors", "Conectores"],
  ["external", "External Agents"],
  ["usage", "Uso & políticas"],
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
          <h1>Lume IA</h1>
          <p className="page-subtitle">
            Assistência de escrita, chat com contexto do workspace, busca conectada, agentes, MCP e provedor plugável.
            Opcional: configure sua própria API para ativar.
          </p>
        </div>
        <span className={`badge ${configured ? "badge-success" : "badge-muted"}`}>
          {configured ? "IA configurada" : "IA opcional"}
        </span>
      </div>
      {configured === false ? (
        <div className="banner" role="status" style={{ marginBottom: 14 }}>
          <Icon name="info" size={15} /> IA não configurada. A plataforma continua funcionando normalmente; para usar
          recursos de IA, configure um provedor (OpenAI, Anthropic ou Ollama) em{" "}
          <Link to="/app/settings">Configurações, aba IA (opcional)</Link>.
        </div>
      ) : null}
      <div className="tabs" role="tablist" aria-label="Recursos de IA">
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
          aria-label="Ação de escrita"
          value={action}
          onChange={(event) => setAction(event.target.value)}
        >
          <option value="improve">Melhorar</option>
          <option value="fix">Corrigir</option>
          <option value="summarize">Resumir</option>
          <option value="translate">Traduzir</option>
          <option value="tone">Ajustar tom</option>
          <option value="continue">Continuar</option>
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
              <Icon name="sparkles" size={14} /> Gerar
            </>
          )}
        </button>
      </div>
      <div className="field">
        <label className="label" htmlFor="ai-write-text">
          Texto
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
            <strong>Resultado</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(result);
                notify("Copiado.");
              }}
            >
              Copiar
            </button>
          </div>
          <p style={{ whiteSpace: "pre-wrap" }}>{result}</p>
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
            <Icon name="plus" size={14} /> Nova conversa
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
            Nenhuma conversa ainda.
          </p>
        ) : null}
      </aside>
      <section className="card stack">
        <div className="row">
          <label className="label" htmlFor="ai-agent">
            Agente
          </label>
          <select
            id="ai-agent"
            className="select"
            style={{ width: "auto" }}
            value={agentId}
            onChange={(event) => setAgentId(event.target.value)}
          >
            <option value="">IA pessoal (permissões do usuário)</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                Agente: {agent.name}
              </option>
            ))}
          </select>
        </div>
        <div className="stack" style={{ minHeight: 220, maxHeight: 440, overflowY: "auto" }}>
          {messages.length === 0 ? (
            <EmptyState
              title="Pergunte algo ao workspace"
              hint="As respostas usam apenas páginas e fontes que você pode acessar, com citações."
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
                <strong>{message.role === "user" ? "Você" : "Lume IA"}</strong>
                <span>{formatDate(message.createdAt)}</span>
              </div>
              <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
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
          {busy ? <div className="small">Lume IA está respondendo…</div> : null}
        </div>
        <div className="row" style={{ alignItems: "flex-end" }}>
          <textarea
            className="textarea"
            style={{ flex: 1, minHeight: 60 }}
            placeholder="Pergunte sobre suas páginas… (Enter envia, Shift+Enter quebra linha)"
            aria-label="Mensagem para Lume IA"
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
            Enviar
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
          placeholder="Pergunte com busca em fontes conectadas…"
          aria-label="Consulta de busca com IA"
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
          {busy ? <Spinner /> : "Buscar com IA"}
        </button>
      </div>
      {result ? (
        <>
          <div className="panel">
            <strong>Resposta</strong>
            <p style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{result.answer}</p>
          </div>
          <div>
            <strong>Fontes</strong>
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
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Nova nota de reunião</h2>
        <div className="field">
          <label className="label" htmlFor="meet-title">
            Título
          </label>
          <input id="meet-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="meet-transcript">
            Transcrição (ou envie áudio via API)
          </label>
          <textarea
            id="meet-transcript"
            className="textarea"
            rows={5}
            value={transcript}
            onChange={(event) => setTranscript(event.target.value)}
            placeholder="Cole a transcrição da reunião…"
          />
        </div>
        <label className="checkbox-row" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> Confirmo
          que os participantes consentiram com a gravação/transcrição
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
              notify("Nota de reunião criada.");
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
          {busy ? <Spinner /> : "Gerar resumo e página"}
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Notas salvas</h2>
        {notes.length === 0 ? (
          <p className="small">Nenhuma nota ainda.</p>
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
                  Abrir página
                </Link>
              ) : null}
            </div>
          ))
        )}
      </section>
    </div>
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
  const load = useCallback(async () => {
    setAgents((await api.get<{ agents: typeof agents }>(`/api/workspaces/${props.workspaceId}/ai/agents`)).agents);
  }, [props.workspaceId]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  return (
    <div className="stack">
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Novo Custom Agent</h2>
        <p className="small" style={{ marginBottom: 8 }}>
          Agentes têm permissões próprias (grants explícitos por página); não herdam automaticamente o acesso do
          criador. Use o chat da Lume IA selecionando o agente e conceda páginas via API /api/ai/agents/:id/grants.
        </p>
        <div className="field">
          <label className="label" htmlFor="agent-name">
            Nome
          </label>
          <input id="agent-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="agent-instructions">
            Instruções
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
              notify("Agente criado.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Criar agente
        </button>
      </section>
      <section className="card">
        {agents.length === 0 ? (
          <EmptyState title="Nenhum agente" />
        ) : (
          agents.map((agent) => (
            <div key={agent.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{agent.name}</strong>{" "}
                <span className={`badge ${agent.enabled ? "badge-success" : "badge-muted"}`}>
                  {agent.enabled ? "ativo" : "pausado"}
                </span>
                <div className="small">{agent.description || agent.instructions.slice(0, 140) || "Sem instruções"}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await api.patch(`/api/ai/agents/${agent.id}`, { enabled: !agent.enabled });
                  await load();
                }}
              >
                {agent.enabled ? "Pausar" : "Ativar"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  if (!window.confirm(`Excluir agente ${agent.name}?`)) return;
                  await api.delete(`/api/ai/agents/${agent.id}`);
                  await load();
                }}
              >
                Excluir
              </button>
            </div>
          ))
        )}
      </section>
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
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Nova Skill</h2>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div style={{ flex: 1 }}>
            <div className="field">
              <label className="label" htmlFor="skill-name">
                Nome
              </label>
              <input id="skill-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="field">
              <label className="label" htmlFor="skill-instructions">
                Instruções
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
                  notify("Skill criada.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Criar skill
            </button>
          </div>
        </div>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Skills disponíveis</h2>
        {skills.length === 0 ? (
          <p className="small">Nenhuma skill.</p>
        ) : (
          skills.map((skill) => (
            <div key={skill.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{skill.name}</strong>
                <div className="small">{skill.instructions.slice(0, 180)}</div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => setRunSkillId(skill.id)}>
                Executar
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/ai/skills/${skill.id}`);
                  await load();
                }}
              >
                Excluir
              </button>
            </div>
          ))
        )}
        {runSkillId ? (
          <div className="panel" style={{ marginTop: 10 }}>
            <div className="field">
              <label className="label" htmlFor="skill-run">
                Entrada para a skill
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
              Rodar skill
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
        Conectores operam em modo sandbox determinístico sem credenciais (Slack, Google Drive, GitHub, Gmail, Microsoft
        365, Calendar). Em produção os tokens ficam somente em variáveis de ambiente do servidor.
      </div>
      <section className="card">
        <div className="row">
          <select
            className="select"
            style={{ width: "auto" }}
            aria-label="Provedor do conector"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
          >
            {["slack", "google_drive", "github", "gmail", "microsoft_365", "calendar"].map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <input
            className="input"
            placeholder="Nome do conector"
            aria-label="Nome do conector"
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
                notify("Conector adicionado.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Adicionar conector
          </button>
        </div>
      </section>
      <section className="card">
        {connectors.length === 0 ? (
          <EmptyState
            title="Nenhum conector"
            hint="Adicione Slack, Google Drive, GitHub, Gmail ou Microsoft 365 para enriquecer respostas e buscas com IA."
          />
        ) : (
          connectors.map((connector) => (
            <div key={connector.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{connector.name}</strong>
                <div className="small">
                  {connector.provider} · <span className="badge badge-muted">{connector.status}</span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  await api.patch(`/api/ai/connectors/${connector.id}`, {
                    status: connector.status === "disconnected" ? "sandbox" : "disconnected",
                  });
                  await load();
                }}
              >
                {connector.status === "disconnected" ? "Reconectar" : "Desconectar"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={async () => {
                  await api.delete(`/api/ai/connectors/${connector.id}`);
                  await load();
                }}
              >
                Excluir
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
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Registrar External Agent</h2>
        <p className="small" style={{ marginBottom: 8 }}>
          Agentes externos operam via API/MCP com token próprio (crie em Desenvolvedores, aba Tokens, tipo mcp/service)
          e confirmação humana para escritas.
        </p>
        <div className="row">
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Nome do agente externo"
            aria-label="Nome do agente externo"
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
                notify("Agente externo registrado.");
              } catch (caught) {
                notify(errorMessage(caught), "error");
              }
            }}
          >
            Registrar
          </button>
        </div>
      </section>
      <section className="card">
        {agents.length === 0 ? (
          <p className="small">Nenhum agente externo.</p>
        ) : (
          agents.map((agent) => (
            <div key={agent.id} className="item-row">
              <div style={{ flex: 1 }}>
                <strong>{agent.name}</strong>
                <div className="small">
                  clientId: <code>{agent.clientId}</code> · escopos: {agent.scopes.join(", ")}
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
                Remover
              </button>
            </div>
          ))
        )}
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Servidor MCP</h2>
        <p className="small">
          Endpoint Streamable HTTP: <code>{window.location.origin}/mcp</code> - JSON-RPC 2.0 com Bearer token.
          Ferramentas: search_pages, fetch_page, create_page, append_blocks, list_databases, query_database,
          list_comments, create_comment, list_skills.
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
        A IA usa a API configurada pelo usuário. Os custos do provedor são de responsabilidade do usuário; a plataforma
        não intermedeia billing nem créditos de IA.
      </div>
      <div className="grid-3">
        <div className="stat-card">
          <div className="stat-label">Sessões de IA</div>
          <div className="stat-value">{usage.requests}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Unidades de uso (informativo)</div>
          <div className="stat-value">{usage.units}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Provedor</div>
          <div className="stat-value" style={{ fontSize: "var(--text-xl)" }}>
            {status.provider}
          </div>
          <div className="small">
            {status.liveProviderConfigured
              ? "provedor externo configurado"
              : "não configurado - configure em Configurações, aba IA (opcional)"}
          </div>
        </div>
      </div>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Políticas administrativas de IA</h2>
        <div className="stack">
          {(
            [
              ["enabled", "IA habilitada no workspace"],
              ["allowConnectedSearch", "Permitir busca conectada"],
              ["requireConsentForMeetingNotes", "Exigir consentimento em gravações"],
              ["redactPii", "Redigir PII antes de enviar ao provedor"],
              ["agentIntersectionPolicy", "Agentes respondem apenas com interseção das permissões do usuário"],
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
              notify("Políticas salvas.");
              await load();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Salvar políticas
        </button>
      </section>
      <section className="card">
        <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Sessões recentes</h2>
        {usage.sessions.length === 0 ? (
          <p className="small">Nenhuma sessão.</p>
        ) : (
          usage.sessions.map((session) => (
            <div key={session.id} className="item-row">
              <span style={{ flex: 1 }}>{session.title}</span>
              <span className="small">
                {formatDate(session.createdAt)} · {session.units} un.
              </span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
