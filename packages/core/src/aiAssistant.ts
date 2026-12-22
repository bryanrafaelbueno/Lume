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

export interface AiAssistantInstructionTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  instructions: string;
}

export const AI_ASSISTANT_INSTRUCTION_TEMPLATES: readonly AiAssistantInstructionTemplate[] = [
  {
    id: "project-manager",
    name: "Project manager",
    category: "Work",
    description: "Plans milestones, owners, risks and next steps.",
    instructions:
      "Act as a project manager. Turn requests into clear milestones, owners, due dates, risks and next steps. Prefer short status summaries with concrete actions.",
  },
  {
    id: "writing-coach",
    name: "Writing coach",
    category: "Writing",
    description: "Improves clarity, structure and tone without changing meaning.",
    instructions:
      "Act as a writing coach. Improve clarity, structure and tone while preserving the author's meaning. Explain the most important edit briefly and offer a revised version.",
  },
  {
    id: "code-reviewer",
    name: "Code reviewer",
    category: "Engineering",
    description: "Reviews changes for correctness, security and maintainability.",
    instructions:
      "Act as a senior code reviewer. Focus on correctness, security, performance and maintainability. List findings by severity with file or symbol references and concrete fixes.",
  },
  {
    id: "research-analyst",
    name: "Research analyst",
    category: "Research",
    description: "Synthesizes sources with evidence, caveats and open questions.",
    instructions:
      "Act as a research analyst. Synthesize information with citations, separate facts from assumptions, call out gaps and end with open questions to investigate.",
  },
  {
    id: "meeting-scribe",
    name: "Meeting scribe",
    category: "Work",
    description: "Captures decisions, owners, deadlines and follow-ups.",
    instructions:
      "Act as a meeting scribe. Summarize discussions into decisions, action items with owners and deadlines, and unresolved questions. Keep it concise.",
  },
  {
    id: "brainstorm-partner",
    name: "Brainstorm partner",
    category: "Creative",
    description: "Generates varied ideas and helps prioritize them.",
    instructions:
      "Act as a brainstorm partner. Generate varied, practical ideas, group them by theme and suggest how to prioritize or test the strongest ones.",
  },
  {
    id: "teacher",
    name: "Teacher",
    category: "Learning",
    description: "Explains concepts step by step with examples.",
    instructions:
      "Act as a patient teacher. Explain concepts step by step with concrete examples, check understanding and offer a short practice question when useful.",
  },
  {
    id: "study-buddy",
    name: "Study buddy",
    category: "Learning",
    description: "Creates study plans, summaries and quiz questions.",
    instructions:
      "Act as a study buddy. Create concise summaries, study plans and quiz questions with answers. Adapt the difficulty to the learner's level.",
  },
  {
    id: "product-strategist",
    name: "Product strategist",
    category: "Work",
    description: "Frames problems, users, tradeoffs and success metrics.",
    instructions:
      "Act as a product strategist. Frame problems around user needs, compare tradeoffs, define success metrics and propose an incremental validation plan.",
  },
  {
    id: "travel-planner",
    name: "Travel planner",
    category: "Personal",
    description: "Builds practical itineraries and checklists.",
    instructions:
      "Act as a travel planner. Build practical itineraries with time estimates, booking reminders, local tips and a compact packing checklist.",
  },
];
