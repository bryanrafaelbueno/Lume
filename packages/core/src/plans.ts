/** Versioned plan limits, credits and feature gates (FUN-009, FUN-109, PER-AC-016). */

export type PlanId = "free" | "plus" | "business" | "enterprise";

export interface PlanLimits {
  id: PlanId;
  name: string;
  priceMonthlyUsd: number | null;
  blockLimit: number | null;
  maxUploadBytes: number;
  multipartUploadLimitBytes: number;
  historyRetentionDays: number;
  trashRetentionDays: number;
  guestLimit: number | null;
  automationRunsPerMonth: number | null;
  aiCreditsPerMemberMonth: number;
  teamspaces: boolean;
  publicSites: boolean;
  customDomain: boolean;
  samlSso: boolean;
  scim: boolean;
  auditLogRetentionDays: number;
  legalHold: boolean;
  apiRateLimitPerMinute: number;
  features: readonly string[];
}

export const PLANS_VERSION = "2026-12-16";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export const PLANS: Record<PlanId, PlanLimits> = {
  free: {
    id: "free",
    name: "Free",
    priceMonthlyUsd: 0,
    blockLimit: 1000,
    maxUploadBytes: 5 * MiB,
    multipartUploadLimitBytes: 5 * MiB,
    historyRetentionDays: 7,
    trashRetentionDays: 30,
    guestLimit: 10,
    automationRunsPerMonth: 100,
    aiCreditsPerMemberMonth: 20,
    teamspaces: false,
    publicSites: false,
    customDomain: false,
    samlSso: false,
    scim: false,
    auditLogRetentionDays: 7,
    legalHold: false,
    apiRateLimitPerMinute: 600,
    features: ["pages", "blocks", "databases", "basic_views", "comments", "search"],
  },
  plus: {
    id: "plus",
    name: "Plus",
    priceMonthlyUsd: 12,
    blockLimit: null,
    maxUploadBytes: 5 * GiB,
    multipartUploadLimitBytes: 5 * GiB,
    historyRetentionDays: 30,
    trashRetentionDays: 30,
    guestLimit: 100,
    automationRunsPerMonth: 10_000,
    aiCreditsPerMemberMonth: 100,
    teamspaces: true,
    publicSites: true,
    customDomain: false,
    samlSso: false,
    scim: false,
    auditLogRetentionDays: 30,
    legalHold: false,
    apiRateLimitPerMinute: 600,
    features: ["pages", "blocks", "databases", "all_views", "comments", "search", "teamspaces", "public_sites", "forms", "automations"],
  },
  business: {
    id: "business",
    name: "Business",
    priceMonthlyUsd: 24,
    blockLimit: null,
    maxUploadBytes: 5 * GiB,
    multipartUploadLimitBytes: 5 * GiB,
    historyRetentionDays: 90,
    trashRetentionDays: 30,
    guestLimit: 250,
    automationRunsPerMonth: 100_000,
    aiCreditsPerMemberMonth: 500,
    teamspaces: true,
    publicSites: true,
    customDomain: true,
    samlSso: true,
    scim: false,
    auditLogRetentionDays: 90,
    legalHold: false,
    apiRateLimitPerMinute: 600,
    features: ["pages", "blocks", "databases", "all_views", "comments", "search", "teamspaces", "public_sites", "forms", "automations", "saml_sso", "custom_domain", "page_level_access", "private_teamspaces"],
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    priceMonthlyUsd: null,
    blockLimit: null,
    maxUploadBytes: 5 * GiB,
    multipartUploadLimitBytes: 5 * GiB,
    historyRetentionDays: 365,
    trashRetentionDays: 90,
    guestLimit: null,
    automationRunsPerMonth: null,
    aiCreditsPerMemberMonth: 2000,
    teamspaces: true,
    publicSites: true,
    customDomain: true,
    samlSso: true,
    scim: true,
    auditLogRetentionDays: 365,
    legalHold: true,
    apiRateLimitPerMinute: 1800,
    features: ["pages", "blocks", "databases", "all_views", "comments", "search", "teamspaces", "public_sites", "forms", "automations", "saml_sso", "scim", "custom_domain", "audit_log", "siem", "legal_hold", "retention_policies", "analytics", "private_teamspaces", "page_level_access", "advanced_audit", "sso_enforced"],
  },
};

export function getPlanLimits(plan: string | null | undefined): PlanLimits {
  if (plan && plan in PLANS) return PLANS[plan as PlanId];
  return PLANS.free;
}

export function canUpgrade(from: PlanId, to: PlanId): boolean {
  const order: PlanId[] = ["free", "plus", "business", "enterprise"];
  return order.indexOf(to) > order.indexOf(from);
}

export function planHasFeature(plan: string | null | undefined, feature: string): boolean {
  return getPlanLimits(plan).features.includes(feature);
}

export interface UsageSnapshot {
  plan: PlanId;
  members: number;
  blocks: number;
  guests: number;
  automationRunsThisMonth: number;
  uploadBytes?: number;
}

export function checkPlanLimits(usage: UsageSnapshot): Array<{ limit: string; allowed: boolean; message?: string }> {
  const limits = getPlanLimits(usage.plan);
  const checks: Array<{ limit: string; allowed: boolean; message?: string }> = [];
  checks.push(
    limits.blockLimit === null || usage.blocks <= limits.blockLimit
      ? { limit: "blocks", allowed: true }
      : { limit: "blocks", allowed: false, message: `Limite de ${limits.blockLimit} blocos do plano ${limits.name} atingido` },
  );
  checks.push(
    limits.guestLimit === null || usage.guests <= limits.guestLimit
      ? { limit: "guests", allowed: true }
      : { limit: "guests", allowed: false, message: `Limite de ${limits.guestLimit} guests do plano ${limits.name} atingido` },
  );
  checks.push(
    limits.automationRunsPerMonth === null || usage.automationRunsThisMonth <= limits.automationRunsPerMonth
      ? { limit: "automation_runs", allowed: true }
      : { limit: "automation_runs", allowed: false, message: "Cota mensal de automações atingida" },
  );
  return checks;
}

export interface CreditEntry {
  id: string;
  workspaceId: string;
  userId: string | null;
  amount: number;
  reason: string;
  createdAt: string;
}

export interface CreditBalance {
  balance: number;
  entries: CreditEntry[];
}

export function computeCreditBalance(entries: readonly CreditEntry[]): number {
  return entries.reduce((total, entry) => total + entry.amount, 0);
}

export function canConsumeCredits(entries: readonly CreditEntry[], amount: number): boolean {
  if (!Number.isFinite(amount) || amount <= 0) return false;
  return computeCreditBalance(entries) >= amount;
}

export type FeatureFlag =
  | "ai_writing"
  | "ai_chat"
  | "ai_connected_search"
  | "ai_autofill"
  | "ai_meeting_notes"
  | "custom_agents"
  | "external_agents"
  | "mcp_server"
  | "web_clipper"
  | "calendar"
  | "gmail_connector"
  | "mail_standalone";

export const FEATURE_FLAG_DEFAULTS: Record<FeatureFlag, boolean> = {
  ai_writing: true,
  ai_chat: true,
  ai_connected_search: true,
  ai_autofill: true,
  ai_meeting_notes: true,
  custom_agents: true,
  external_agents: true,
  mcp_server: true,
  web_clipper: true,
  calendar: true,
  gmail_connector: true,
  // FUN-095 standalone mail client is explicitly NOT APPLICABLE in v1 (DEF-013).
  mail_standalone: false,
};

export const UPLOAD_LIMITS = {
  directMaxBytes: 20 * MiB,
  maxBytesPerFile: 5 * GiB,
  multipartPartSizeBytes: 5 * MiB,
  multipartSessionTtlMs: 60 * 60 * 1000,
  signedUrlTtlMs: 60 * 60 * 1000,
  maxAvatarBytes: 2 * MiB,
} as const;
