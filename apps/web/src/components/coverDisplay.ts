export function coverPositionFromLayout(layout?: Record<string, unknown> | null): number {
  const raw = layout?.coverPosition;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

export function coverBackgroundStyleFor(
  url: string,
  layout?: Record<string, unknown> | null,
  positionOverride?: number,
): { backgroundImage: string; backgroundPosition: string } {
  const raw = positionOverride ?? coverPositionFromLayout(layout);
  const position = Math.min(1, Math.max(0, raw));
  return {
    backgroundImage: `url(${JSON.stringify(url)})`,
    backgroundPosition: `center ${Math.round(position * 100)}%`,
  };
}
