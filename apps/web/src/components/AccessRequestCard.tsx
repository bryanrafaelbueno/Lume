import { useState } from "react";
import { api } from "../api";
import { Link } from "../navigation";
import { Icon } from "./Icon";
import { ErrorBanner, errorMessage, Spinner } from "./ui";

export function AccessRequestCard(props: { pageId: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function requestAccess() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/pages/${props.pageId}/access-requests`, { message });
      setSent(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card access-request-card" aria-label="Request page access">
      <span className="access-request-icon" aria-hidden="true">
        <Icon name="lock" size={22} />
      </span>
      <h1>This page is private</h1>
      <p>
        You do not have access to this page yet. Request access from a workspace admin and they can approve it with
        view, comment or edit permission.
      </p>
      {sent ? (
        <>
          <div className="banner" role="status">
            <Icon name="check-circle" size={15} /> Access requested. A workspace admin will review your request.
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Link className="btn" to="/app/library">
              Back to Library
            </Link>
            <Link className="btn" to="/app/inbox">
              Open Inbox
            </Link>
          </div>
        </>
      ) : (
        <>
          <div className="field">
            <label className="label" htmlFor="access-request-message">
              Message (optional)
            </label>
            <textarea
              id="access-request-message"
              className="textarea"
              rows={3}
              placeholder="Tell an admin why you need access"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </div>
          {error ? <ErrorBanner message={error} /> : null}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void requestAccess()}>
              {busy ? <Spinner /> : "Request access"}
            </button>
            <Link className="btn" to="/app/library">
              Back to Library
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
