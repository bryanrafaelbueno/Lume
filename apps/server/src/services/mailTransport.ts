import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { htmlToText } from "../lib/mailBody";

export interface MailServerConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
}

export interface FetchedImapMessage {
  uid: number;
  messageId: string | null;
  fromName: string;
  fromEmail: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  htmlBody?: string | null;
  snippet: string;
  sentAt: string | null;
  labels: string[];
  isRead: boolean;
  isStarred: boolean;
}

export interface OutgoingImapMessage {
  fromName: string;
  fromEmail: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
}

function imapOptions(config: MailServerConfig) {
  return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    logger: false as const,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    disableAutoIdle: true,
  };
}

function smtpTransport(config: MailServerConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  });
}

function addressList(value: unknown): string[] {
  if (!value) return [];
  const entries = Array.isArray(value) ? value : [value];
  const addresses: string[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const nested = (entry as { value?: unknown }).value;
    if (Array.isArray(nested)) {
      for (const item of nested) {
        const address = (item as { address?: unknown })?.address;
        if (typeof address === "string" && address) addresses.push(address);
      }
    } else {
      const address = (entry as { address?: unknown }).address;
      if (typeof address === "string" && address) addresses.push(address);
    }
  }
  return addresses;
}

export async function verifyImapConnection(config: MailServerConfig): Promise<void> {
  const client = new ImapFlow(imapOptions(config));
  try {
    await client.connect();
    await client.mailboxOpen("INBOX");
  } finally {
    await client.logout().catch(() => undefined);
  }
}

export async function verifySmtpConnection(config: MailServerConfig): Promise<void> {
  const transporter = smtpTransport(config);
  try {
    await transporter.verify();
  } finally {
    transporter.close();
  }
}

export async function fetchImapInbox(config: MailServerConfig, limit = 20): Promise<FetchedImapMessage[]> {
  const client = new ImapFlow(imapOptions(config));
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const found = await client.search({ all: true }, { uid: true });
      const uids = Array.isArray(found) ? found.slice(-limit) : [];
      const messages: FetchedImapMessage[] = [];
      for (const uid of uids) {
        const fetched = await client.fetchOne(
          String(uid),
          { uid: true, source: true, flags: true, internalDate: true },
          { uid: true },
        );
        if (!fetched || !fetched.source) continue;
        const parsed = await simpleParser(fetched.source);
        const from = parsed.from?.value?.[0];
        const html = typeof parsed.html === "string" ? parsed.html : "";
        const htmlText = html ? htmlToText(html) : "";
        const body = (parsed.text?.trim() ? parsed.text : htmlText).trim();
        const flags = Array.from(fetched.flags ?? []).map((flag) => flag.toLowerCase());
        const internalDate = fetched.internalDate ? new Date(fetched.internalDate) : null;
        const sentAt =
          parsed.date && !Number.isNaN(parsed.date.getTime())
            ? parsed.date.toISOString()
            : internalDate && !Number.isNaN(internalDate.getTime())
              ? internalDate.toISOString()
              : null;
        messages.push({
          uid: fetched.uid,
          messageId: parsed.messageId ?? null,
          fromName: from?.name ?? "",
          fromEmail: from?.address ?? "",
          to: addressList(parsed.to),
          cc: addressList(parsed.cc),
          bcc: addressList(parsed.bcc),
          subject: parsed.subject?.trim() || "(no subject)",
          body,
          htmlBody: html.trim() || null,
          snippet: body.replace(/\s+/g, " ").slice(0, 180),
          sentAt,
          labels: flags.map((flag) => flag.replace(/^\\/, "")).filter((flag) => flag && flag !== "recent"),
          isRead: flags.includes("\\seen"),
          isStarred: flags.includes("\\flagged"),
        });
      }
      return messages;
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
}

export async function sendImapMessage(
  config: MailServerConfig,
  message: OutgoingImapMessage,
): Promise<{ messageId: string | null }> {
  const transporter = smtpTransport(config);
  try {
    const info = await transporter.sendMail({
      from: { name: message.fromName, address: message.fromEmail },
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.body,
    });
    return { messageId: info.messageId ? String(info.messageId) : null };
  } finally {
    transporter.close();
  }
}
