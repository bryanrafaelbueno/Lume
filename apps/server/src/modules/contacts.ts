import { parseCsv } from "@lume/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context";
import { assertWorkspaceAction, requireWorkspaceMember } from "../lib/access";
import { requireAuth } from "../lib/auth";
import { errors } from "../lib/errors";
import { recordAudit } from "../lib/events";
import { newId, normalizeEmail } from "../lib/ids";

interface ContactRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  source: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface ContactInput {
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_IMPORT_ROWS = 500;

const CONTACT_HEADERS: Record<string, keyof ContactInput> = {
  name: "name",
  nome: "name",
  "full name": "name",
  "nome completo": "name",
  contact: "name",
  contato: "name",
  "display name": "name",
  email: "email",
  "e mail": "email",
  mail: "email",
  "email address": "email",
  "endereco de email": "email",
  phone: "phone",
  telefone: "phone",
  tel: "phone",
  mobile: "phone",
  celular: "phone",
  whatsapp: "phone",
  "phone number": "phone",
  "numero de telefone": "phone",
  company: "company",
  empresa: "company",
  organization: "company",
  organisation: "company",
  organizacao: "company",
  employer: "company",
};

function contactJson(row: ContactRow) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    company: row.company,
    source: row.source,
    createdBy: row.created_by,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function cleanValue(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function validateContact(raw: {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
}): { ok: true; value: ContactInput } | { ok: false; message: string } {
  const name = cleanValue(raw.name);
  const emailRaw = cleanValue(raw.email);
  const phoneClean = cleanValue(raw.phone);
  const company = cleanValue(raw.company);
  if (name.length > 120) return { ok: false, message: "Contact name must be 120 characters or fewer" };
  if (emailRaw.length > 254) return { ok: false, message: "Contact email must be 254 characters or fewer" };
  if (phoneClean.length > 60) return { ok: false, message: "Contact phone must be 60 characters or fewer" };
  if (company.length > 160) return { ok: false, message: "Contact company must be 160 characters or fewer" };
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  if (email && !EMAIL_PATTERN.test(email)) return { ok: false, message: "Enter a valid email address" };
  if (!name && !email) return { ok: false, message: "Enter a contact name or email address" };
  return {
    ok: true,
    value: { name, email, phone: phoneClean || null, company: company || null },
  };
}

function duplicateKey(input: { name: string; email: string | null; phone: string | null }): string {
  return input.email
    ? `e:${input.email.toLowerCase()}`
    : `n:${input.name.toLowerCase()}|${(input.phone ?? "").toLowerCase()}`;
}

function normalizeHeader(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function registerContactRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  async function requireContactManager(request: FastifyRequest, wid: string) {
    const auth = requireAuth(request);
    const { membership } = await requireWorkspaceMember(db, wid, auth.userId);
    assertWorkspaceAction(membership.role, "manage_members");
    return auth;
  }

  app.get("/api/workspaces/:wid/contacts", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    await requireContactManager(request, wid);
    const query = z
      .object({
        q: z.string().trim().max(120).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      })
      .parse(request.query);
    const search = query.q ?? "";
    const rows = search
      ? await db.query<ContactRow>(
          `SELECT id, name, email, phone, company, source, created_by, created_at, updated_at
           FROM workspace_contacts
           WHERE workspace_id = $1
             AND (STRPOS(LOWER(name), LOWER($2)) > 0
               OR STRPOS(LOWER(COALESCE(email, '')), LOWER($2)) > 0
               OR STRPOS(LOWER(COALESCE(phone, '')), LOWER($2)) > 0
               OR STRPOS(LOWER(COALESCE(company, '')), LOWER($2)) > 0)
           ORDER BY lower(name) ASC, created_at ASC LIMIT $3`,
          [wid, search, query.limit],
        )
      : await db.query<ContactRow>(
          `SELECT id, name, email, phone, company, source, created_by, created_at, updated_at
           FROM workspace_contacts
           WHERE workspace_id = $1
           ORDER BY lower(name) ASC, created_at ASC LIMIT $2`,
          [wid, query.limit],
        );
    return { contacts: rows.rows.map(contactJson) };
  });

  app.post("/api/workspaces/:wid/contacts", async (request, reply) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = await requireContactManager(request, wid);
    const input = z
      .object({
        name: z.string().max(240).nullable().optional(),
        email: z.string().max(508).nullable().optional(),
        phone: z.string().max(120).nullable().optional(),
        company: z.string().max(320).nullable().optional(),
      })
      .parse(request.body);
    const validation = validateContact(input);
    if (!validation.ok) throw errors.validation(validation.message);
    const contact = validation.value;
    if (contact.email) {
      const existing = await db.query<{ id: string }>(
        "SELECT id FROM workspace_contacts WHERE workspace_id = $1 AND lower(email) = lower($2)",
        [wid, contact.email],
      );
      if (existing.rows[0]) throw errors.conflict("A contact with this email already exists");
    } else {
      const existing = await db.query<{ id: string }>(
        `SELECT id FROM workspace_contacts
         WHERE workspace_id = $1 AND email IS NULL AND lower(name) = lower($2)
           AND COALESCE(lower(phone), '') = COALESCE(lower($3), '')`,
        [wid, contact.name, contact.phone],
      );
      if (existing.rows[0]) throw errors.conflict("A contact with this name already exists");
    }
    const id = newId("con");
    const inserted = await db.query<ContactRow>(
      `INSERT INTO workspace_contacts (id, workspace_id, name, email, phone, company, source, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7)
       RETURNING id, name, email, phone, company, source, created_by, created_at, updated_at`,
      [id, wid, contact.name, contact.email, contact.phone, contact.company, auth.userId],
    );
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "contact.created",
      resourceType: "contact",
      resourceId: id,
      metadata: { email: contact.email, source: "manual" },
    });
    reply.code(201);
    return { contact: contactJson(inserted.rows[0]!) };
  });

  app.post("/api/workspaces/:wid/contacts/import", async (request) => {
    const { wid } = z.object({ wid: z.string() }).parse(request.params);
    const auth = await requireContactManager(request, wid);
    const input = z.object({ csv: z.string().min(1).max(200_000) }).parse(request.body);
    let parsed: ReturnType<typeof parseCsv>;
    try {
      parsed = parseCsv(input.csv);
    } catch (caught) {
      throw errors.validation(caught instanceof Error ? caught.message : "Invalid CSV file");
    }
    if (parsed.headers.length === 0) throw errors.validation("CSV file is empty");
    const columns: Partial<Record<keyof ContactInput, string>> = {};
    for (const header of parsed.headers) {
      const mapped = CONTACT_HEADERS[normalizeHeader(header)];
      if (mapped && !columns[mapped]) columns[mapped] = header;
    }
    if (!columns.name && !columns.email) {
      throw errors.validation("CSV must include a name or email column");
    }
    if (parsed.rows.length === 0) throw errors.validation("CSV file has no contact rows");
    if (parsed.rows.length > MAX_IMPORT_ROWS) {
      throw errors.validation(`CSV file can contain at most ${MAX_IMPORT_ROWS} contacts`);
    }
    const existing = await db.query<{ name: string; email: string | null; phone: string | null }>(
      "SELECT name, email, phone FROM workspace_contacts WHERE workspace_id = $1",
      [wid],
    );
    const seen = new Set(
      existing.rows.map((row) =>
        duplicateKey({
          name: row.name,
          email: row.email ? normalizeEmail(row.email) : null,
          phone: row.phone,
        }),
      ),
    );
    const toInsert: ContactInput[] = [];
    let skipped = 0;
    for (const row of parsed.rows) {
      const validation = validateContact({
        name: columns.name ? row[columns.name] : "",
        email: columns.email ? row[columns.email] : "",
        phone: columns.phone ? row[columns.phone] : "",
        company: columns.company ? row[columns.company] : "",
      });
      if (!validation.ok) {
        skipped += 1;
        continue;
      }
      const key = duplicateKey(validation.value);
      if (seen.has(key)) {
        skipped += 1;
        continue;
      }
      seen.add(key);
      toInsert.push(validation.value);
    }
    const inserted = await db.transaction(async (tx) => {
      const created: ContactRow[] = [];
      for (const contact of toInsert) {
        const id = newId("con");
        const result = await tx.query<ContactRow>(
          `INSERT INTO workspace_contacts (id, workspace_id, name, email, phone, company, source, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'csv', $7)
           RETURNING id, name, email, phone, company, source, created_by, created_at, updated_at`,
          [id, wid, contact.name, contact.email, contact.phone, contact.company, auth.userId],
        );
        const createdRow = result.rows[0];
        if (createdRow) created.push(createdRow);
      }
      return created;
    });
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "contact.imported",
      resourceType: "contact",
      resourceId: wid,
      metadata: { imported: inserted.length, skipped, source: "csv" },
    });
    return { imported: inserted.length, skipped, contacts: inserted.map(contactJson) };
  });

  app.delete("/api/workspaces/:wid/contacts/:contactId", async (request) => {
    const { wid, contactId } = z.object({ wid: z.string(), contactId: z.string() }).parse(request.params);
    const auth = await requireContactManager(request, wid);
    const removed = await db.query<{ id: string; name: string; email: string | null }>(
      "DELETE FROM workspace_contacts WHERE id = $1 AND workspace_id = $2 RETURNING id, name, email",
      [contactId, wid],
    );
    if (!removed.rows[0]) throw errors.notFound("Contact not found");
    await recordAudit(db, {
      workspaceId: wid,
      actorId: auth.userId,
      action: "contact.deleted",
      resourceType: "contact",
      resourceId: contactId,
      metadata: { email: removed.rows[0].email, name: removed.rows[0].name },
    });
    return { ok: true };
  });
}
