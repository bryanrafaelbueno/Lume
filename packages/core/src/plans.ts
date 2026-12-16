/**
 * Open-source edition: single free tier with every feature enabled.
 * Billing/paid plans/credit paywalls were explicitly removed by product decision
 * (ADR-0001). Limits below are technical safety limits, not commercial quotas.
 */

export type PlanId = "free" | "plus" | "business" | "enterprise" | "community";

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
  aiCreditsPerMemberMonth: number | null;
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

export const PLANS_VERSION = "2026-12-16-open-source-1";

export const OPEN_SOURCE_FEATURES: readonly string[] = [
  "pages",
  "blocks",
  "databases",
  "all_views",
  "comments",
  "search",
  "teamspaces",
  "public_sites",
  "forms",
  "automations",
  "saml_sso",
  "scim",
  "custom_domain",
  "audit_log",
  "siem",
  "legal_hold",
  "retention_policies",
  "analytics",
  "private_teamspaces",
  "page_level_access",
  "advanced_audit",
  "sso_enforced",
  "ai",
  "agents",
  "api",
  "integrations",
  "templates",
];

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export const COMMUNITY_LIMITS: PlanLimits = {
  id: "community",
  name: "Lume Open Source",
  priceMonthlyUsd: 0,
  blockLimit: null,
  maxUploadBytes: 5 * GiB,
  multipartUploadLimitBytes: 5 * GiB,
  historyRetentionDays: 3650,
  trashRetentionDays: 365,
  guestLimit: null,
  automationRunsPerMonth: null,
  aiCreditsPerMemberMonth: null,
  teamspaces: true,
  publicSites: true,
  customDomain: true,
  samlSso: true,
  scim: true,
  auditLogRetentionDays: 3650,
  legalHold: true,
  apiRateLimitPerMinute: 1200,
  features: OPEN_SOURCE_FEATURES,
};

export const PLANS: Record<string, PlanLimits> = {
  community: COMMUNITY_LIMITS,
  free: { ...COMMUNITY_LIMITS, id: "free" },
  plus: { ...COMMUNITY_LIMITS, id: "plus" },
  business: { ...COMMUNITY_LIMITS, id: "business" },
  enterprise: { ...COMMUNITY_LIMITS, id: "enterprise" },
};

export function getPlanLimits(plan: string | null | undefined): PlanLimits {
  if (plan && plan in PLANS) return PLANS[plan]!;
  return COMMUNITY_LIMITS;
}

/** Kept for API compatibility; upgrades are meaningless in the open-source edition. */
export function canUpgrade(_from: PlanId, _to: PlanId): boolean {
  return false;
}

export function planHasFeature(_plan: string | null | undefined, feature: string): boolean {
  return OPEN_SOURCE_FEATURES.includes(feature);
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
  void usage;
  return [
    { limit: "blocks", allowed: true },
    { limit: "guests", allowed: true },
    { limit: "automation_runs", allowed: true },
  ];
}

export interface CreditEntry {
  id: string;
  workspaceId: string;
  userId: string | null;
  amount: number;
  reason: string;
  createdAt: string;
}

/** Usage counters are informational only; there is no paywall or credit consumption. */
export function computeCreditBalance(entries: readonly CreditEntry[]): number {
  return entries.reduce((total, entry) => total + entry.amount, 0);
}

export function canConsumeCredits(_entries: readonly CreditEntry[], _amount: number): boolean {
  return true;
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
