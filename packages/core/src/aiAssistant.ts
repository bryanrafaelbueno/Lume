export const AI_ASSISTANT_ICONS = [
  "sparkles",
  "bot",
  "star",
  "rocket",
  "lightbulb",
  "heart",
  "zap",
  "puzzle",
  "smile",
  "wrench",
  "shield",
  "globe",
] as const;

export type AiAssistantIcon = (typeof AI_ASSISTANT_ICONS)[number];

export const AI_ASSISTANT_ICON_LABELS: Record<AiAssistantIcon, string> = {
  sparkles: "Sparkles",
  bot: "Bot",
  star: "Star",
  rocket: "Rocket",
  lightbulb: "Lightbulb",
  heart: "Heart",
  zap: "Zap",
  puzzle: "Puzzle",
  smile: "Smile",
  wrench: "Wrench",
  shield: "Shield",
  globe: "Globe",
};

export const AI_ASSISTANT_INSTRUCTION_PRESETS = [
  {
    id: "partner",
    label: "Partner",
    description: "Warm and friendly",
    instructions: "Be warm and friendly. Encourage the user, explain things simply and offer practical next steps.",
  },
  {
    id: "minimalist",
    label: "Minimalist",
    description: "Simple and efficient",
    instructions: "Be concise and efficient. Prefer short answers, bullet points and direct next steps.",
  },
  {
    id: "analyst",
    label: "Analyst",
    description: "Structured and logical",
    instructions: "Be structured and logical. Organize answers with clear sections, evidence and explicit assumptions.",
  },
] as const;

export function isAiAssistantIcon(value: unknown): value is AiAssistantIcon {
  return typeof value === "string" && (AI_ASSISTANT_ICONS as readonly string[]).includes(value);
}

export function normalizeAiAssistantIcon(value: unknown): AiAssistantIcon {
  return isAiAssistantIcon(value) ? value : "sparkles";
}
