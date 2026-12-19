import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon } from "./Icon";
import { Avatar, EmptyState, ErrorBanner, errorMessage, LoadingBlock, Modal } from "./ui";

interface Person {
  userId: string;
  name: string;
  email: string;
  role: string;
  avatarColor: string;
  avatarIcon: string | null;
  joinedAt: string | null;
  recentPages: Array<{ id: string; title: string; updatedAt: string }>;
  recentComments: Array<{ id: string; pageId: string; pageTitle: string; content: string; createdAt: string }>;
}

interface PeopleResponse {
  enabled: boolean;
  hoverCardsEnabled: boolean;
  recentActivityEnabled: boolean;
  people: Person[];
}

function roleLabel(role: string): string {
  if (role === "owner") return "Owner";
  if (role === "admin") return "Admin";
  if (role === "guest") return "Guest";
  if (role === "restricted") return "Restricted";
  return "Member";
}

export function PeoplePage(props: { workspaceId: string }) {
  const [data, setData] = useState<PeopleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.get<PeopleResponse>(`/api/workspaces/${props.workspaceId}/people`));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const visiblePeople = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!data) return [];
    if (!term) return data.people;
    return data.people.filter((person) =>
      `${person.name} ${person.email} ${roleLabel(person.role)}`.toLowerCase().includes(term),
    );
  }, [data, search]);

  const pageHeader = (
    <div className="page-header">
      <div>
        <h1>People</h1>
        <p className="page-subtitle">Find people in this workspace and see their role and recent activity.</p>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <Link className="btn btn-sm" to="/app/settings?tab=members">
          <Icon name="users" size={14} /> Members settings
        </Link>
        <Link className="btn btn-sm" to="/app/settings?tab=workspace">
          <Icon name="sliders" size={14} /> Workspace settings
        </Link>
      </div>
    </div>
  );

  if (loading) return <LoadingBlock label="Loading people…" />;

  return (
    <div className="page-container people-page">
      {pageHeader}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      {data && !data.enabled ? (
        <EmptyState
          title="People directory is off"
          hint="An owner or admin can enable the people directory and profile pages in Settings -> Workspace."
          action={
            <Link className="btn btn-primary" to="/app/settings?tab=workspace">
              <Icon name="settings" size={14} /> Open workspace settings
            </Link>
          }
        />
      ) : null}
      {data?.enabled ? (
        <>
          <div className="row-between people-toolbar">
            <input
              className="input people-search"
              placeholder="Search people"
              aria-label="Search people"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <span className="badge badge-muted">
              {data.people.length} {data.people.length === 1 ? "person" : "people"}
            </span>
          </div>
          {visiblePeople.length === 0 ? (
            <EmptyState
              title={search.trim() ? "No people match your search" : "No people yet"}
              hint={
                search.trim()
                  ? "Try another name, email or role."
                  : "Invite teammates from Members settings to see them in the directory."
              }
            />
          ) : (
            <div className="people-grid">
              {visiblePeople.map((person) => (
                <article key={person.userId} className="card people-card" aria-label={`Person ${person.name}`}>
                  <div className="row-between" style={{ gap: 8, alignItems: "flex-start" }}>
                    <div className="row" style={{ gap: 10, alignItems: "flex-start", minWidth: 0 }}>
                      <Avatar name={person.name} color={person.avatarColor} icon={person.avatarIcon} size={42} />
                      <div style={{ minWidth: 0 }}>
                        <strong>{person.name}</strong>
                        <div className="small muted people-email">{person.email}</div>
                      </div>
                    </div>
                    <span className="badge badge-muted">{roleLabel(person.role)}</span>
                  </div>
                  {person.joinedAt ? <div className="small muted">Joined {formatDate(person.joinedAt)}</div> : null}
                  {data.recentActivityEnabled && person.recentPages.length > 0 ? (
                    <div className="people-activity">
                      <span className="small muted">Recent pages</span>
                      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                        {person.recentPages.slice(0, 3).map((page) => (
                          <Link key={page.id} className="chip" to={`/app/page/${page.id}`}>
                            {page.title}
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  {data.recentActivityEnabled && person.recentComments.length > 0 ? (
                    <div className="people-activity">
                      <span className="small muted">Recent comments</span>
                      <span className="small people-comment-snippet">
                        "{person.recentComments[0]!.content}" on {person.recentComments[0]!.pageTitle}
                      </span>
                    </div>
                  ) : null}
                  <div className="row" style={{ marginTop: "auto" }}>
                    <button type="button" className="btn btn-sm" onClick={() => setSelectedPerson(person)}>
                      View profile
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      ) : null}
      {selectedPerson ? (
        <Modal
          title={`Profile: ${selectedPerson.name}`}
          onClose={() => setSelectedPerson(null)}
          footer={
            <button type="button" className="btn" onClick={() => setSelectedPerson(null)}>
              Close
            </button>
          }
        >
          <div className="stack people-profile-modal">
            <div className="row" style={{ gap: 10, alignItems: "center" }}>
              <Avatar
                name={selectedPerson.name}
                color={selectedPerson.avatarColor}
                icon={selectedPerson.avatarIcon}
                size={52}
              />
              <div>
                <strong>{selectedPerson.name}</strong>
                <div className="small muted">{selectedPerson.email}</div>
                <div className="small" style={{ marginTop: 2 }}>
                  <span className="badge badge-muted">{roleLabel(selectedPerson.role)}</span>
                  {selectedPerson.joinedAt ? ` · Joined ${formatDate(selectedPerson.joinedAt)}` : ""}
                </div>
              </div>
            </div>
            {data?.recentActivityEnabled && selectedPerson.recentPages.length > 0 ? (
              <div>
                <h3 style={{ margin: "0 0 6px" }}>Recent pages</h3>
                <div className="stack" style={{ gap: 4 }}>
                  {selectedPerson.recentPages.map((page) => (
                    <Link key={page.id} className="people-profile-row" to={`/app/page/${page.id}`}>
                      <strong>{page.title}</strong>
                      <span className="small muted">Updated {formatDate(page.updatedAt)}</span>
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
            {data?.recentActivityEnabled && selectedPerson.recentComments.length > 0 ? (
              <div>
                <h3 style={{ margin: "0 0 6px" }}>Recent comments</h3>
                <div className="stack" style={{ gap: 6 }}>
                  {selectedPerson.recentComments.map((comment) => (
                    <div key={comment.id} className="people-profile-row">
                      <span className="small">"{comment.content}"</span>
                      <span className="small muted">
                        On {comment.pageTitle} · {formatDate(comment.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
