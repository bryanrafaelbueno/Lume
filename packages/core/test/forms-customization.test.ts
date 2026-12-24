import { describe, expect, it } from "vitest";
import { FORM_BUTTON_COLORS, type PropertyDefinition, validateViewConfig } from "../src";

const properties: PropertyDefinition[] = [
  { id: "p-title", name: "Name", type: "title" },
  { id: "p-topic", name: "Topic", type: "select", config: { options: ["Support", "Sales"] } },
  { id: "p-details", name: "Details", type: "rich_text" },
  { id: "p-points", name: "Points", type: "number" },
];

describe("Form customization config validation", () => {
  it("accepts question descriptions, required flags, options display, button color and confirmation title", () => {
    const config = {
      type: "form" as const,
      form: {
        fields: ["Name", "Topic", "Details", "Points"],
        submitLabel: "Send request",
        successMessage: "We received your request.",
        confirmationTitle: "Thanks!",
        buttonColor: "green" as const,
        description: "Tell us what you need.",
        fieldSettings: {
          Topic: { description: "Pick a topic.", required: true, display: "list" as const },
          Details: { description: "Share a few details.", required: true },
          Name: { required: false },
        },
      },
    };
    expect(FORM_BUTTON_COLORS).toContain(config.form.buttonColor);
    expect(validateViewConfig(config, properties)).toEqual([]);
  });

  it("rejects invalid colors, oversized text, unknown fields and display settings on unsupported types", () => {
    const base = {
      type: "form" as const,
      form: {
        fields: ["Name", "Topic", "Details", "Points"],
        submitLabel: "Send",
        successMessage: "Done.",
      },
    };
    expect(validateViewConfig({ ...base, form: { ...base.form, buttonColor: "teal" as never } }, properties)).toContain(
      "Invalid form button color",
    );
    expect(
      validateViewConfig({ ...base, form: { ...base.form, confirmationTitle: "x".repeat(121) } }, properties),
    ).toContain("Form confirmation title must be 120 characters or fewer");
    expect(
      validateViewConfig({ ...base, form: { ...base.form, description: "x".repeat(1001) } }, properties),
    ).toContain("Form description must be 1000 characters or fewer");
    expect(
      validateViewConfig(
        { ...base, form: { ...base.form, fieldSettings: { Missing: { required: true } } } },
        properties,
      ),
    ).toContain("Form field settings reference a nonexistent field: Missing");
    expect(
      validateViewConfig(
        { ...base, form: { ...base.form, fieldSettings: { Points: { display: "list" } } } },
        properties,
      ),
    ).toContain("Form options display is only available for select, status or multi-select fields: Points");
    expect(
      validateViewConfig(
        { ...base, form: { ...base.form, fieldSettings: { Details: { description: "x".repeat(501) } } } },
        properties,
      ),
    ).toContain("Form question description for Details must be 500 characters or fewer");
    expect(
      validateViewConfig(
        { ...base, form: { ...base.form, fieldSettings: { Details: { required: "yes" as never } } } },
        properties,
      ),
    ).toContain("Form required setting for Details must be true or false");
    expect(
      validateViewConfig(
        { ...base, form: { fields: ["Name", "Topic"], fieldSettings: { Details: { required: true } } } },
        properties,
      ),
    ).toContain("Form field settings reference a field not displayed on the form: Details");
  });
});
