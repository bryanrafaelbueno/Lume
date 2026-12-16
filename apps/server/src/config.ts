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
  aiProvider: "stub" | "openai" | "anthropic" | "ollama";
  aiApiKey: string | null;
  aiBaseUrl: string | null;
  aiModel: string;
  paymentProvider: "sandbox" | "stripe";
  paymentApiKey: string | null;
  mailProvider: "sandbox" | "smtp";
  logLevel: string;
  migrationsDir: string;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = (process.env.NODE_ENV ?? "development") as AppConfig["nodeEnv"];
  const cwd = process.cwd();
  const dataDir = process.env.LUME_DATA_DIR ?? path.resolve(cwd, ".data");
  const defaultMigrations = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../infra/migrations");
  return {
    nodeEnv,
    port: Number(process.env.PORT ?? 8787),
    host: process.env.HOST ?? "0.0.0.0",
    databaseUrl: process.env.DATABASE_URL && process.env.DATABASE_URL.startsWith("postgres") ? process.env.DATABASE_URL : null,
    dataDir,
    publicUrl: process.env.LUME_PUBLIC_URL ?? "http://localhost:8787",
    webOrigin: process.env.LUME_WEB_ORIGIN ?? "http://localhost:5173",
    sessionTtlDays: Number(process.env.LUME_SESSION_TTL_DAYS ?? 30),
    aiProvider: (process.env.LUME_AI_PROVIDER ?? "stub") as AppConfig["aiProvider"],
    aiApiKey: process.env.LUME_AI_API_KEY ?? null,
    aiBaseUrl: process.env.LUME_AI_BASE_URL ?? null,
    aiModel: process.env.LUME_AI_MODEL ?? "lume-stub-1",
    paymentProvider: (process.env.LUME_PAYMENT_PROVIDER ?? "sandbox") as AppConfig["paymentProvider"],
    paymentApiKey: process.env.LUME_PAYMENT_API_KEY ?? null,
    mailProvider: (process.env.LUME_MAIL_PROVIDER ?? "sandbox") as AppConfig["mailProvider"],
    logLevel: process.env.LUME_LOG_LEVEL ?? "info",
    migrationsDir: process.env.LUME_MIGRATIONS_DIR ?? defaultMigrations,
    ...overrides,
  };
}
