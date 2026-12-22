import { describe, expect, it } from "vitest";
import {
  AI_ASSISTANT_ICONS,
  AI_ASSISTANT_INSTRUCTION_PRESETS,
  AI_ASSISTANT_INSTRUCTION_TEMPLATES,
  isAiAssistantIcon,
  normalizeAiAssistantIcon,
} from "../src/aiAssistant";

describe("AI assistant personalization helpers", () => {
  it("validates and normalizes assistant icons and exposes instruction presets", () => {
    expect(AI_ASSISTANT_ICONS).toContain("sparkles");
    expect(AI_ASSISTANT_ICONS).toContain("bot");
    expect(isAiAssistantIcon("rocket")).toBe(true);
    expect(isAiAssistantIcon("not-an-icon")).toBe(false);
    expect(isAiAssistantIcon(null)).toBe(false);
    expect(normalizeAiAssistantIcon("bot")).toBe("bot");
    expect(normalizeAiAssistantIcon("not-an-icon")).toBe("sparkles");
    expect(normalizeAiAssistantIcon(undefined)).toBe("sparkles");
    expect(AI_ASSISTANT_INSTRUCTION_PRESETS.map((preset) => preset.id)).toEqual(["partner", "minimalist", "analyst"]);
    for (const preset of AI_ASSISTANT_INSTRUCTION_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.instructions.length).toBeGreaterThan(20);
    }
    expect(AI_ASSISTANT_INSTRUCTION_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    const templateIds = new Set(AI_ASSISTANT_INSTRUCTION_TEMPLATES.map((template) => template.id));
    expect(templateIds.size).toBe(AI_ASSISTANT_INSTRUCTION_TEMPLATES.length);
    for (const template of AI_ASSISTANT_INSTRUCTION_TEMPLATES) {
      expect(template.name.length).toBeGreaterThan(0);
      expect(template.category.length).toBeGreaterThan(0);
      expect(template.description.length).toBeGreaterThan(0);
      expect(template.instructions.length).toBeGreaterThan(30);
    }
    expect(AI_ASSISTANT_INSTRUCTION_TEMPLATES.find((template) => template.name === "Code reviewer")).toBeTruthy();
  });
});
