import nodemailer from "nodemailer";
import type { AppConfig } from "../config";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

export interface EmailDeliveryResult {
  sent: boolean;
  provider: "resend" | "smtp" | "none";
  id?: string;
  error?: string;
}

export function emailConfigured(config: AppConfig): boolean {
  if (config.mailProvider === "resend") return Boolean(config.resendApiKey);
  if (config.mailProvider === "smtp") return Boolean(config.smtpHost);
  return false;
}

function providerError(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown; error?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error === "object" && "message" in parsed.error) {
      const message = (parsed.error as { message?: unknown }).message;
      if (typeof message === "string") return message;
    }
  } catch {
    // Keep the raw provider response when it is not JSON.
  }
  return body;
}

/** Sends transactional email through the configured provider (Resend HTTP API or SMTP). */
export async function sendEmail(config: AppConfig, message: EmailMessage): Promise<EmailDeliveryResult> {
  if (config.mailProvider === "resend") {
    if (!config.resendApiKey) {
      return { sent: false, provider: "resend", error: "Email delivery is not configured (missing Resend API key)." };
    }
    try {
      const endpoint = `${config.resendBaseUrl.replace(/\/+$/, "")}/emails`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.resendApiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: config.mailFrom,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
          ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.text();
      if (!response.ok) {
        const detail = providerError(body).replace(/\s+/g, " ").slice(0, 300);
        if (response.status === 403 && /only send testing emails to your own email address/i.test(detail)) {
          return {
            sent: false,
            provider: "resend",
            error:
              "Resend is in testing mode because no sending domain is verified. Emails can currently be sent only to the Resend account owner's address. Share the invite link manually, or verify a domain in Resend to email other recipients.",
          };
        }
        return { sent: false, provider: "resend", error: `Resend error (${response.status}): ${detail}` };
      }
      let id: string | undefined;
      try {
        const parsed = JSON.parse(body) as { id?: unknown };
        if (typeof parsed.id === "string") id = parsed.id;
      } catch {
        // A successful response without an id is still delivered.
      }
      return { sent: true, provider: "resend", ...(id ? { id } : {}) };
    } catch (error) {
      return { sent: false, provider: "resend", error: (error as Error).message };
    }
  }
  if (config.mailProvider === "smtp") {
    if (!config.smtpHost) {
      return { sent: false, provider: "smtp", error: "Email delivery is not configured (missing SMTP host)." };
    }
    try {
      const transporter = nodemailer.createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        ...(config.smtpUser ? { auth: { user: config.smtpUser, pass: config.smtpPass ?? "" } } : {}),
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });
      const info = await transporter.sendMail({
        from: config.mailFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      });
      return {
        sent: true,
        provider: "smtp",
        ...(info.messageId ? { id: String(info.messageId) } : {}),
      };
    } catch (error) {
      return { sent: false, provider: "smtp", error: (error as Error).message };
    }
  }
  return { sent: false, provider: "none", error: "Email delivery is not configured." };
}
