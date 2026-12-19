import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon } from "./Icon";
import { EmptyState, ErrorBanner, errorMessage, LoadingBlock } from "./ui";

interface MeetingEvent {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  location: string | null;
  pageId: string | null;
  provider: string;
}

interface MeetingNote {
  id: string;
  title: string;
  pageId: string | null;
  status: string;
  summary: string;
  createdAt: string;
}

interface AiStatus {
  configured: boolean;
  transcription: { provider: string; model: string | null; configured: boolean };
}

export function MeetingsPage(props: { workspaceId: string }) {
  const [events, setEvents] = useState<MeetingEvent[]>([]);
  const [notes, setNotes] = useState<MeetingNote[]>([]);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const from = new Date().toISOString();
      const to = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const [calendarResponse, notesResponse, statusResponse] = await Promise.all([
        api.get<{ events: MeetingEvent[] }>(
          `/api/workspaces/${props.workspaceId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        ),
        api.get<{ meetingNotes: MeetingNote[] }>(`/api/workspaces/${props.workspaceId}/ai/meeting-notes`),
        api.get<AiStatus>(`/api/workspaces/${props.workspaceId}/ai/status`),
      ]);
      setEvents(
        calendarResponse.events
          .filter((event) => Date.parse(event.startAt) >= Date.now() - 60_000)
          .sort((left, right) => left.startAt.localeCompare(right.startAt)),
      );
      setNotes(notesResponse.meetingNotes);
      setStatus(statusResponse);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [props.workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingBlock />;
  const transcription = status?.transcription.configured ?? false;

  return (
    <div className="page-container meetings-page">
      <div className="page-header">
        <div>
          <h1>Meetings</h1>
          <p className="page-subtitle">Upcoming meetings, Lume Notetaker status and notes from previous meetings.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Link className="btn btn-sm" to="/app/calendar">
            <Icon name="calendar" size={14} /> Open calendar
          </Link>
          <Link className="btn btn-primary" to="/app/ai?tab=meetings">
            <Icon name="plus" size={14} /> New meeting note
          </Link>
        </div>
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}
      <section className="card meetings-notetaker" aria-label="Lume Notetaker">
        <div className="row-between" style={{ gap: 10, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h2>
              <Icon name="bot" size={18} /> Lume Notetaker
            </h2>
            <p className="small" style={{ margin: "4px 0 0" }}>
              {transcription
                ? `Audio transcription is ready with ${status?.transcription.provider}${status?.transcription.model ? ` (${status.transcription.model})` : ""}. Upload a recording or paste a transcript in Meeting Notes to generate a summary page.`
                : "Audio transcription is not configured yet. Add a transcription provider in Settings -> AI to turn recordings into notes, or paste a transcript in Meeting Notes."}
            </p>
            <p className="small muted" style={{ margin: "4px 0 0" }}>
              Automatic meeting bot capture requires an external Notetaker recording service; manual transcripts and
              audio uploads work now with your configured transcription provider.
            </p>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link className="btn btn-sm" to="/app/settings?tab=ai">
              <Icon name="sliders" size={14} /> Configure transcription
            </Link>
            <Link className="btn btn-sm btn-primary" to="/app/ai?tab=meetings">
              <Icon name="plus" size={14} /> Create note
            </Link>
          </div>
        </div>
      </section>
      <div className="meetings-grid">
        <section className="card stack" aria-label="Upcoming meetings">
          <div className="row-between">
            <h2>
              <Icon name="calendar" size={17} /> Upcoming meetings
            </h2>
            <span className="badge badge-muted">{events.length}</span>
          </div>
          {events.length === 0 ? (
            <EmptyState
              title="No upcoming meetings"
              hint="Add an event in Calendar or connect Google Calendar to see upcoming meetings here."
              action={
                <Link className="btn btn-sm" to="/app/calendar">
                  Open calendar
                </Link>
              }
            />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {events.slice(0, 8).map((event) => (
                <article key={event.id} className="meeting-event-row">
                  <div className="meeting-event-date">
                    <strong>
                      {new Date(event.startAt).toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                      })}
                    </strong>
                    <span className="small">
                      {new Date(event.startAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                    </span>
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong>{event.title}</strong>
                    <div className="small">
                      {formatDate(event.startAt)}
                      {event.location ? ` · ${event.location}` : ""}
                    </div>
                    {event.description ? (
                      <p className="small muted" style={{ margin: "4px 0 0" }}>
                        {event.description}
                      </p>
                    ) : null}
                  </div>
                  {event.pageId ? (
                    <Link className="btn btn-sm" to={`/app/page/${event.pageId}`}>
                      Open page
                    </Link>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>
        <section className="card stack" aria-label="Meeting history">
          <div className="row-between">
            <h2>
              <Icon name="history" size={17} /> Meeting history
            </h2>
            <span className="badge badge-muted">{notes.length}</span>
          </div>
          {notes.length === 0 ? (
            <EmptyState
              title="No meeting notes yet"
              hint="Paste a transcript or upload audio in Meeting Notes to generate a summary and page."
              action={
                <Link className="btn btn-sm btn-primary" to="/app/ai?tab=meetings">
                  New meeting note
                </Link>
              }
            />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {notes.map((note) => (
                <article key={note.id} className="card meeting-note-row">
                  <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                    <strong>{note.title}</strong>
                    <span
                      className={`badge ${note.status === "done" || note.status === "ready" ? "badge-success" : "badge-muted"}`}
                    >
                      {note.status}
                    </span>
                  </div>
                  <div className="small muted">{formatDate(note.createdAt)}</div>
                  <p className="small" style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>
                    {note.summary.slice(0, 280)}
                  </p>
                  {note.pageId ? (
                    <div className="row" style={{ marginTop: 6 }}>
                      <Link className="btn btn-sm" to={`/app/page/${note.pageId}`}>
                        Open note page
                      </Link>
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
