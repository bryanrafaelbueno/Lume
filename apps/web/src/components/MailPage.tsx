import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Icon } from "./Icon";
import { EmptyState, errorMessage, LoadingBlock, Modal, useConfirm, useToast } from "./ui";

interface MailAccount {
  id: string;
  provider: string;
  email: string;
  displayName: string;
  status: string;
  settings?: {
    imapHost?: string;
    imapPort?: number;
    imapSecure?: boolean;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    username?: string;
    oauth?: boolean;
  };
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
  bodyHtml?: string | null;
  snippet: string;
  isRead: boolean;
  isStarred: boolean;
  labels: string[];
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const FOLDERS: Array<[folder: string, label: string]> = [
  ["inbox", "Inbox"],
  ["sent", "Sent"],
  ["drafts", "Drafts"],
  ["archive", "Archive"],
  ["trash", "Trash"],
];

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function linkifyEmailText(text: string): string {
  const pattern = /<((?:https?:\/\/|mailto:)[^\s<>]+)>|((?:https?:\/\/|www\.)[^\s<>]+)/gi;
  let output = "";
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    output += escapeEmailHtml(text.slice(lastIndex, match.index));
    let rawUrl = (match[1] ?? match[2] ?? "").trim();
    let trailing = "";
    const trailingMatch = /[.,;:!?)\]}]+$/.exec(rawUrl);
    if (trailingMatch) {
      trailing = trailingMatch[0];
      rawUrl = rawUrl.slice(0, -trailing.length);
    }
    if (rawUrl) {
      const href = rawUrl.toLowerCase().startsWith("www.") ? `https://${rawUrl}` : rawUrl;
      output += `<a href="${escapeEmailHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeEmailHtml(rawUrl)}</a>`;
    }
    output += escapeEmailHtml(trailing);
    lastIndex = match.index + match[0].length;
  }
  output += escapeEmailHtml(text.slice(lastIndex));
  return output;
}

function plainTextToEmailHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  const paragraphs: string[] = [];
  let current: string[] = [];
  const flush = () => {
    const paragraph = current.join(" ").trim();
    if (paragraph) paragraphs.push(linkifyEmailText(paragraph));
    current = [];
  };
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    const standaloneLink =
      /^<(?:(?:https?:\/\/|mailto:)[^\s<>]+)>$/i.test(line) || /^(?:(?:https?:\/\/|www\.)\S+)$/i.test(line);
    const listLine = /^(?:[-*•]|\d+[.)]|>)/.test(line);
    if (standaloneLink || listLine) {
      flush();
      paragraphs.push(linkifyEmailText(line));
      continue;
    }
    if (current.length > 0 && /[.!?;:]$/.test(current[current.length - 1] ?? "")) flush();
    current.push(line);
  }
  flush();
  return paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join("");
}

function buildEmailHtmlDocument(html: string): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base target="_blank">
<style>
  html, body { margin: 0; padding: 0; }
  body {
    box-sizing: border-box;
    padding: 14px 16px;
    background: #ffffff;
    color: #1f2328;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    font-size: 14px;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  a { color: #1a5fd0; text-decoration: underline; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table { border-collapse: collapse; max-width: 100%; }
  pre { white-space: pre-wrap; }
  blockquote { margin: 8px 0; padding-left: 10px; border-left: 3px solid #d0d5dd; color: #555; }
</style>
</head>
<body>${html}</body>
</html>`;
}

function EmailHtmlFrame(props: { html: string }) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(320);
  const measure = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    try {
      const doc = frame.contentDocument;
      if (!doc?.documentElement) return;
      const contentHeight = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0);
      setHeight(Math.max(180, Math.min(640, Math.ceil(contentHeight))));
    } catch {
      // The frame may still be loading; onLoad retries the measurement.
    }
  }, []);
  useEffect(() => {
    setHeight(320);
    const timers = [window.setTimeout(measure, 150), window.setTimeout(measure, 600)];
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [props.html, measure]);
  return (
    <iframe
      ref={frameRef}
      title="Email HTML content"
      className="mail-html-frame"
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      style={{ height }}
      srcDoc={buildEmailHtmlDocument(props.html)}
      onLoad={() => {
        measure();
        window.setTimeout(measure, 200);
      }}
    />
  );
}

export function MailPage(props: { workspaceId: string; userEmail?: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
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
  const [imapOpen, setImapOpen] = useState(false);
  const [imapEmail, setImapEmail] = useState("");
  const [imapDisplayName, setImapDisplayName] = useState("");
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState("993");
  const [imapSecure, setImapSecure] = useState(true);
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("465");
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [imapUsername, setImapUsername] = useState("");
  const [imapPassword, setImapPassword] = useState("");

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

  async function submitImap(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post<{ account: MailAccount }>(`/api/workspaces/${props.workspaceId}/mail/accounts`, {
        provider: "imap",
        email: imapEmail.trim(),
        displayName: imapDisplayName.trim(),
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort),
        imapSecure,
        smtpHost: smtpHost.trim(),
        smtpPort: Number(smtpPort),
        smtpSecure,
        username: imapUsername.trim() || undefined,
        password: imapPassword,
      });
      setImapOpen(false);
      setImapPassword("");
      notify("IMAP account connected.");
      await loadAccounts();
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  async function disconnectAccount(account: MailAccount) {
    const name = account.provider === "gmail" ? "Gmail" : "IMAP";
    const note =
      account.provider === "gmail" ? " This also signs out your Google account and disconnects Google Calendar." : "";
    if (
      !(await confirm({
        title: "Disconnect account",
        message: `Disconnect ${account.email}?${note}`,
        confirmLabel: "Disconnect",
        danger: true,
      }))
    )
      return;
    setBusy(true);
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/mail/accounts/${account.id}`);
      notify(`${name} account disconnected.`);
      setSelected(null);
      const next = await loadAccounts();
      if (next.length > 0) await loadMessages();
      else setMessages([]);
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
      notify(synced > 0 ? `${synced} message(s) synced.` : "Inbox is already up to date.");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }

  async function openMessage(message: MailMessage) {
    setSelected(message);
    let opened = message;
    if (!message.isRead) {
      try {
        const result = await api.patch<{ message: MailMessage }>(
          `/api/workspaces/${props.workspaceId}/mail/messages/${message.id}`,
          { isRead: true },
        );
        opened = result.message;
        setSelected((current) => (current?.id === message.id ? result.message : current));
        setMessages((current) => current?.map((item) => (item.id === message.id ? result.message : item)) ?? null);
        void loadMessages();
      } catch (caught) {
        notify(errorMessage(caught), "error");
        return;
      }
    }
    const account = accounts?.find((item) => item.id === message.accountId);
    if (!opened.bodyHtml && account?.provider === "gmail") {
      try {
        const refreshed = await api.post<{ message: MailMessage }>(
          `/api/workspaces/${props.workspaceId}/mail/messages/${message.id}/refresh`,
          {},
        );
        setSelected((current) => (current?.id === message.id ? refreshed.message : current));
        setMessages((current) => current?.map((item) => (item.id === message.id ? refreshed.message : item)) ?? null);
      } catch {
        // Keep the readable plain-text rendering when the live refresh is unavailable.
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
      notify(result.permanent ? "Message deleted permanently." : "Message moved to trash.");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function restoreMessage(message: MailMessage) {
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/mail/messages/${message.id}/restore`, {});
      setSelected(null);
      notify("Message restored.");
      await loadMessages();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function submitCompose(asDraft: boolean) {
    if (!accounts?.length) {
      notify("Connect an email account first.", "error");
      return;
    }
    const recipients = to
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (recipients.length === 0 || !body.trim()) {
      notify("Provide at least one recipient and the message.", "error");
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
        subject: subject.trim() || "(no subject)",
        body,
        folder: asDraft ? "drafts" : "sent",
      });
      setComposeOpen(false);
      setTo("");
      setCc("");
      setSubject("");
      setBody("");
      notify(asDraft ? "Draft saved." : "Email sent.");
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

  return (
    <div className="page-container mail-page">
      <div className="page-header">
        <div>
          <h1>Lume Mail</h1>
          <p className="page-subtitle">
            Connect your Gmail or IMAP/SMTP mailbox to read, write, archive and organize email in your workspace.
          </p>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void syncAll()}
            disabled={busy || !accounts?.length}
          >
            <Icon name="refresh" size={14} /> Sync
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setComposeOpen(true)}>
            <Icon name="mail" size={14} /> New email
          </button>
        </div>
      </div>

      {accounts === null ? <LoadingBlock label="Loading email accounts…" /> : null}
      {accounts && accounts.length === 0 ? (
        <section className="card">
          <h2 style={{ fontSize: "var(--text-xl)", marginBottom: 8 }}>Connect an email account</h2>
          <p className="small" style={{ marginBottom: 12 }}>
            Sign in with Google for Gmail, or connect any IMAP/SMTP mailbox with your server details and password.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => {
                window.location.href = `/api/oauth/google/start?workspaceId=${encodeURIComponent(props.workspaceId)}&returnTo=${encodeURIComponent("/app/mail")}`;
              }}
            >
              <Icon name="mail" size={14} /> Connect Gmail with Google
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setImapOpen(true)}>
              <Icon name="mail" size={14} /> Connect IMAP/SMTP
            </button>
          </div>
        </section>
      ) : null}

      {accounts && accounts.length > 0 ? (
        <>
          <div className="panel" style={{ padding: "8px 10px", marginBottom: 12 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <span className="small" style={{ fontWeight: 600 }}>
                Connected accounts
              </span>
              {accounts.map((account) => (
                <span
                  key={account.id}
                  className="row"
                  style={{
                    gap: 6,
                    padding: "2px 4px 2px 8px",
                    border: "1px solid var(--color-border-subtle)",
                    borderRadius: "var(--radius-md)",
                  }}
                >
                  <span className="small">
                    <strong>{account.email}</strong> · {account.provider === "gmail" ? "Gmail" : "IMAP/SMTP"}
                    {account.status !== "connected" ? ` · ${account.status}` : ""}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Disconnect ${account.email}`}
                    disabled={busy}
                    onClick={() => void disconnectAccount(account)}
                  >
                    Disconnect
                  </button>
                </span>
              ))}
            </div>
          </div>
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
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            <input
              className="input"
              style={{ maxWidth: 340 }}
              role="searchbox"
              aria-label="Search emails"
              placeholder="Search by subject, sender or content…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <button type="button" className="btn btn-sm" onClick={() => void loadMessages()}>
              Search
            </button>
          </div>
          {!messages ? <LoadingBlock label="Loading messages…" /> : null}
          {messages && messages.length === 0 ? (
            <EmptyState title="No messages in this folder" hint="Sync the account or write a new email." />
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
                      ? `To: ${message.to.join(", ")}`
                      : message.from.name || message.from.email}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong>{message.subject || "(no subject)"}</strong>{" "}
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
          title={selected.subject || "(no subject)"}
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
                {selected.isStarred ? "Unstar" : "Star"}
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
                  <Icon name="archive" size={14} /> Archive
                </button>
              ) : null}
              {selected.folder === "trash" ? (
                <button type="button" className="btn btn-sm" onClick={() => void restoreMessage(selected)}>
                  Restore
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ marginLeft: "auto" }}
                onClick={() => void removeMessage(selected)}
              >
                <Icon name="trash" size={14} /> {selected.folder === "trash" ? "Delete permanently" : "Delete"}
              </button>
            </div>
          }
        >
          <div className="stack">
            <div className="small">
              From: <strong>{selected.from.name || selected.from.email}</strong> &lt;{selected.from.email}&gt;
              <br />
              To: {selected.to.join(", ")}
              {selected.cc.length > 0 ? ` · Cc: ${selected.cc.join(", ")}` : ""}
              <br />
              {formatDate(selected.sentAt ?? selected.createdAt)}
            </div>
            <EmailHtmlFrame html={selected.bodyHtml ?? plainTextToEmailHtml(selected.body)} />
          </div>
        </Modal>
      ) : null}

      {composeOpen ? (
        <Modal title="New email" onClose={() => setComposeOpen(false)} wide>
          <form className="stack" onSubmit={sendMessage}>
            <div className="field">
              <label className="label" htmlFor="mail-to">
                To
              </label>
              <input
                id="mail-to"
                className="input"
                type="text"
                placeholder="person@example.com, other@example.com"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="mail-cc">
                Cc (optional)
              </label>
              <input id="mail-cc" className="input" value={cc} onChange={(event) => setCc(event.target.value)} />
            </div>
            <div className="field">
              <label className="label" htmlFor="mail-subject">
                Subject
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
                Message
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
                Save draft
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Icon name="send" size={14} /> Send
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {imapOpen ? (
        <Modal title="Connect IMAP/SMTP email" onClose={() => setImapOpen(false)} wide>
          <form className="stack" onSubmit={submitImap}>
            <p className="small" style={{ margin: 0 }}>
              Use the incoming (IMAP) and outgoing (SMTP) server details from your email provider. If your provider
              offers app passwords, use one instead of your main password. Your password is encrypted before storage.
            </p>
            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="imap-email">
                  Email address
                </label>
                <input
                  id="imap-email"
                  className="input"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={imapEmail}
                  onChange={(event) => setImapEmail(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="imap-display-name">
                  Display name (optional)
                </label>
                <input
                  id="imap-display-name"
                  className="input"
                  autoComplete="name"
                  value={imapDisplayName}
                  onChange={(event) => setImapDisplayName(event.target.value)}
                />
              </div>
            </div>
            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="imap-host">
                  IMAP server
                </label>
                <input
                  id="imap-host"
                  className="input"
                  required
                  placeholder="imap.example.com"
                  value={imapHost}
                  onChange={(event) => setImapHost(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="imap-port">
                  IMAP port
                </label>
                <input
                  id="imap-port"
                  className="input"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={imapPort}
                  onChange={(event) => setImapPort(event.target.value)}
                />
              </div>
            </div>
            <label className="checkbox-row small">
              <input type="checkbox" checked={imapSecure} onChange={(event) => setImapSecure(event.target.checked)} />{" "}
              Use TLS/SSL for IMAP (port 993)
            </label>
            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="smtp-host">
                  SMTP server
                </label>
                <input
                  id="smtp-host"
                  className="input"
                  required
                  placeholder="smtp.example.com"
                  value={smtpHost}
                  onChange={(event) => setSmtpHost(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="smtp-port">
                  SMTP port
                </label>
                <input
                  id="smtp-port"
                  className="input"
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={smtpPort}
                  onChange={(event) => setSmtpPort(event.target.value)}
                />
              </div>
            </div>
            <label className="checkbox-row small">
              <input type="checkbox" checked={smtpSecure} onChange={(event) => setSmtpSecure(event.target.checked)} />{" "}
              Use TLS/SSL for SMTP (port 465; disable for STARTTLS on 587)
            </label>
            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="imap-username">
                  Username (optional)
                </label>
                <input
                  id="imap-username"
                  className="input"
                  autoComplete="username"
                  placeholder="Defaults to your email address"
                  value={imapUsername}
                  onChange={(event) => setImapUsername(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="label" htmlFor="imap-password">
                  Password or app password
                </label>
                <input
                  id="imap-password"
                  className="input"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={imapPassword}
                  onChange={(event) => setImapPassword(event.target.value)}
                />
              </div>
            </div>
            <div className="row">
              <button type="button" className="btn" onClick={() => setImapOpen(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Connecting…" : "Connect account"}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
