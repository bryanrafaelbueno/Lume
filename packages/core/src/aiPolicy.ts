export const DEFAULT_AI_MODEL_BY_PROVIDER: Record<string, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  ollama: "llama3.2",
  stub: "lume-stub-1",
};

export const MAX_ALLOWED_AI_MODELS = 50;
export const MAX_ALLOWED_AI_MODEL_LENGTH = 60;
const ALLOWED_MODEL_PATTERN = /^[a-zA-Z0-9._:/*-]+$/;

export function defaultModelForProvider(provider: string): string {
  return DEFAULT_AI_MODEL_BY_PROVIDER[provider] ?? "";
}

/** Returns the model that will actually be sent to the provider, applying provider defaults. */
export function effectiveAiModel(provider: string, model?: string | null): string {
  const trimmed = typeof model === "string" ? model.trim() : "";
  return trimmed || defaultModelForProvider(provider);
}

/** Normalizes an allowlist: trimmed, validated, deduplicated case-insensitively and capped. */
export function normalizeAllowedModels(value: unknown): string[] {
  const entries = Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const models: string[] = [];
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed || trimmed.length > MAX_ALLOWED_AI_MODEL_LENGTH) continue;
    if (!ALLOWED_MODEL_PATTERN.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    models.push(trimmed);
    if (models.length >= MAX_ALLOWED_AI_MODELS) break;
  }
  return models;
}

/** An empty allowlist allows every model. A trailing `*` matches a model prefix. */
export function isModelAllowed(model: string, allowedModels: readonly string[]): boolean {
  const candidate = model.trim().toLowerCase();
  const patterns = normalizeAllowedModels(allowedModels);
  if (patterns.length === 0) return true;
  if (!candidate) return false;
  return patterns.some((pattern) => {
    const normalized = pattern.toLowerCase();
    if (normalized.endsWith("*")) return candidate.startsWith(normalized.slice(0, -1));
    return candidate === normalized;
  });
}
