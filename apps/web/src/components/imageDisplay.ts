export const MIN_IMAGE_WIDTH_PERCENT = 25;
export const MAX_IMAGE_WIDTH_PERCENT = 100;
export const IMAGE_WIDTH_STEP = 5;

export const IMAGE_CROP_PRESETS = [
  { value: "", label: "Original", icon: "sliders" as const },
  { value: "16:9", label: "16:9", icon: "sliders" as const },
  { value: "4:3", label: "4:3", icon: "sliders" as const },
  { value: "1:1", label: "1:1", icon: "sliders" as const },
] as const;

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

export function imageCropPreset(content: Record<string, unknown> | undefined): string {
  const raw = typeof content?.cropAspect === "string" ? content.cropAspect.trim() : "";
  return IMAGE_CROP_PRESETS.some((preset) => preset.value === raw) ? raw : "";
}

export function imageCropRatio(content: Record<string, unknown> | undefined): string | undefined {
  const preset = imageCropPreset(content);
  return preset ? preset.replace(":", " / ") : undefined;
}

export type ImageAlignment = "left" | "center" | "right";

export const IMAGE_ALIGNMENT_OPTIONS = [
  { value: "left", label: "Align image left", icon: "align-left" as const },
  { value: "center", label: "Align image center", icon: "align-center" as const },
  { value: "right", label: "Align image right", icon: "align-right" as const },
] as const;

export function imageAlignment(content: Record<string, unknown> | undefined): ImageAlignment {
  const raw = content?.align ?? content?.alignment ?? content?.blockAlignment;
  return raw === "center" || raw === "right" ? raw : "left";
}
