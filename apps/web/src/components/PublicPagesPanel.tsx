import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import type { PageSummary } from "../types";
import { copyTextToClipboard } from "./clipboard";
import { Icon, PageIcon } from "./Icon";
import {
  EmptyState,
  ErrorBanner,
  errorMessage,
  IconHeading,
  LoadingBlock,
  Modal,
  Spinner,
  useConfirm,
  useToast,
} from "./ui";

interface SharedChat {
  id: string;
  title: string;
  ownerId: string | null;
  ownerName: string;
  sharedAt: string | null;
  url: string;
}

interface PublicForm {
  id: string;
  title: string;
  databaseId: string;
  databaseName: string;
  pageId: string;
  pageTitle: string;
  public: boolean;
  description: string;
  submissions: number;
  url: string;
  canManage: boolean;
}

interface Site {
  id: string;
  pageId: string;
  slug: string;
  published: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  pageTitle: string;
  pageIcon: string | null;
  pagePublicSlug: string | null;
  url: string;
}

function suggestSlug(title: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  if (base.length >= 3) return base;
  return `${base || "site"}-page`.replace(/^-+/, "").slice(0, 60);
}

export function PublicPagesPanel(props: { workspaceId: string; canManage: boolean }) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const [sites, setSites] = useState<Site[]>([]);
  const [forms, setForms] = useState<PublicForm[]>([]);
  const [sharedChats, setSharedChats] = useState<SharedChat[]>([]);
  const [pages, setPages] = useState<PageSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [pageSearch, setPageSearch] = useState("");
  const [selectedPageId, setSelectedPageId] = useState("");
  const [siteSlug, setSiteSlug] = useState("");
  const [editingSite, setEditingSite] = useState<Site | null>(null);
  const [editSlug, setEditSlug] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [sitesResponse, pagesResponse, formsResponse, sharedChatsResponse] = await Promise.all([
        api.get<{ sites: Site[] }>(`/api/workspaces/${props.workspaceId}/sites`),
        api.get<{ pages: PageSummary[] }>(`/api/workspaces/${props.workspaceId}/pages`),
        api.get<{ forms: PublicForm[] }>(`/api/workspaces/${props.workspaceId}/forms`),
        api.get<{ sharedChats: SharedChat[] }>(`/api/workspaces/${props.workspaceId}/ai/shared-chats`),
      ]);
      setSites(sitesResponse.sites);
      setPages(pagesResponse.pages.filter((page) => !page.inTrash));
      setForms(formsResponse.forms);
      setSharedChats(sharedChatsResponse.sharedChats);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const publicPages = useMemo(() => pages.filter((page) => page.generalAccess === "public"), [pages]);
  const sitePageIds = useMemo(() => new Set(sites.map((site) => site.pageId)), [sites]);
  const availablePages = useMemo(() => {
    const term = pageSearch.trim().toLowerCase();
    return pages
      .filter((page) => !sitePageIds.has(page.id))
      .filter((page) => !term || (page.title || "Untitled").toLowerCase().includes(term));
  }, [pageSearch, pages, sitePageIds]);

  function openCreate() {
    setPageSearch("");
    setSelectedPageId("");
    setSiteSlug("");
    setCreateOpen(true);
  }

  function selectPage(page: PageSummary) {
    setSelectedPageId(page.id);
    setSiteSlug(suggestSlug(page.title || "Untitled"));
  }

  function openEdit(site: Site) {
    setEditingSite(site);
    setEditSlug(site.slug);
  }

  async function createSite() {
    if (!selectedPageId || !siteSlug.trim() || saving) return;
    setSaving(true);
    try {
      await api.post(`/api/workspaces/${props.workspaceId}/sites`, {
        pageId: selectedPageId,
        slug: siteSlug.trim().toLowerCase(),
      });
      notify("Site published. The page is now public.");
      setCreateOpen(false);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function saveSite() {
    if (!editingSite || !editSlug.trim() || saving) return;
    setSaving(true);
    try {
      await api.patch(`/api/sites/${editingSite.id}`, { slug: editSlug.trim().toLowerCase() });
      notify("Site updated.");
      setEditingSite(null);
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished(site: Site) {
    if (busyId) return;
    setBusyId(site.id);
    try {
      await api.patch(`/api/sites/${site.id}`, { published: !site.published });
      notify(!site.published ? "Site published." : "Site unpublished.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function removeSite(site: Site) {
    const approved = await confirm({
      title: "Remove site",
      message: `Remove the site address "/p/${site.slug}"? The page stays public through its regular public link.`,
      confirmLabel: "Remove site",
      danger: true,
    });
    if (!approved) return;
    setBusyId(site.id);
    try {
      await api.delete(`/api/sites/${site.id}`);
      notify("Site removed.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function toggleForm(form: PublicForm) {
    if (busyId) return;
    setBusyId(form.id);
    try {
      await api.patch(`/api/forms/${form.id}`, { public: !form.public });
      notify(!form.public ? "Form is now public." : "Form is now private.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function revokeSharedChat(chat: SharedChat) {
    const approved = await confirm({
      title: "Stop sharing chat",
      message: `Stop sharing "${chat.title}"? The public link will stop working.`,
      confirmLabel: "Stop sharing",
      danger: true,
    });
    if (!approved) return;
    setBusyId(chat.id);
    try {
      await api.delete(`/api/ai/sessions/${chat.id}/share`);
      notify("Chat sharing stopped.");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function copyLink(path: string) {
    const copied = await copyTextToClipboard(`${window.location.origin}${path}`);
    if (copied) notify("Link copied.");
    else notify("Could not copy link. Copy it from the address bar instead.", "error");
  }

  return (
    <div className="stack public-pages-panel">
      <div>
        <IconHeading icon="globe" style={{ fontSize: "var(--text-xl)", margin: "0 0 4px" }}>
          Public pages
        </IconHeading>
        <p className="small" style={{ margin: 0 }}>
          Publish pages as sites with their own address and review public links in this workspace.
        </p>
      </div>
      {!props.canManage ? (
        <div className="banner">
          <Icon name="info" size={15} /> Only workspace owners and admins can change public sites. You can still review
          public links below.
        </div>
      ) : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {loading && sites.length === 0 && pages.length === 0 ? <LoadingBlock /> : null}
      <section className="card stack public-sites-card" aria-label="Sites">
        <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
          <div>
            <IconHeading as="h3" icon="globe" style={{ margin: 0 }}>
              Sites
            </IconHeading>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              Give a public page a memorable address at /p/...
            </p>
          </div>
          {props.canManage ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
              <Icon name="globe" size={14} /> Publish a page as site
            </button>
          ) : null}
        </div>
        {!loading && sites.length === 0 ? (
          <EmptyState
            title="No sites yet"
            hint="Publish a page as a site to share it with a short, memorable address. The page becomes public with view access."
            action={
              props.canManage ? (
                <button type="button" className="btn btn-primary" onClick={openCreate}>
                  <Icon name="globe" size={14} /> Publish a page as site
                </button>
              ) : undefined
            }
          />
        ) : null}
        {sites.length > 0 ? (
          <div className="stack" style={{ gap: 8 }}>
            {sites.map((site) => (
              <article key={site.id} className="site-row" aria-label={`Site ${site.slug}`}>
                <div className="row-between site-row-header">
                  <div className="row" style={{ gap: 8, alignItems: "flex-start", minWidth: 0 }}>
                    <PageIcon icon={site.pageIcon ?? "file-text"} size={18} />
                    <div style={{ minWidth: 0 }}>
                      <strong>{site.pageTitle}</strong>
                      <div className="small muted site-url">
                        <code>/p/{site.slug}</code>
                        {site.publishedAt ? ` · Published ${formatDate(site.publishedAt)}` : ""}
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${site.published ? "badge-success" : "badge-muted"}`}>
                    {site.published ? "Published" : "Draft"}
                  </span>
                </div>
                <div className="row site-row-actions">
                  {site.published ? (
                    <a className="btn btn-sm" href={site.url} target="_blank" rel="noreferrer">
                      <Icon name="globe" size={13} /> Open site
                    </a>
                  ) : null}
                  <button type="button" className="btn btn-sm" onClick={() => void copyLink(site.url)}>
                    <Icon name="link" size={13} /> Copy link
                  </button>
                  {props.canManage ? (
                    <>
                      <button type="button" className="btn btn-sm" onClick={() => openEdit(site)}>
                        <Icon name="pencil" size={13} /> Edit address
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyId === site.id}
                        onClick={() => void togglePublished(site)}
                      >
                        <Icon name={site.published ? "lock" : "globe"} size={13} />{" "}
                        {site.published ? "Unpublish" : "Publish"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busyId === site.id}
                        onClick={() => void removeSite(site)}
                      >
                        <Icon name="trash" size={13} /> Remove
                      </button>
                    </>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section className="card stack public-forms-card" aria-label="Public forms">
        <div>
          <IconHeading as="h3" icon="clipboard" style={{ margin: 0 }}>
            Public forms
          </IconHeading>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            Share a form view from any database in this workspace and review its responses.
          </p>
        </div>
        {!loading && forms.length === 0 ? (
          <EmptyState
            title="No forms yet"
            hint="Open a database, add a Form view and make it public to collect responses from anyone with the link."
          />
        ) : null}
        {forms.length > 0 ? (
          <div className="stack" style={{ gap: 8 }}>
            {forms.map((form) => (
              <article key={form.id} className="site-row" aria-label={`Form ${form.title}`}>
                <div className="row-between site-row-header">
                  <div className="row" style={{ gap: 8, alignItems: "flex-start", minWidth: 0 }}>
                    <Icon name="clipboard" size={18} />
                    <div style={{ minWidth: 0 }}>
                      <strong>{form.title}</strong>
                      <div className="small muted site-url">
                        {form.databaseName} · {form.submissions} {form.submissions === 1 ? "response" : "responses"}
                      </div>
                    </div>
                  </div>
                  <span className={`badge ${form.public ? "badge-success" : "badge-muted"}`}>
                    {form.public ? "Public" : "Private"}
                  </span>
                </div>
                {form.description ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    {form.description}
                  </p>
                ) : null}
                <div className="row site-row-actions">
                  {form.public ? (
                    <a className="btn btn-sm" href={form.url} target="_blank" rel="noreferrer">
                      <Icon name="globe" size={13} /> Open form
                    </a>
                  ) : null}
                  <button type="button" className="btn btn-sm" onClick={() => void copyLink(form.url)}>
                    <Icon name="link" size={13} /> Copy link
                  </button>
                  {form.canManage ? (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyId === form.id}
                      onClick={() => void toggleForm(form)}
                    >
                      <Icon name={form.public ? "lock" : "globe"} size={13} />{" "}
                      {form.public ? "Make private" : "Make public"}
                    </button>
                  ) : null}
                  <Link className="btn btn-sm" to={`/app/db/${form.databaseId}`}>
                    <Icon name="database" size={13} /> Open database
                  </Link>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section className="card stack public-chats-card" aria-label="Shared AI chats">
        <div>
          <IconHeading as="h3" icon="sparkles" style={{ margin: 0 }}>
            Shared AI chats
          </IconHeading>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            Read-only AI conversations shared by people in this workspace.
          </p>
        </div>
        {!loading && sharedChats.length === 0 ? (
          <EmptyState
            title="No shared AI chats yet"
            hint="Open a chat in Lume AI and choose Share to create a read-only public link."
          />
        ) : null}
        {sharedChats.length > 0 ? (
          <div className="stack" style={{ gap: 8 }}>
            {sharedChats.map((chat) => (
              <article key={chat.id} className="site-row" aria-label={`Shared chat ${chat.title}`}>
                <div className="row-between site-row-header">
                  <div className="row" style={{ gap: 8, alignItems: "flex-start", minWidth: 0 }}>
                    <Icon name="sparkles" size={18} />
                    <div style={{ minWidth: 0 }}>
                      <strong>{chat.title}</strong>
                      <div className="small muted site-url">
                        Shared by {chat.ownerName}
                        {chat.sharedAt ? ` · ${formatDate(chat.sharedAt)}` : ""}
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-success">Public</span>
                </div>
                <div className="row site-row-actions">
                  <a className="btn btn-sm" href={chat.url} target="_blank" rel="noreferrer">
                    <Icon name="globe" size={13} /> Open chat
                  </a>
                  <button type="button" className="btn btn-sm" onClick={() => void copyLink(chat.url)}>
                    <Icon name="link" size={13} /> Copy link
                  </button>
                  {props.canManage ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busyId === chat.id}
                      onClick={() => void revokeSharedChat(chat)}
                    >
                      <Icon name="x" size={13} /> Stop sharing
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section className="card stack" aria-label="Public page links">
        <div>
          <IconHeading as="h3" icon="link" style={{ margin: 0 }}>
            Public page links
          </IconHeading>
          <p className="small muted" style={{ margin: "4px 0 0" }}>
            Pages currently shared through a public link in this workspace.
          </p>
        </div>
        {!loading && publicPages.length === 0 ? (
          <EmptyState
            title="No public pages yet"
            hint="Open a page, choose Share and set the link to Public to publish it. You can also publish a page as a site above."
          />
        ) : null}
        {publicPages.length > 0 ? (
          <div className="stack" style={{ gap: 6 }}>
            {publicPages.map((page) => {
              const title = page.title || "Untitled";
              return (
                <div key={page.id} className="item-row site-public-page-row">
                  <PageIcon icon={page.icon ?? "file-text"} size={18} />
                  <div className="library-row-main">
                    <strong>{title}</strong>
                    <div className="small muted">
                      {page.publicSlug ? `/p/${page.publicSlug}` : "Public link will be created when shared"}
                      {page.publicLevel ? ` · ${page.publicLevel} access` : ""}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {page.publicSlug ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Copy public link for ${title}`}
                        onClick={() => void copyLink(`/p/${page.publicSlug}`)}
                      >
                        <Icon name="link" size={13} /> Copy link
                      </button>
                    ) : null}
                    <Link className="btn btn-sm" to={`/app/page/${page.id}`}>
                      <Icon name="file-text" size={13} /> Open page
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      {createOpen ? (
        <Modal
          title="Publish a page as site"
          onClose={() => {
            if (!saving) setCreateOpen(false);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !selectedPageId || !siteSlug.trim()}
                onClick={() => void createSite()}
              >
                {saving ? <Spinner /> : "Publish site"}
              </button>
            </>
          }
        >
          <p className="small" style={{ marginTop: 0 }}>
            Choose a page to publish. Publishing makes the page public with view access and adds a site address you can
            share.
          </p>
          <div className="field">
            <label className="label" htmlFor="site-page-search">
              Search pages
            </label>
            <input
              id="site-page-search"
              className="input"
              data-autofocus
              placeholder="Search pages by title"
              value={pageSearch}
              onChange={(event) => setPageSearch(event.target.value)}
            />
          </div>
          {availablePages.length === 0 ? (
            <p className="small muted">
              {pages.length === 0
                ? "Create a page first, then publish it as a site."
                : "No pages match your search or every page already has a site."}
            </p>
          ) : (
            <ul className="site-page-list" aria-label="Pages available for a site">
              {availablePages.slice(0, 60).map((page) => {
                const selected = selectedPageId === page.id;
                return (
                  <li key={page.id}>
                    <button
                      type="button"
                      className={`site-page-option${selected ? " selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => selectPage(page)}
                    >
                      <PageIcon icon={page.icon ?? "file-text"} size={15} />
                      <span>{page.title || "Untitled"}</span>
                      {selected ? <Icon name="check" size={14} /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="field" style={{ marginTop: 12 }}>
            <label className="label" htmlFor="site-slug">
              Site address
            </label>
            <div className="site-slug-row">
              <span className="site-slug-prefix">/p/</span>
              <input
                id="site-slug"
                className="input"
                placeholder="my-page"
                value={siteSlug}
                onChange={(event) => setSiteSlug(event.target.value)}
              />
            </div>
            <p className="small muted" style={{ marginTop: 4 }}>
              Use 3-60 lowercase letters, numbers or hyphens. The page's public link is also created.
            </p>
          </div>
        </Modal>
      ) : null}

      {editingSite ? (
        <Modal
          title="Edit site"
          onClose={() => {
            if (!saving) setEditingSite(null);
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setEditingSite(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !editSlug.trim()}
                onClick={() => void saveSite()}
              >
                {saving ? <Spinner /> : "Save changes"}
              </button>
            </>
          }
        >
          <div className="field">
            <label className="label" htmlFor="edit-site-slug">
              Site address
            </label>
            <div className="site-slug-row">
              <span className="site-slug-prefix">/p/</span>
              <input
                id="edit-site-slug"
                className="input"
                data-autofocus
                value={editSlug}
                onChange={(event) => setEditSlug(event.target.value)}
              />
            </div>
            <p className="small muted" style={{ marginTop: 4 }}>
              Use 3-60 lowercase letters, numbers or hyphens. Previously shared links using the old address will stop
              working.
            </p>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
