import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "./Icon";
import { EmptyState, ErrorBanner, errorMessage, IconHeading, LoadingBlock, Spinner, useConfirm, useToast } from "./ui";

interface Contact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export function ContactsPanel(props: { workspaceId: string }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [csv, setCsv] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<{ imported: number; skipped: number } | null>(null);

  const loadContacts = useCallback(
    async (search: string) => {
      const params = new URLSearchParams();
      if (search.trim()) params.set("q", search.trim());
      const queryString = params.toString();
      const result = await api.get<{ contacts: Contact[] }>(
        `/api/workspaces/${props.workspaceId}/contacts${queryString ? `?${queryString}` : ""}`,
      );
      return result.contacts;
    },
    [props.workspaceId],
  );

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      loadContacts(query)
        .then((rows) => {
          if (!cancelled) setContacts(rows);
        })
        .catch((caught) => {
          if (!cancelled) setError(errorMessage(caught));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loadContacts, query]);

  async function addContact() {
    if (!name.trim() && !email.trim()) {
      notify("Enter a contact name or email address.", "error");
      return;
    }
    setAddBusy(true);
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/contacts`, {
        name: name.trim(),
        email: email.trim() || null,
        phone: phone.trim() || null,
        company: company.trim() || null,
      });
      setName("");
      setEmail("");
      setPhone("");
      setCompany("");
      setContacts(await loadContacts(query));
      notify("Contact added.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setAddBusy(false);
    }
  }

  async function importContacts() {
    if (!csv.trim() || importBusy) return;
    setImportBusy(true);
    setImportError(null);
    setImportStatus(null);
    try {
      const result = await api.post<{ imported: number; skipped: number }>(
        `/api/workspaces/${props.workspaceId}/contacts/import`,
        { csv },
      );
      setImportStatus({ imported: result.imported, skipped: result.skipped });
      setCsv("");
      setContacts(await loadContacts(query));
      notify(
        result.skipped > 0
          ? `Imported ${result.imported} contact(s); skipped ${result.skipped}.`
          : `Imported ${result.imported} contact(s).`,
      );
    } catch (caught) {
      setImportError(errorMessage(caught));
    } finally {
      setImportBusy(false);
    }
  }

  async function deleteContact(contact: Contact) {
    const label = contact.name || contact.email || "contact";
    const approved = await confirm({
      title: "Delete contact",
      message: `Remove ${label} from workspace contacts?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/workspaces/${props.workspaceId}/contacts/${contact.id}`);
      setContacts(await loadContacts(query));
      notify("Contact deleted.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <IconHeading icon="user-plus" style={{ fontSize: "var(--text-xl)", marginBottom: 12 }}>
          Add contact
        </IconHeading>
        <div className="stack" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div className="field" style={{ flex: 1, minWidth: 160, marginBottom: 0 }}>
              <label className="label" htmlFor="contact-name">
                Name
              </label>
              <input
                id="contact-name"
                className="input"
                aria-label="Contact name"
                placeholder="Full name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 180, marginBottom: 0 }}>
              <label className="label" htmlFor="contact-email">
                Email
              </label>
              <input
                id="contact-email"
                className="input"
                type="email"
                aria-label="Contact email"
                placeholder="name@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
          </div>
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <div className="field" style={{ flex: 1, minWidth: 160, marginBottom: 0 }}>
              <label className="label" htmlFor="contact-phone">
                Phone
              </label>
              <input
                id="contact-phone"
                className="input"
                aria-label="Contact phone"
                placeholder="+1 555 0100"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </div>
            <div className="field" style={{ flex: 1, minWidth: 180, marginBottom: 0 }}>
              <label className="label" htmlFor="contact-company">
                Company
              </label>
              <input
                id="contact-company"
                className="input"
                aria-label="Contact company"
                placeholder="Company or team"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={addBusy || (!name.trim() && !email.trim())}
              onClick={() => void addContact()}
            >
              {addBusy ? <Spinner /> : <Icon name="plus" size={14} />} Add contact
            </button>
          </div>
        </div>
      </section>
      <section className="card stack">
        <IconHeading icon="upload" style={{ fontSize: "var(--text-xl)", margin: 0 }}>
          Import contacts
        </IconHeading>
        <p className="small" style={{ margin: 0 }}>
          Paste a CSV with <code>name</code>, <code>email</code>, <code>phone</code> and <code>company</code> columns,
          or choose a .csv file. Duplicate emails and invalid rows are skipped. Limit: 500 contacts per file.
        </p>
        <label className="sr-only" htmlFor="contact-csv">
          Contact CSV
        </label>
        <textarea
          id="contact-csv"
          className="textarea"
          rows={4}
          aria-label="Contact CSV"
          placeholder={"name,email,phone,company\nAda Lovelace,ada@example.com,+1 555 0100,Analytical Engines"}
          value={csv}
          onChange={(event) => setCsv(event.target.value)}
        />
        <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="file"
            aria-label="Contact CSV file"
            accept=".csv,text/csv"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (file.size > 200_000) {
                notify("CSV file is too large. Limit: 200 KiB.", "error");
                return;
              }
              try {
                setCsv(await file.text());
                setImportError(null);
                notify(`Loaded ${file.name}.`);
              } catch {
                notify("Could not read the CSV file.", "error");
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!csv.trim() || importBusy}
            onClick={() => void importContacts()}
          >
            {importBusy ? <Spinner /> : <Icon name="upload" size={14} />} Import contacts
          </button>
        </div>
        {importError ? <ErrorBanner message={importError} /> : null}
        {importStatus ? (
          <div
            className={`banner${importStatus.imported > 0 ? " banner-success" : ""}`}
            role="status"
            style={{ margin: 0 }}
          >
            Imported {importStatus.imported} contact(s).
            {importStatus.skipped > 0 ? ` Skipped ${importStatus.skipped} duplicate or invalid row(s).` : ""}
          </div>
        ) : null}
      </section>
      <section className="card">
        <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <IconHeading icon="users" style={{ fontSize: "var(--text-xl)", margin: 0 }}>
            Contacts ({contacts.length})
          </IconHeading>
          <input
            className="input"
            style={{ width: 220 }}
            aria-label="Search contacts"
            placeholder="Search contacts"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {error ? <ErrorBanner message={error} /> : null}
        {loading && contacts.length === 0 ? (
          <LoadingBlock label="Loading contacts" />
        ) : contacts.length === 0 ? (
          <EmptyState
            title={query.trim() ? "No contacts found" : "No contacts yet"}
            hint={
              query.trim()
                ? "Try another name, email, phone or company."
                : "Add a contact above or import a CSV file to build the workspace contact list."
            }
          />
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {contacts.map((contact) => {
              const label = contact.name || contact.email || "Contact";
              return (
                <div key={contact.id} className="item-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>{label}</strong>
                    <div className="small">
                      {[contact.email, contact.phone].filter(Boolean).join(" · ") || "No email or phone"}
                    </div>
                    {contact.company ? <div className="small muted">{contact.company}</div> : null}
                  </div>
                  <span className="badge badge-muted">{contact.source === "csv" ? "CSV" : "Manual"}</span>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    aria-label={`Delete ${label}`}
                    onClick={() => void deleteContact(contact)}
                  >
                    <Icon name="trash" size={13} /> Delete
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
