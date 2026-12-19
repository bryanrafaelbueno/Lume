import { type ReactNode, useRef, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Avatar } from "./ui";

interface PersonSummary {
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

function roleLabel(role: string): string {
  if (role === "owner") return "Owner";
  if (role === "admin") return "Admin";
  if (role === "guest") return "Guest";
  if (role === "restricted") return "Restricted";
  return "Member";
}

export function PersonHoverCard(props: {
  workspaceId: string;
  userId: string | null;
  name: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<PersonSummary | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const loadingRef = useRef(false);

  async function show() {
    if (!props.userId || unavailable) return;
    setOpen(true);
    if (person || loadingRef.current) return;
    loadingRef.current = true;
    try {
      const result = await api.get<{ person: PersonSummary }>(
        `/api/workspaces/${props.workspaceId}/people/${encodeURIComponent(props.userId)}`,
      );
      setPerson(result.person);
    } catch {
      setUnavailable(true);
      setOpen(false);
    } finally {
      loadingRef.current = false;
    }
  }

  if (!props.userId) return <>{props.children ?? props.name}</>;

  return (
    <button
      type="button"
      className="person-hover-anchor"
      aria-label={props.name}
      onMouseEnter={() => void show()}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => void show()}
      onBlur={() => setOpen(false)}
    >
      {props.children ?? props.name}
      {open && person ? (
        <span className="person-hover-card" role="tooltip">
          <span className="row person-hover-header">
            <Avatar name={person.name} color={person.avatarColor} icon={person.avatarIcon} size={32} />
            <span className="person-hover-identity">
              <strong>{person.name}</strong>
              <span className="small muted person-hover-email">{person.email}</span>
            </span>
          </span>
          <span className="row person-hover-meta">
            <span className="badge badge-muted">{roleLabel(person.role)}</span>
            {person.joinedAt ? <span className="small muted">Joined {formatDate(person.joinedAt)}</span> : null}
          </span>
          {person.recentPages.length > 0 ? (
            <span className="person-hover-section">
              <span className="small muted">Recent pages</span>
              {person.recentPages.slice(0, 2).map((page) => (
                <span key={page.id} className="small person-hover-item">
                  {page.title}
                </span>
              ))}
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
  );
}
