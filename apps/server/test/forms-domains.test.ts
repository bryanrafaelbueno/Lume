import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

async function register(email: string, name: string) {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name, password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

function headers(session: { cookie: string; csrf: string }) {
  return { cookie: session.cookie, "x-csrf-token": session.csrf };
}

beforeAll(async () => {
  built = await buildApp({ config: { nodeEnv: "test", signingSecret: "forms-domains-secret" }, memoryDb: true });
});
afterAll(async () => {
  await built.close();
});

describe("Public forms listing/settings and allowed email domain auto-join", () => {
  it("lists public forms with permission-aware management and toggles public visibility", async () => {
    const stamp = Date.now();
    const owner = await register(`forms-owner-${stamp}@example.com`, "Forms Owner");
    const member = await register(`forms-member-${stamp}@example.com`, "Forms Member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Forms Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);

    const page = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: headers(owner),
      payload: { title: "Forms Page", text: "Form database host." },
    });
    const pageId = (page.json() as { page: { id: string } }).page.id;
    const database = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/databases`,
      headers: headers(owner),
      payload: {
        name: "Feedback Database",
        parentPageId: pageId,
        properties: [
          { name: "Name", type: "title" },
          { name: "Email", type: "email" },
        ],
      },
    });
    expect(database.statusCode, database.body).toBe(201);
    const databaseId = (database.json() as { database: { database: { id: string } } }).database.database.id;
    const form = await built.app.inject({
      method: "POST",
      url: `/api/databases/${databaseId}/views`,
      headers: headers(owner),
      payload: {
        name: "Feedback Form",
        type: "form",
        config: {
          form: {
            public: true,
            description: "Tell us what you think.",
            submitLabel: "Send feedback",
            successMessage: "Thanks for the feedback.",
          },
        },
      },
    });
    expect(form.statusCode, form.body).toBe(201);
    const formId = (form.json() as { view: { id: string } }).view.id;

    const ownerForms = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/forms`,
      headers: { cookie: owner.cookie },
    });
    expect(ownerForms.statusCode, ownerForms.body).toBe(200);
    const listedForm = (
      ownerForms.json() as {
        forms: Array<{
          id: string;
          title: string;
          databaseName: string;
          public: boolean;
          submissions: number;
          url: string;
          canManage: boolean;
          description: string;
        }>;
      }
    ).forms.find((item) => item.id === formId);
    expect(listedForm).toMatchObject({
      title: "Feedback Form",
      databaseName: "Feedback Database",
      public: true,
      submissions: 0,
      url: `/f/${formId}`,
      canManage: true,
      description: "Tell us what you think.",
    });

    const memberNoAccess = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/forms`,
      headers: { cookie: member.cookie },
    });
    expect(memberNoAccess.statusCode, memberNoAccess.body).toBe(200);
    expect((memberNoAccess.json() as { forms: unknown[] }).forms).toHaveLength(0);
    const viewShare = await built.app.inject({
      method: "PUT",
      url: `/api/pages/${pageId}/access`,
      headers: headers(owner),
      payload: { entries: [{ principalKind: "user", principalId: member.userId, level: "view" }] },
    });
    expect(viewShare.statusCode, viewShare.body).toBe(200);
    const memberForms = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/forms`,
      headers: { cookie: member.cookie },
    });
    expect(memberForms.statusCode, memberForms.body).toBe(200);
    expect(
      (memberForms.json() as { forms: Array<{ id: string; canManage: boolean }> }).forms.find(
        (item) => item.id === formId,
      )?.canManage,
    ).toBe(false);
    const memberToggle = await built.app.inject({
      method: "PATCH",
      url: `/api/forms/${formId}`,
      headers: headers(member),
      payload: { public: false },
    });
    expect(memberToggle.statusCode).toBe(403);

    const publicForm = await built.app.inject({ method: "GET", url: `/api/public/forms/${formId}` });
    expect(publicForm.statusCode, publicForm.body).toBe(200);
    const submitted = await built.app.inject({
      method: "POST",
      url: `/api/public/forms/${formId}/submit`,
      payload: { data: { Name: "Response One", Email: "person@example.com" }, email: "person@example.com" },
    });
    expect(submitted.statusCode, submitted.body).toBe(201);
    const afterSubmit = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/forms`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (afterSubmit.json() as { forms: Array<{ id: string; submissions: number }> }).forms.find(
        (item) => item.id === formId,
      )?.submissions,
    ).toBe(1);

    const makePrivate = await built.app.inject({
      method: "PATCH",
      url: `/api/forms/${formId}`,
      headers: headers(owner),
      payload: { public: false },
    });
    expect(makePrivate.statusCode, makePrivate.body).toBe(200);
    expect(makePrivate.json()).toMatchObject({ form: { id: formId, public: false } });
    const privateForm = await built.app.inject({ method: "GET", url: `/api/public/forms/${formId}` });
    expect(privateForm.statusCode).toBe(403);
    const privateList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/forms`,
      headers: { cookie: owner.cookie },
    });
    expect(
      (privateList.json() as { forms: Array<{ id: string; public: boolean }> }).forms.find((item) => item.id === formId)
        ?.public,
    ).toBe(false);
    const makePublic = await built.app.inject({
      method: "PATCH",
      url: `/api/forms/${formId}`,
      headers: headers(owner),
      payload: { public: true },
    });
    expect(makePublic.statusCode, makePublic.body).toBe(200);
    const publicAgain = await built.app.inject({ method: "GET", url: `/api/public/forms/${formId}` });
    expect(publicAgain.statusCode, publicAgain.body).toBe(200);
    const invalidBody = await built.app.inject({
      method: "PATCH",
      url: `/api/forms/${formId}`,
      headers: headers(owner),
      payload: { public: "nope" },
    });
    expect(invalidBody.statusCode).toBe(400);
    const missingForm = await built.app.inject({
      method: "PATCH",
      url: "/api/forms/viw_missing",
      headers: headers(owner),
      payload: { public: false },
    });
    expect(missingForm.statusCode).toBe(404);
    const disableLinks = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { disablePublicLinks: true } },
    });
    expect(disableLinks.statusCode).toBe(200);
    const blockedPublic = await built.app.inject({
      method: "PATCH",
      url: `/api/forms/${formId}`,
      headers: headers(owner),
      payload: { public: true },
    });
    expect(blockedPublic.statusCode).toBe(403);
  });

  it("validates allowed email domains and auto-joins matching users on register and login", async () => {
    const stamp = Date.now();
    const primaryDomain = `autojoin-${stamp}.test`;
    const lateDomain = `latejoin-${stamp}.test`;
    const owner = await register(`domains-owner-${stamp}@example.com`, "Domains Owner");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: "Domain Workspace" },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;

    const invalidDomains = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowedEmailDomains: ["not a domain"] } },
    });
    expect(invalidDomains.statusCode).toBe(400);
    const invalidType = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowedEmailDomains: "example.com" } },
    });
    expect(invalidType.statusCode).toBe(400);
    const savedDomains = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowedEmailDomains: [`@${primaryDomain}`, primaryDomain.toUpperCase()] } },
    });
    expect(savedDomains.statusCode, savedDomains.body).toBe(200);
    expect(
      (savedDomains.json() as { workspace: { settings: { allowedEmailDomains: string[] } } }).workspace.settings
        .allowedEmailDomains,
    ).toEqual([primaryDomain]);

    const lateUser = await register(`late-user@${lateDomain}`, "Late User");
    const newUser = await register(`new-user@${primaryDomain}`, "New Domain User");
    const newUserWorkspaces = await built.app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { cookie: newUser.cookie },
    });
    expect(
      (newUserWorkspaces.json() as { workspaces: Array<{ id: string; role: string }> }).workspaces.find(
        (workspace) => workspace.id === workspaceId,
      )?.role,
    ).toBe("member");
    const newUserPages = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: { cookie: newUser.cookie },
    });
    expect(newUserPages.statusCode, newUserPages.body).toBe(200);

    const outsider = await register(`outsider-${stamp}@other-${stamp}.test`, "Other Domain");
    const outsiderWorkspaces = await built.app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { cookie: outsider.cookie },
    });
    expect(
      (outsiderWorkspaces.json() as { workspaces: Array<{ id: string }> }).workspaces.some(
        (workspace) => workspace.id === workspaceId,
      ),
    ).toBe(false);

    const addLateDomain = await built.app.inject({
      method: "PATCH",
      url: `/api/workspaces/${workspaceId}`,
      headers: headers(owner),
      payload: { settings: { allowedEmailDomains: [primaryDomain, lateDomain] } },
    });
    expect(addLateDomain.statusCode, addLateDomain.body).toBe(200);
    const beforeLogin = await built.app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { cookie: lateUser.cookie },
    });
    expect(
      (beforeLogin.json() as { workspaces: Array<{ id: string }> }).workspaces.some(
        (workspace) => workspace.id === workspaceId,
      ),
    ).toBe(false);
    const login = await built.app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: lateUser.email, password: "StrongPassword123" },
    });
    expect(login.statusCode, login.body).toBe(200);
    const setCookie = login.headers["set-cookie"];
    const loginCookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
    const afterLogin = await built.app.inject({
      method: "GET",
      url: "/api/workspaces",
      headers: { cookie: loginCookie },
    });
    expect(
      (afterLogin.json() as { workspaces: Array<{ id: string; role: string }> }).workspaces.find(
        (workspace) => workspace.id === workspaceId,
      )?.role,
    ).toBe("member");
    const latePages = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/pages`,
      headers: { cookie: lateUser.cookie },
    });
    expect(latePages.statusCode, latePages.body).toBe(200);
  });
});
