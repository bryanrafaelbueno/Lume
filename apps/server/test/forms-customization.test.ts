import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "forms-custom-secret", mailProvider: "none", aiProvider: "none" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(prefix: string, name: string) {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id };
}

describe("Form customization", () => {
  it("returns descriptions, required flags, display mode, button color and confirmation title and enforces required visible fields", async () => {
    const owner = await register("form-custom-owner", "Form Custom Owner");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Form Custom WS ${Date.now()}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const db = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Form Custom Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Topic", type: "select", config: { options: ["Support", "Sales"] } },
          { name: "Details", type: "rich_text" },
          { name: "Email", type: "email" },
          { name: "Consent", type: "checkbox" },
          { name: "Points", type: "number" },
        ],
      },
    });
    expect(db.statusCode, db.body).toBe(201);
    const databaseId = (db.json() as { database: { database: { id: string } } }).database.database.id;
    const formConfig = {
      public: true,
      fields: ["Name", "Topic", "Details", "Email", "Consent", "Points"],
      submitLabel: "Send request",
      successMessage: "Request received.",
      confirmationTitle: "Thank you!",
      description: "Tell us what you need.",
      buttonColor: "green",
      fieldSettings: {
        Name: { description: "Your name or team.", required: true },
        Topic: { description: "Pick a topic.", required: true, display: "list" },
        Details: { description: "Share a few details.", required: true },
        Email: { description: "Where we can reply.", required: true },
        Consent: { description: "We need your permission.", required: true },
      },
      logic: [],
    };
    const form = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/views`,
      headers: headers(owner),
      payload: { name: "Custom Request Form", type: "form", config: { form: formConfig } },
    });
    expect(form.statusCode, form.body).toBe(201);
    const formId = (form.json() as { view: { id: string } }).view.id;

    const publicForm = await built.app.inject({
      method: "GET",
      url: `/api/public/forms/${formId}`,
    });
    expect(publicForm.statusCode, publicForm.body).toBe(200);
    const publicBody = publicForm.json() as {
      form: {
        title: string;
        description: string;
        confirmationTitle: string;
        buttonColor: string;
        submitLabel: string;
        successMessage: string;
        fields: Array<{
          name: string;
          type: string;
          required: boolean;
          description: string;
          display: string;
        }>;
      };
    };
    expect(publicBody.form).toMatchObject({
      title: "Custom Request Form",
      description: "Tell us what you need.",
      confirmationTitle: "Thank you!",
      buttonColor: "green",
      submitLabel: "Send request",
      successMessage: "Request received.",
    });
    expect(publicBody.form.fields.find((field) => field.name === "Topic")).toMatchObject({
      required: true,
      description: "Pick a topic.",
      display: "list",
    });
    expect(publicBody.form.fields.find((field) => field.name === "Details")).toMatchObject({
      required: true,
      description: "Share a few details.",
      display: "list",
    });
    expect(publicBody.form.fields.find((field) => field.name === "Name")).toMatchObject({
      required: true,
      description: "Your name or team.",
    });

    const missing = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: { data: { Name: "Request" } },
    });
    expect(missing.statusCode, missing.body).toBe(400);
    const missingErrors = (missing.json() as { errors: Array<{ path: string; message: string }> }).errors;
    expect(missingErrors.map((error) => error.path).sort()).toEqual(["Consent", "Details", "Email", "Topic"]);
    expect(missingErrors.find((error) => error.path === "Topic")?.message).toBe("This field is required.");

    const missingCheckbox = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: {
        data: { Name: "Request", Topic: "Support", Details: "Need help", Email: "user@example.com", Consent: false },
      },
    });
    expect(missingCheckbox.statusCode).toBe(400);
    expect((missingCheckbox.json() as { errors: Array<{ path: string }> }).errors.map((error) => error.path)).toEqual([
      "Consent",
    ]);

    const valid = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: {
        data: { Name: "Request", Topic: "Support", Details: "Need help", Email: "user@example.com", Consent: true },
      },
    });
    expect(valid.statusCode, valid.body).toBe(201);
    expect(valid.json()).toMatchObject({ ok: true, message: "Request received." });

    const query = await built.app.inject({
      method: "GET",
      url: `/api/views/${formId}/query`,
      headers: headers(owner),
    });
    expect(query.statusCode, query.body).toBe(200);
    const saved = (query.json() as { records: Array<{ rawProperties: Record<string, unknown> }> }).records[0]
      ?.rawProperties;
    expect(saved).toMatchObject({
      Name: "Request",
      Topic: "Support",
      Details: "Need help",
      Email: "user@example.com",
      Consent: true,
    });

    for (const [label, formConfigPatch, expected] of [
      ["bad color", { ...formConfig, buttonColor: "teal" }, "Invalid form button color"],
      [
        "unknown field",
        { ...formConfig, fieldSettings: { ...formConfig.fieldSettings, Missing: { required: true } } },
        "Form field settings reference a nonexistent field: Missing",
      ],
      [
        "display on number",
        { ...formConfig, fieldSettings: { ...formConfig.fieldSettings, Points: { display: "list" } } },
        "Form options display is only available for select, status or multi-select fields: Points",
      ],
      [
        "long confirmation title",
        { ...formConfig, confirmationTitle: "x".repeat(121) },
        "Form confirmation title must be 120 characters or fewer",
      ],
      [
        "long description",
        { ...formConfig, description: "x".repeat(1001) },
        "Form description must be 1000 characters or fewer",
      ],
    ] as Array<[string, Record<string, unknown>, string]>) {
      const patch = await built.app.inject({
        method: "PATCH",
        url: `/api/views/${formId}`,
        headers: headers(owner),
        payload: { config: { form: formConfigPatch } },
      });
      expect(patch.statusCode, `${label}: ${patch.body}`).toBe(400);
      expect(patch.body).toContain(expected);
    }
  });

  it("allows optional title and does not require hidden conditional fields", async () => {
    const owner = await register("form-custom-owner2", "Form Custom Owner 2");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Form Custom WS2 ${Date.now()}` },
    });
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const db = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Conditional Form Database",
        properties: [
          { name: "Name", type: "title" },
          { name: "Topic", type: "select", config: { options: ["Support", "Sales"] } },
          { name: "Details", type: "rich_text" },
        ],
      },
    });
    const databaseId = (db.json() as { database: { database: { id: string } } }).database.database.id;
    const form = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/views`,
      headers: headers(owner),
      payload: {
        name: "Conditional Custom Form",
        type: "form",
        config: {
          form: {
            public: true,
            fields: ["Name", "Topic", "Details"],
            fieldSettings: {
              Name: { required: false },
              Details: { required: true, description: "Only required for support." },
            },
            logic: [{ when: "Topic", equals: "Support", show: "Details" }],
          },
        },
      },
    });
    expect(form.statusCode, form.body).toBe(201);
    const formId = (form.json() as { view: { id: string } }).view.id;

    const hiddenRequired = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: { data: { Topic: "Sales" } },
    });
    expect(hiddenRequired.statusCode, hiddenRequired.body).toBe(201);

    const visibleRequired = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: { data: { Topic: "Support" } },
    });
    expect(visibleRequired.statusCode).toBe(400);
    expect((visibleRequired.json() as { errors: Array<{ path: string; message: string }> }).errors).toContainEqual({
      path: "Details",
      message: "This field is required.",
    });

    const filled = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: { data: { Topic: "Support", Details: "Help needed" } },
    });
    expect(filled.statusCode, filled.body).toBe(201);
    const query = await built.app.inject({
      method: "GET",
      url: `/api/views/${formId}/query`,
      headers: headers(owner),
    });
    const records = (query.json() as { records: Array<{ rawProperties: Record<string, unknown> }> }).records;
    expect(records.map((row) => row.rawProperties.Name)).toEqual(["Untitled", "Untitled"]);
  });
});
