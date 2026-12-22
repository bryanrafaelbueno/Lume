import { describe, expect, it } from "vitest";
import { defaultModelForProvider, effectiveAiModel, isModelAllowed, normalizeAllowedModels } from "../src/aiPolicy";

describe("AI model policy helpers", () => {
  it("normalizes allowlists and resolves provider default models", () => {
    expect(defaultModelForProvider("openai")).toBe("gpt-4o-mini");
    expect(defaultModelForProvider("anthropic")).toBe("claude-3-5-haiku-latest");
    expect(defaultModelForProvider("ollama")).toBe("llama3.2");
    expect(defaultModelForProvider("unknown")).toBe("");
    expect(effectiveAiModel("openai", null)).toBe("gpt-4o-mini");
    expect(effectiveAiModel("openai", "  gpt-4o  ")).toBe("gpt-4o");
    expect(normalizeAllowedModels([" gpt-4o ", "GPT-4O", "", "bad model", "claude-*"])).toEqual(["gpt-4o", "claude-*"]);
    expect(normalizeAllowedModels("not-an-array")).toEqual([]);
    expect(normalizeAllowedModels([`${"a".repeat(61)}`])).toEqual([]);
  });

  it("matches exact model names, wildcard prefixes and empty allowlists", () => {
    expect(isModelAllowed("anything", [])).toBe(true);
    expect(isModelAllowed("gpt-4o-mini", ["gpt-4o-mini"])).toBe(true);
    expect(isModelAllowed("GPT-4O-MINI", ["gpt-4o-mini"])).toBe(true);
    expect(isModelAllowed("gpt-4o", ["gpt-4o-mini"])).toBe(false);
    expect(isModelAllowed("claude-3-5-haiku-latest", ["claude-*"])).toBe(true);
    expect(isModelAllowed("claude-3-5-haiku-latest", ["gpt-*", "claude-3-5*"])).toBe(true);
    expect(isModelAllowed("llama3.2", ["claude-*", "gpt-*"])).toBe(false);
    expect(isModelAllowed("", ["*"])).toBe(false);
  });
});
