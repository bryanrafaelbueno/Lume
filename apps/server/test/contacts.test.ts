import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BuiltApp, buildApp } from "../src/app";

let built: BuiltApp;

beforeAll(async () => {
  built = await buildApp({
    config: { nodeEnv: "test", signingSecret: "contacts-test-secret", mailProvider: "none", aiProvider: "none" },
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
  const email = `${prefix}-${stamp}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/register",
    payload: { email, name: "Contacts Test User", password: "StrongPassword123" },
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json() as { csrfToken: string; user: { id: string } };
  const setCookie = response.headers["set-cookie"];
  const cookie = String(Array.isArray(setCookie) ? setCookie[0] : setCookie).split(";")[0]!;
  return { cookie, csrf: body.csrfToken, userId: body.user.id, email };
}

describe("Workspace contacts", () => {
  it("adds, searches, imports and deletes contacts with manager-only access", async () => {
    const owner = await register("contacts-owner");
    const member = await register("contacts-member");
    const ws = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Contacts WS ${Date.now()}` },
    });
    expect(ws.statusCode, ws.body).toBe(201);
    const workspaceId = (ws.json() as { workspace: { id: string } }).workspace.id;
    const invite = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/invitations`,
      headers: headers(owner),
      payload: { email: member.email, role: "member" },
    });
    expect(invite.statusCode, invite.body).toBe(201);
    const accepted = await built.app.inject({
      method: "POST",
      url: `/api/invitations/${(invite.json() as { inviteToken: string }).inviteToken}/accept`,
      headers: headers(member),
    });
    expect(accepted.statusCode, accepted.body).toBe(200);

    const created = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(owner),
      payload: { name: "Ada Lovelace", email: "Ada@Example.com", phone: "+1 555 0100", company: "Analytical Engines" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const ada = (created.json() as { contact: { id: string; email: string; source: string } }).contact;
    expect(ada.email).toBe("ada@example.com");
    expect(ada.source).toBe("manual");

    const duplicate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(owner),
      payload: { name: "Ada Again", email: "ADA@example.com" },
    });
    expect(duplicate.statusCode).toBe(409);

    const invalidEmail = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(owner),
      payload: { name: "Bad Email", email: "not-an-email" },
    });
    expect(invalidEmail.statusCode).toBe(400);
    const emptyContact = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(owner),
      payload: { name: "   " },
    });
    expect(emptyContact.statusCode).toBe(400);

    const memberList = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(member),
    });
    expect(memberList.statusCode).toBe(403);
    const memberCreate = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(member),
      payload: { name: "Member Contact", email: "member-contact@example.com" },
    });
    expect(memberCreate.statusCode).toBe(403);
    const memberImport = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(member),
      payload: { csv: "name,email\nMember Person,member-person@example.com" },
    });
    expect(memberImport.statusCode).toBe(403);
    const memberDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/contacts/${ada.id}`,
      headers: headers(member),
    });
    expect(memberDelete.statusCode).toBe(403);

    const list = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(owner),
    });
    expect(list.statusCode, list.body).toBe(200);
    expect((list.json() as { contacts: Array<{ id: string }> }).contacts.map((contact) => contact.id)).toEqual([
      ada.id,
    ]);

    const byCompany = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/contacts?q=analytic`,
      headers: headers(owner),
    });
    expect((byCompany.json() as { contacts: Array<{ id: string }> }).contacts.map((contact) => contact.id)).toEqual([
      ada.id,
    ]);
    const byEmail = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/contacts?q=ADA@EXAMPLE`,
      headers: headers(owner),
    });
    expect((byEmail.json() as { contacts: Array<{ id: string }> }).contacts.map((contact) => contact.id)).toEqual([
      ada.id,
    ]);
    const wildcard = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/contacts?q=%25`,
      headers: headers(owner),
    });
    expect((wildcard.json() as { contacts: unknown[] }).contacts).toEqual([]);

    const imported = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(owner),
      payload: {
        csv: [
          "name,email,phone,company",
          '"Grace Hopper",grace@example.com,+1 555 0101,Navy',
          "Ada Lovelace,ADA@example.com,,Duplicate",
          "Grace Hopper,GRACE@example.com,,In-file duplicate",
          "Invalid Email,bad-email,,Bad",
          ",noname@example.com,123,Email Only",
          '"Lovelace, Ada",ada2@example.com,,Quoted',
        ].join("\n"),
      },
    });
    expect(imported.statusCode, imported.body).toBe(200);
    const importBody = imported.json() as {
      imported: number;
      skipped: number;
      contacts: Array<{ id: string; name: string; email: string; source: string; company: string }>;
    };
    expect(importBody.imported).toBe(3);
    expect(importBody.skipped).toBe(3);
    expect(importBody.contacts.map((contact) => contact.name).sort()).toEqual(["", "Grace Hopper", "Lovelace, Ada"]);
    expect(importBody.contacts.every((contact) => contact.source === "csv")).toBeTruthy();
    expect(importBody.contacts.find((contact) => contact.email === "ada2@example.com")?.name).toBe("Lovelace, Ada");
    expect(importBody.contacts.find((contact) => contact.email === "noname@example.com")?.name).toBe("");

    const aliases = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(owner),
      payload: {
        csv: "nome,email,telefone,empresa\nAlan Turing,alan@example.com,,Bletchley Park\nAlan Turing,alan@example.com,,Duplicate",
      },
    });
    expect(aliases.statusCode, aliases.body).toBe(200);
    expect(aliases.json()).toMatchObject({ imported: 1, skipped: 1 });

    const malformed = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(owner),
      payload: { csv: 'name,email\n"Unclosed,unclosed@example.com' },
    });
    expect(malformed.statusCode).toBe(400);
    const wrongHeaders = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(owner),
      payload: { csv: "phone,company\n123,Acme" },
    });
    expect(wrongHeaders.statusCode).toBe(400);
    const headerOnly = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(owner),
      payload: { csv: "name,email\n" },
    });
    expect(headerOnly.statusCode).toBe(400);
    const tooManyRows = Array.from({ length: 501 }, (_, index) => `Person ${index},person${index}@example.com`);
    const tooMany = await built.app.inject({
      method: "POST",
      url: `/api/workspaces/${workspaceId}/contacts/import`,
      headers: headers(owner),
      payload: { csv: `name,email\n${tooManyRows.join("\n")}` },
    });
    expect(tooMany.statusCode).toBe(400);

    const deleted = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/contacts/${ada.id}`,
      headers: headers(owner),
    });
    expect(deleted.statusCode, deleted.body).toBe(200);
    const deletedAgain = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${workspaceId}/contacts/${ada.id}`,
      headers: headers(owner),
    });
    expect(deletedAgain.statusCode).toBe(404);

    const otherWorkspace = await built.app.inject({
      method: "POST",
      url: "/api/workspaces",
      headers: headers(owner),
      payload: { name: `Other Contacts WS ${Date.now()}` },
    });
    expect(otherWorkspace.statusCode, otherWorkspace.body).toBe(201);
    const otherWorkspaceId = (otherWorkspace.json() as { workspace: { id: string } }).workspace.id;
    const grace = importBody.contacts.find((contact) => contact.email === "grace@example.com");
    expect(grace).toBeTruthy();
    const crossDelete = await built.app.inject({
      method: "DELETE",
      url: `/api/workspaces/${otherWorkspaceId}/contacts/${grace!.id}`,
      headers: headers(owner),
    });
    expect(crossDelete.statusCode).toBe(404);

    const afterDelete = await built.app.inject({
      method: "GET",
      url: `/api/workspaces/${workspaceId}/contacts`,
      headers: headers(owner),
    });
    const remaining = (afterDelete.json() as { contacts: Array<{ id: string; email: string | null }> }).contacts;
    expect(remaining.some((contact) => contact.id === ada.id)).toBeFalsy();
    expect(remaining).toHaveLength(4);
  });
});
