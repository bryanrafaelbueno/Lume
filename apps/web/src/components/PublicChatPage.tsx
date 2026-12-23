import { useEffect, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import { Link } from "../navigation";
import { Icon, LumeLogo } from "./Icon";
import { MarkdownView } from "./MarkdownView";
import { ErrorBanner, errorMessage, LoadingBlock } from "./ui";

interface SharedChat {
  id: string;
  title: string;
  ownerName: string;
  workspaceName: string;
  sharedAt: string | null;
  showPublicBadge: boolean;
  messages: Array<{
    id: string;
    role: string;
    content: string;
    citations: string[];
    attachments?: Array<{ name: string; mimeType?: string; dataUrl?: string }>;
    createdAt: string;
  }>;
}

export function PublicChatPage(props: { token: string }) {
  const [chat, setChat] = useState<SharedChat | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setChat(null);
    setError(null);
    api
      .get<{ chat: SharedChat }>(`/api/public/chats/${encodeURIComponent(props.token)}`)
      .then((result) => setChat(result.chat))
      .catch((caught) => setError(errorMessage(caught)));
  }, [props.token]);

  if (error)
    return (
      <main className="public-page">
        <div className="public-page-inner">
          <ErrorBanner message={error} />
          <Link to="/app" className="btn">
            Go to Lume
          </Link>
        </div>
      </main>
    );
  if (!chat)
    return (
      <main className="public-page">
        <div className="public-page-inner">
          <LoadingBlock label="Loading shared chat…" />
        </div>
      </main>
    );

  return (
    <main className="public-page">
      <div className="public-page-inner public-chat-page">
        <div className="row-between public-chat-header">
          <div className="row" style={{ gap: 8, alignItems: "center" }}>
            <LumeLogo size={22} title="Lume" />
            <strong>{chat.workspaceName || "Lume Workspace"}</strong>
          </div>
          {chat.showPublicBadge ? (
            <span className="small">Shared chat{chat.sharedAt ? ` · ${formatDate(chat.sharedAt)}` : ""}</span>
          ) : null}
        </div>
        <h1>{chat.title}</h1>
        <p className="small muted" style={{ marginBottom: 20 }}>
          Shared by {chat.ownerName}
        </p>
        <div className="stack public-chat-messages">
          {chat.messages.map((message) => {
            const assistant = message.role === "assistant";
            return (
              <section
                key={message.id}
                className={`public-chat-message${assistant ? " assistant" : ""}`}
                aria-label={assistant ? "Lume AI answer" : "Question"}
              >
                <div className="comment-meta">
                  <strong>{assistant ? "Lume AI" : "Question"}</strong>
                  <span>{formatDate(message.createdAt)}</span>
                </div>
                {assistant ? (
                  <MarkdownView content={message.content} />
                ) : (
                  <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{message.content}</p>
                )}
                {message.attachments?.length ? (
                  <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                    {message.attachments.map((file, index) =>
                      file.dataUrl && file.mimeType?.startsWith("image/") ? (
                        <figure key={`${file.name}-${index}`} className="chat-image-figure">
                          <img src={file.dataUrl} alt={file.name} className="chat-image-attachment" />
                          <figcaption className="small muted">{file.name}</figcaption>
                        </figure>
                      ) : (
                        <span key={`${file.name}-${index}`} className="chip">
                          <Icon name="paperclip" size={12} /> {file.name}
                        </span>
                      ),
                    )}
                  </div>
                ) : null}
                {message.citations.length > 0 ? (
                  <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                    {message.citations.map((title, index) => (
                      <span key={`${title}-${index}`} className="chip">
                        <Icon name="file-text" size={13} /> {title}
                      </span>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
