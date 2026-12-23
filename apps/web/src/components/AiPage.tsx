import { isModelAllowed, normalizeAllowedModels } from "@lume/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, apiRequest } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { composerShortcutHint, isComposerSendShortcut, useUserAppPreferences } from "../userPreferences";
import type { CurrentUser } from "./Auth";
import { copyTextToClipboard } from "./clipboard";
import { Icon, type IconName, PageIcon } from "./Icon";
import { MarkdownView } from "./MarkdownView";
import { SelectMenu } from "./SelectMenu";
import { SkillsManager } from "./SkillsManager";
import { EmptyState, errorMessage, LoadingBlock, Modal, Spinner, useConfirm, usePrompt, useToast } from "./ui";

const CHAT_SUGGESTIONS = [
  {
    label: "Summarize recent pages",
    prompt: "Summarize my most recently updated pages and list the key decisions.",
  },
  {
    label: "Find action items",
    prompt: "Find open action items and owners across the pages I can access.",
  },
  {
    label: "Draft a weekly update",
    prompt: "Draft a concise weekly update for my team from recent work.",
  },
  {
    label: "Plan a project",
    prompt: "Help me plan a project with milestones, owners and next steps.",
  },
  {
    label: "Search connected apps",
    prompt: "Search my connected apps for the latest updates on this project.",
  },
] as const;

const TABS = [
  ["chat", "Chat & Q&A", "message-circle"],
  ["writing", "Writing", "pencil"],
  ["search", "Connected search", "search"],
  ["meetings", "Meeting Notes", "video"],
  ["agents", "Agents", "bot"],
  ["skills", "Skills", "lightbulb"],
  ["external", "External Agents", "link"],
  ["usage", "Usage & policies", "bar-chart"],
] as const;

interface Citation {
  pageId: string;
  title: string;
  snippet: string;
}

export function AiPage(props: { workspaceId: string; user?: CurrentUser }) {
  const [tab, setTabState] = useState<string>(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return TABS.some(([id]) => id === requested) ? (requested as string) : "chat";
  });
  function setTab(next: string) {
    setTabState(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }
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
        {TABS.map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`tab${tab === id ? " active" : ""}`}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} size={14} /> {label}
          </button>
        ))}
      </div>
      {tab === "chat" ? <ChatTab workspaceId={props.workspaceId} user={props.user} /> : null}
      {tab === "writing" ? <WritingTab workspaceId={props.workspaceId} /> : null}
      {tab === "search" ? <SearchTab workspaceId={props.workspaceId} /> : null}
      {tab === "meetings" ? <MeetingsTab workspaceId={props.workspaceId} /> : null}
      {tab === "agents" ? <AgentsTab workspaceId={props.workspaceId} /> : null}
      {tab === "skills" ? <SkillsManager workspaceId={props.workspaceId} /> : null}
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
        <div style={{ width: 170 }}>
          <SelectMenu
            value={action}
            ariaLabel="Writing action"
            options={[
              { value: "improve", label: "Improve", icon: "sparkles" },
              { value: "fix", label: "Fix", icon: "check-circle" },
              { value: "summarize", label: "Summarize", icon: "file-text" },
              { value: "translate", label: "Translate", icon: "globe" },
              { value: "tone", label: "Adjust tone", icon: "type" },
              { value: "continue", label: "Continue", icon: "arrow-right" },
            ]}
            onChange={setAction}
          />
        </div>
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
                void navigator.clipboard?.writeText(result).catch(() => undefined);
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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function dataUrlByteLength(dataUrl: string): number {
  const index = dataUrl.indexOf(",");
  if (index < 0) return 0;
  const base64 = dataUrl.slice(index + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

const IMAGE_EXTENSION_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};
const ALLOWED_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function ChatTab(props: { workspaceId: string; user?: CurrentUser }) {
  const assistantName = props.user?.aiAssistantName?.trim() || "Lume AI";
  const assistantIcon = (props.user?.aiAssistantIcon || "sparkles") as IconName;
  const { notify } = useToast();
  const confirm = useConfirm();
  const prompt = usePrompt();
  const { enterForNewLine, aiFollowUp } = useUserAppPreferences();
  const [sessions, setSessions] = useState<
    Array<{
      id: string;
      title: string;
      agentId: string | null;
      updatedAt: string;
      shared?: boolean;
      shareUrl?: string | null;
    }>
  >([]);
  const [agents, setAgents] = useState<Array<{ id: string; name: string }>>([]);
  const [connectedApps, setConnectedApps] = useState<string[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionLoadSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const activeSeqRef = useRef(0);
  const queueRef = useRef<string[]>([]);
  const [queued, setQueued] = useState<string[]>([]);
  const initialSessionIdRef = useRef<string | null>(new URLSearchParams(window.location.search).get("session"));
  function updateSessionId(id: string | null) {
    sessionLoadSeqRef.current += 1;
    sessionIdRef.current = id;
    setSessionId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("session", id);
    else url.searchParams.delete("session");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }
  const [messages, setMessages] = useState<
    Array<{
      id: string;
      role: string;
      content: string;
      citations: Citation[];
      attachments?: Array<{ name: string; mimeType?: string; dataUrl?: string }>;
      createdAt: string;
    }>
  >([]);
  const [input, setInput] = useState("");
  const [agentId, setAgentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [attachedPage, setAttachedPage] = useState<{ id: string; title: string; icon: string | null } | null>(null);
  const [attachedFiles, setAttachedFiles] = useState<
    Array<{ name: string; content?: string; mimeType?: string; dataUrl?: string }>
  >([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [skills, setSkills] = useState<Array<{ id: string; name: string; description: string }>>([]);
  const [selectedSkill, setSelectedSkill] = useState<{ id: string; name: string } | null>(null);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [skillFilter, setSkillFilter] = useState("");
  const [slashMode, setSlashMode] = useState(false);
  const [selectedModel, setSelectedModel] = useState("");
  const [aiModelMeta, setAiModelMeta] = useState<{ provider: string; model: string; allowedModels: string[] }>({
    provider: "none",
    model: "",
    allowedModels: [],
  });
  const [useConnectors, setUseConnectors] = useState(true);
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [webSearchAvailable, setWebSearchAvailable] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [pageQuery, setPageQuery] = useState("");
  const [pages, setPages] = useState<Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }>>([]);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [chatSearch, setChatSearch] = useState("");
  const [shareDialog, setShareDialog] = useState<{ sessionId: string; title: string; url: string } | null>(null);
  const availableModels = useMemo(() => {
    const presets: Record<string, string[]> = {
      openai: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"],
      anthropic: ["claude-3-5-haiku-latest", "claude-3-5-sonnet-latest"],
      stub: ["lume-stub-1"],
    };
    const candidates = new Set<string>();
    if (aiModelMeta.model) candidates.add(aiModelMeta.model);
    for (const model of presets[aiModelMeta.provider] ?? []) candidates.add(model);
    for (const pattern of aiModelMeta.allowedModels) {
      if (!pattern.includes("*")) candidates.add(pattern);
    }
    return Array.from(candidates).filter((model) => isModelAllowed(model, aiModelMeta.allowedModels));
  }, [aiModelMeta]);
  const modelOptions = useMemo(
    () => [
      {
        value: "",
        label: aiModelMeta.model ? `Automatic (${aiModelMeta.model})` : "Automatic",
        icon: "sparkles" as const,
      },
      ...availableModels.map((model) => ({ value: model, label: model, icon: "sparkles" as const })),
    ],
    [aiModelMeta.model, availableModels],
  );
  useEffect(() => {
    if (selectedModel && !availableModels.includes(selectedModel)) setSelectedModel("");
  }, [availableModels, selectedModel]);
  const loadSessions = useCallback(async () => {
    const [sessionResult, agentResult, connectorResult, statusResult, skillResult] = await Promise.all([
      api.getWithRetry<{ sessions: typeof sessions }>(`/api/workspaces/${props.workspaceId}/ai/sessions`),
      api.getWithRetry<{ agents: typeof agents }>(`/api/workspaces/${props.workspaceId}/ai/agents`),
      api.getWithRetry<{ providers: Array<{ provider: string; label: string; configured: boolean }> }>(
        `/api/workspaces/${props.workspaceId}/ai/connectors`,
      ),
      api
        .getWithRetry<{
          provider?: string;
          model?: string | null;
          policy?: { allowedModels?: unknown };
          webSearch?: { enabled: boolean; configured: boolean; browserEnabled?: boolean };
        }>(`/api/workspaces/${props.workspaceId}/ai/status`)
        .catch(() => ({ provider: "none", model: null, policy: { allowedModels: undefined }, webSearch: undefined })),
      api
        .getWithRetry<{
          skills: Array<{ id: string; name: string; description: string }>;
          disabled?: boolean;
        }>(`/api/workspaces/${props.workspaceId}/ai/skills`)
        .catch(() => ({ skills: [], disabled: true })),
    ]);
    setSessions(sessionResult.sessions);
    setAgents(agentResult.agents);
    setConnectedApps(
      connectorResult.providers.filter((provider) => provider.configured).map((provider) => provider.label),
    );
    setWebSearchAvailable(
      Boolean(
        (statusResult.webSearch?.enabled && statusResult.webSearch?.configured) ||
          statusResult.webSearch?.browserEnabled,
      ),
    );
    setSkills(
      skillResult.disabled
        ? []
        : skillResult.skills.map((skill) => ({
            id: skill.id,
            name: skill.name,
            description: skill.description,
          })),
    );
    setAiModelMeta({
      provider: typeof statusResult.provider === "string" ? statusResult.provider : "none",
      model: typeof statusResult.model === "string" ? statusResult.model : "",
      allowedModels: normalizeAllowedModels(statusResult.policy?.allowedModels),
    });
  }, [props.workspaceId]);
  useEffect(() => {
    void loadSessions().catch(() => undefined);
  }, [loadSessions]);
  async function openSession(id: string) {
    const requestSeq = ++sessionLoadSeqRef.current;
    try {
      const result = await api.get<{ messages: typeof messages }>(`/api/ai/sessions/${id}/messages`);
      if (requestSeq !== sessionLoadSeqRef.current) return;
      updateSessionId(id);
      setMessages(result.messages);
    } catch (caught) {
      if (requestSeq !== sessionLoadSeqRef.current) return;
      notify(errorMessage(caught), "error");
    }
  }
  useEffect(() => {
    const requested = initialSessionIdRef.current;
    if (!requested) return;
    initialSessionIdRef.current = null;
    void openSession(requested);
  }, []);
  async function runSend(
    text: string,
    seq: number,
    attachments: Array<{ name: string; content?: string; mimeType?: string; dataUrl?: string }> = [],
    skillId: string | null = null,
    model: string | null = null,
  ) {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setMessages((current) => [
      ...current,
      {
        id: `tmp-${Date.now()}`,
        role: "user",
        content: text,
        citations: [],
        attachments: attachments.map((file) => ({
          name: file.name,
          ...(file.mimeType ? { mimeType: file.mimeType } : {}),
          ...(file.dataUrl ? { dataUrl: file.dataUrl } : {}),
        })),
        createdAt: new Date().toISOString(),
      },
    ]);
    try {
      const result = await apiRequest<{
        sessionId: string;
        message: { id: string; content: string; citations: Citation[]; createdAt: string };
      }>(`/api/workspaces/${props.workspaceId}/ai/chat`, {
        method: "POST",
        body: {
          sessionId: sessionIdRef.current,
          message: text,
          ...(agentId ? { agentId } : {}),
          ...(attachedPage ? { pageId: attachedPage.id } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(skillId ? { skillId } : {}),
          ...(model ? { model } : {}),
          useConnectors,
          useWebSearch,
        },
        signal: controller.signal,
      });
      if (seq !== activeSeqRef.current) return;
      updateSessionId(result.sessionId);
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
      if (seq !== activeSeqRef.current) return;
      if (caught instanceof DOMException && caught.name === "AbortError") return;
      notify(errorMessage(caught), "error");
    } finally {
      if (seq === activeSeqRef.current) {
        abortRef.current = null;
        const next = queueRef.current.shift();
        if (next !== undefined) {
          setQueued([...queueRef.current]);
          const nextSeq = ++activeSeqRef.current;
          void runSend(next, nextSeq);
        } else {
          setBusy(false);
        }
      }
    }
  }
  async function attachFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    const next = [...attachedFiles];
    for (const file of files) {
      if (next.length >= 5) {
        notify("You can attach up to 5 files per message.", "error");
        break;
      }
      const extension = Object.keys(IMAGE_EXTENSION_MIME).find((ext) => file.name.toLowerCase().endsWith(ext));
      const detectedType = file.type.toLowerCase() || (extension ? IMAGE_EXTENSION_MIME[extension]! : "");
      if (detectedType.startsWith("image/")) {
        if (!ALLOWED_IMAGE_MIME.has(detectedType)) {
          notify(`${file.name}: unsupported image type. Use PNG, JPEG, WebP or GIF.`, "error");
          continue;
        }
        if (file.size > 1_500_000) {
          notify(`${file.name} is larger than 1.5 MB.`, "error");
          continue;
        }
        const totalBytes = next.reduce((total, item) => total + dataUrlByteLength(item.dataUrl ?? ""), 0);
        if (totalBytes + file.size > 3_000_000) {
          notify("Attached images are too large (maximum 3 MB total).", "error");
          break;
        }
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const image = { name: file.name, mimeType: detectedType, dataUrl };
          const existingIndex = next.findIndex((item) => item.name === file.name);
          if (existingIndex >= 0) next[existingIndex] = image;
          else next.push(image);
        } catch {
          notify(`${file.name} could not be read.`, "error");
        }
        continue;
      }
      if (file.size > 1_000_000) {
        notify(`${file.name} is larger than 1 MB.`, "error");
        continue;
      }
      const content = await file.text();
      if (!content.trim()) {
        notify(`${file.name} is empty.`, "error");
        continue;
      }
      if (content.length > 80_000) {
        notify(`${file.name} is too large (maximum 80,000 characters).`, "error");
        continue;
      }
      const totalChars = next.reduce((total, item) => total + (item.content?.length ?? 0), 0);
      if (totalChars + content.length > 160_000) {
        notify("Attached files are too large (maximum 160,000 characters total).", "error");
        break;
      }
      const existingIndex = next.findIndex((item) => item.name === file.name);
      if (existingIndex >= 0) next[existingIndex] = { name: file.name, content };
      else next.push({ name: file.name, content });
    }
    setAttachedFiles(next);
  }
  function closeSkillPicker() {
    setSkillPickerOpen(false);
    setSlashMode(false);
    setSkillFilter("");
  }
  function handleInputChange(value: string) {
    setInput(value);
    if (skills.length === 0) return;
    const match = /^\/(\S*)$/.exec(value);
    if (match) {
      setSkillPickerOpen(true);
      setSkillFilter(match[1] ?? "");
      setSlashMode(true);
    } else if (slashMode) {
      closeSkillPicker();
    }
  }
  function selectSkill(skill: { id: string; name: string }) {
    setSelectedSkill(skill);
    if (slashMode) setInput("");
    closeSkillPicker();
    window.requestAnimationFrame(() => document.getElementById("ai-chat-input")?.focus());
  }
  const filteredSkills = skills.filter((skill) => {
    const term = skillFilter.trim().toLowerCase();
    if (!term) return true;
    return `${skill.name} ${skill.description}`.toLowerCase().includes(term);
  });
  function send() {
    const text = input.trim();
    if (!text) return;
    const files = attachedFiles;
    const skillId = selectedSkill?.id ?? null;
    const model = selectedModel || null;
    if (busy) {
      if (aiFollowUp === "automatic") return;
      if (aiFollowUp === "queue") {
        if (files.length > 0 || skillId) {
          notify("Wait for the current answer before sending attachments or a skill.", "error");
          return;
        }
        queueRef.current.push(text);
        setQueued([...queueRef.current]);
        setInput("");
        return;
      }
      abortRef.current?.abort();
      setInput("");
      if (files.length > 0) setAttachedFiles([]);
      if (skillId) setSelectedSkill(null);
      const seq = ++activeSeqRef.current;
      void runSend(text, seq, files, skillId, model);
      return;
    }
    setInput("");
    if (files.length > 0) setAttachedFiles([]);
    if (skillId) setSelectedSkill(null);
    closeSkillPicker();
    const seq = ++activeSeqRef.current;
    void runSend(text, seq, files, skillId, model);
  }
  async function renameSession(session: { id: string; title: string }) {
    const next = await prompt({
      title: "Rename chat",
      label: "Chat title",
      defaultValue: session.title,
      confirmLabel: "Save title",
      placeholder: "Chat title",
    });
    if (next === null) return;
    const title = next.trim();
    if (!title) {
      notify("Enter a title for this chat.", "error");
      return;
    }
    try {
      await api.patch(`/api/ai/sessions/${session.id}`, { title });
      notify("Chat renamed.");
      await loadSessions();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function openShare(session: { id: string; title: string; shareUrl?: string | null }) {
    try {
      const result = session.shareUrl
        ? { url: session.shareUrl }
        : await api.post<{ url: string }>(`/api/ai/sessions/${session.id}/share`, {});
      setShareDialog({ sessionId: session.id, title: session.title, url: result.url });
      if (!session.shareUrl) await loadSessions();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function stopSharing() {
    if (!shareDialog) return;
    try {
      await api.delete(`/api/ai/sessions/${shareDialog.sessionId}/share`);
      notify("Chat sharing stopped.");
      setShareDialog(null);
      await loadSessions();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function deleteSession(session: { id: string; title: string }) {
    const approved = await confirm({
      title: "Delete chat",
      message: `Delete "${session.title}"? Its messages will be removed permanently.`,
      confirmLabel: "Delete chat",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/ai/sessions/${session.id}`);
      if (sessionId === session.id) {
        abortRef.current?.abort();
        queueRef.current = [];
        setQueued([]);
        updateSessionId(null);
        setMessages([]);
        setAttachedPage(null);
        setAttachedFiles([]);
        setSelectedSkill(null);
        setSelectedModel("");
        closeSkillPicker();
      }
      notify("Chat deleted.");
      await loadSessions();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function openPagePicker() {
    setAttachOpen(true);
    setPageQuery("");
    setPagesLoading(true);
    try {
      const result = await api.get<{
        pages: Array<{ id: string; title: string; icon: string | null; inTrash?: boolean }>;
      }>(`/api/workspaces/${props.workspaceId}/pages`);
      setPages(result.pages.filter((page) => !page.inTrash));
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setPagesLoading(false);
    }
  }

  const pageTerm = pageQuery.trim().toLowerCase();
  const filteredPages = pages
    .filter((page) => !pageTerm || (page.title || "Untitled").toLowerCase().includes(pageTerm))
    .slice(0, 50);
  const chatTerm = chatSearch.trim().toLowerCase();
  const visibleSessions = sessions.filter((session) => !chatTerm || session.title.toLowerCase().includes(chatTerm));

  function applySuggestion(prompt: string) {
    setInput(prompt);
    window.requestAnimationFrame(() => document.getElementById("ai-chat-input")?.focus());
  }

  return (
    <>
      <div className="grid-2" style={{ gridTemplateColumns: "260px minmax(0,1fr)", alignItems: "start" }}>
        <aside className="card" style={{ padding: 0 }}>
          <div style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-block btn-sm"
              onClick={() => {
                abortRef.current?.abort();
                queueRef.current = [];
                setQueued([]);
                updateSessionId(null);
                setMessages([]);
                setAttachedPage(null);
                setAttachedFiles([]);
                setSelectedSkill(null);
                setSelectedModel("");
                closeSkillPicker();
              }}
            >
              <Icon name="plus" size={14} /> New conversation
            </button>
            {sessions.length > 0 ? (
              <input
                className="input chat-search-input"
                placeholder="Search chats"
                aria-label="Search chats"
                value={chatSearch}
                onChange={(event) => setChatSearch(event.target.value)}
              />
            ) : null}
          </div>
          {sessions.length === 0 ? (
            <p className="small" style={{ padding: 10 }}>
              No conversations yet.
            </p>
          ) : visibleSessions.length === 0 ? (
            <p className="small" style={{ padding: 10 }}>
              No chats match your search.
            </p>
          ) : (
            <div className="chat-session-list" role="list" aria-label="Conversations">
              {visibleSessions.map((session) => (
                <div
                  key={session.id}
                  className={`chat-session-row${session.id === sessionId ? " active" : ""}`}
                  role="listitem"
                >
                  <button
                    type="button"
                    className="menu-item chat-session-open"
                    title={session.title}
                    onClick={() => void openSession(session.id)}
                  >
                    <span className="chat-session-title">{session.title}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn chat-session-action"
                    aria-label={`Share ${session.title}`}
                    title="Share chat"
                    onClick={() => void openShare(session)}
                  >
                    <Icon name="link" size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn chat-session-action"
                    aria-label={`Rename ${session.title}`}
                    title="Rename chat"
                    onClick={() => void renameSession(session)}
                  >
                    <Icon name="pencil" size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn chat-session-action"
                    aria-label={`Delete ${session.title}`}
                    title="Delete chat"
                    onClick={() => void deleteSession(session)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </aside>
        <section className="card stack">
          <div className="field" style={{ marginBottom: 0 }}>
            <div className="row" style={{ gap: 16, flexWrap: "wrap", alignItems: "flex-end" }}>
              <div className="row" style={{ gap: 8 }}>
                <label className="label" htmlFor="ai-agent">
                  Agent
                </label>
                <div style={{ width: 260 }}>
                  <SelectMenu
                    id="ai-agent"
                    value={agentId}
                    ariaLabel="Agent"
                    options={[
                      { value: "", label: "Personal AI (user permissions)", icon: "user" },
                      ...agents.map((agent) => ({
                        value: agent.id,
                        label: `Agent: ${agent.name}`,
                        icon: "sparkles" as const,
                      })),
                    ]}
                    onChange={setAgentId}
                  />
                </div>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <label className="label" htmlFor="ai-chat-model">
                  Model
                </label>
                <div style={{ width: 220 }}>
                  <SelectMenu
                    id="ai-chat-model"
                    value={selectedModel}
                    ariaLabel="Model"
                    options={modelOptions}
                    onChange={setSelectedModel}
                  />
                </div>
              </div>
            </div>
            {agentId ? (
              <p className="small" style={{ margin: 0 }}>
                This agent only uses pages granted to it in the Agents tab (Page access). Switch to Personal AI to use
                your connected app sources.
              </p>
            ) : (
              <p className="small" style={{ margin: 0 }}>
                {connectedApps.length > 0 ? (
                  <>
                    Personal AI can search your connected apps: <strong>{connectedApps.join(", ")}</strong>.{" "}
                    <Link className="ai-connection-link" to="/app/settings?tab=connections">
                      Manage connections
                    </Link>
                  </>
                ) : (
                  <>
                    No connected apps yet.{" "}
                    <Link className="ai-connection-link" to="/app/settings?tab=connections">
                      Connect GitHub or Google
                    </Link>{" "}
                    to let Personal AI search them.
                  </>
                )}
              </p>
            )}
          </div>
          <div className="stack" style={{ minHeight: 220, maxHeight: 440, overflowY: "auto" }}>
            {messages.length === 0 ? (
              <>
                <EmptyState
                  title="Ask the workspace something"
                  hint="Answers use only pages and sources you can access, with citations."
                />
                <div className="chat-suggestions" aria-label="Suggested prompts">
                  <span className="small muted">Try asking</span>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {CHAT_SUGGESTIONS.map((suggestion) => (
                      <button
                        key={suggestion.label}
                        type="button"
                        className="chip chat-suggestion"
                        onClick={() => applySuggestion(suggestion.prompt)}
                      >
                        {suggestion.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
            {messages.map((message) => (
              <div
                key={message.id}
                className="comment"
                style={{
                  background: message.role === "user" ? "var(--color-surface-sunken)" : "var(--color-accent-subtle)",
                }}
              >
                {message.attachments?.length ? (
                  <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                    {message.attachments.map((file, index) =>
                      file.dataUrl && file.mimeType?.startsWith("image/") ? (
                        <figure key={`${file.name}-${index}`} className="chat-image-figure">
                          <img src={file.dataUrl} alt={file.name} className="chat-image-attachment" />
                          <figcaption className="small muted">{file.name}</figcaption>
                        </figure>
                      ) : (
                        <span key={`${file.name}-${index}`} className="chip">
                          <Icon name="paperclip" size={12} /> {file.name}
                        </span>
                      ),
                    )}
                  </div>
                ) : null}
                <div className="comment-meta">
                  <strong className="row" style={{ gap: 4, alignItems: "center" }}>
                    {message.role === "user" ? (
                      "You"
                    ) : (
                      <>
                        <Icon name={assistantIcon} size={13} /> {assistantName}
                      </>
                    )}
                  </strong>
                  <span>{formatDate(message.createdAt)}</span>
                  {message.role === "assistant" ? (
                    <button
                      type="button"
                      className="btn btn-sm chat-copy-btn"
                      aria-label="Copy message"
                      onClick={() => {
                        void copyTextToClipboard(message.content).then((copied) => {
                          if (copied) notify("Message copied.");
                          else notify("Could not copy message.", "error");
                        });
                      }}
                    >
                      <Icon name="copy" size={13} /> Copy
                    </button>
                  ) : null}
                </div>
                {message.role === "assistant" ? (
                  <MarkdownView content={message.content} />
                ) : (
                  <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
                )}
                {message.citations?.length ? (
                  <div className="row" style={{ marginTop: 8 }}>
                    {message.citations.map((citation, index) =>
                      citation.pageId.startsWith("web:") ? (
                        <a
                          key={`${citation.pageId}-${index}`}
                          className="chip"
                          href={citation.pageId.slice(4)}
                          target="_blank"
                          rel="noreferrer"
                          title={citation.snippet}
                        >
                          <Icon name="globe" size={14} /> {citation.title}
                        </a>
                      ) : citation.pageId.startsWith("connector:") ? (
                        <span key={`${citation.pageId}-${index}`} className="chip" title={citation.snippet}>
                          <Icon name="plug" size={14} /> {citation.title}
                        </span>
                      ) : (
                        <Link key={`${citation.pageId}-${index}`} className="chip" to={`/app/page/${citation.pageId}`}>
                          <Icon name="file-text" size={14} /> {citation.title}
                        </Link>
                      ),
                    )}
                  </div>
                ) : null}
              </div>
            ))}
            {busy ? (
              <div className="small" role="status">
                {aiFollowUp === "queue"
                  ? "Lume AI is responding… follow-ups will be queued."
                  : aiFollowUp === "steer"
                    ? "Lume AI is responding… a follow-up will steer the answer."
                    : "Lume AI is responding…"}
              </div>
            ) : null}
            {queued.length > 0 ? (
              <div className="chat-queue" aria-label="Queued follow-up messages">
                {queued.map((item, index) => (
                  <div key={`${index}-${item}`} className="chip chat-queue-item">
                    <Icon name="list" size={12} /> Queued: {item}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div className="row-between chat-toolbar">
            <div className="row" style={{ gap: 8, flexWrap: "wrap", minWidth: 0 }}>
              <button type="button" className="btn btn-sm" onClick={() => void openPagePicker()}>
                <Icon name="paperclip" size={14} /> Attach page
              </button>
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Attach files"
                multiple
                accept=".txt,.md,.markdown,.csv,.json,.log,.yaml,.yml,.png,.jpg,.jpeg,.webp,.gif,text/plain,text/markdown,application/json,image/png,image/jpeg,image/webp,image/gif"
                style={{ display: "none" }}
                onChange={(event) => {
                  const files = event.target.files;
                  const copy = files ? Array.from(files) : [];
                  event.target.value = "";
                  if (copy.length > 0) void attachFiles(copy as unknown as FileList);
                }}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="paperclip" size={14} /> Attach file
              </button>
              {attachedPage ? (
                <span className="chip chat-attachment">
                  <PageIcon icon={attachedPage.icon ?? "file-text"} size={14} />
                  <span className="chat-attachment-title">{attachedPage.title}</span>
                  <button
                    type="button"
                    className="icon-btn chat-attachment-remove"
                    aria-label="Remove attached page"
                    onClick={() => setAttachedPage(null)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ) : null}
              {attachedFiles.map((file) => (
                <span key={file.name} className="chip chat-attachment">
                  {file.dataUrl && file.mimeType?.startsWith("image/") ? (
                    <img src={file.dataUrl} alt="" className="chat-attachment-thumb" />
                  ) : (
                    <Icon name="paperclip" size={12} />
                  )}
                  <span className="chat-attachment-title">{file.name}</span>
                  <button
                    type="button"
                    className="icon-btn chat-attachment-remove"
                    aria-label={`Remove attached file ${file.name}`}
                    onClick={() => setAttachedFiles((current) => current.filter((item) => item.name !== file.name))}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ))}
              {skills.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  aria-expanded={skillPickerOpen}
                  onClick={() => {
                    if (skillPickerOpen) closeSkillPicker();
                    else {
                      setSkillPickerOpen(true);
                      setSkillFilter("");
                      setSlashMode(false);
                    }
                  }}
                >
                  <Icon name="lightbulb" size={14} /> Skills
                </button>
              ) : null}
              {selectedSkill ? (
                <span className="chip chat-attachment">
                  <Icon name="lightbulb" size={12} />
                  <span className="chat-attachment-title">Skill: {selectedSkill.name}</span>
                  <button
                    type="button"
                    className="icon-btn chat-attachment-remove"
                    aria-label={`Remove skill ${selectedSkill.name}`}
                    onClick={() => setSelectedSkill(null)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </span>
              ) : null}
            </div>
            {!agentId ? (
              <>
                <label className="checkbox-row chat-connectors-toggle">
                  <input
                    type="checkbox"
                    checked={useConnectors}
                    onChange={(event) => setUseConnectors(event.target.checked)}
                  />
                  Search connected apps
                </label>
                {webSearchAvailable ? (
                  <label className="checkbox-row chat-web-search-toggle">
                    <input
                      type="checkbox"
                      checked={useWebSearch}
                      onChange={(event) => setUseWebSearch(event.target.checked)}
                    />
                    Search the web
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
          {skillPickerOpen && skills.length > 0 ? (
            <div className="panel stack" role="region" aria-label="Skills picker" style={{ gap: 6 }}>
              <div className="row-between">
                <strong>Skills</strong>
                <button type="button" className="icon-btn" aria-label="Close skills picker" onClick={closeSkillPicker}>
                  <Icon name="x" size={13} />
                </button>
              </div>
              {!slashMode ? (
                <input
                  className="input"
                  aria-label="Search skills"
                  placeholder="Search skills"
                  value={skillFilter}
                  onChange={(event) => setSkillFilter(event.target.value)}
                />
              ) : null}
              {filteredSkills.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No skills match your search.
                </p>
              ) : (
                filteredSkills.slice(0, 20).map((skill) => (
                  <button key={skill.id} type="button" className="menu-item" onClick={() => selectSkill(skill)}>
                    <Icon name="lightbulb" size={14} />
                    <span style={{ flex: 1, textAlign: "left" }}>
                      <strong>{skill.name}</strong>
                      {skill.description ? (
                        <span className="small muted" style={{ display: "block" }}>
                          {skill.description}
                        </span>
                      ) : null}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : null}
          <div className="row" style={{ alignItems: "flex-end" }}>
            <textarea
              id="ai-chat-input"
              className="textarea"
              style={{ flex: 1, minHeight: 60 }}
              placeholder={
                attachedPage
                  ? `Ask about ${attachedPage.title}…`
                  : attachedFiles.length > 0
                    ? `Ask about ${attachedFiles.length} attached file(s)…`
                    : `Ask about your pages… (${composerShortcutHint(enterForNewLine)})`
              }
              aria-label="Message to Lume AI"
              value={input}
              onChange={(event) => handleInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && skillPickerOpen) {
                  event.preventDefault();
                  closeSkillPicker();
                  return;
                }
                if (isComposerSendShortcut(event, enterForNewLine)) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!input.trim() || (busy && aiFollowUp === "automatic")}
              onClick={() => void send()}
            >
              Send
            </button>
          </div>
        </section>
      </div>
      {attachOpen ? (
        <Modal
          title="Attach a page"
          onClose={() => setAttachOpen(false)}
          footer={
            <button type="button" className="btn" onClick={() => setAttachOpen(false)}>
              Cancel
            </button>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Attach a page to give this conversation its full content as context. You can remove it at any time.
          </p>
          <div className="field">
            <label className="label" htmlFor="chat-page-search">
              Search pages
            </label>
            <input
              id="chat-page-search"
              className="input"
              data-autofocus
              placeholder="Search pages by title"
              value={pageQuery}
              onChange={(event) => setPageQuery(event.target.value)}
            />
          </div>
          {pagesLoading ? <LoadingBlock label="Loading pages…" /> : null}
          {!pagesLoading && filteredPages.length === 0 ? (
            <p className="small muted" style={{ marginBottom: 0 }}>
              No pages match your search.
            </p>
          ) : null}
          {!pagesLoading && filteredPages.length > 0 ? (
            <ul className="chat-page-list" aria-label="Available pages">
              {filteredPages.map((pageItem) => (
                <li key={pageItem.id}>
                  <button
                    type="button"
                    className="chat-page-option"
                    onClick={() => {
                      setAttachedPage({
                        id: pageItem.id,
                        title: pageItem.title || "Untitled",
                        icon: pageItem.icon ?? null,
                      });
                      setAttachOpen(false);
                    }}
                  >
                    <PageIcon icon={pageItem.icon ?? "file-text"} size={15} />
                    <span>{pageItem.title || "Untitled"}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </Modal>
      ) : null}
      {shareDialog ? (
        <Modal
          title="Share chat"
          onClose={() => setShareDialog(null)}
          footer={
            <>
              <button type="button" className="btn btn-danger" onClick={() => void stopSharing()}>
                Stop sharing
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setShareDialog(null)}>
                Close
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Anyone with this read-only link can view &quot;{shareDialog.title}&quot; and its messages.
          </p>
          <div className="field">
            <label className="label" htmlFor="chat-share-link">
              Public link
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="chat-share-link"
                className="input"
                readOnly
                value={`${window.location.origin}${shareDialog.url}`}
              />
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void copyTextToClipboard(`${window.location.origin}${shareDialog.url}`).then((copied) => {
                    if (copied) notify("Link copied.");
                    else notify("Could not copy link.", "error");
                  });
                }}
              >
                Copy link
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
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

const MAX_MEETING_AUDIO_BYTES = 10 * 1024 * 1024;

async function audioFileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return window.btoa(binary);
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
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioInputKey, setAudioInputKey] = useState(0);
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
            Transcript
          </label>
          <textarea
            id="meet-transcript"
            className="textarea"
            rows={5}
            value={transcript}
            onChange={(event) => setTranscript(event.target.value)}
            placeholder="Paste the meeting transcript, or upload audio below"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="meet-audio">
            Audio file (optional)
          </label>
          <input
            key={audioInputKey}
            id="meet-audio"
            className="input"
            type="file"
            accept="audio/*"
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              if (file && file.size > MAX_MEETING_AUDIO_BYTES) {
                notify("Audio file must be 10 MB or smaller.", "error");
                setAudioFile(null);
                setAudioInputKey((value) => value + 1);
                return;
              }
              setAudioFile(file);
            }}
          />
          <p className="small" style={{ marginTop: 4 }}>
            Upload a recording up to 10 MB to transcribe with the audio transcription provider configured in Settings,
            AI. When an audio file is selected, the transcript text is ignored.
          </p>
          {audioFile ? (
            <p className="small" style={{ marginTop: 4 }}>
              Selected: {audioFile.name} ({Math.max(1, Math.ceil(audioFile.size / 1024))} KB)
            </p>
          ) : null}
        </div>
        <label className="checkbox-row" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> I confirm
          that participants consented to recording/transcription
        </label>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!title.trim() || (!transcript.trim() && !audioFile) || !consent || busy}
          onClick={async () => {
            setBusy(true);
            try {
              const payload: Record<string, unknown> = { title, consent };
              if (audioFile) {
                payload.audioBase64 = await audioFileToBase64(audioFile);
                payload.audioMimeType = audioFile.type || "audio/webm";
              } else {
                payload.transcript = transcript;
              }
              await api.post<{ meetingNote: { pageId: string } }>(
                `/api/workspaces/${props.workspaceId}/ai/meeting-notes`,
                payload,
              );
              notify("Meeting note created.");
              setTitle("");
              setTranscript("");
              setAudioFile(null);
              setAudioInputKey((value) => value + 1);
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
                  <div style={{ width: 160 }}>
                    <SelectMenu
                      value={grant.level}
                      ariaLabel={`Permission for ${grant.title || "Untitled"}`}
                      options={GRANT_LEVELS.map(([value, label]) => ({
                        value,
                        label,
                        icon: value === "full" ? ("shield" as const) : ("user" as const),
                      }))}
                      onChange={(value) => void updateGrant(grant, value)}
                    />
                  </div>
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
            <div style={{ width: 160 }}>
              <SelectMenu
                value={level}
                ariaLabel="Permission level"
                options={GRANT_LEVELS.map(([value, label]) => ({
                  value,
                  label,
                  icon: value === "full" ? ("shield" as const) : ("user" as const),
                }))}
                onChange={setLevel}
              />
            </div>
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
  const confirm = useConfirm();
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
  const [memoryAgent, setMemoryAgent] = useState<{ id: string; name: string } | null>(null);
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
                aria-label={`Memories for ${agent.name}`}
                onClick={() => setMemoryAgent({ id: agent.id, name: agent.name })}
              >
                <Icon name="sparkles" size={14} /> Memories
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
                  if (
                    !(await confirm({
                      title: "Delete agent",
                      message: `Delete agent ${agent.name}?`,
                      confirmLabel: "Delete",
                      danger: true,
                    }))
                  )
                    return;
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
      {memoryAgent ? <AgentMemoriesModal agent={memoryAgent} onClose={() => setMemoryAgent(null)} /> : null}
    </div>
  );
}

function AgentMemoriesModal(props: { agent: { id: string; name: string }; onClose: () => void }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [enabled, setEnabled] = useState(true);
  const [memories, setMemories] = useState<Array<{ id: string; content: string; updatedAt: string }>>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await api.getWithRetry<{ enabled: boolean; memories: typeof memories }>(
        `/api/ai/agents/${props.agent.id}/memories`,
      );
      setEnabled(result.enabled);
      setMemories(result.memories);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setLoading(false);
    }
  }, [notify, props.agent.id]);
  useEffect(() => {
    void load();
  }, [load]);
  async function addMemory() {
    const content = draft.trim();
    if (!content) return;
    setBusy(true);
    try {
      const result = await api.post<{ memory: (typeof memories)[number] }>(
        `/api/ai/agents/${props.agent.id}/memories`,
        { content },
      );
      setDraft("");
      setMemories((current) => [result.memory, ...current.filter((item) => item.id !== result.memory.id)]);
      notify("Agent memory saved.");
      await load().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  async function deleteMemory(memory: { id: string; content: string }) {
    const approved = await confirm({
      title: "Delete agent memory",
      message: `Delete "${memory.content.slice(0, 80)}${memory.content.length > 80 ? "..." : ""}" from ${props.agent.name}?`,
      confirmLabel: "Delete memory",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/ai/memories/${memory.id}`);
      setMemories((current) => current.filter((item) => item.id !== memory.id));
      notify("Agent memory deleted.");
      await load().catch(() => undefined);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <Modal title={`Memories for ${props.agent.name}`} onClose={props.onClose} wide>
      <div className="stack">
        <p className="small" style={{ margin: 0 }}>
          Agent memories are persistent facts shared with everyone who chats with this agent. They are only used when
          agent memories are enabled for the workspace.
        </p>
        {!enabled ? (
          <div className="banner">
            Agent memories are disabled for this workspace. An owner or admin can enable them in Settings, AI tab.
          </div>
        ) : null}
        {loading ? (
          <LoadingBlock />
        ) : (
          <>
            <div className="row" style={{ gap: 8 }}>
              <input
                className="input"
                style={{ flex: 1 }}
                aria-label="New agent memory"
                placeholder="e.g. Always report metrics in USD"
                value={draft}
                disabled={!enabled || busy}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void addMemory();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-primary"
                disabled={!enabled || busy || !draft.trim()}
                onClick={() => void addMemory()}
              >
                {busy ? <Spinner /> : <Icon name="plus" size={14} />} Add memory
              </button>
            </div>
            {memories.length === 0 ? (
              <p className="small" style={{ margin: 0 }}>
                No memories saved for this agent yet.
              </p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                {memories.map((memory) => (
                  <div key={memory.id} className="item-row">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div>{memory.content}</div>
                      <div className="small muted">Updated {formatDate(memory.updatedAt)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      aria-label={`Delete agent memory: ${memory.content}`}
                      onClick={() => void deleteMemory(memory)}
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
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
        <p className="small muted" style={{ marginTop: 8 }}>
          Allowed AI models:{" "}
          {Array.isArray(status.policy.allowedModels) && status.policy.allowedModels.length > 0
            ? (status.policy.allowedModels as string[]).join(", ")
            : "All models"}
        </p>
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
