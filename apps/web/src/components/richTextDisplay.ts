import { CALLOUT_ICONS, type CalloutIcon, RICH_TEXT_COLORS, type RichTextColor } from "@lume/core";
import type { CSSProperties } from "react";
import type { RichTextSpan } from "../types";
import type { IconName } from "./Icon";

export { RICH_TEXT_COLORS as TEXT_COLORS };
export type TextColor = RichTextColor;

export function isTextColor(value: string | undefined): value is RichTextColor {
  return Boolean(value && (RICH_TEXT_COLORS as readonly string[]).includes(value));
}

export function textColorCss(color: string | undefined): string | null {
  if (!isTextColor(color) || color === "default") return null;
  return `var(--color-block-text-${color})`;
}

export function highlightColorCss(color: string | undefined): string | null {
  if (!isTextColor(color) || color === "default") return null;
  return `var(--color-block-bg-${color})`;
}

export function richTextStyle(annotations: RichTextSpan["annotations"]): CSSProperties | undefined {
  const color = textColorCss(annotations?.color);
  const background = highlightColorCss(annotations?.backgroundColor);
  if (!color && !background) return undefined;
  return {
    ...(color ? { color } : {}),
    ...(background ? { backgroundColor: background, borderRadius: "3px" } : {}),
  };
}

export function calloutColor(value: unknown): RichTextColor {
  return typeof value === "string" && isTextColor(value) ? value : "default";
}

export function calloutIcon(value: unknown): CalloutIcon {
  return typeof value === "string" && (CALLOUT_ICONS as readonly string[]).includes(value)
    ? (value as CalloutIcon)
    : "lightbulb";
}

export function calloutIconName(value: unknown): IconName {
  return calloutIcon(value) as IconName;
}
