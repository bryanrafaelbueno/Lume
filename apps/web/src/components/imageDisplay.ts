export const MIN_IMAGE_WIDTH_PERCENT = 25;
export const MAX_IMAGE_WIDTH_PERCENT = 100;
export const IMAGE_WIDTH_STEP = 5;

export function clampImageWidth(value: number): number {
  if (!Number.isFinite(value)) return MAX_IMAGE_WIDTH_PERCENT;
  const stepped = Math.round(value / IMAGE_WIDTH_STEP) * IMAGE_WIDTH_STEP;
  return Math.min(MAX_IMAGE_WIDTH_PERCENT, Math.max(MIN_IMAGE_WIDTH_PERCENT, stepped));
}

export function imageWidthPercent(content: Record<string, unknown> | undefined): number {
  const raw = Number(content?.widthPercent);
  if (!Number.isFinite(raw) || raw <= 0) return MAX_IMAGE_WIDTH_PERCENT;
  return clampImageWidth(raw);
}
