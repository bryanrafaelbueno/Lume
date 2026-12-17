import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Icon } from "./Icon";
import { EmptyState, errorMessage, LoadingBlock, Modal, useToast } from "./ui";

interface MailAccount {
  id: string;
  provider: string;
  email: string;
  displayName: string;
  status: string;
  sandbox: boolean;
  createdAt: string;
}

interface MailMessage {
  id: string;
  accountId: string;
  threadId: string;
  folder: string;
  direction: string;
  from: { email: string; name: string };
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  snippet: string;
  isRead: boolean;
  isStarred: boolean;
  labels: string[];
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const FOLDERS: Array<[folder: string, label: string]> = [
  ["inbox", "Caixa de entrada"],
  ["sent", "Enviados"],
  ["drafts", "Rascunhos"],
  ["archive", "Arquivo"],
  ["trash", "Lixeira"],
];

export function MailPage(props: { workspaceId: string; userEmail?: string }) {
  const { notify } = useToast();
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null);
  const [folder, setFolder] = useState("inbox");
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<MailMessage[] | null>(null);
  const [folders, setFolders] = useState<Record<string, { total: number; unread: number }>>({});
  const [selected, setSelected] = useState<MailMessage | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const loadAccounts = useCallback(async () => {
    try {
      const result = await api.get<{ accounts: MailAccount[] }>(`/api/workspaces/${props.workspaceId}/mail/accounts`);
      setAccounts(result.accounts);
      return result.accounts;
    } catch (caught) {
      notify(errorMessage(caught), "error");
      setAccounts([]);
      return [];
    }
  }, [props.workspaceId, notify]);

  const loadMessages = useCallback(async () => {
    try {
      const params = new URLSearchParams({ folder });
      if (query.trim()) params.set("q", query.trim());
      const result = await api.get<{ messages: MailMessage[]; folders: typeof folders }>(
        `/api/workspaces/${props.workspaceId}/mail/messages?${params.toString()}`,
      );
      setMessages(result.messages);
      setFolders(result.folders);
    } catch (caught) {
      notify(errorMessage(caught), "error");
      setMessages([]);
    }
  }, [props.workspaceId, folder, query, notify]);

  useEffect(() => {
    void loadAccounts().then((list) => {
      if (list.length > 0) void loadMessages();
      else setMessages([]);
    });
  }, [loadAccounts, loadMessages]);

  useEffect(() => {
    if (accounts && accounts.length > 0) void loadMessages();
  }, [accounts, loadMessages]);

  async function connectAccount(provider: "gmail" | "microsoft" | "imap") {
    setBusy(true);
    try {
      const email = props.userEmail || "seed@lume.local";
      const result = await api.post<{ account: MailAccount }>(`/api/workspaces/${props.workspaceId}/mail/accounts`, {
        provider,
        email,
        displayName: email.split("@")[0],
        sandbox: true,
      });
      await api.post(`/api/workspaces/${props.workspaceId}/mail/accounts/${result.account.id}/sync`, {});
      notify(
        `${provider === "gmail" ? "Gmail" : provider === "microsoft" ? "Microsoft 365" : "IMAP"} conectado em modo sandbox.`,
      );
      await loadAccounts();
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  async function syncAll() {
    if (!accounts?.length) return;
    setBusy(true);
    try {
      let synced = 0;
      for (const account of accounts) {
        const result = await api.post<{ synced: number }>(
          `/api/workspaces/${props.workspaceId}/mail/accounts/${account.id}/sync`,
          {},
        );
        synced += result.synced;
      }
      notify(synced > 0 ? `${synced} mensagem(ns) sincronizada(s).` : "Caixa de entrada já está atualizada.");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  async function openMessage(message: MailMessage) {
    setSelected(message);
    if (!message.isRead) {
      try {
        const result = await api.patch<{ message: MailMessage }>(
          `/api/workspaces/${props.workspaceId}/mail/messages/${message.id}`,
          { isRead: true },
        );
        setSelected(result.message);
        setMessages((current) => current?.map((item) => (item.id === message.id ? result.message : item)) ?? null);
        void loadMessages();
      } catch (caught) {
        notify(errorMessage(caught), "error");
      }
    }
  }

  async function updateMessage(message: MailMessage, patch: Record<string, unknown>) {
    try {
      const result = await api.patch<{ message: MailMessage }>(
        `/api/workspaces/${props.workspaceId}/mail/messages/${message.id}`,
        patch,
      );
      if (selected?.id === message.id) setSelected(result.message);
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function removeMessage(message: MailMessage) {
    try {
      const result = await api.delete<{ permanent: boolean }>(
        `/api/workspaces/${props.workspaceId}/mail/messages/${message.id}`,
      );
      setSelected(null);
      notify(result.permanent ? "Mensagem excluída permanentemente." : "Mensagem movida para a lixeira.");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function restoreMessage(message: MailMessage) {
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/mail/messages/${message.id}/restore`, {});
      setSelected(null);
      notify("Mensagem restaurada.");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function submitCompose(asDraft: boolean) {
    if (!accounts?.length) {
      notify("Conecte uma conta de e-mail primeiro.", "error");
      return;
    }
    const recipients = to
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (recipients.length === 0 || !body.trim()) {
      notify("Informe ao menos um destinatário e a mensagem.", "error");
      return;
    }
    setBusy(true);
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/mail/messages`, {
        accountId: accounts[0]!.id,
        to: recipients,
        cc: cc
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
        subject: subject.trim() || "(sem assunto)",
        body,
        folder: asDraft ? "drafts" : "sent",
      });
      setComposeOpen(false);
      setTo("");
      setCc("");
      setSubject("");
      setBody("");
      notify(asDraft ? "Rascunho salvo." : "E-mail enviado.");
      setFolder(asDraft ? "drafts" : "sent");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  function sendMessage(event: FormEvent) {
    event.preventDefault();
    void submitCompose(false);
  }

  const activeAccount = accounts?.[0] ?? null;

  return (
    <div className="page-container mail-page">
      <div className="page-header">
        <div>
          <div className="row" style={{ gap: 10 }}>
            <h1>Lume Mail</h1>
            <span className="badge badge-muted">standalone · FUN-095</span>
          </div>
          <p className="page-subtitle">
            Cliente de e-mail standalone da edição Lume: conecte Gmail, Microsoft 365 ou IMAP, leia, escreva, arquive e
            organize mensagens no workspace.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void syncAll()}
            disabled={busy || !accounts?.length}
          >
            <Icon name="refresh" size={14} /> Sincronizar
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setComposeOpen(true)}>
            <Icon name="mail" size={14} /> Novo e-mail
          </button>
        </div>
      </div>

      {accounts === null ? <LoadingBlock label="Carregando contas de e-mail…" /> : null}
      {accounts && accounts.length === 0 ? (
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Conecte uma conta de e-mail</h2>
          <p className="small" style={{ marginBottom: 12 }}>
            O modo sandbox é gratuito e local (sem credenciais externas). Para uma conta real, configure o provedor no
            servidor/ambiente; a interface standalone permanece opcional.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void connectAccount("gmail")}
            >
              <Icon name="mail" size={14} /> Conectar Gmail
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void connectAccount("microsoft")}>
              <Icon name="mail" size={14} /> Conectar Microsoft 365
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void connectAccount("imap")}>
              <Icon name="mail" size={14} /> Conectar IMAP
            </button>
          </div>
        </section>
      ) : null}

      {accounts && accounts.length > 0 ? (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            {FOLDERS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`btn btn-sm${folder === id ? " btn-primary" : ""}`}
                aria-pressed={folder === id}
                onClick={() => {
                  setFolder(id);
                  setSelected(null);
                }}
              >
                {label}
                {folders[id]?.total ? (
                  <span className="badge badge-muted" style={{ marginLeft: 4 }}>
                    {folders[id]!.total}
                  </span>
                ) : null}
              </button>
            ))}
            <span className="small" style={{ marginLeft: "auto" }}>
              {activeAccount ? `${activeAccount.email} · ${activeAccount.provider} · sandbox` : ""}
            </span>
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            <input
              className="input"
              style={{ maxWidth: 340 }}
              role="searchbox"
              aria-label="Buscar e-mails"
              placeholder="Buscar por assunto, remetente ou conteúdo…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button type="button" className="btn btn-sm" onClick={() => void loadMessages()}>
              Buscar
            </button>
          </div>
          {!messages ? <LoadingBlock label="Carregando mensagens…" /> : null}
          {messages && messages.length === 0 ? (
            <EmptyState title="Nenhuma mensagem nesta pasta" hint="Sincronize a conta ou escreva um novo e-mail." />
          ) : null}
          {messages && messages.length > 0 ? (
            <div className="panel" style={{ padding: 0 }}>
              {messages.map((message) => (
                <button
                  key={message.id}
                  type="button"
                  className="item-row mail-row"
                  style={{
                    width: "100%",
                    border: 0,
                    borderBottom: "1px solid var(--color-border-subtle)",
                    background: message.isRead ? "transparent" : "var(--color-accent-subtle)",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                  onClick={() => void openMessage(message)}
                >
                  <Icon name={message.isStarred ? "star-filled" : "star"} size={15} />
                  <span style={{ minWidth: 150, fontWeight: message.isRead ? 500 : 700 }}>
                    {message.direction === "outbound"
                      ? `Para: ${message.to.join(", ")}`
                      : message.from.name || message.from.email}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong>{message.subject || "(sem assunto)"}</strong>{" "}
                    <span className="small">{message.snippet}</span>
                  </span>
                  <span className="small">{formatDate(message.sentAt ?? message.updatedAt)}</span>
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {selected ? (
        <Modal
          title={selected.subject || "(sem assunto)"}
          wide
          onClose={() => setSelected(null)}
          footer={
            <div className="row" style={{ width: "100%" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void updateMessage(selected, { isStarred: !selected.isStarred })}
              >
                <Icon name={selected.isStarred ? "star-filled" : "star"} size={14} />{" "}
                {selected.isStarred ? "Remover estrela" : "Estrelar"}
              </button>
              {selected.folder !== "archive" && selected.folder !== "trash" ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    await updateMessage(selected, { folder: "archive" });
                    setSelected(null);
                  }}
                >
                  <Icon name="archive" size={14} /> Arquivar
                </button>
              ) : null}
              {selected.folder === "trash" ? (
                <button type="button" className="btn btn-sm" onClick={() => void restoreMessage(selected)}>
                  Restaurar
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ marginLeft: "auto" }}
                onClick={() => void removeMessage(selected)}
              >
                <Icon name="trash" size={14} /> {selected.folder === "trash" ? "Excluir permanentemente" : "Excluir"}
              </button>
            </div>
          }
        >
          <div className="stack">
            <div className="small">
              De: <strong>{selected.from.name || selected.from.email}</strong> &lt;{selected.from.email}&gt;
              <br />
              Para: {selected.to.join(", ")}
              {selected.cc.length > 0 ? ` · Cc: ${selected.cc.join(", ")}` : ""}
              <br />
              {formatDate(selected.sentAt ?? selected.createdAt)}
            </div>
            <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}>{selected.body}</p>
          </div>
        </Modal>
      ) : null}

      {composeOpen ? (
        <Modal title="Novo e-mail" onClose={() => setComposeOpen(false)} wide>
          <form className="stack" onSubmit={sendMessage}>
            <div className="field">
              <label className="label" htmlFor="mail-to">
                Para
              </label>
              <input
                id="mail-to"
                className="input"
                type="text"
                placeholder="pessoa@exemplo.com, outra@exemplo.com"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="mail-cc">
                Cc (opcional)
              </label>
              <input id="mail-cc" className="input" value={cc} onChange={(event) => setCc(event.target.value)} />
            </div>
            <div className="field">
              <label className="label" htmlFor="mail-subject">
                Assunto
              </label>
              <input
                id="mail-subject"
                className="input"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="mail-body">
                Mensagem
              </label>
              <textarea
                id="mail-body"
                className="textarea"
                rows={8}
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
            </div>
            <div className="row">
              <button type="button" className="btn" disabled={busy} onClick={() => void submitCompose(true)}>
                Salvar rascunho
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Icon name="send" size={14} /> Enviar
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
