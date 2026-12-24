import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "forms-logic-secret", mailProvider: "none", aiProvider: "none" },
    memoryDb: true,
  });
});
afterAll(async () => {
  await built.close();
});

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

async function register(prefix: string) {
  const stamp = Date.now();
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: {
      email: `${prefix}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`,
      name: "Form Logic Owner",
      password: "StrongPassword123",
    },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken };
}

describe("Form conditional logic", () => {
  it("validates rules, exposes them publicly and filters hidden answers on submit", async () => {
    const owner = await register("form-logic-owner");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Form Logic WS ${Date.now()}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Form Logic Page" },
    });
    expect(page.statusCode, page.body).toBe(201);
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const database = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: `Support Intake ${Date.now()}`,
        parentPageId: pageId,
        properties: [
          { name: "Name", type: "title" },
          { name: "Topic", type: "select", config: { options: ["Support", "Sales"] } },
          { name: "Priority", type: "select", config: { options: ["High", "Low"] } },
          { name: "Details", type: "rich_text" },
          { name: "Email", type: "email" },
          { name: "Consent", type: "checkbox" },
          { name: "Interests", type: "multi_select", config: { options: ["Alpha", "Beta"] } },
        ],
      },
    });
    expect(database.statusCode, database.body).toBe(201);
    const databaseId = (database.json() as { database: { database: { id: string } } }).database.database.id;
    const createView = (name: string, form: Record<string, unknown>) =>
      built.app.inject({
        method: "POST",
        url: `/api/databases/${databaseId}/views`,
        headers: headers(owner),
        payload: { name, type: "form", config: { form } },
      });

    const fields = ["Name", "Topic", "Priority", "Details", "Email", "Consent", "Interests"];
    const validLogic = [
      { when: "Topic", equals: "Support", show: "Priority" },
      { when: "Priority", equals: "High", show: "Details" },
      { when: "Consent", equals: "true", show: "Email" },
      { when: "Interests", equals: "Beta", show: "Details" },
    ];
    const form = await createView("Support Form", { public: true, fields, logic: validLogic });
    expect(form.statusCode, form.body).toBe(201);
    const formId = (form.json() as { view: { id: string } }).view.id;

    const notList = await createView("Bad 1", { fields, logic: "nope" });
    expect(notList.statusCode).toBe(400);
    const missingQuestion = await createView("Bad 2", {
      fields,
      logic: [{ when: "Missing", equals: "Yes", show: "Details" }],
    });
    expect(missingQuestion.statusCode).toBe(400);
    const invalidSource = await createView("Bad 3", {
      fields,
      logic: [{ when: "Details", equals: "Yes", show: "Email" }],
    });
    expect(invalidSource.statusCode).toBe(400);
    const hiddenTarget = await createView("Bad 4", {
      fields: ["Name", "Topic"],
      logic: [{ when: "Topic", equals: "Support", show: "Details" }],
    });
    expect(hiddenTarget.statusCode).toBe(400);
    const circular = await createView("Bad 5", {
      fields,
      logic: [
        { when: "Topic", equals: "Support", show: "Priority" },
        { when: "Priority", equals: "High", show: "Topic" },
      ],
    });
    expect(circular.statusCode).toBe(400);

    const publicForm = await built.app.inject({ method: "GET", url: `/api/public/forms/${formId}` });
    expect(publicForm.statusCode, publicForm.body).toBe(200);
    expect((publicForm.json() as { form: { logic: unknown[] } }).form.logic).toEqual(validLogic);

    const submit = (data: Record<string, unknown>) =>
      built.app.inject({
        method: "POST",
        url: `/api/public/forms/${formId}/submit`,
        payload: { data },
      });
    expect(
      (
        await submit({
          Name: "Ticket A",
          Topic: "Sales",
          Priority: "High",
          Details: "hidden details",
          Email: "hidden@example.com",
          Consent: false,
          Interests: ["Alpha"],
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await submit({
          Name: "Ticket B",
          Topic: "Support",
          Priority: "Low",
          Details: "hidden low",
          Email: "hidden2@example.com",
          Consent: false,
          Interests: ["Alpha"],
        })
      ).statusCode,
    ).toBe(201);
    expect(
      (
        await submit({
          Name: "Ticket C",
          Topic: "Support",
          Priority: "High",
          Details: "visible details",
          Email: "visible@example.com",
          Consent: true,
          Interests: ["Beta"],
        })
      ).statusCode,
    ).toBe(201);

    const query = await built.app.inject({
      method: "GET",
      url: `/api/views/${formId}/query`,
      headers: { cookie: owner.cookie },
    });
    expect(query.statusCode, query.body).toBe(200);
    const records = (query.json() as { records: Array<{ rawProperties: Record<string, unknown> }> }).records;
    const byName = (name: string) => records.find((record) => record.rawProperties.Name === name)?.rawProperties;
    const ticketA = byName("Ticket A");
    expect(ticketA).toMatchObject({ Name: "Ticket A", Topic: "Sales" });
    expect(ticketA?.Priority).toBeUndefined();
    expect(ticketA?.Details).toBeUndefined();
    expect(ticketA?.Email).toBeUndefined();
    const ticketB = byName("Ticket B");
    expect(ticketB).toMatchObject({ Name: "Ticket B", Topic: "Support", Priority: "Low" });
    expect(ticketB?.Details).toBeUndefined();
    expect(ticketB?.Email).toBeUndefined();
    const ticketC = byName("Ticket C");
    expect(ticketC).toMatchObject({
      Name: "Ticket C",
      Topic: "Support",
      Priority: "High",
      Details: "visible details",
      Email: "visible@example.com",
      Consent: true,
    });
  });
});
