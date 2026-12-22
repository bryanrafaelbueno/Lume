import { dateMentionInfo } from "@lume/core";
import { type CSSProperties, Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { Link } from "../navigation";
import type { Block, RichTextSpan } from "../types";
import { useUserAppPreferences } from "../userPreferences";
import { EquationDisplay, LinkBlock, PublicMediaBlock } from "./BlockContent";
import { coverBackgroundStyleFor } from "./coverDisplay";
import {
  BreadcrumbBlock,
  collectTableOfContents,
  headingAnchorId,
  isHeadingBlock,
  TableOfContentsBlock,
} from "./documentNavigation";
import { Icon, LumeLogo, PageIcon } from "./Icon";
import { imageAlignment, imageCropRatio, imageWidthPercent, MAX_IMAGE_WIDTH_PERCENT } from "./imageDisplay";
import { PublicTabs } from "./PublicTabs";
import { calloutColor, highlightColorCss, isTextColor, richTextStyle } from "./richTextDisplay";
import { SimpleTableDisplay } from "./SimpleTableView";
import { Avatar } from "./ui";

export interface PublicPageData {
  page: {
    id: string;
    title: string;
    icon: string | null;
    cover: string | null;
    updatedAt: string;
    publicSlug: string;
    publicLevel: string;
    isLocked?: boolean;
    canEdit: boolean;
    layout?: Record<string, unknown>;
  };
  blocks: Block[];
  breadcrumbs?: Array<{ id: string; title: string; slug?: string | null }>;
  children: Array<{ id: string; title: string; icon: string | null; slug: string | null }>;
  workspaceName: string;
  showPublicBadge?: boolean;
}

function PublicRichText(props: { spans: RichTextSpan[] }) {
  const { dateFormat } = useUserAppPreferences();
  return (
    <>
      {(props.spans ?? []).map((span, index) => {
        const className = [
          span.annotations?.bold ? "rt-bold" : "",
          span.annotations?.italic ? "rt-italic" : "",
          span.annotations?.underline ? "rt-underline" : "",
          span.annotations?.strikethrough ? "rt-strike" : "",
          span.annotations?.code ? "rt-code" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const style = richTextStyle(span.annotations);
        const content =
          className || style ? (
            <span
              className={className || undefined}
              style={style}
              data-color={isTextColor(span.annotations?.color) ? span.annotations?.color : undefined}
              data-bg={isTextColor(span.annotations?.backgroundColor) ? span.annotations?.backgroundColor : undefined}
            >
              {span.text}
            </span>
          ) : (
            span.text
          );
        if (span.mention?.type === "page" && span.mention.id) {
          return (
            <Link key={index} to={`/app/page/${span.mention.id}`} className="inline-page-mention">
              {content}
            </Link>
          );
        }
        if (span.mention?.type === "date") {
          const info = dateMentionInfo(span.mention.date, new Date(), dateFormat);
          return (
            <span key={index} className="inline-date-mention" title={info.title}>
              {info.label}
            </span>
          );
        }
        if (span.mention?.type === "user") {
          return (
            <span key={index} className="inline-user-mention" title="Mentioned person">
              {span.text}
            </span>
          );
        }
        return span.link?.url ? (
          <a key={index} href={span.link.url} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ) : (
          <span key={index}>{content}</span>
        );
      })}
    </>
  );
}

function flattenPublicBlocks(blocks: Block[], depth = 0): Array<{ block: Block; depth: number }> {
  const result: Array<{ block: Block; depth: number }> = [];
  for (const block of blocks) {
    result.push({ block, depth });
    if (block.children && block.children.length > 0) result.push(...flattenPublicBlocks(block.children, depth + 1));
  }
  return result;
}

function publicBlockText(block: Block): string {
  return (block.richText ?? []).map((span) => span.text).join("");
}

const COLLAB_EDITABLE_TYPES = new Set([
  "paragraph",
  "heading_1",
  "heading_2",
  "heading_3",
  "heading_4",
  "quote",
  "callout",
  "to_do",
  "bulleted_list_item",
  "numbered_list_item",
  "code",
  "toggle",
]);

const GUEST_COLORS = ["#38bdf8", "#f472b6", "#4ade80", "#fbbf24", "#a78bfa", "#fb7185"];

function guestColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return GUEST_COLORS[hash % GUEST_COLORS.length]!;
}

export function PublicCollabEditor(props: { slug: string; initial: PublicPageData }) {
  const { slug, initial } = props;
  const flatBlocks = useMemo(() => flattenPublicBlocks(initial.blocks), [initial.blocks]);
  const numberedMarkers = useMemo(() => {
    const markers = new Map<string, number>();
    const walk = (blocks: Block[]) => {
      let current = 0;
      for (const block of blocks) {
        if (block.type === "numbered_list_item") {
          current += 1;
          markers.set(block.id, current);
        } else {
          current = 0;
        }
        if (block.children && block.children.length > 0) walk(block.children);
      }
    };
    walk(initial.blocks);
    return markers;
  }, [initial.blocks]);
  const tocHeadings = useMemo(() => collectTableOfContents(initial.blocks), [initial.blocks]);
  const identity = useMemo(() => {
    try {
      let id = window.sessionStorage.getItem("lume_guest_id") ?? "";
      if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) {
        const random =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
            : Math.random().toString(36).slice(2, 12);
        id = `guest_${random}`;
        window.sessionStorage.setItem("lume_guest_id", id);
      }
      let name = window.sessionStorage.getItem("lume_guest_name") ?? "";
      if (!name) {
        name = `Guest ${id.slice(-4).toUpperCase()}`;
        window.sessionStorage.setItem("lume_guest_name", name);
      }
      return { id, name, userId: `public_${id}`, color: guestColor(id) };
    } catch {
      const id = `guest_${Date.now().toString(36).slice(-8)}`;
      return { id, name: `Guest ${id.slice(-4).toUpperCase()}`, userId: `public_${id}`, color: guestColor(id) };
    }
  }, []);
  const [presence, setPresence] = useState<
    Array<{ userId: string; name: string; color: string; icon?: string | null; cursor?: { blockId?: string } }>
  >([]);
  const [selfUserId, setSelfUserId] = useState(identity.userId);
  const [connection, setConnection] = useState<"connecting" | "online" | "offline" | "forbidden">("connecting");
  const [locked, setLocked] = useState(Boolean(initial.page.isLocked));
  const [saveState, setSaveState] = useState<"idle" | "saved" | "saving" | "error">("idle");
  const [collapsedToggles, setCollapsedToggles] = useState<Record<string, boolean>>({});
  const [linkCopied, setLinkCopied] = useState(false);
  const savedNoticeTimerRef = useRef<number | null>(null);
  const ydocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<Awareness | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const editableRefs = useRef(new Map<string, HTMLElement>());
  const textsRef = useRef(new Map<string, string>());
  const savedTextsRef = useRef(new Map<string, string>());
  const saveTimersRef = useRef(new Map<string, number>());
  const lastRevisionRef = useRef(0);
  const lastPollAtRef = useRef(0);
  const pendingUpdatesRef = useRef<Uint8Array[]>([]);
  const flushTimerRef = useRef<number | null>(null);
  const cursorBlockRef = useRef<string | null>(null);
  if (textsRef.current.size === 0) {
    for (const { block } of flatBlocks) {
      const text = publicBlockText(block);
      textsRef.current.set(block.id, text);
      savedTextsRef.current.set(block.id, text);
    }
  }

  const toBase64 = (bytes: Uint8Array) => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return window.btoa(binary);
  };
  const fromBase64 = (value: string) => {
    const binary = window.atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  };

  function syncLocalText(blockId: string, nextText: string) {
    const doc = ydocRef.current;
    if (!doc) return;
    const ytext = doc.getText(`block:${blockId}`);
    const previous = ytext.toString();
    if (previous === nextText) return;
    let start = 0;
    while (start < previous.length && start < nextText.length && previous[start] === nextText[start]) start += 1;
    let oldEnd = previous.length;
    let newEnd = nextText.length;
    while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === nextText[newEnd - 1]) {
      oldEnd -= 1;
      newEnd -= 1;
    }
    doc.transact(() => {
      if (oldEnd > start) ytext.delete(start, oldEnd - start);
      if (newEnd > start) ytext.insert(start, nextText.slice(start, newEnd));
    });
  }

  const applySharedTexts = useCallback(
    (doc: Y.Doc) => {
      for (const { block } of flatBlocks) {
        const element = editableRefs.current.get(block.id);
        const ytext = doc.getText(`block:${block.id}`);
        const shared = ytext.toString();
        const local = textsRef.current.get(block.id) ?? "";
        if (!element) {
          if (shared && shared !== local) textsRef.current.set(block.id, shared);
          continue;
        }
        if (shared && shared !== local) {
          const selection = window.getSelection();
          let caretOffset: number | null = null;
          const isFocused = document.activeElement === element;
          if (isFocused && selection && selection.rangeCount > 0 && element.contains(selection.anchorNode)) {
            const range = document.createRange();
            range.selectNodeContents(element);
            range.setEnd(selection.anchorNode!, selection.anchorOffset);
            caretOffset = range.toString().length;
          }
          textsRef.current.set(block.id, shared);
          element.innerText = shared;
          if (caretOffset !== null && selection) {
            const target = Math.min(caretOffset, shared.length);
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            let remaining = target;
            let node = walker.nextNode();
            let placed = false;
            while (node) {
              const length = node.textContent?.length ?? 0;
              if (remaining <= length) {
                const range = document.createRange();
                range.setStart(node, remaining);
                range.collapse(true);
                selection.removeAllRanges();
                selection.addRange(range);
                placed = true;
                break;
              }
              remaining -= length;
              node = walker.nextNode();
            }
            if (!placed) {
              const range = document.createRange();
              range.selectNodeContents(element);
              range.collapse(false);
              selection.removeAllRanges();
              selection.addRange(range);
            }
          }
        }
      }
    },
    [flatBlocks],
  );

  // Fill editable elements with the initial block text once mounted.
  useEffect(() => {
    for (const { block } of flatBlocks) {
      const element = editableRefs.current.get(block.id);
      if (element && !element.innerText) element.innerText = textsRef.current.get(block.id) ?? "";
    }
  }, [flatBlocks]);

  // Yjs document, awareness and public WebSocket room (same room as workspace editors).
  useEffect(() => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    ydocRef.current = doc;
    awarenessRef.current = awareness;
    awareness.setLocalStateField("user", { id: identity.userId, name: identity.name, color: identity.color });
    let closed = false;
    let reconnectTimer: number | null = null;

    async function flushPendingHttpUpdates() {
      const pending = pendingUpdatesRef.current.splice(0);
      if (pending.length === 0) return;
      const merged = pending.length === 1 ? pending[0]! : Y.mergeUpdates(pending);
      try {
        const response = await fetch(`/api/public/pages/${encodeURIComponent(slug)}/yjs/update`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ update: toBase64(merged), guestId: identity.id }),
        });
        if (response.status === 404 || response.status === 403) {
          setConnection("forbidden");
          return;
        }
        if (response.ok) {
          const data = (await response.json()) as { revision?: number };
          if (typeof data.revision === "number") {
            lastRevisionRef.current = Math.max(lastRevisionRef.current, data.revision);
          }
          if (socketRef.current?.readyState !== 1) setConnection("online");
        }
      } catch {
        // The polling loop will reconcile state when the connection returns.
      }
    }

    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === "remote") return;
      const socket = socketRef.current;
      if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: "yjs.update", update: toBase64(update) }));
        return;
      }
      pendingUpdatesRef.current.push(update);
      if (flushTimerRef.current) window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = window.setTimeout(() => {
        void flushPendingHttpUpdates();
      }, 180);
    };
    const onAwarenessUpdate = (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === "remote") return;
      const socket = socketRef.current;
      if (!socket || socket.readyState !== 1) return;
      const changed = [...changes.added, ...changes.updated, ...changes.removed];
      if (changed.length === 0) return;
      socket.send(
        JSON.stringify({ type: "yjs.awareness", update: toBase64(encodeAwarenessUpdate(awareness, changed)) }),
      );
    };
    doc.on("update", onDocUpdate);
    awareness.on("update", onAwarenessUpdate);

    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const params = new URLSearchParams({
        pageId: initial.page.id,
        slug,
        guestId: identity.id,
        guestName: identity.name,
      });
      const socket = new WebSocket(`${protocol}://${window.location.host}/ws?${params.toString()}`);
      socketRef.current = socket;
      socket.onopen = () => {
        setConnection("online");
        socket.send(JSON.stringify({ type: "yjs.sync", stateVector: toBase64(Y.encodeStateVector(doc)) }));
        if (cursorBlockRef.current) {
          socket.send(JSON.stringify({ type: "presence.cursor", blockId: cursorBlockRef.current }));
        }
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as {
            type?: string;
            userId?: string;
            presence?: typeof presence;
            update?: string;
            error?: string;
            isLocked?: boolean;
          };
          if ((message.type === "yjs.sync" || message.type === "yjs.update") && message.update) {
            Y.applyUpdate(doc, fromBase64(message.update), "remote");
            if (message.type === "yjs.sync") {
              // Reconcile any local edits made while offline.
              socket.send(JSON.stringify({ type: "yjs.update", update: toBase64(Y.encodeStateAsUpdate(doc)) }));
            }
            applySharedTexts(doc);
            return;
          }
          if (message.type === "yjs.awareness" && message.update) {
            applyAwarenessUpdate(awareness, fromBase64(message.update), "remote");
            return;
          }
          if (message.type === "yjs.error" && message.error === "update_rejected") {
            setConnection("forbidden");
            return;
          }
          if (message.type === "hello") {
            if (message.userId) setSelfUserId(message.userId);
            setPresence(message.presence ?? []);
          } else if (message.type === "presence.update") {
            setPresence(message.presence ?? []);
          } else if (message.type === "page.locked") {
            setLocked(Boolean(message.isLocked));
          }
        } catch {
          // ignore malformed frames
        }
      };
      socket.onclose = (event) => {
        if (closed) return;
        if (event.code === 4003 || event.code === 4001) {
          setConnection("forbidden");
          return;
        }
        if (Date.now() - lastPollAtRef.current > 2500) setConnection("offline");
        reconnectTimer = window.setTimeout(connect, 5000);
      };
      socket.onerror = () => socket.close();
    };
    connect();

    // HTTP polling keeps multiplayer working where WebSockets are unavailable (Vercel serverless).
    const pollState = async () => {
      if (closed) return;
      const socket = socketRef.current;
      if (socket && socket.readyState === 1) return;
      try {
        const response = await fetch(
          `/api/public/pages/${encodeURIComponent(slug)}/yjs?since=${lastRevisionRef.current}`,
          { credentials: "same-origin" },
        );
        if (response.status === 404 || response.status === 403) {
          setConnection("forbidden");
          return;
        }
        if (!response.ok) return;
        const data = (await response.json()) as { revision?: number; state?: string };
        if (typeof data.revision === "number") lastRevisionRef.current = data.revision;
        if (data.state) {
          Y.applyUpdate(doc, fromBase64(data.state), "remote");
          applySharedTexts(doc);
        }
        lastPollAtRef.current = Date.now();
        setConnection("online");
      } catch {
        if (!socket || socket.readyState !== 1) {
          if (Date.now() - lastPollAtRef.current > 3000) setConnection("offline");
        }
      }
    };
    const pollTimer = window.setInterval(() => void pollState(), 900);
    void pollState();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (flushTimerRef.current) window.clearTimeout(flushTimerRef.current);
      window.clearInterval(pollTimer);
      socketRef.current?.close();
      for (const timer of saveTimersRef.current.values()) window.clearTimeout(timer);
      saveTimersRef.current.clear();
      if (savedNoticeTimerRef.current) window.clearTimeout(savedNoticeTimerRef.current);
      awareness.off("update", onAwarenessUpdate);
      doc.off("update", onDocUpdate);
      awareness.destroy();
      doc.destroy();
      ydocRef.current = null;
      awarenessRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.page.id, slug, identity.id, identity.name, identity.userId, identity.color, applySharedTexts]);

  async function persistBlockText(blockId: string, text: string) {
    if (savedTextsRef.current.get(blockId) === text) return;
    setSaveState("saving");
    try {
      const response = await fetch(
        `/api/public/pages/${encodeURIComponent(slug)}/blocks/${encodeURIComponent(blockId)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ text }),
        },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      savedTextsRef.current.set(blockId, text);
      setSaveState("saved");
      if (savedNoticeTimerRef.current) window.clearTimeout(savedNoticeTimerRef.current);
      savedNoticeTimerRef.current = window.setTimeout(() => {
        savedNoticeTimerRef.current = null;
        setSaveState((current) => (current === "saved" ? "idle" : current));
      }, 5000);
    } catch {
      setSaveState("error");
    }
  }

  function scheduleSave(blockId: string, text: string) {
    const existing = saveTimersRef.current.get(blockId);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      saveTimersRef.current.delete(blockId);
      void persistBlockText(blockId, text);
    }, 650);
    saveTimersRef.current.set(blockId, timer);
  }

  function sendCursor(blockId: string) {
    cursorBlockRef.current = blockId;
    awarenessRef.current?.setLocalStateField("cursor", { blockId });
    const socket = socketRef.current;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ type: "presence.cursor", blockId }));
  }

  function clearCursor() {
    cursorBlockRef.current = null;
    awarenessRef.current?.setLocalStateField("cursor", null);
    const socket = socketRef.current;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ type: "presence.cursor" }));
  }

  function onBlockInput(blockId: string, element: HTMLElement) {
    if (connection === "forbidden") return;
    const text = element.innerText;
    textsRef.current.set(blockId, text);
    syncLocalText(blockId, text);
    scheduleSave(blockId, text);
  }

  function onBlockBlur(blockId: string, element: HTMLElement) {
    clearCursor();
    if (connection === "forbidden") return;
    const text = element.innerText;
    const existing = saveTimersRef.current.get(blockId);
    if (existing) {
      window.clearTimeout(existing);
      saveTimersRef.current.delete(blockId);
    }
    textsRef.current.set(blockId, text);
    syncLocalText(blockId, text);
    void persistBlockText(blockId, text);
  }

  const publicUrl = `${window.location.origin}/p/${initial.page.publicSlug || slug}`;
  const peers = presence.filter((item) => item.userId !== selfUserId);
  const selfPresence = presence.find((item) => item.userId === selfUserId);
  const peersByBlock = new Map<string, Array<{ userId: string; name: string; color: string }>>();
  for (const peer of peers) {
    const cursorBlockId = peer.cursor?.blockId;
    if (!cursorBlockId) continue;
    const blockPeers = peersByBlock.get(cursorBlockId) ?? [];
    if (!blockPeers.some((item) => item.userId === peer.userId)) {
      blockPeers.push({ userId: peer.userId, name: peer.name, color: peer.color });
    }
    peersByBlock.set(cursorBlockId, blockPeers);
  }
  function collaboratorTags(blockId: string): ReactNode {
    const blockPeers = peersByBlock.get(blockId);
    if (!blockPeers || blockPeers.length === 0) return null;
    const names = blockPeers.map((item) => item.name).join(", ");
    return (
      <span
        className="block-collaborators public-block-collaborators"
        role="group"
        aria-label={`People editing this block: ${names}`}
      >
        {blockPeers.slice(0, 1).map((peer) => (
          <span
            key={peer.userId}
            className="block-collaborator-tag"
            style={{ "--collab-color": peer.color } as CSSProperties}
            title={`${peer.name} is editing this block`}
          >
            <span className="block-collaborator-caret" aria-hidden="true" />
            <span className="block-collaborator-name">{peer.name}</span>
          </span>
        ))}
        {blockPeers.length > 1 ? <span className="block-collaborator-more">+{blockPeers.length - 1}</span> : null}
      </span>
    );
  }
  const myName = selfPresence?.name ?? identity.name;
  const editable = connection !== "forbidden" && initial.page.canEdit && !locked;

  function attachEditableRef(block: Block) {
    return (element: HTMLDivElement | null) => {
      if (element) {
        editableRefs.current.set(block.id, element);
        if (!element.innerText) element.innerText = textsRef.current.get(block.id) ?? "";
      } else {
        editableRefs.current.delete(block.id);
      }
    };
  }

  function renderCollabBlock(block: Block, depth: number): ReactNode {
    const style = { marginLeft: depth * 20 };
    if (block.type === "column_list") {
      const columns = (block.children ?? []).filter((child) => child.type === "column");
      return (
        <div key={block.id} className="block-columns public-columns" style={style}>
          {columns.map((column) => (
            <div key={column.id} className="block-column public-column">
              {column.children && column.children.length > 0
                ? column.children.map((child) => renderCollabBlock(child, depth + 1))
                : null}
            </div>
          ))}
        </div>
      );
    }
    if (block.type === "column") {
      return (
        <div key={block.id} className="block-column public-column" style={style}>
          {block.children && block.children.length > 0
            ? block.children.map((child) => renderCollabBlock(child, depth + 1))
            : null}
        </div>
      );
    }
    if (block.type === "tab" && (block.children ?? []).some((child) => child.type === "tab")) {
      return (
        <PublicTabs
          key={block.id}
          block={block}
          depth={depth}
          style={style}
          renderChildBlocks={(blocks, nextDepth) => blocks.map((child) => renderCollabBlock(child, nextDepth))}
        />
      );
    }
    if (block.type === "divider") return <hr key={block.id} style={style} />;
    if (block.type === "table") return <SimpleTableDisplay key={block.id} block={block} style={style} />;
    if (block.type === "table_of_contents")
      return <TableOfContentsBlock key={block.id} headings={tocHeadings} style={style} />;
    if (block.type === "breadcrumb")
      return (
        <BreadcrumbBlock
          key={block.id}
          items={(initial.breadcrumbs ?? []).map((item) => ({
            id: item.id,
            title: item.title,
            href: item.slug ? `/p/${item.slug}` : undefined,
          }))}
          currentTitle={initial.page.title || "Untitled"}
          rootLabel={initial.workspaceName || "Lume Workspace"}
          style={style}
        />
      );
    if (block.type === "image" && typeof block.content.url === "string") {
      const widthPercent = imageWidthPercent(block.content);
      const cropRatio = imageCropRatio(block.content);
      const caption = String(block.content.caption ?? "");
      const align = imageAlignment(block.content);
      return (
        <figure
          key={block.id}
          className={`public-image-figure${cropRatio ? " cropped" : ""}`}
          style={{
            ...style,
            ...(widthPercent < MAX_IMAGE_WIDTH_PERCENT || cropRatio ? { width: `${widthPercent}%` } : {}),
            textAlign: align,
            ...(align === "center"
              ? { marginLeft: "auto", marginRight: "auto" }
              : align === "right"
                ? { marginLeft: "auto", marginRight: 0 }
                : {}),
          }}
        >
          <div
            className={`public-image-crop-frame${cropRatio ? " cropped" : ""}`}
            style={cropRatio ? { aspectRatio: cropRatio } : undefined}
          >
            <img
              src={block.content.url}
              alt={caption || "Image"}
              style={{
                maxWidth: "100%",
                width: widthPercent < MAX_IMAGE_WIDTH_PERCENT || cropRatio ? "100%" : undefined,
                height: cropRatio ? "100%" : undefined,
                objectFit: cropRatio ? "cover" : undefined,
                borderRadius: 8,
              }}
            />
          </div>
          {caption ? <figcaption className="small">{caption}</figcaption> : null}
        </figure>
      );
    }
    if (block.type === "video" || block.type === "audio" || block.type === "file" || block.type === "pdf")
      return <PublicMediaBlock key={block.id} block={block} style={style} />;
    if (block.type === "bookmark" || block.type === "embed" || block.type === "link_preview")
      return <LinkBlock key={block.id} block={block} style={style} />;
    if (block.type === "equation")
      return (
        <div key={block.id} className="block-equation-card public-equation" style={style}>
          <EquationDisplay
            expression={String(block.content.expression ?? publicBlockText(block))}
            emptyLabel="Empty equation."
          />
        </div>
      );
    if (block.type === "to_do")
      return (
        <Fragment key={block.id}>
          <p
            style={style}
            className="row public-collab-block"
            dir={block.content.direction === "rtl" ? "rtl" : block.content.direction === "ltr" ? "ltr" : undefined}
          >
            <input type="checkbox" disabled checked={Boolean(block.content.checked)} />
            <span
              ref={attachEditableRef(block)}
              className="block-editable public-collab-editable"
              contentEditable={editable}
              suppressContentEditableWarning
              role="textbox"
              aria-label={`Edit ${block.type}`}
              onInput={(event) => onBlockInput(block.id, event.currentTarget)}
              onFocus={() => sendCursor(block.id)}
              onBlur={(event) => onBlockBlur(block.id, event.currentTarget)}
            />
            {collaboratorTags(block.id)}
          </p>
          {block.children?.map((child) => renderCollabBlock(child, depth + 1))}
        </Fragment>
      );
    if (!COLLAB_EDITABLE_TYPES.has(block.type)) {
      const hasText = Boolean(publicBlockText(block));
      if (!hasText && !(block.children?.length ?? 0)) return null;
      return (
        <Fragment key={block.id}>
          {hasText ? (
            <p
              style={style}
              dir={block.content.direction === "rtl" ? "rtl" : block.content.direction === "ltr" ? "ltr" : undefined}
            >
              <PublicRichText spans={block.richText} />
            </p>
          ) : null}
          {block.children?.map((child) => renderCollabBlock(child, depth + 1))}
        </Fragment>
      );
    }
    const headingClass =
      block.type === "heading_1"
        ? "block-heading-1"
        : block.type === "heading_2"
          ? "block-heading-2"
          : block.type === "heading_3"
            ? "block-heading-3"
            : block.type === "heading_4"
              ? "block-heading-4"
              : "";
    const extraClass =
      block.type === "quote"
        ? "block-quote"
        : block.type === "callout"
          ? "block-callout"
          : block.type === "code"
            ? "block-code public-collab-code"
            : "";
    const prefix =
      block.type === "bulleted_list_item"
        ? "• "
        : block.type === "numbered_list_item"
          ? `${numberedMarkers.get(block.id) ?? 1}. `
          : "";
    const calloutTone = block.type === "callout" ? calloutColor(block.content.color) : "default";
    const calloutBackground = block.type === "callout" ? highlightColorCss(calloutTone) : null;
    const editableNode = (
      <div
        ref={attachEditableRef(block)}
        className={`block-editable public-collab-editable ${headingClass} ${extraClass}`}
        id={isHeadingBlock(block.type) ? headingAnchorId(block.id) : undefined}
        dir={block.content.direction === "rtl" ? "rtl" : block.content.direction === "ltr" ? "ltr" : undefined}
        data-color={block.type === "callout" && calloutTone !== "default" ? calloutTone : undefined}
        style={calloutBackground ? { background: calloutBackground } : undefined}
        contentEditable={editable}
        suppressContentEditableWarning
        role="textbox"
        aria-label={`Edit ${block.type}`}
        onInput={(event) => onBlockInput(block.id, event.currentTarget)}
        onFocus={() => sendCursor(block.id)}
        onBlur={(event) => onBlockBlur(block.id, event.currentTarget)}
      />
    );
    if (block.type === "toggle") {
      const expanded = collapsedToggles[block.id] !== true;
      return (
        <Fragment key={block.id}>
          <div style={style} className="row public-collab-block public-toggle-row">
            <button
              type="button"
              className="public-toggle-chevron"
              aria-label={expanded ? "Collapse toggle" : "Expand toggle"}
              aria-expanded={expanded}
              onClick={() => setCollapsedToggles((current) => ({ ...current, [block.id]: expanded }))}
            >
              <Icon name={expanded ? "chevron-down" : "chevron-right"} size={13} />
            </button>
            {editableNode}
            {collaboratorTags(block.id)}
          </div>
          {expanded ? block.children?.map((child) => renderCollabBlock(child, depth + 1)) : null}
        </Fragment>
      );
    }
    if (prefix)
      return (
        <Fragment key={block.id}>
          <div style={style} className="row public-collab-block" data-collab-prefix={prefix}>
            <span aria-hidden="true">{prefix}</span>
            {editableNode}
            {collaboratorTags(block.id)}
          </div>
          {block.children?.map((child) => renderCollabBlock(child, depth + 1))}
        </Fragment>
      );
    return (
      <Fragment key={block.id}>
        <div style={style} className="public-collab-block">
          {editableNode}
          {collaboratorTags(block.id)}
        </div>
        {block.children?.map((child) => renderCollabBlock(child, depth + 1))}
      </Fragment>
    );
  }

  return (
    <main className="public-page">
      <div className="public-page-inner">
        <header className="public-page-header">
          <div className="brand">
            <span className="brand-mark" style={{ background: "transparent" }}>
              <LumeLogo size={24} title="Lume" />
            </span>
            <span>{initial.workspaceName || "Lume Workspace"}</span>
          </div>
          <div className="row">
            <span className={`badge ${locked ? "badge-muted" : "badge-success"}`}>
              {locked ? "Read-only" : "Live collaborative editing"}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(publicUrl).catch(() => undefined);
                setLinkCopied(true);
              }}
            >
              {linkCopied ? "Copied!" : "Copy link"}
            </button>
          </div>
        </header>
        <div className="public-collab-status row-between">
          <div className="row">
            <span className={`badge ${connection === "online" ? "badge-success" : "badge-muted"}`}>
              {connection === "online"
                ? "Yjs live"
                : connection === "connecting"
                  ? "Connecting…"
                  : connection === "offline"
                    ? "Reconnecting…"
                    : "Editing disabled"}
            </span>
            {saveState === "saving" || saveState === "error" || saveState === "saved" ? (
              <span className="small" role="status" aria-live="polite">
                {saveState === "saving" ? "Saving…" : saveState === "error" ? "Save failed" : "Saved"}
              </span>
            ) : null}
            <span className="small">
              You are {myName}
              {peers.length > 0 ? ` · ${peers.length} other${peers.length === 1 ? "" : "s"} editing` : ""}
            </span>
          </div>
          {peers.length > 0 ? (
            <div className="presence-stack" aria-label="People editing now">
              {peers.slice(0, 6).map((peer) => (
                <Avatar
                  key={peer.userId}
                  name={peer.name}
                  color={peer.color}
                  icon={peer.icon}
                  className="presence-avatar"
                  title={`${peer.name} is editing`}
                />
              ))}
            </div>
          ) : null}
        </div>
        {locked ? (
          <div className="banner" role="status">
            <Icon name="lock" size={14} /> Page locked - read-only.
          </div>
        ) : null}
        {connection === "forbidden" ? (
          <div className="banner banner-error" role="status">
            This public link no longer allows live editing.
          </div>
        ) : null}
        {initial.page.cover ? (
          <div
            className="editor-cover"
            style={{ ...coverBackgroundStyleFor(initial.page.cover, initial.page.layout), marginBottom: 20 }}
            role="img"
            aria-label="Cover"
          />
        ) : null}
        <div className="public-page-icon">
          <PageIcon icon={initial.page.icon} size={56} />
        </div>
        <h1>{initial.page.title || "Untitled"}</h1>
        <article className="stack" style={{ gap: 6 }}>
          {initial.blocks.map((block) => renderCollabBlock(block, 0))}
        </article>
        {initial.children.length > 0 ? (
          <section
            style={{
              marginTop: 28,
              borderTop: "1px solid var(--color-border-subtle)",
              paddingTop: 16,
            }}
          >
            <h2 style={{ fontSize: "var(--text-lg)", marginBottom: 8 }}>Subpages</h2>
            <div className="stack">
              {initial.children.map((child) => (
                <Link key={child.id} to={`/p/${child.slug ?? child.id}`} className="card">
                  <PageIcon icon={child.icon} size={15} /> {child.title}
                </Link>
              ))}
            </div>
          </section>
        ) : null}
        <footer
          style={{
            marginTop: 32,
            paddingTop: 16,
            borderTop: "1px solid var(--color-border-subtle)",
          }}
          className="row-between"
        >
          <span className="small">{initial.showPublicBadge !== false ? "Made with Lume Workspace." : ""}</span>
          <Link to={`/app/page/${initial.page.id}`} className="btn btn-sm">
            Open in Lume
          </Link>
        </footer>
      </div>
    </main>
  );
}
