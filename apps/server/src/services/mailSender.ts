import type { AppConfig } from "../config";
import type { DbClient } from "../db/client";
import { errors } from "../lib/errors";
import { decryptSecret } from "../lib/secrets";
import { googleAccessTokenForUser } from "./googleOAuth";
import { sendImapMessage } from "./mailTransport";

export interface UserMailInput {
  workspaceId: string;
  userId: string;
  accountId?: string | null;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  displayName?: string | null;
  replyTo?: string | null;
}

interface MailAccountRecord {
  id: string;
  provider: string;
  email: string;
  display_name: string;
  settings: {
    imapHost?: string;
    imapPort?: number;
    imapSecure?: boolean;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    username?: string;
    passwordEnc?: string;
  };
}

function cleanHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function addressHeader(name: string, email: string): string {
  const cleanName = cleanHeader(name);
  if (!cleanName) return cleanHeader(email);
  return `${cleanName.replace(/"/g, "")} <${cleanHeader(email)}>`;
}

function validateAddresses(addresses: string[], label: string): string[] {
  const result: string[] = [];
  for (const raw of addresses) {
    const address = raw.trim();
    if (!address) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      throw errors.validation(`Invalid ${label} email address: ${address}`);
    }
    result.push(address);
  }
  return result;
}

/** Sends an email through the clicking user's connected Gmail or IMAP/SMTP account. */
export async function sendMailFromUserAccount(
  db: DbClient,
  config: AppConfig,
  input: UserMailInput,
): Promise<{ provider: string; messageId: string | null; accountId: string; from: string }> {
  const to = validateAddresses(input.to, "recipient");
  const cc = validateAddresses(input.cc ?? [], "cc");
  const bcc = validateAddresses(input.bcc ?? [], "bcc");
  if (to.length === 0) throw errors.validation("Add at least one recipient email address");
  const subject = cleanHeader(input.subject || "(no subject)");
  const body = input.body ?? "";
  const replyTo = input.replyTo?.trim() || null;

  const accountResult = input.accountId
    ? await db.query<MailAccountRecord>(
        "SELECT id, provider, email, display_name, settings FROM mail_accounts WHERE id = $1 AND workspace_id = $2 AND user_id = $3",
        [input.accountId, input.workspaceId, input.userId],
      )
    : await db.query<MailAccountRecord>(
        `SELECT id, provider, email, display_name, settings FROM mail_accounts
         WHERE workspace_id = $1 AND user_id = $2
         ORDER BY CASE WHEN provider = 'gmail' THEN 0 ELSE 1 END, created_at ASC LIMIT 1`,
        [input.workspaceId, input.userId],
      );
  const account = accountResult.rows[0];
  if (!account) {
    throw errors.validation("Connect a Gmail or IMAP/SMTP account in Lume Mail before using Send mail");
  }
  const displayName = input.displayName?.trim() || account.display_name || account.email;

  if (account.provider === "gmail") {
    const token = await googleAccessTokenForUser(db, config, input.workspaceId, input.userId).catch(() => null);
    if (!token) {
      throw errors.validation("Reconnect your Google account in Lume Mail to send email from this button");
    }
    const headers = [
      `From: ${addressHeader(displayName, account.email)}`,
      `To: ${to.join(", ")}`,
      ...(cc.length > 0 ? [`Cc: ${cc.join(", ")}`] : []),
      ...(bcc.length > 0 ? [`Bcc: ${bcc.join(", ")}`] : []),
      ...(replyTo ? [`Reply-To: ${cleanHeader(replyTo)}`] : []),
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "",
      body,
    ].join("\r\n");
    const base = config.googleGmailApiUrl.replace(/\/+$/, "");
    const response = await fetch(`${base}/users/me/messages/send`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw: Buffer.from(headers, "utf8").toString("base64url") }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      throw errors.validation(`Gmail send failed (${response.status}): ${detail}`);
    }
    const sent = (await response.json().catch(() => ({}))) as { id?: string };
    return { provider: "gmail", messageId: sent.id ?? null, accountId: account.id, from: account.email };
  }

  if (account.provider === "imap") {
    const settings = account.settings ?? {};
    if (
      !settings.imapHost ||
      !settings.imapPort ||
      !settings.smtpHost ||
      !settings.smtpPort ||
      !settings.username ||
      !settings.passwordEnc
    ) {
      throw errors.validation("IMAP account settings are incomplete. Reconnect the account in Lume Mail.");
    }
    let password = "";
    try {
      password = decryptSecret(config.signingSecret, settings.passwordEnc);
    } catch {
      throw errors.validation("Could not read the saved IMAP password. Reconnect the account in Lume Mail.");
    }
    try {
      const sent = await sendImapMessage(
        {
          host: settings.smtpHost,
          port: settings.smtpPort,
          secure: settings.smtpSecure !== false,
          username: settings.username,
          password,
        },
        {
          fromName: displayName,
          fromEmail: account.email,
          to,
          cc,
          bcc,
          subject,
          body,
        },
      );
      return { provider: "imap", messageId: sent.messageId, accountId: account.id, from: account.email };
    } catch (caught) {
      if (caught instanceof Error && caught.name === "AppError") throw caught;
      const message = (caught instanceof Error ? caught.message : String(caught)).split(password).join("[redacted]");
      throw errors.validation(`SMTP send failed: ${message.replace(/\s+/g, " ").trim().slice(0, 300)}`);
    }
  }

  throw errors.validation("Unsupported mail account provider");
}
