import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  host: string;
  databaseUrl: string | null;
  dataDir: string;
  publicUrl: string;
  webOrigin: string;
  sessionTtlDays: number;
  aiProvider: "none" | "stub" | "openai" | "anthropic" | "ollama";
  aiApiKey: string | null;
  aiBaseUrl: string | null;
  aiModel: string;
  transcriptionProvider: "none" | "stub" | "openai";
  transcriptionApiKey: string | null;
  transcriptionBaseUrl: string | null;
  transcriptionModel: string;
  mailProvider: "none" | "smtp" | "resend";
  cronSecret: string | null;
  mailFrom: string;
  resendApiKey: string | null;
  resendBaseUrl: string;
  smtpHost: string | null;
  smtpPort: number;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpSecure: boolean;
  googleClientId: string | null;
  googleClientSecret: string | null;
  googleOAuthAuthUrl: string;
  googleOAuthTokenUrl: string;
  googleOAuthUserinfoUrl: string;
  googleOAuthRevokeUrl: string;
  googleGmailApiUrl: string;
  googleCalendarApiUrl: string;
  googleDriveApiUrl: string;
  githubOAuthClientId: string | null;
  githubOAuthClientSecret: string | null;
  githubOAuthAuthUrl: string;
  githubOAuthTokenUrl: string;
  githubApiUrl: string;
  figmaOAuthClientId: string | null;
  figmaOAuthClientSecret: string | null;
  figmaOAuthAuthUrl: string;
  figmaOAuthTokenUrl: string;
  figmaOAuthRefreshUrl: string;
  figmaApiUrl: string;
  zendeskOAuthClientId: string | null;
  zendeskOAuthClientSecret: string | null;
  logLevel: string;
  migrationsDir: string;
  storageDriver: "local" | "s3" | "db";
  uploadsDir: string;
  signingSecret: string;
  s3Endpoint: string | null;
  s3Bucket: string | null;
  s3AccessKey: string | null;
  s3SecretKey: string | null;
  s3Region: string;
  allowPrivateWebhooks: boolean;
  loginRateLimit: number;
  registerRateLimit: number;
  unsplashAccessKey: string | null;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = (process.env.NODE_ENV ?? "development") as AppConfig["nodeEnv"];
  const cwd = process.cwd();
  const dataDir = process.env.LUME_DATA_DIR ?? path.resolve(cwd, ".data");
  const signingSecret = process.env.LUME_SIGNING_SECRET ?? randomBytes(32).toString("hex");
  const defaultMigrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../infra/migrations");
  const resendApiKey = process.env.LUME_RESEND_API_KEY ?? null;
  const smtpHost = process.env.LUME_SMTP_HOST ?? null;
  const smtpPort = Number(process.env.LUME_SMTP_PORT ?? 587);
  const detectedMailProvider = resendApiKey ? "resend" : smtpHost ? "smtp" : "none";
  const requestedAiProvider = process.env.LUME_AI_PROVIDER;
  const aiProvider: AppConfig["aiProvider"] =
    requestedAiProvider === "openai" || requestedAiProvider === "anthropic" || requestedAiProvider === "ollama"
      ? requestedAiProvider
      : "none";
  const requestedTranscriptionProvider = process.env.LUME_TRANSCRIPTION_PROVIDER;
  const transcriptionProvider: AppConfig["transcriptionProvider"] =
    requestedTranscriptionProvider === "openai" ? "openai" : "none";
  const requestedMailProvider = process.env.LUME_MAIL_PROVIDER;
  const mailProvider: AppConfig["mailProvider"] =
    requestedMailProvider === "resend" || requestedMailProvider === "smtp"
      ? requestedMailProvider
      : detectedMailProvider;
  return {
    nodeEnv,
    port: Number(process.env.PORT ?? 8787),
    host: process.env.HOST ?? "0.0.0.0",
    databaseUrl: process.env.DATABASE_URL?.startsWith("postgres") ? process.env.DATABASE_URL : null,
    dataDir,
    publicUrl: process.env.LUME_PUBLIC_URL ?? "http://localhost:8787",
    webOrigin: process.env.LUME_WEB_ORIGIN ?? "http://localhost:5173",
    sessionTtlDays: Number(process.env.LUME_SESSION_TTL_DAYS ?? 30),
    aiProvider,
    aiApiKey: process.env.LUME_AI_API_KEY ?? null,
    aiBaseUrl: process.env.LUME_AI_BASE_URL ?? null,
    aiModel: process.env.LUME_AI_MODEL ?? "",
    transcriptionProvider,
    transcriptionApiKey: process.env.LUME_TRANSCRIPTION_API_KEY ?? null,
    transcriptionBaseUrl: process.env.LUME_TRANSCRIPTION_BASE_URL ?? null,
    transcriptionModel: process.env.LUME_TRANSCRIPTION_MODEL ?? "whisper-1",
    mailProvider,
    cronSecret: process.env.CRON_SECRET ?? process.env.LUME_CRON_SECRET ?? null,
    mailFrom:
      process.env.LUME_MAIL_FROM ??
      (detectedMailProvider === "resend"
        ? "Lume Workspace <onboarding@resend.dev>"
        : "Lume Workspace <no-reply@lume.local>"),
    resendApiKey,
    resendBaseUrl: process.env.LUME_RESEND_BASE_URL ?? "https://api.resend.com",
    smtpHost,
    smtpPort,
    smtpUser: process.env.LUME_SMTP_USER ?? null,
    smtpPass: process.env.LUME_SMTP_PASS ?? null,
    smtpSecure: process.env.LUME_SMTP_SECURE === "1" || process.env.LUME_SMTP_SECURE === "true" || smtpPort === 465,
    googleClientId: process.env.LUME_GOOGLE_CLIENT_ID ?? null,
    googleClientSecret: process.env.LUME_GOOGLE_CLIENT_SECRET ?? null,
    googleOAuthAuthUrl: process.env.LUME_GOOGLE_OAUTH_AUTH_URL ?? "https://accounts.google.com/o/oauth2/v2/auth",
    googleOAuthTokenUrl: process.env.LUME_GOOGLE_OAUTH_TOKEN_URL ?? "https://oauth2.googleapis.com/token",
    googleOAuthUserinfoUrl:
      process.env.LUME_GOOGLE_OAUTH_USERINFO_URL ?? "https://openidconnect.googleapis.com/v1/userinfo",
    googleOAuthRevokeUrl: process.env.LUME_GOOGLE_OAUTH_REVOKE_URL ?? "https://oauth2.googleapis.com/revoke",
    googleGmailApiUrl: process.env.LUME_GMAIL_API_URL ?? "https://gmail.googleapis.com/gmail/v1",
    googleCalendarApiUrl: process.env.LUME_GOOGLE_CALENDAR_API_URL ?? "https://www.googleapis.com/calendar/v3",
    googleDriveApiUrl: process.env.LUME_GOOGLE_DRIVE_API_URL ?? "https://www.googleapis.com/drive/v3",
    githubOAuthClientId: process.env.LUME_GITHUB_CLIENT_ID ?? null,
    githubOAuthClientSecret: process.env.LUME_GITHUB_CLIENT_SECRET ?? null,
    githubOAuthAuthUrl: process.env.LUME_GITHUB_OAUTH_AUTH_URL ?? "https://github.com/login/oauth/authorize",
    githubOAuthTokenUrl: process.env.LUME_GITHUB_OAUTH_TOKEN_URL ?? "https://github.com/login/oauth/access_token",
    githubApiUrl: process.env.LUME_GITHUB_API_URL ?? "https://api.github.com",
    figmaOAuthClientId: process.env.LUME_FIGMA_CLIENT_ID ?? null,
    figmaOAuthClientSecret: process.env.LUME_FIGMA_CLIENT_SECRET ?? null,
    figmaOAuthAuthUrl: process.env.LUME_FIGMA_OAUTH_AUTH_URL ?? "https://www.figma.com/oauth",
    figmaOAuthTokenUrl: process.env.LUME_FIGMA_OAUTH_TOKEN_URL ?? "https://api.figma.com/v1/oauth/token",
    figmaOAuthRefreshUrl: process.env.LUME_FIGMA_OAUTH_REFRESH_URL ?? "https://api.figma.com/v1/oauth/refresh",
    figmaApiUrl: process.env.LUME_FIGMA_API_URL ?? "https://api.figma.com",
    zendeskOAuthClientId: process.env.LUME_ZENDESK_CLIENT_ID ?? null,
    zendeskOAuthClientSecret: process.env.LUME_ZENDESK_CLIENT_SECRET ?? null,
    logLevel: process.env.LUME_LOG_LEVEL ?? "info",
    migrationsDir: process.env.LUME_MIGRATIONS_DIR ?? defaultMigrations,
    storageDriver: (process.env.LUME_STORAGE_DRIVER ?? "local") as AppConfig["storageDriver"],
    uploadsDir: process.env.LUME_UPLOADS_DIR ?? path.join(dataDir, "uploads"),
    signingSecret,
    s3Endpoint: process.env.LUME_S3_ENDPOINT ?? null,
    s3Bucket: process.env.LUME_S3_BUCKET ?? null,
    s3AccessKey: process.env.LUME_S3_ACCESS_KEY ?? null,
    s3SecretKey: process.env.LUME_S3_SECRET_KEY ?? null,
    s3Region: process.env.LUME_S3_REGION ?? "us-east-1",
    allowPrivateWebhooks: process.env.LUME_ALLOW_PRIVATE_WEBHOOKS === "1",
    loginRateLimit: Number(process.env.LUME_LOGIN_RATE_LIMIT ?? 10),
    registerRateLimit: Number(process.env.LUME_REGISTER_RATE_LIMIT ?? 20),
    unsplashAccessKey: process.env.LUME_UNSPLASH_ACCESS_KEY ?? process.env.UNSPLASH_ACCESS_KEY ?? null,
    ...overrides,
  };
}
