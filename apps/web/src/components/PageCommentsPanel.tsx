import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { formatDate } from "../i18n";
import type { Block } from "../types";
import { type UploadProgressState, uploadWorkspaceFile } from "../upload";
import { composerShortcutHint, isComposerSendShortcut, useUserAppPreferences } from "../userPreferences";
import { Icon, REACTION_EMOJIS, ReactionIcon } from "./Icon";
import { PersonHoverCard } from "./PersonHoverCard";
import { UploadProgress } from "./UploadProgress";
import { Avatar, EmptyState, errorMessage, formatBytes, Modal, useConfirm, useToast } from "./ui";

export interface PageCommentItem {
  id: string;
  parentId: string | null;
  authorName: string;
  authorId: string | null;
  authorColor?: string;
  authorIcon?: string | null;
  content: string;
  resolved: boolean;
  createdAt: string;
  updatedAt: string;
  reactions: Record<string, string[]>;
  blockId: string | null;
  attachments?: Array<{
    fileId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    downloadUrl?: string;
  }>;
}

function commentBlockQuote(blocks: Block[], blockId: string | null): string {
  if (!blockId) return "";
  const block = blocks.find((item) => item.id === blockId);
  if (!block) return "Block no longer available";
  const text = (block.richText ?? [])
    .map((span) => span.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Comment attached to this block";
  return text.length > 110 ? `"${text.slice(0, 107)}..."` : `"${text}"`;
}

export function CommentsPanel(props: {
  pageId: string;
  workspaceId: string;
  canComment: boolean;
  currentUserId: string;
  blocks: Block[];
  anchor: { blockId: string; quote: string } | null;
  revision: number;
  pageDiscussionsEnabled: boolean;
  focusBlockId: string | null;
  onClearFocus: () => void;
  onCommentsChanged?: () => void;
  onClearAnchor: () => void;
  onJumpToBlock: (blockId: string) => void;
  onClose: () => void;
}) {
  const { notify } = useToast();
  const confirm = useConfirm();
  const { enterForNewLine } = useUserAppPreferences();
  const [members, setMembers] = useState<Array<{ userId: string; name: string; email: string }>>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [comments, setComments] = useState<PageCommentItem[]>([]);
  const [text, setText] = useState("");
  const [includeResolved, setIncludeResolved] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>
  >([]);
  const [replyAttachments, setReplyAttachments] = useState<
    Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>
  >([]);
  const [uploadingFor, setUploadingFor] = useState<"new" | "reply" | null>(null);
  const [attachmentProgress, setAttachmentProgress] = useState<{
    target: "new" | "reply";
    name: string;
    progress: UploadProgressState;
  } | null>(null);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await api.get<{ comments: typeof comments }>(
      `/api/pages/${props.pageId}/comments?includeResolved=${includeResolved}`,
    );
    setComments(result.comments);
  }, [props.pageId, includeResolved]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, props.revision, notify]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load().catch(() => undefined);
    };
    const timer = window.setInterval(refresh, 4000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);
  useEffect(() => {
    api
      .get<{ members: Array<{ userId: string; name: string; email: string }> }>(
        `/api/workspaces/${props.workspaceId}/members`,
      )
      .then((result) => setMembers(result.members))
      .catch(() => undefined);
  }, [props.workspaceId]);
  const mentionCandidates =
    mentionQuery === null
      ? []
      : members
          .filter(
            (member) =>
              member.name.toLowerCase().includes(mentionQuery) || member.email.toLowerCase().includes(mentionQuery),
          )
          .slice(0, 5);
  function insertMention(member: { userId: string; name: string }) {
    setText((current) => current.replace(/@([\w.-]*)$/, `@${member.name} `));
    setMentionIds((current) => [...new Set([...current, member.userId])]);
    setMentionQuery(null);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }
  async function uploadAttachments(
    files: File[],
    existing: Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>,
    setItems: Dispatch<SetStateAction<Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>>>,
    target: "new" | "reply",
  ) {
    if (files.length === 0) return;
    const slots = 3 - existing.length;
    if (slots <= 0) {
      notify("You can attach up to 3 files per comment.", "error");
      return;
    }
    if (files.length > slots) notify("You can attach up to 3 files per comment.", "error");
    setUploadingFor(target);
    let uploaded = 0;
    try {
      for (const file of files.slice(0, slots)) {
        try {
          setAttachmentProgress({
            target,
            name: file.name,
            progress: { phase: "preparing", percent: 0, loadedBytes: 0, totalBytes: file.size },
          });
          const result = await uploadWorkspaceFile(props.workspaceId, file, {
            onProgress: (progress) => setAttachmentProgress({ target, name: file.name, progress }),
          });
          const attachment = {
            fileId: result.file.id,
            name: result.file.name ?? file.name,
            mimeType: result.file.mimeType ?? file.type,
            sizeBytes: result.file.sizeBytes ?? file.size,
          };
          setItems((current) => [...current, attachment]);
          uploaded += 1;
        } catch (caught) {
          notify(errorMessage(caught), "error");
        }
      }
      if (uploaded > 0) notify(uploaded === 1 ? "File attached." : `${uploaded} files attached.`);
    } finally {
      setUploadingFor(null);
      setAttachmentProgress(null);
    }
  }
  function attachmentComposer(
    items: Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>,
    setItems: Dispatch<SetStateAction<Array<{ fileId: string; name: string; mimeType: string; sizeBytes: number }>>>,
    target: "new" | "reply",
    inputLabel: string,
  ) {
    const uploading = uploadingFor === target;
    return (
      <div className="comment-attachment-composer">
        {items.length > 0 ? (
          <div className="comment-attachment-chips">
            {items.map((item) => (
              <span key={item.fileId} className="comment-attachment-chip">
                <Icon name="paperclip" size={12} />
                <span>{item.name}</span>
                <button
                  type="button"
                  className="comment-attachment-remove"
                  aria-label={`Remove attachment ${item.name}`}
                  onClick={() => setItems((current) => current.filter((entry) => entry.fileId !== item.fileId))}
                >
                  <Icon name="x" size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {attachmentProgress?.target === target ? (
          <UploadProgress
            progress={attachmentProgress.progress}
            label={`Uploading ${attachmentProgress.name}`}
            compact
          />
        ) : null}
        <label
          className="btn btn-sm"
          style={{
            cursor: uploading || items.length >= 3 ? "default" : "pointer",
            opacity: uploading || items.length >= 3 ? 0.6 : 1,
          }}
        >
          <Icon name="paperclip" size={14} /> {uploading ? "Uploading..." : "Attach files"}
          <input
            type="file"
            multiple
            className="sr-only"
            aria-label={inputLabel}
            disabled={uploading || items.length >= 3}
            onChange={async (event) => {
              const input = event.currentTarget;
              const files = Array.from(input.files ?? []);
              input.value = "";
              await uploadAttachments(files, items, setItems, target);
            }}
          />
        </label>
      </div>
    );
  }
  async function submit() {
    if (!text.trim()) return;
    try {
      const attachmentIds = pendingAttachments.map((item) => item.fileId);
      await api.post(`/api/pages/${props.pageId}/comments`, {
        content: text.trim(),
        ...(props.anchor ? { blockId: props.anchor.blockId } : {}),
        ...(mentionIds.length > 0 ? { mentions: mentionIds } : {}),
        ...(attachmentIds.length > 0 ? { attachments: attachmentIds } : {}),
      });
      setText("");
      setMentionIds([]);
      setMentionQuery(null);
      setPendingAttachments([]);
      await load();
      props.onCommentsChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function submitReply(parentId: string) {
    const parent = comments.find((comment) => comment.id === parentId);
    if (!parent || !replyText.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const attachmentIds = replyAttachments.map((item) => item.fileId);
      await api.post(`/api/pages/${props.pageId}/comments`, {
        content: replyText.trim(),
        parentId,
        ...(parent.blockId ? { blockId: parent.blockId } : props.anchor ? { blockId: props.anchor.blockId } : {}),
        ...(attachmentIds.length > 0 ? { attachments: attachmentIds } : {}),
      });
      setReplyText("");
      setReplyAttachments([]);
      setReplyTo(null);
      await load();
      props.onCommentsChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setReplyBusy(false);
    }
  }
  async function saveEdit(commentId: string) {
    if (!editText.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      await api.patch(`/api/comments/${commentId}`, { content: editText.trim() });
      setEditingId(null);
      setEditText("");
      await load();
      props.onCommentsChanged?.();
      notify("Comment updated.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setSavingEdit(false);
    }
  }
  async function toggleReaction(comment: (typeof comments)[number], emoji: string) {
    if (!props.canComment) return;
    const users = comment.reactions[emoji] ?? [];
    try {
      if (users.includes(props.currentUserId)) {
        await api.delete(`/api/comments/${comment.id}/reactions/${encodeURIComponent(emoji)}`);
      } else {
        await api.post(`/api/comments/${comment.id}/reactions`, { emoji });
      }
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function addReaction(commentId: string, emoji: string) {
    try {
      await api.post(`/api/comments/${commentId}/reactions`, { emoji });
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function setResolved(commentId: string, resolved: boolean) {
    try {
      await api.patch(`/api/comments/${commentId}`, resolved ? { resolve: true } : { reopen: true });
      await load();
      props.onCommentsChanged?.();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  async function deleteComment(commentId: string, isReply: boolean, hasReplies: boolean) {
    const approved = await confirm({
      title: isReply ? "Delete reply" : "Delete comment",
      message: isReply
        ? "Delete this reply for everyone? This cannot be undone."
        : hasReplies
          ? "Delete this comment for everyone? Replies stay in the discussion. This cannot be undone."
          : "Delete this comment for everyone? This cannot be undone.",
      confirmLabel: "Delete comment",
      danger: true,
    });
    if (!approved) return;
    try {
      await api.delete(`/api/comments/${commentId}`);
      if (editingId === commentId) {
        setEditingId(null);
        setEditText("");
      }
      await load();
      props.onCommentsChanged?.();
      notify("Comment deleted.");
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  const pageScopedComments = props.pageDiscussionsEnabled
    ? comments
    : comments.filter((comment) => comment.blockId !== null);
  const visibleComments = props.focusBlockId
    ? pageScopedComments.filter((comment) => comment.blockId === props.focusBlockId)
    : pageScopedComments;
  const topLevelComments = visibleComments.filter(
    (comment) => !comment.parentId || !visibleComments.some((parent) => parent.id === comment.parentId),
  );
  function renderComment(comment: PageCommentItem, isReply = false) {
    const replies = isReply ? [] : visibleComments.filter((item) => item.parentId === comment.id);
    const isOwn = comment.authorId === props.currentUserId;
    const edited =
      Boolean(comment.createdAt && comment.updatedAt) &&
      new Date(comment.updatedAt).getTime() > new Date(comment.createdAt).getTime();
    const isEditing = editingId === comment.id;
    return (
      <div className="comment-thread" key={comment.id}>
        <article className={`comment${isReply ? " is-reply" : ""}${comment.resolved ? " resolved" : ""}`}>
          <div className="comment-meta">
            <Avatar name={comment.authorName} color={comment.authorColor} icon={comment.authorIcon} size={22} />
            <strong>
              <PersonHoverCard workspaceId={props.workspaceId} userId={comment.authorId} name={comment.authorName} />
            </strong>
            <span>{formatDate(comment.createdAt)}</span>
            {edited ? <span className="comment-edited">Edited</span> : null}
            {comment.resolved ? <span className="badge badge-success">Resolved</span> : null}
          </div>
          {comment.blockId ? (
            <button
              type="button"
              className="comment-anchor-chip"
              title="Go to commented block"
              onClick={() => props.onJumpToBlock(comment.blockId!)}
            >
              <Icon name="message-circle" size={12} />
              <span>{commentBlockQuote(props.blocks, comment.blockId)}</span>
            </button>
          ) : null}
          {isEditing ? (
            <div className="comment-edit-form">
              <textarea
                className="textarea"
                aria-label="Edit comment"
                value={editText}
                onChange={(event) => setEditText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setEditingId(null);
                    setEditText("");
                  } else if (isComposerSendShortcut(event, enterForNewLine) && editText.trim()) {
                    event.preventDefault();
                    void saveEdit(comment.id);
                  }
                }}
              />
              <div className="row" style={{ justifyContent: "flex-end", gap: 6, marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={savingEdit}
                  onClick={() => {
                    setEditingId(null);
                    setEditText("");
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!editText.trim() || savingEdit}
                  onClick={() => void saveEdit(comment.id)}
                >
                  {savingEdit ? "Saving..." : "Save comment"}
                </button>
              </div>
            </div>
          ) : (
            <p style={{ whiteSpace: "pre-wrap" }}>{comment.content}</p>
          )}
          {comment.attachments && comment.attachments.length > 0 ? (
            <ul className="comment-attachment-list" aria-label="Comment attachments">
              {comment.attachments.map((attachment) => (
                <li key={attachment.fileId}>
                  <a
                    className="comment-attachment-link"
                    href={attachment.downloadUrl ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => {
                      if (!attachment.downloadUrl) event.preventDefault();
                    }}
                  >
                    <Icon name="paperclip" size={13} />
                    <span>{attachment.name}</span>
                    <span className="small muted">{formatBytes(attachment.sizeBytes)}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="comment-actions">
            {Object.entries(comment.reactions).map(([emoji, users]) => {
              const reacted = users.includes(props.currentUserId);
              return (
                <button
                  key={emoji}
                  type="button"
                  className={`chip comment-reaction-chip${reacted ? " is-active" : ""}`}
                  aria-label={`${emoji} ${users.length}`}
                  aria-pressed={reacted}
                  disabled={!props.canComment}
                  title={
                    props.canComment
                      ? reacted
                        ? "Remove your reaction"
                        : "Add your reaction"
                      : `${users.length} reaction(s)`
                  }
                  onClick={() => void toggleReaction(comment, emoji)}
                >
                  <ReactionIcon emoji={emoji} size={13} /> {users.length}
                </button>
              );
            })}
            {props.canComment
              ? REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="btn btn-sm btn-ghost"
                    aria-label={`React with ${emoji}`}
                    onClick={() => void addReaction(comment.id, emoji)}
                  >
                    <ReactionIcon emoji={emoji} size={14} />
                  </button>
                ))
              : null}
            {props.canComment && !isReply ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setReplyTo((current) => (current === comment.id ? null : comment.id));
                  setReplyText("");
                  setReplyAttachments([]);
                }}
              >
                {replyTo === comment.id ? "Cancel reply" : "Reply"}
              </button>
            ) : null}
            {props.canComment ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void setResolved(comment.id, !comment.resolved)}
              >
                {comment.resolved ? "Reopen" : "Resolve"}
              </button>
            ) : null}
            {isOwn && props.canComment && !isEditing ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  setEditingId(comment.id);
                  setEditText(comment.content);
                }}
              >
                Edit
              </button>
            ) : null}
            {isOwn ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void deleteComment(comment.id, isReply, replies.length > 0)}
              >
                Delete
              </button>
            ) : null}
          </div>
          {props.canComment && !isReply && replyTo === comment.id ? (
            <div className="comment-reply-composer">
              <textarea
                className="textarea"
                aria-label={`Reply to ${comment.authorName}`}
                placeholder={`Write a reply... (${composerShortcutHint(enterForNewLine)})`}
                value={replyText}
                onChange={(event) => setReplyText(event.target.value)}
                onKeyDown={(event) => {
                  if (isComposerSendShortcut(event, enterForNewLine)) {
                    event.preventDefault();
                    if (replyText.trim() && !replyBusy) void submitReply(comment.id);
                  }
                }}
              />
              <div className="row" style={{ justifyContent: "space-between", marginTop: 6, alignItems: "flex-end" }}>
                {attachmentComposer(replyAttachments, setReplyAttachments, "reply", "Attach files to reply")}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!replyText.trim() || replyBusy}
                  onClick={() => void submitReply(comment.id)}
                >
                  {replyBusy ? "Sending..." : "Send reply"}
                </button>
              </div>
            </div>
          ) : null}
        </article>
        {replies.length > 0 ? (
          <div className="comment-replies">{replies.map((reply) => renderComment(reply, true))}</div>
        ) : null}
      </div>
    );
  }
  return (
    <Modal title="Comments" onClose={props.onClose} wide>
      {props.anchor ? (
        <div className="comment-anchor-banner" role="status">
          <span className="comment-anchor-banner-icon" aria-hidden="true">
            <Icon name="message-circle" size={14} />
          </span>
          <div className="comment-anchor-banner-copy">
            <strong>Commenting on selected text</strong>
            <span className="comment-anchor-banner-quote">{props.anchor.quote}</span>
          </div>
          {props.pageDiscussionsEnabled ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={props.onClearAnchor}>
              Comment on page
            </button>
          ) : null}
        </div>
      ) : null}
      {props.focusBlockId ? (
        <div className="comment-anchor-banner comment-focus-banner" role="status">
          <span className="comment-anchor-banner-icon" aria-hidden="true">
            <Icon name="message-circle" size={14} />
          </span>
          <div className="comment-anchor-banner-copy">
            <strong>Showing comments for the selected block</strong>
            <span className="comment-anchor-banner-quote">Only threads attached to this block are visible.</span>
          </div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={props.onClearFocus}>
            Show all comments
          </button>
        </div>
      ) : null}
      <div className="row-between" style={{ marginBottom: 12 }}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeResolved}
            onChange={(event) => setIncludeResolved(event.target.checked)}
          />{" "}
          Show resolved
        </label>
        <span className="small" aria-live="polite">
          {visibleComments.length} comment(s)
        </span>
      </div>
      <div className="stack">
        {visibleComments.length === 0 ? (
          <EmptyState
            title="No comments"
            hint={
              props.pageDiscussionsEnabled
                ? "Start a discussion on this block or page."
                : "Select text or use a block menu to start an inline comment."
            }
          />
        ) : null}
        {topLevelComments.map((comment) => renderComment(comment))}
      </div>
      {props.canComment ? (
        !props.anchor && !props.pageDiscussionsEnabled ? (
          <p className="small comment-page-discussions-off" role="status" style={{ marginTop: 12 }}>
            Page discussions are turned off for this page. Inline comments on blocks and text are still available.
          </p>
        ) : props.focusBlockId && !props.anchor ? null : (
          <div className="comment-composer">
            {mentionQuery !== null && mentionCandidates.length > 0 ? (
              <div className="mention-menu" role="listbox" aria-label="Mention suggestions">
                {mentionCandidates.map((member) => (
                  <button
                    key={member.userId}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="menu-item"
                    onClick={() => insertMention(member)}
                  >
                    <Icon name="user" size={14} />
                    <strong>{member.name}</strong>
                    <span className="small">{member.email}</span>
                  </button>
                ))}
              </div>
            ) : null}
            <textarea
              ref={composerRef}
              className="textarea"
              aria-label="New comment"
              placeholder={
                props.anchor
                  ? "Write a comment on the selected text... use @ to mention"
                  : "Write a comment... use @ to mention"
              }
              value={text}
              onChange={(event) => {
                const value = event.target.value;
                setText(value);
                const match = /@([\w.-]*)$/.exec(value);
                setMentionQuery(match ? match[1]!.toLowerCase() : null);
              }}
              onKeyDown={(event) => {
                if (isComposerSendShortcut(event, enterForNewLine)) {
                  event.preventDefault();
                  if (text.trim()) void submit();
                }
              }}
            />
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
              {attachmentComposer(pendingAttachments, setPendingAttachments, "new", "Attach files")}
              <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={!text.trim()}>
                Comment
              </button>
            </div>
          </div>
        )
      ) : (
        <p className="small" style={{ marginTop: 12 }}>
          You have read-only access to comments. Updates appear automatically.
        </p>
      )}
    </Modal>
  );
}
