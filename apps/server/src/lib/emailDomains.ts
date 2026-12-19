const EMAIL_DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function domainOfEmail(email: string): string | null {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || at === normalized.length - 1) return null;
  return normalized.slice(at + 1);
}

export function parseAllowedEmailDomains(raw: unknown): { valid: boolean; domains: string[] } {
  if (raw === undefined) return { valid: true, domains: [] };
  if (!Array.isArray(raw) || raw.length > 50) return { valid: false, domains: [] };
  const domains: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { valid: false, domains: [] };
    const normalized = item.trim().toLowerCase().replace(/^@+/, "");
    if (!normalized) continue;
    if (!EMAIL_DOMAIN_PATTERN.test(normalized)) return { valid: false, domains: [] };
    if (!domains.includes(normalized)) domains.push(normalized);
  }
  return { valid: true, domains };
}
