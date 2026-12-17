import { SLASH_COMMANDS, type SlashCommand, searchSlashCommands } from "@lume/core";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import * as Y from "yjs";
import { api } from "../api";
import { formatDate, useLocale } from "../i18n";
import { Link, navigate } from "../navigation";
import type { Block, PageSummary, RichTextSpan } from "../types";
import { Icon, PageIcon, REACTION_EMOJIS, ReactionIcon } from "./Icon";
import { IconPicker } from "./IconPicker";
import {
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  errorMessage,
  LoadingBlock,
  Modal,
  Spinner,
  useToast,
} from "./ui";

interface PageDetail {
  page: PageSummary & {
    accessLevel: string;
    breadcrumbs: Array<{ id: string; title: string; type: string }>;
    following: boolean;
    isFavorite: boolean;
  };
  blocks: Block[];
  backlinksCount: number;
  capabilities: { canEdit: boolean; canComment: boolean; canShare: boolean; canRestore: boolean };
}

interface FlatBlock {
  block: Block;
  depth: number;
}

function flatten(blocks: Block[], depth = 0): FlatBlock[] {
  const result: FlatBlock[] = [];
  for (const block of blocks) {
    result.push({ block, depth });
    if (block.children && block.children.length > 0) result.push(...flatten(block.children, depth + 1));
  }
  return result;
}

function blockText(block: Block): string {
  return (block.richText ?? []).map((span) => span.text).join("");
}

function RichTextDisplay(props: { spans: RichTextSpan[] }) {
  if (!props.spans || props.spans.length === 0) return null;
  return (
    <>
      {props.spans.map((span, index) => {
        const className = [
          span.annotations?.bold ? "rt-bold" : "",
          span.annotations?.italic ? "rt-italic" : "",
          span.annotations?.underline ? "rt-underline" : "",
          span.annotations?.strikethrough ? "rt-strike" : "",
          span.annotations?.code ? "rt-code" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const content = className ? <span className={className}>{span.text}</span> : span.text;
        return span.link?.url ? (
          <a key={index} className="rt-link" href={span.link.url} target="_blank" rel="noopener noreferrer">
            {content}
          </a>
        ) : (
          <span key={index}>{content}</span>
        );
      })}
    </>
  );
}

function makeOpId(): string {
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function EditorPage(props: {
  pageId: string;
  workspaceId: string;
  userId: string;
  userName: string;
  onPagesChanged: () => void;
}) {
  const { t } = useLocale();
  const { notify } = useToast();
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [saveState, setSaveState] = useState<"saved" | "saving" | "offline">("saved");
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [slash, setSlash] = useState<{
    blockId: string;
    query: string;
    x: number;
    y: number;
  } | null>(null);
  const [blockMenu, setBlockMenu] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [panel, setPanel] = useState<"comments" | "history" | "share" | "ai" | "backlinks" | null>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [presence, setPresence] = useState<
    Array<{ userId: string; name: string; color: string; cursor?: { blockId?: string } }>
  >([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [queue, setQueue] = useState<Array<Record<string, unknown>>>(() => {
    try {
      return JSON.parse(localStorage.getItem(`lume_queue_${props.pageId}`) ?? "[]") as Array<Record<string, unknown>>;
    } catch {
      return [];
    }
  });
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const editableRefs = useRef(new Map<string, HTMLDivElement>());
  const socketRef = useRef<WebSocket | null>(null);
  const ydocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<Awareness | null>(null);
  const saveTimer = useRef<number | null>(null);

  const updateQueue = useCallback(
    (next: Array<Record<string, unknown>>) => {
      setQueue(next);
      localStorage.setItem(`lume_queue_${props.pageId}`, JSON.stringify(next));
    },
    [props.pageId],
  );

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await api.get<PageDetail>(`/api/pages/${props.pageId}`);
      setDetail(response);
      setTitle(response.page.title);
      setSaveState("saved");
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [props.pageId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const databaseId =
      detail?.page.layout && typeof detail.page.layout.databaseId === "string" ? detail.page.layout.databaseId : null;
    if (databaseId) navigate(`/app/db/${databaseId}`, true);
  }, [detail?.page.layout]);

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

  function syncLocalBlockText(blockId: string, nextText: string) {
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

  useEffect(() => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    ydocRef.current = doc;
    awarenessRef.current = awareness;
    awareness.setLocalStateField("user", {
      id: props.userId,
      name: props.userName,
      color: "#7aa2ff",
    });
    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === "remote") return;
      const encoded = toBase64(update);
      const socket = socketRef.current;
      if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: "yjs.update", update: encoded }));
      } else {
        void api.post(`/api/pages/${props.pageId}/yjs/update`, { update: encoded }).catch(() => undefined);
      }
    };
    const onAwarenessUpdate = (changes: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === "remote") return;
      const socket = socketRef.current;
      if (!socket || socket.readyState !== 1) return;
      const changed = [...changes.added, ...changes.updated, ...changes.removed];
      if (changed.length === 0) return;
      socket.send(
        JSON.stringify({
          type: "yjs.awareness",
          update: toBase64(encodeAwarenessUpdate(awareness, changed)),
        }),
      );
    };
    doc.on("update", onDocUpdate);
    awareness.on("update", onAwarenessUpdate);
    return () => {
      awareness.off("update", onAwarenessUpdate);
      doc.off("update", onDocUpdate);
      awareness.destroy();
      doc.destroy();
      ydocRef.current = null;
      awarenessRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId, props.userId, props.userName]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => {
      setOnline(false);
      setSaveState("offline");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (!props.pageId) return;
    let closed = false;
    let reconnectTimer: number | null = null;
    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(
        `${protocol}://${window.location.host}/ws?pageId=${encodeURIComponent(props.pageId)}`,
      );
      socketRef.current = socket;
      socket.onopen = () => {
        const doc = ydocRef.current;
        if (!doc) return;
        socket.send(JSON.stringify({ type: "yjs.sync", stateVector: toBase64(Y.encodeStateVector(doc)) }));
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(String(event.data)) as {
            type?: string;
            presence?: typeof presence;
            actorId?: string;
            pageId?: string;
            blocks?: Block[];
            title?: string;
            icon?: string | null;
            isLocked?: boolean;
            update?: string;
          };
          const doc = ydocRef.current;
          if ((message.type === "yjs.sync" || message.type === "yjs.update") && message.update && doc) {
            Y.applyUpdate(doc, fromBase64(message.update), "remote");
            if (message.type === "yjs.sync") {
              // Sends local state (including offline edits) to the server for reconciliation.
              socket.send(JSON.stringify({ type: "yjs.update", update: toBase64(Y.encodeStateAsUpdate(doc)) }));
            }
            const currentFlat = flatRef.current;
            const changedBlocks = new Map<string, string>();
            for (const { block } of currentFlat) {
              const element = editableRefs.current.get(block.id);
              if (element && document.activeElement === element) continue;
              const ytext = doc.getText(`block:${block.id}`);
              const shared = ytext.toString();
              if (shared !== "" && shared !== blockText(block)) changedBlocks.set(block.id, shared);
            }
            if (changedBlocks.size > 0) {
              setDetail((detailState) => {
                if (!detailState) return detailState;
                let blocks = detailState.blocks;
                for (const [blockId, shared] of changedBlocks) {
                  blocks = replaceBlockInTree(blocks, blockId, (existing) => ({
                    ...existing,
                    richText: [{ text: shared }],
                  }));
                  const element = editableRefs.current.get(blockId);
                  if (element && document.activeElement !== element) element.innerText = shared;
                }
                return { ...detailState, blocks };
              });
            }
            return;
          }
          if (message.type === "yjs.awareness" && message.update) {
            const awareness = awarenessRef.current;
            if (awareness) applyAwarenessUpdate(awareness, fromBase64(message.update), "remote");
            return;
          }
          if (message.type === "hello" || message.type === "presence.update") setPresence(message.presence ?? []);
          if (message.type === "page.blocks" && Array.isArray(message.blocks)) {
            setDetail((current) => (current ? { ...current, blocks: message.blocks! } : current));
          } else if (
            message.actorId &&
            message.actorId !== props.userId &&
            [
              "block.created",
              "block.updated",
              "block.deleted",
              "blocks.reordered",
              "blocks.invalidated",
              "page.restored_version",
            ].includes(message.type ?? "")
          ) {
            void refreshBlocks();
          } else if (message.type === "page.updated") {
            if (message.title !== undefined) setTitle(message.title);
          } else if (message.type === "page.locked") {
            setDetail((current) =>
              current
                ? {
                    ...current,
                    page: { ...current.page, isLocked: message.isLocked ?? false },
                    capabilities: {
                      ...current.capabilities,
                      canEdit: (message.isLocked ?? false) ? false : current.capabilities.canEdit,
                    },
                  }
                : current,
            );
          }
        } catch {
          // ignore malformed frames
        }
      };
      socket.onclose = (event) => {
        if (event.code === 4003) {
          notify("Your access to this page has been revoked.", "error");
          navigate("/app");
          return;
        }
        if (!closed) reconnectTimer = window.setTimeout(connect, 2500);
      };
      socket.onerror = () => socket.close();
    };
    connect();
    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId]);

  // HTTP polling fallback for environments without WebSocket support (for example Vercel serverless).
  useEffect(() => {
    if (!props.pageId) return;
    let cancelled = false;
    const poll = async () => {
      const socket = socketRef.current;
      if (socket && socket.readyState === 1) return;
      try {
        const result = await api.get<{ state: string }>(`/api/pages/${props.pageId}/yjs`);
        const doc = ydocRef.current;
        if (!doc || cancelled || !result.state) return;
        Y.applyUpdate(doc, fromBase64(result.state), "remote");
        const currentFlat = flatRef.current;
        const changed = new Map<string, string>();
        for (const { block } of currentFlat) {
          const element = editableRefs.current.get(block.id);
          if (element && document.activeElement === element) continue;
          const ytext = doc.getText(`block:${block.id}`);
          const shared = ytext.toString();
          if (shared !== "" && shared !== blockText(block)) changed.set(block.id, shared);
        }
        if (changed.size > 0) {
          setDetail((detailState) => {
            if (!detailState) return detailState;
            let blocks = detailState.blocks;
            for (const [blockId, shared] of changed) {
              blocks = replaceBlockInTree(blocks, blockId, (existing) => ({
                ...existing,
                richText: [{ text: shared }],
              }));
              const element = editableRefs.current.get(blockId);
              if (element && document.activeElement !== element) element.innerText = shared;
            }
            return { ...detailState, blocks };
          });
        }
      } catch {
        // Ignore transient polling errors; the next tick retries.
      }
    };
    const timer = window.setInterval(() => void poll(), 1400);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId]);

  const refreshBlocks = useCallback(async () => {
    try {
      const response = await api.get<PageDetail>(`/api/pages/${props.pageId}`);
      setDetail((current) =>
        current
          ? {
              ...current,
              blocks: response.blocks,
              page: response.page,
              capabilities: response.capabilities,
            }
          : current,
      );
    } catch {
      // keep local state when transient
    }
  }, [props.pageId]);

  const flat = useMemo(() => flatten(detail?.blocks ?? []), [detail?.blocks]);
  const flatRef = useRef(flat);
  flatRef.current = flat;
  const tocHeadings = useMemo(
    () =>
      flat
        .filter(({ block }) => ["heading_1", "heading_2", "heading_3"].includes(block.type) && blockText(block).trim())
        .map(({ block }) => ({ id: block.id, text: blockText(block).trim() })),
    [flat],
  );
  const canEdit = Boolean(detail?.capabilities.canEdit);
  const isLocked = Boolean(detail?.page.isLocked);

  async function patchPage(patch: Record<string, unknown>) {
    if (!detail) return;
    setSaveState("saving");
    try {
      const result = await api.patch<{ page: PageSummary }>(`/api/pages/${props.pageId}`, patch);
      setDetail((current) => (current ? { ...current, page: { ...current.page, ...result.page } } : current));
      setSaveState("saved");
      props.onPagesChanged();
    } catch (caught) {
      setSaveState("saved");
      notify(errorMessage(caught), "error");
    }
  }

  function saveTitleSoon(nextTitle: string) {
    setTitle(nextTitle);
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void patchPage({ title: nextTitle });
    }, 500);
  }

  function queueOperation(op: Record<string, unknown>) {
    updateQueue([...queue, op]);
    setSaveState("offline");
  }

  async function syncQueue() {
    if (queue.length === 0) return;
    try {
      setSaveState("saving");
      const result = await api.post<{
        blocks: Block[];
        results: Array<{ opId: string; status: string; error?: string }>;
      }>(`/api/pages/${props.pageId}/blocks/batch`, {
        clientId: `web-${props.userId}`,
        ops: queue,
      });
      const rejected = result.results.filter((item) => item.status === "rejected");
      const remaining = queue.filter((op) => result.results.some((r) => r.opId === op.opId && r.status === "rejected"));
      updateQueue(remaining);
      setDetail((current) => (current ? { ...current, blocks: result.blocks } : current));
      setSaveState(navigator.onLine ? "saved" : "offline");
      if (rejected.length > 0) notify(`${rejected.length} operation(s) rejected: ${rejected[0]?.error ?? ""}`, "error");
      else notify("Queue synced successfully.");
    } catch (caught) {
      setSaveState("offline");
      notify(errorMessage(caught), "error");
    }
  }

  function replaceBlockInTree(blocks: Block[], blockId: string, updater: (block: Block) => Block): Block[] {
    return blocks.map((block) => {
      const next = block.id === blockId ? updater(block) : block;
      return next.children && next.children.length > 0
        ? { ...next, children: replaceBlockInTree(next.children, blockId, updater) }
        : next;
    });
  }

  function removeBlockFromTree(blocks: Block[], blockId: string): Block[] {
    return blocks
      .filter((block) => block.id !== blockId)
      .map((block) => (block.children ? { ...block, children: removeBlockFromTree(block.children, blockId) } : block));
  }

  async function addBlock(afterBlockId: string | null, type = "paragraph"): Promise<void> {
    if (!canEdit) return;
    try {
      const result = await api.post<{ block: Block }>(`/api/pages/${props.pageId}/blocks`, {
        type,
        ...(afterBlockId ? { afterBlockId } : {}),
        richText: [],
      });
      setDetail((current) => (current ? { ...current, blocks: [...current.blocks, result.block] } : current));
      await refreshBlocks();
      setActiveBlockId(result.block.id);
      window.setTimeout(() => editableRefs.current.get(result.block.id)?.focus(), 30);
    } catch (caught) {
      if (!navigator.onLine) {
        const tempId = `tmp-${Date.now()}`;
        const tempBlock: Block = {
          id: tempId,
          pageId: props.pageId,
          parentId: null,
          type,
          content: {},
          richText: [],
          position: "zz",
          version: 1,
          syncedFromBlockId: null,
        };
        setDetail((current) => (current ? { ...current, blocks: [...current.blocks, tempBlock] } : current));
        queueOperation({
          opId: makeOpId(),
          kind: "insert",
          type,
          ...(afterBlockId ? { afterBlockId } : {}),
        });
      } else notify(errorMessage(caught), "error");
    }
  }

  async function updateBlock(
    block: Block,
    patch: {
      richText?: RichTextSpan[];
      content?: Record<string, unknown>;
      type?: string;
      archived?: boolean;
    },
  ): Promise<void> {
    if (!canEdit) return;
    setDetail((current) =>
      current
        ? {
            ...current,
            blocks: replaceBlockInTree(current.blocks, block.id, (existing) => ({
              ...existing,
              ...(patch.type ? { type: patch.type } : {}),
              ...(patch.content ? { content: { ...existing.content, ...patch.content } } : {}),
              ...(patch.richText ? { richText: patch.richText } : {}),
            })),
          }
        : current,
    );
    if (!navigator.onLine || block.id.startsWith("tmp-")) {
      queueOperation({ opId: makeOpId(), kind: "update", blockId: block.id, ...patch });
      return;
    }
    setSaveState("saving");
    try {
      const result = await api.patch<{ block: Block }>(`/api/blocks/${block.id}`, {
        ...patch,
        version: block.version,
      });
      setDetail((current) =>
        current ? { ...current, blocks: replaceBlockInTree(current.blocks, block.id, () => result.block) } : current,
      );
      setSaveState("saved");
    } catch (caught) {
      setSaveState("saved");
      notify(errorMessage(caught), "error");
      void refreshBlocks();
    }
  }

  async function deleteBlock(block: Block): Promise<void> {
    if (!canEdit) return;
    setDetail((current) => (current ? { ...current, blocks: removeBlockFromTree(current.blocks, block.id) } : current));
    if (!navigator.onLine || block.id.startsWith("tmp-")) {
      queueOperation({ opId: makeOpId(), kind: "delete", blockId: block.id });
      return;
    }
    try {
      await api.delete(`/api/blocks/${block.id}`);
    } catch (caught) {
      notify(errorMessage(caught), "error");
      void refreshBlocks();
    }
  }

  async function moveBlock(block: Block, direction: -1 | 1): Promise<void> {
    const siblings = flat.filter((item) => item.block.parentId === block.parentId).map((item) => item.block);
    const index = siblings.findIndex((item) => item.id === block.id);
    const target = siblings[index + direction];
    if (!target) return;
    try {
      await api.post(
        `/api/blocks/${block.id}/move`,
        direction < 0
          ? { parentId: block.parentId, beforeBlockId: target.id }
          : { parentId: block.parentId, afterBlockId: target.id },
      );
      await refreshBlocks();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function duplicateBlock(block: Block): Promise<void> {
    try {
      await api.post(`/api/blocks/${block.id}/duplicate`, {});
      await refreshBlocks();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function selectSlashCommand(command: SlashCommand) {
    if (!slash) return;
    const current = flat.find((item) => item.block.id === slash.blockId)?.block;
    const queryLength = slash.query.length;
    setSlash(null);
    if (!current) return;
    const element = editableRefs.current.get(current.id);
    try {
      if (
        blockText(current).trim() === "" ||
        blockText(current).trim() === `/${slash.query}` ||
        blockText(current).length <= queryLength + 1
      ) {
        // Clear the "/..." text from the DOM before transforming the block; the server response
        // has empty richText and React would not rewrite innerHTML because it is unchanged.
        if (element) element.innerText = "";
        const result = await api.post<{ block: Block }>(`/api/blocks/${current.id}/turn-into`, {
          type: command.blockType,
        });
        setDetail((detailState) =>
          detailState
            ? { ...detailState, blocks: replaceBlockInTree(detailState.blocks, current.id, () => result.block) }
            : detailState,
        );
        window.setTimeout(() => editableRefs.current.get(current.id)?.focus(), 30);
      } else {
        const cleaned = blockText(current)
          .replace(/\/\S*$/, "")
          .trim();
        if (element) element.innerText = cleaned;
        await updateBlock(current, { richText: cleaned ? [{ text: cleaned }] : [] });
        await addBlock(current.id, command.blockType);
      }
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  async function uploadMedia(block: Block, file: File) {
    try {
      const result = await api.upload<{ file: { id: string; downloadUrl: string; name: string } }>(
        `/api/workspaces/${props.workspaceId}/files`,
        file,
      );
      await updateBlock(block, {
        content: { fileId: result.file.id, url: result.file.downloadUrl, caption: file.name },
      });
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  function onEditableKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, block: Block) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (slash && slash.blockId === block.id) return;
      void addBlock(block.id, "paragraph");
    }
    if (event.key === "Backspace" && blockText(block) === "" && !block.children?.length) {
      event.preventDefault();
      const index = flat.findIndex((item) => item.block.id === block.id);
      const previous = index > 0 ? flat[index - 1]?.block : null;
      void deleteBlock(block).then(() => {
        if (previous) editableRefs.current.get(previous.id)?.focus();
      });
    }
    if (event.key === "Escape") {
      setSlash(null);
      setActiveBlockId(null);
    }
  }

  function onEditableInput(block: Block) {
    const element = editableRefs.current.get(block.id);
    if (!element) return;
    const text = element.innerText;
    if (text.startsWith("/")) {
      const query = text.slice(1);
      if (!query.includes("\n")) {
        const rect = element.getBoundingClientRect();
        setSlash({
          blockId: block.id,
          query,
          x: Math.min(rect.left, window.innerWidth - 360),
          y: Math.min(rect.bottom + 4, window.innerHeight - 360),
        });
        return;
      }
    }
    setSlash(null);
    // Sync the block text to Y.Text (CRDT) in real time; relational persistence
    // is still confirmed on blur/offline queue.
    syncLocalBlockText(block.id, text);
  }

  function onEditableBlur(block: Block) {
    setActiveBlockId((current) => (current === block.id ? null : current));
    const element = editableRefs.current.get(block.id);
    if (!element || !canEdit) return;
    const text = element.innerText;
    if (blockText(block) === text) return;
    if (text.startsWith("/") && slash) return;
    if (block.id.startsWith("tmp-")) return;
    syncLocalBlockText(block.id, text);
    void updateBlock(block, { richText: text ? [{ text }] : [] });
  }

  function applyFormat(annotation: "bold" | "italic" | "underline" | "strikethrough" | "code") {
    const selected = window.getSelection();
    if (!selected || selected.rangeCount === 0 || !activeBlockId) return;
    const selectedText = selected.toString();
    if (!selectedText) {
      notify("Select text in the block to format.");
      return;
    }
    const flatBlock = flat.find((item) => item.block.id === activeBlockId)?.block;
    if (!flatBlock) return;
    const full = blockText(flatBlock);
    const start = full.indexOf(selectedText);
    if (start < 0) return;
    const spans: RichTextSpan[] = [];
    if (start > 0) spans.push({ text: full.slice(0, start) });
    spans.push({ text: selectedText, annotations: { [annotation]: true } });
    if (start + selectedText.length < full.length) spans.push({ text: full.slice(start + selectedText.length) });
    void updateBlock(flatBlock, { richText: spans });
  }

  function sendCursor(blockId: string) {
    setActiveBlockId(blockId);
    awarenessRef.current?.setLocalStateField("cursor", { blockId });
    const socket = socketRef.current;
    if (socket && socket.readyState === 1) socket.send(JSON.stringify({ type: "presence.cursor", blockId }));
  }

  if (error)
    return (
      <div className="page-container">
        <ErrorBanner message={error} onRetry={() => void load()} />
      </div>
    );
  if (!detail) return <LoadingBlock label="Loading page…" />;

  const font = String(detail.page.layout?.font ?? "sans");
  const smallText = Boolean(detail.page.layout?.smallText);
  const fullWidth = Boolean(detail.page.layout?.fullWidth);
  const locked = isLocked && detail.page.accessLevel !== "full";

  return (
    <div
      className={`editor-page${fullWidth ? "" : ""}`}
      style={{
        maxWidth: fullWidth ? "1120px" : "760px",
        fontFamily: font === "serif" ? "var(--font-serif)" : undefined,
        fontSize: smallText ? "0.9rem" : undefined,
      }}
    >
      {!online || queue.length > 0 ? (
        <div
          className="banner"
          role="status"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>
            <Icon name="wifi-off" size={15} />{" "}
            {online
              ? `${queue.length} pending change(s) in the offline queue.`
              : "You are offline. Changes will be queued locally."}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void syncQueue()}
            disabled={queue.length === 0 || !online}
          >
            {t("editor.sync")} ({queue.length})
          </button>
        </div>
      ) : null}
      {locked ? (
        <div className="banner" role="status">
          <Icon name="lock" size={14} /> {t("editor.locked")} - read-only. Ask an owner to unlock.
        </div>
      ) : null}
      {tocHeadings.length > 1 ? (
        <nav className="page-toc-rail" aria-label="Page table of contents">
          {tocHeadings.map((heading) => (
            <button
              key={heading.id}
              type="button"
              aria-label={`Go to ${heading.text}`}
              title={heading.text}
              onClick={() => {
                const target = document.querySelector(`[data-block-id="${heading.id}"]`);
                target?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            />
          ))}
        </nav>
      ) : null}
      <div className="page-meta-row">
        <span>
          {saveState === "saving" ? (
            t("editor.saving")
          ) : saveState === "offline" ? (
            t("editor.offline")
          ) : (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Icon name="check" size={12} /> {t("editor.saved")}
            </span>
          )}
        </span>
        {presence.filter((item) => item.userId !== props.userId).length > 0 ? (
          <div className="presence-stack" aria-label="People editing now">
            {presence
              .filter((item) => item.userId !== props.userId)
              .slice(0, 5)
              .map((item) => (
                <Avatar
                  key={item.userId}
                  name={item.name}
                  color={item.color}
                  className="presence-avatar"
                  title={`${item.name} is on this page`}
                />
              ))}
          </div>
        ) : null}
      </div>

      {detail.page.cover ? (
        <div
          className="editor-cover"
          style={{ backgroundImage: `url("${detail.page.cover}")` }}
          role="img"
          aria-label="Page cover"
        />
      ) : null}

      <button
        type="button"
        className="page-icon-btn"
        aria-label="Change page icon"
        disabled={!canEdit}
        onClick={() => setIconPickerOpen(true)}
      >
        <PageIcon icon={detail.page.icon} size={44} />
      </button>
      <input
        className="page-title-input"
        aria-label="Page title"
        placeholder={t("editor.untitled")}
        value={title}
        readOnly={!canEdit}
        onChange={(event) => saveTitleSoon(event.target.value)}
        onBlur={() => {
          if (canEdit && title !== detail.page.title) void patchPage({ title });
        }}
      />

      <div className="editor-actions">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          aria-pressed={detail.page.isFavorite}
          onClick={async () => {
            try {
              await api.post(`/api/pages/${props.pageId}/favorite`, {});
              await load();
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          <Icon name={detail.page.isFavorite ? "star-filled" : "star"} size={14} />{" "}
          {detail.page.isFavorite ? "Favorited" : "Favorite"}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPanel("comments")}>
          <Icon name="message-circle" size={14} /> {t("common.comments")}
        </button>
        {detail.capabilities.canShare ? (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setPanel("share")}>
            <Icon name="link" size={14} /> {t("common.share")}
          </button>
        ) : null}
        <div className="editor-more">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
          >
            <Icon name="more-horizontal" size={16} />
          </button>
          {moreOpen ? (
            <div className="editor-more-menu" role="menu" aria-label="More page actions">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                aria-pressed={detail.page.following}
                onClick={async () => {
                  setMoreOpen(false);
                  try {
                    await api.post(`/api/pages/${props.pageId}/follow`, {});
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                <Icon name={detail.page.following ? "bell" : "bell-off"} size={14} />{" "}
                {detail.page.following ? "Following" : "Follow"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("backlinks");
                }}
              >
                <Icon name="link" size={14} /> Backlinks ({detail.backlinksCount})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("history");
                }}
              >
                <Icon name="history" size={14} /> {t("common.history")}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setPanel("ai");
                }}
              >
                <Icon name="sparkles" size={14} /> {t("common.ai")}
              </button>
              {canEdit ? (
                <div className="row">
                  <select
                    className="select input-sm"
                    aria-label="Layout settings"
                    value={`${font}|${smallText ? "small" : "normal"}|${fullWidth ? "wide" : "narrow"}`}
                    onChange={(event) => {
                      const [nextFont, size, width] = event.target.value.split("|");
                      void patchPage({
                        layout: {
                          ...(detail.page.layout ?? {}),
                          font: nextFont,
                          smallText: size === "small",
                          fullWidth: width === "wide",
                        },
                      });
                      setMoreOpen(false);
                    }}
                  >
                    <option value="sans|normal|narrow">Default font · normal text</option>
                    <option value="serif|normal|narrow">Serif font</option>
                    <option value="sans|small|narrow">Small text</option>
                    <option value="sans|normal|wide">Full width</option>
                  </select>
                </div>
              ) : null}
              {detail.capabilities.canShare ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    role="menuitem"
                    onClick={async () => {
                      setMoreOpen(false);
                      try {
                        await api.post(`/api/pages/${props.pageId}/${detail.page.isLocked ? "unlock" : "lock"}`, {});
                        await load();
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name={detail.page.isLocked ? "unlock" : "lock"} size={14} />{" "}
                    {detail.page.isLocked ? "Unlock page" : "Lock page"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    role="menuitem"
                    onClick={async () => {
                      setMoreOpen(false);
                      const url = window.prompt("Cover URL (https://…)", detail.page.cover ?? "");
                      if (url !== null) await patchPage({ cover: url || null });
                    }}
                  >
                    <Icon name="image" size={14} /> Change cover
                  </button>
                  <div className="row">
                    <span className="small">Export:</span>
                    {(["markdown", "html", "pdf", "json"] as const).map((format) => (
                      <a
                        key={format}
                        className="btn btn-sm btn-ghost"
                        href={`/api/workspaces/${props.workspaceId}/export?pageId=${props.pageId}&format=${format}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        .{format}
                      </a>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    role="menuitem"
                    onClick={async () => {
                      setMoreOpen(false);
                      if (!window.confirm("Move this page to trash?")) return;
                      try {
                        await api.delete(`/api/pages/${props.pageId}`);
                        props.onPagesChanged();
                        navigate("/app/trash");
                      } catch (caught) {
                        notify(errorMessage(caught), "error");
                      }
                    }}
                  >
                    <Icon name="trash" size={14} /> Delete
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {canEdit && !locked && activeBlockId ? (
        <div
          className="editor-toolbar"
          role="toolbar"
          aria-label="Text formatting"
          onMouseDown={(event) => event.preventDefault()}
        >
          <button type="button" className="btn btn-sm btn-ghost" title="Bold" onClick={() => applyFormat("bold")}>
            <strong>B</strong>
          </button>
          <button type="button" className="btn btn-sm btn-ghost" title="Italic" onClick={() => applyFormat("italic")}>
            <em>I</em>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            title="Underline"
            onClick={() => applyFormat("underline")}
          >
            <u>U</u>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            title="Strikethrough"
            onClick={() => applyFormat("strikethrough")}
          >
            <s>S</s>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            title="Inline code"
            onClick={() => applyFormat("code")}
          >
            {"</>"}
          </button>
          <span className="small" style={{ marginLeft: "auto" }}>
            Tip: type “/” in a block to open commands
          </span>
        </div>
      ) : null}

      <div className="block-list" role="list" aria-label="Page blocks">
        {flat.length === 0 ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void addBlock(null, "paragraph")}
            disabled={!canEdit}
          >
            {t("editor.addBlock")}
          </button>
        ) : null}
        {flat.map(({ block, depth }) => (
          <EditorBlock
            key={block.id}
            block={block}
            depth={depth}
            editable={canEdit && !locked && !block.syncedFromBlockId}
            selected={activeBlockId === block.id}
            collapsed={Boolean(collapsed[block.id])}
            onToggleCollapse={() => setCollapsed((current) => ({ ...current, [block.id]: !current[block.id] }))}
            editableRef={(element) => {
              if (element) editableRefs.current.set(block.id, element);
              else editableRefs.current.delete(block.id);
            }}
            onFocus={() => sendCursor(block.id)}
            onKeyDown={(event) => onEditableKeyDown(event, block)}
            onInput={() => onEditableInput(block)}
            onBlur={() => onEditableBlur(block)}
            onUpdate={(patch) => void updateBlock(block, patch)}
            onMove={(direction) => void moveBlock(block, direction)}
            onDuplicate={() => void duplicateBlock(block)}
            onDelete={() => setConfirmDelete(block.id)}
            onOpenMenu={() => setBlockMenu(blockMenu === block.id ? null : block.id)}
            menuOpen={blockMenu === block.id}
            onTurnInto={(type) => {
              setBlockMenu(null);
              void updateBlock(block, { type, content: {} });
            }}
            onUpload={(file) => void uploadMedia(block, file)}
            workspaceId={props.workspaceId}
          />
        ))}
      </div>
      {canEdit && !locked && flat.length > 0 ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ marginTop: 8 }}
          onClick={() => void addBlock(flat[flat.length - 1]?.block.id ?? null)}
        >
          <Icon name="plus" size={14} /> Add block
        </button>
      ) : null}

      {slash ? (
        <div className="slash-menu" style={{ left: slash.x, top: slash.y }} role="listbox" aria-label="Block commands">
          <input
            className="input input-sm"
            autoFocus
            aria-label="Filter commands"
            placeholder="Filter commands…"
            value={slash.query}
            onChange={(event) => {
              setSlash({ ...slash, query: event.target.value });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                const first = searchSlashCommands(slash.query)[0];
                if (first) void selectSlashCommand(first);
              }
              if (event.key === "Escape") {
                setSlash(null);
                editableRefs.current.get(slash.blockId)?.focus();
              }
            }}
          />
          {(["basic", "media", "database", "advanced"] as const).map((group) => {
            const commands = searchSlashCommands(slash.query).filter((command) => command.group === group);
            if (commands.length === 0) return null;
            return (
              <div key={group}>
                <div className="slash-group">
                  {group === "basic"
                    ? "Basic"
                    : group === "media"
                      ? "Media"
                      : group === "database"
                        ? "Database"
                        : "Advanced"}
                </div>
                {commands.map((command) => (
                  <button
                    key={command.id}
                    type="button"
                    className="menu-item"
                    role="option"
                    aria-selected={false}
                    onClick={() => void selectSlashCommand(command)}
                  >
                    <strong style={{ minWidth: 22 }}>{command.label.slice(0, 2)}</strong>
                    <span style={{ flex: 1 }}>
                      {command.label}
                      <br />
                      <span className="small">{command.description}</span>
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete block"
          message="The block and its children will be archived."
          danger
          confirmLabel="Delete"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const target = flat.find((item) => item.block.id === confirmDelete)?.block;
            setConfirmDelete(null);
            if (target) void deleteBlock(target);
          }}
        />
      ) : null}

      {panel === "comments" ? (
        <CommentsPanel
          pageId={props.pageId}
          canComment={detail.capabilities.canComment}
          currentUserId={props.userId}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {panel === "history" ? (
        <HistoryPanel
          pageId={props.pageId}
          canRestore={detail.capabilities.canEdit}
          onClose={() => setPanel(null)}
          onRestored={() => {
            void load();
            props.onPagesChanged();
          }}
        />
      ) : null}
      {panel === "backlinks" ? <BacklinksPanel pageId={props.pageId} onClose={() => setPanel(null)} /> : null}
      {panel === "share" ? (
        <SharePanel
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          onClose={() => setPanel(null)}
          onChanged={() => void load()}
        />
      ) : null}
      {panel === "ai" ? (
        <AiPanel
          pageId={props.pageId}
          workspaceId={props.workspaceId}
          getPageText={() =>
            `${title}\n\n${flat
              .map((item) => blockText(item.block))
              .filter(Boolean)
              .join("\n")}`
          }
          onInsert={async (text, mode) => {
            if (mode === "replace" && flat.length > 0) {
              for (const item of flat)
                await api.patch(`/api/blocks/${item.block.id}`, { archived: true }).catch(() => undefined);
            }
            await addBlock(null, "paragraph");
            const response = await api.get<PageDetail>(`/api/pages/${props.pageId}`);
            const lastBlock = flatten(response.blocks).at(-1)?.block;
            if (lastBlock) await updateBlock(lastBlock, { richText: [{ text }] });
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      ) : null}
      {iconPickerOpen && detail ? (
        <IconPicker
          value={detail.page.icon}
          onSelect={(value) => patchPage({ icon: value })}
          onClose={() => setIconPickerOpen(false)}
        />
      ) : null}
    </div>
  );
}

function EditorBlock(props: {
  block: Block;
  depth: number;
  editable: boolean;
  selected: boolean;
  collapsed: boolean;
  workspaceId: string;
  onToggleCollapse: () => void;
  editableRef: (element: HTMLDivElement | null) => void;
  onFocus: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onInput: () => void;
  onBlur: () => void;
  onUpdate: (patch: { richText?: RichTextSpan[]; content?: Record<string, unknown>; type?: string }) => void;
  onMove: (direction: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onOpenMenu: () => void;
  menuOpen: boolean;
  onTurnInto: (type: string) => void;
  onUpload: (file: File) => void;
}) {
  const { block, depth } = props;
  const text = blockText(block);
  const className =
    block.type === "heading_1"
      ? "block-heading-1"
      : block.type === "heading_2"
        ? "block-heading-2"
        : block.type === "heading_3"
          ? "block-heading-3"
          : "";
  const placeholder =
    block.type === "heading_1"
      ? "Heading 1"
      : block.type === "heading_2"
        ? "Heading 2"
        : block.type === "heading_3"
          ? "Heading 3"
          : block.type === "code"
            ? "Code…"
            : block.type === "equation"
              ? "LaTeX expression…"
              : block.type === "quote"
                ? "Quote…"
                : block.type === "callout"
                  ? "Callout…"
                  : block.type === "toggle"
                    ? "Toggle…"
                    : "Type something…";
  const editableProps = {
    ref: props.editableRef,
    className: `block-editable ${className}`,
    contentEditable: props.editable,
    suppressContentEditableWarning: true,
    role: "textbox",
    "aria-label": `Block ${block.type}`,
    "data-placeholder": props.editable ? placeholder : "",
    "data-block-id": block.id,
    onFocus: props.onFocus,
    onKeyDown: props.onKeyDown,
    onInput: props.onInput,
    onBlur: props.onBlur,
    onMouseUp: props.onFocus,
  };

  const editableNode = <div {...editableProps} dangerouslySetInnerHTML={{ __html: escapeForEditable(text) }} />;

  const children = block.children ?? [];
  return (
    <div role="listitem" style={{ marginLeft: depth * 22 }}>
      <div className={`block-row${props.selected ? " selected" : ""}`}>
        <div className="block-handle">
          <button
            type="button"
            className="icon-btn"
            aria-label="Move block up"
            title="Move up"
            disabled={!props.editable}
            onClick={() => props.onMove(-1)}
          >
            <Icon name="arrow-up" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Move block down"
            title="Move down"
            disabled={!props.editable}
            onClick={() => props.onMove(1)}
          >
            <Icon name="arrow-down" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Block options"
            aria-expanded={props.menuOpen}
            onClick={props.onOpenMenu}
          >
            <Icon name="more-horizontal" size={15} />
          </button>
        </div>
        <div style={{ flex: 1, minWidth: 0, position: "relative" }}>
          {block.type === "divider" ? (
            <hr className="block-divider" />
          ) : block.type === "to_do" ? (
            <div style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
              <input
                type="checkbox"
                className="block-todo-check"
                aria-label="Task completed"
                checked={Boolean(block.content.checked)}
                disabled={!props.editable}
                onChange={(event) => props.onUpdate({ content: { checked: event.target.checked } })}
              />
              <div
                {...editableProps}
                className={`block-editable ${className}${block.content.checked ? " block-todo-done" : ""}`}
                dangerouslySetInnerHTML={{ __html: escapeForEditable(text) }}
              />
            </div>
          ) : block.type === "toggle" ? (
            <details open={!props.collapsed} onToggle={props.onToggleCollapse}>
              <summary>
                <span className="block-toggle" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  <span aria-hidden="true">
                    <Icon name={props.collapsed ? "chevron-right" : "chevron-down"} size={13} />
                  </span>
                  <span
                    {...editableProps}
                    className={`block-editable ${className}`}
                    dangerouslySetInnerHTML={{ __html: escapeForEditable(text) }}
                    onClick={(event) => event.preventDefault()}
                  />
                </span>
              </summary>
            </details>
          ) : block.type === "callout" ? (
            <div className="block-callout">
              <span aria-hidden="true">
                <Icon name="lightbulb" size={16} />
              </span>
              {editableNode}
            </div>
          ) : block.type === "quote" ? (
            <div className="block-quote">{editableNode}</div>
          ) : block.type === "code" ? (
            <div className="block-code" style={{ flex: 1 }}>
              <div className="block-code-language">
                <span>{String(block.content.language ?? "plain text")}</span>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => void navigator.clipboard?.writeText(String(block.content.code ?? text))}
                >
                  Copy
                </button>
              </div>
              <div
                {...editableProps}
                className="block-editable"
                style={{ fontFamily: "var(--font-mono)", whiteSpace: "pre-wrap" }}
                dangerouslySetInnerHTML={{
                  __html: escapeForEditable(text || String(block.content.code ?? "")),
                }}
              />
            </div>
          ) : block.type === "equation" ? (
            <div className="block-equation">{editableNode}</div>
          ) : block.type === "image" ||
            block.type === "video" ||
            block.type === "audio" ||
            block.type === "file" ||
            block.type === "pdf" ? (
            <MediaBlock
              block={block}
              editable={props.editable}
              workspaceId={props.workspaceId}
              onUpload={props.onUpload}
              onUpdate={props.onUpdate}
              onInput={props.onInput}
              onBlur={props.onBlur}
              editableRef={props.editableRef}
            />
          ) : block.type === "embed" || block.type === "bookmark" || block.type === "link_preview" ? (
            <div className="block-bookmark">
              <div style={{ fontWeight: 600 }}>{String(block.content.title ?? text ?? "Link")}</div>
              <a href={String(block.content.url ?? "#")} target="_blank" rel="noopener noreferrer">
                {String(block.content.url ?? "Set URL")}
              </a>
              <div style={{ marginTop: 6, display: "flex", gap: 4 }}>
                <input
                  className="input input-sm"
                  aria-label="Bookmark URL"
                  defaultValue={String(block.content.url ?? "")}
                  disabled={!props.editable}
                  onBlur={(event) => {
                    if (event.target.value !== (block.content.url ?? ""))
                      props.onUpdate({ content: { url: event.target.value } });
                  }}
                />
              </div>
            </div>
          ) : block.type === "child_page" ? (
            <Link to={`/app/page/${String(block.content.pageId ?? "")}`} className="block-bookmark">
              <Icon name="file-text" size={15} /> {String(block.content.title ?? "Subpage")}
            </Link>
          ) : block.type === "child_database" ? (
            <Link to={`/app/db/${String(block.content.databaseId ?? "")}`} className="block-bookmark">
              <Icon name="database" size={15} /> {String(block.content.title ?? "Database")}
            </Link>
          ) : block.type === "table_of_contents" ? (
            <div className="panel small">Table of contents generated from H1-H3 headings on this page.</div>
          ) : block.type === "breadcrumb" ? (
            <div className="small">Breadcrumb: workspace / current page</div>
          ) : block.type === "table" ? (
            <SimpleTable block={block} editable={props.editable} onUpdate={props.onUpdate} />
          ) : block.type === "button" ? (
            <ButtonBlock block={block} pageId={block.pageId} editable={props.editable} />
          ) : block.type === "custom_block" ? (
            <CustomBlockRenderer block={block} workspaceId={props.workspaceId} />
          ) : block.type === "synced_block" ? (
            <div className="block-synced">
              {text ? (
                <RichTextDisplay spans={block.richText} />
              ) : (
                <span className="small">Synced block (edit the original)</span>
              )}
            </div>
          ) : block.type === "column_list" || block.type === "column" || block.type === "tab" ? (
            <div className={block.type === "column" ? "block-column" : "block-columns"}>{editableNode}</div>
          ) : block.type === "bulleted_list_item" ? (
            <div className="block-bullet">{editableNode}</div>
          ) : block.type === "numbered_list_item" ? (
            <div style={{ display: "flex", gap: 6 }}>
              <span aria-hidden="true">1.</span>
              {editableNode}
            </div>
          ) : (
            editableNode
          )}
          {props.menuOpen ? (
            <div className="menu" style={{ top: 30, left: 0, zIndex: 40 }}>
              <div className="menu-label">Turn into</div>
              {SLASH_COMMANDS.filter(
                (command) =>
                  ![
                    "image",
                    "video",
                    "audio",
                    "file",
                    "embed",
                    "bookmark",
                    "child_page",
                    "child_database",
                    "button",
                  ].includes(command.blockType),
              )
                .slice(0, 14)
                .map((command) => (
                  <button
                    key={command.id}
                    type="button"
                    className="menu-item"
                    onClick={() => props.onTurnInto(command.blockType)}
                    disabled={!props.editable}
                  >
                    {command.label}
                  </button>
                ))}
              <div style={{ borderTop: "1px solid var(--color-border-subtle)", margin: "4px 0" }} />
              <button type="button" className="menu-item" onClick={props.onDuplicate} disabled={!props.editable}>
                <Icon name="copy" size={14} /> Duplicate block
              </button>
              <button
                type="button"
                className="menu-item menu-item-danger"
                onClick={props.onDelete}
                disabled={!props.editable}
              >
                <Icon name="trash" size={14} /> Delete block
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {block.type !== "column_list" && block.type !== "column" && block.type !== "table"
        ? children.length > 0
          ? null
          : null
        : null}
    </div>
  );
}

function escapeForEditable(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
}

function MediaBlock(props: {
  block: Block;
  editable: boolean;
  workspaceId: string;
  onUpload: (file: File) => void;
  onUpdate: (patch: { content?: Record<string, unknown>; richText?: RichTextSpan[] }) => void;
  onInput: () => void;
  onBlur: () => void;
  editableRef: (element: HTMLDivElement | null) => void;
}) {
  const url = typeof props.block.content.url === "string" ? props.block.content.url : "";
  const fileId = typeof props.block.content.fileId === "string" ? props.block.content.fileId : null;
  const [resolvedUrl, setResolvedUrl] = useState(url);
  useEffect(() => {
    if (url) {
      setResolvedUrl(url);
      return;
    }
    if (fileId) {
      api
        .get<{ file: { downloadUrl: string | null } }>(`/api/files/${fileId}`)
        .then((result) => {
          if (result.file.downloadUrl) setResolvedUrl(result.file.downloadUrl);
        })
        .catch(() => undefined);
    }
  }, [url, fileId]);
  return (
    <div className="block-media">
      <div className="row" style={{ marginBottom: 6 }}>
        <input
          className="input input-sm"
          aria-label="Media URL"
          placeholder="https://…"
          defaultValue={url}
          disabled={!props.editable}
          onBlur={(event) => {
            if (event.target.value !== url) props.onUpdate({ content: { url: event.target.value } });
          }}
        />
        {props.editable ? (
          <label className="btn btn-sm" style={{ cursor: "pointer" }}>
            <Icon name="upload" size={14} /> Upload file
            <input
              type="file"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) props.onUpload(file);
              }}
            />
          </label>
        ) : null}
      </div>
      {props.block.type === "image" && resolvedUrl ? (
        <img src={resolvedUrl} alt={String(props.block.content.caption ?? "Image")} />
      ) : null}
      {props.block.type === "video" && resolvedUrl ? <video controls src={resolvedUrl} /> : null}
      {props.block.type === "audio" && resolvedUrl ? <audio controls src={resolvedUrl} /> : null}
      {["file", "pdf"].includes(props.block.type) ? (
        resolvedUrl ? (
          <a href={resolvedUrl} target="_blank" rel="noopener noreferrer">
            <Icon name="paperclip" size={14} /> {String(props.block.content.caption || "Open file")}
          </a>
        ) : (
          <span className="small">File not uploaded.</span>
        )
      ) : null}
    </div>
  );
}

function SimpleTable(props: {
  block: Block;
  editable: boolean;
  onUpdate: (patch: { content?: Record<string, unknown> }) => void;
}) {
  const rows = Array.isArray(props.block.content.rows)
    ? (props.block.content.rows as string[][])
    : [
        ["", ""],
        ["", ""],
      ];
  function setCell(rowIndex: number, colIndex: number, value: string) {
    const next = rows.map((row, r) => (r === rowIndex ? row.map((cell, c) => (c === colIndex ? value : cell)) : row));
    props.onUpdate({ content: { rows: next } });
  }
  return (
    <table className="block-table">
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, colIndex) => (
              <td key={colIndex}>
                <input
                  className="cell-input"
                  aria-label={`Cell ${rowIndex + 1},${colIndex + 1}`}
                  defaultValue={cell}
                  disabled={!props.editable}
                  onBlur={(event) => {
                    if (event.target.value !== cell) setCell(rowIndex, colIndex, event.target.value);
                  }}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ButtonBlock(props: { block: Block; pageId: string; editable: boolean }) {
  const { notify } = useToast();
  const actions = Array.isArray(props.block.content.actions)
    ? (props.block.content.actions as Array<{ type: string; config?: Record<string, unknown> }>)
    : [];
  return (
    <div className="row">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        onClick={async () => {
          try {
            const result = await api.post<{ notice?: string; results?: unknown[] }>(
              `/api/pages/${props.pageId}/buttons/${props.block.id}/execute`,
              {},
            );
            notify(result.notice ?? "Button executed.");
            for (const item of result.results ?? []) {
              const r = item as {
                type?: string;
                result?: { openUrl?: string; navigateTo?: string };
              };
              if (r.type === "open_url" && r.result?.openUrl) window.open(r.result.openUrl, "_blank", "noopener");
              if (r.result?.navigateTo) navigate(r.result.navigateTo);
            }
          } catch (caught) {
            notify(errorMessage(caught), "error");
          }
        }}
        disabled={!props.editable || actions.length === 0}
      >
        <Icon name="play" size={14} /> Run button
      </button>
      <span className="small">
        {actions.length === 0
          ? "Configure actions via API (button.actions)"
          : actions.map((action) => action.type).join(", ")}
      </span>
    </div>
  );
}

function CustomBlockRenderer(props: { block: Block; workspaceId: string }) {
  const [definition, setDefinition] = useState<{ name: string; code: string } | null>(null);
  useEffect(() => {
    const customBlockId =
      typeof props.block.content.customBlockId === "string" ? props.block.content.customBlockId : null;
    if (!customBlockId) return;
    api
      .get<{ customBlocks: Array<{ id: string; name: string; code: string }> }>(
        `/api/workspaces/${props.workspaceId}/custom-blocks`,
      )
      .then((result) => setDefinition(result.customBlocks.find((item) => item.id === customBlockId) ?? null))
      .catch(() => undefined);
  }, [props.block.content.customBlockId, props.workspaceId]);
  if (!definition)
    return (
      <div className="block-custom" style={{ padding: 12 }}>
        Custom block not found.
      </div>
    );
  const html = definition.code.replace(/\{\{\s*props\.([A-Za-z0-9_]+)\s*\}\}/g, (_match, name: string) =>
    String((props.block.content.props as Record<string, unknown> | undefined)?.[name] ?? ""),
  );
  return (
    <div className="block-custom">
      <iframe title={`Custom block ${definition.name}`} sandbox="allow-scripts" srcDoc={html} />
    </div>
  );
}

function CommentsPanel(props: { pageId: string; canComment: boolean; currentUserId: string; onClose: () => void }) {
  const { notify } = useToast();
  const [comments, setComments] = useState<
    Array<{
      id: string;
      authorName: string;
      authorId: string | null;
      content: string;
      resolved: boolean;
      createdAt: string;
      reactions: Record<string, string[]>;
      blockId: string | null;
    }>
  >([]);
  const [text, setText] = useState("");
  const [includeResolved, setIncludeResolved] = useState(false);
  const load = useCallback(async () => {
    const result = await api.get<{ comments: typeof comments }>(
      `/api/pages/${props.pageId}/comments?includeResolved=${includeResolved}`,
    );
    setComments(result.comments);
  }, [props.pageId, includeResolved]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  async function submit() {
    if (!text.trim()) return;
    try {
      await api.post(`/api/pages/${props.pageId}/comments`, { content: text.trim() });
      setText("");
      await load();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }
  return (
    <Modal title="Comments" onClose={props.onClose} wide>
      <div className="row-between" style={{ marginBottom: 12 }}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeResolved}
            onChange={(event) => setIncludeResolved(event.target.checked)}
          />{" "}
          Show resolved
        </label>
        <span className="small">{comments.length} comment(s)</span>
      </div>
      <div className="stack">
        {comments.length === 0 ? (
          <EmptyState title="No comments" hint="Start a discussion on this block or page." />
        ) : null}
        {comments.map((comment) => (
          <article key={comment.id} className={`comment${comment.resolved ? " resolved" : ""}`}>
            <div className="comment-meta">
              <strong>{comment.authorName}</strong>
              <span>{formatDate(comment.createdAt)}</span>
              {comment.blockId ? <span className="chip">block {comment.blockId.slice(-6)}</span> : null}
              {comment.resolved ? <span className="badge badge-success">Resolved</span> : null}
            </div>
            <p style={{ whiteSpace: "pre-wrap" }}>{comment.content}</p>
            <div className="comment-actions">
              {Object.entries(comment.reactions).map(([emoji, users]) => (
                <button
                  key={emoji}
                  type="button"
                  className="chip"
                  aria-label={`${emoji} ${users.length}`}
                  onClick={async () => {
                    await api.delete(`/api/comments/${comment.id}/reactions/${encodeURIComponent(emoji)}`);
                    await load();
                  }}
                >
                  <ReactionIcon emoji={emoji} size={13} /> {users.length}
                </button>
              ))}
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={`React with ${emoji}`}
                  onClick={async () => {
                    await api.post(`/api/comments/${comment.id}/reactions`, { emoji });
                    await load();
                  }}
                >
                  <ReactionIcon emoji={emoji} size={14} />
                </button>
              ))}
              {props.canComment ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={async () => {
                    await api.patch(
                      `/api/comments/${comment.id}`,
                      comment.resolved ? { reopen: true } : { resolve: true },
                    );
                    await load();
                  }}
                >
                  {comment.resolved ? "Reopen" : "Resolve"}
                </button>
              ) : null}
              {comment.authorId === props.currentUserId ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={async () => {
                    await api.delete(`/api/comments/${comment.id}`);
                    await load();
                  }}
                >
                  Delete
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
      {props.canComment ? (
        <div className="comment-composer">
          <textarea
            className="textarea"
            aria-label="New comment"
            placeholder="Write a comment… use @ to mention"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={!text.trim()}>
              Comment
            </button>
          </div>
        </div>
      ) : (
        <p className="small" style={{ marginTop: 12 }}>
          You have read-only access to comments.
        </p>
      )}
    </Modal>
  );
}

function HistoryPanel(props: { pageId: string; canRestore: boolean; onClose: () => void; onRestored: () => void }) {
  const { notify } = useToast();
  const [versions, setVersions] = useState<
    Array<{
      id: string;
      version: number;
      title: string;
      label: string | null;
      createdByName: string | null;
      createdAt: string;
    }>
  >([]);
  const [diff, setDiff] = useState<{
    version: number;
    added: Array<{ text: string }>;
    removed: Array<{ text: string }>;
    changed: Array<{ before: string; after: string }>;
  } | null>(null);
  const [label, setLabel] = useState("");
  const load = useCallback(async () => {
    const result = await api.get<{ versions: typeof versions }>(`/api/pages/${props.pageId}/versions`);
    setVersions(result.versions);
  }, [props.pageId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);
  return (
    <Modal title="Version history" onClose={props.onClose} wide>
      <div className="row" style={{ marginBottom: 12 }}>
        <input
          className="input"
          style={{ flex: 1 }}
          placeholder="Version label (e.g. before review)"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            try {
              await api.post(`/api/pages/${props.pageId}/versions`, { label: label || undefined });
              setLabel("");
              await load();
              notify("Version saved.");
            } catch (caught) {
              notify(errorMessage(caught), "error");
            }
          }}
        >
          Save version
        </button>
      </div>
      {diff ? (
        <div className="panel" style={{ marginBottom: 12 }}>
          <div className="row-between">
            <strong>Diff of version {diff.version}</strong>
            <button type="button" className="btn btn-sm" onClick={() => setDiff(null)}>
              Close diff
            </button>
          </div>
          {diff.added.map((item, index) => (
            <div key={`a${index}`} style={{ color: "var(--color-success-fg)" }}>
              <Icon name="plus" size={12} /> {item.text}
            </div>
          ))}
          {diff.removed.map((item, index) => (
            <div key={`r${index}`} style={{ color: "var(--color-danger-fg)" }}>
              <Icon name="minus" size={12} /> {item.text}
            </div>
          ))}
          {diff.changed.map((item, index) => (
            <div key={`c${index}`}>
              <span style={{ color: "var(--color-danger-fg)" }}>
                <Icon name="minus" size={12} /> {item.before}
              </span>{" "}
              <Icon name="arrow-right" size={12} />{" "}
              <span style={{ color: "var(--color-success-fg)" }}>
                <Icon name="plus" size={12} /> {item.after}
              </span>
            </div>
          ))}
          {diff.added.length + diff.removed.length + diff.changed.length === 0 ? (
            <p className="small">No textual differences.</p>
          ) : null}
        </div>
      ) : null}
      <div className="stack">
        {versions.map((version) => (
          <div key={version.id} className="item-row">
            <div style={{ flex: 1 }}>
              <strong>
                v{version.version} · {version.title || "Untitled"}
              </strong>
              <div className="small">
                {version.label ? `${version.label} · ` : ""}
                {version.createdByName ?? "System"} · {formatDate(version.createdAt)}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const result = await api.get<{ diff: typeof diff }>(
                  `/api/pages/${props.pageId}/versions/${version.id}/diff`,
                );
                setDiff(result.diff);
              }}
            >
              View diff
            </button>
            {props.canRestore ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  if (!window.confirm(`Restore version ${version.version}?`)) return;
                  try {
                    await api.post(`/api/pages/${props.pageId}/versions/${version.id}/restore`, {});
                    notify("Version restored.");
                    props.onRestored();
                    await load();
                  } catch (caught) {
                    notify(errorMessage(caught), "error");
                  }
                }}
              >
                Restore
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </Modal>
  );
}

function BacklinksPanel(props: { pageId: string; onClose: () => void }) {
  const [backlinks, setBacklinks] = useState<
    Array<{ pageId: string; title: string; icon: string | null; snippet: string }>
  >([]);
  useEffect(() => {
    api
      .get<{ backlinks: typeof backlinks }>(`/api/pages/${props.pageId}/backlinks`)
      .then((result) => setBacklinks(result.backlinks))
      .catch(() => undefined);
  }, [props.pageId]);
  return (
    <Modal title="Backlinks and references" onClose={props.onClose}>
      {backlinks.length === 0 ? (
        <EmptyState title="No backlinks" hint="Use [[Page title]] or links to /app/page/:id in other pages." />
      ) : null}
      <div className="stack">
        {backlinks.map((link) => (
          <Link key={link.pageId} to={`/app/page/${link.pageId}`} className="panel" onClick={props.onClose}>
            <strong>
              <PageIcon icon={link.icon} size={15} /> {link.title}
            </strong>
            <p className="small">{link.snippet}</p>
          </Link>
        ))}
      </div>
    </Modal>
  );
}

function SharePanel(props: { pageId: string; workspaceId: string; onClose: () => void; onChanged: () => void }) {
  const { notify } = useToast();
  const [access, setAccess] = useState<{
    accessLevel: string;
    canShare: boolean;
    generalAccess: { type: string; level: string; slug: string | null; expiresAt: string | null };
    unlinkedFromParent: boolean;
    entries: Array<{
      id: string;
      principalKind: string;
      principalId: string;
      level: string;
      name: string | null;
      email: string | null;
    }>;
  } | null>(null);
  const [members, setMembers] = useState<Array<{ userId: string; name: string; email: string; role: string }>>([]);
  const [groups, setGroups] = useState<Array<{ id: string; name: string }>>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteLevel, setInviteLevel] = useState("edit");
  const [principalKind, setPrincipalKind] = useState("user");
  const [principalId, setPrincipalId] = useState("");
  const [entryLevel, setEntryLevel] = useState("edit");
  const [inviteResult, setInviteResult] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [accessResult, membersResult, groupsResult] = await Promise.all([
      api.get<NonNullable<typeof access>>(`/api/pages/${props.pageId}/access`),
      api.get<{ members: typeof members }>(`/api/workspaces/${props.workspaceId}/members`),
      api.get<{ groups: typeof groups }>(`/api/workspaces/${props.workspaceId}/groups`),
    ]);
    setAccess(accessResult);
    setMembers(membersResult.members.filter((member) => member.role !== "guest"));
    setGroups(groupsResult.groups);
  }, [props.pageId, props.workspaceId]);
  useEffect(() => {
    void load().catch((caught) => notify(errorMessage(caught), "error"));
  }, [load, notify]);

  async function saveAccess(payload: Record<string, unknown>) {
    try {
      await api.put(`/api/pages/${props.pageId}/access`, payload);
      notify("Sharing updated.");
      await load();
      props.onChanged();
    } catch (caught) {
      notify(errorMessage(caught), "error");
    }
  }

  if (!access)
    return (
      <Modal title="Share" onClose={props.onClose}>
        <LoadingBlock />
      </Modal>
    );
  const publicUrl =
    access.generalAccess.slug && access.generalAccess.type === "public"
      ? `${window.location.origin}/p/${access.generalAccess.slug}`
      : null;
  return (
    <Modal title="Share page" onClose={props.onClose} wide>
      {!access.canShare ? <div className="banner">You do not have permission to change sharing.</div> : null}
      <section className="panel" style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>General access</h3>
        <div className="row">
          <select
            className="select"
            style={{ maxWidth: 280 }}
            aria-label="General access"
            disabled={!access.canShare}
            value={access.generalAccess.type}
            onChange={(event) => {
              const value = event.target.value;
              void saveAccess(
                value === "public" ? { generalAccess: "public", publicLevel: "edit" } : { generalAccess: value },
              );
            }}
          >
            <option value="private">Only invited people</option>
            <option value="workspace">Everyone in the workspace</option>
            <option value="public">Anyone with the link</option>
          </select>
          {access.generalAccess.type === "public" ? (
            <select
              className="select"
              style={{ maxWidth: 160 }}
              aria-label="Public link level"
              disabled={!access.canShare}
              value={access.generalAccess.level}
              onChange={(event) => void saveAccess({ publicLevel: event.target.value })}
            >
              <option value="view">View</option>
              <option value="comment">Comment</option>
              <option value="edit">Edit live</option>
            </select>
          ) : null}
        </div>
        {access.generalAccess.type === "public" ? (
          <p className="small" style={{ marginTop: 6 }}>
            Anyone with this link can edit together in real time with Yjs when the level is Edit live.
          </p>
        ) : null}
        {publicUrl ? (
          <div className="row" style={{ marginTop: 8 }}>
            <code className="code-block" style={{ flex: 1 }}>
              {publicUrl}
            </code>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(publicUrl);
                notify("Link copied.");
              }}
            >
              Copy
            </button>
            <a className="btn btn-sm" href={publicUrl} target="_blank" rel="noopener noreferrer">
              Open
            </a>
          </div>
        ) : null}
        {access.canShare ? (
          <div className="row" style={{ marginTop: 10 }}>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={access.unlinkedFromParent}
                onChange={(event) => void saveAccess({ unlinkFromParent: event.target.checked })}
              />{" "}
              Unlink inherited permissions from parent
            </label>
          </div>
        ) : null}
      </section>

      <section style={{ marginBottom: 16 }}>
        <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>People and groups with access</h3>
        {access.entries.length === 0 ? <p className="small">No direct grants; creator has full access.</p> : null}
        <div className="stack">
          {access.entries.map((entry) => (
            <div key={entry.id} className="item-row">
              <span className="chip">
                <Icon
                  name={entry.principalKind === "user" ? "user" : entry.principalKind === "group" ? "users" : "plug"}
                  size={14}
                />{" "}
                {entry.name ?? entry.email ?? entry.principalId}
              </span>
              <span className="badge badge-muted">{entry.level}</span>
              {access.canShare ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  style={{ marginLeft: "auto" }}
                  onClick={async () => {
                    try {
                      await api.delete(`/api/pages/${props.pageId}/access/entries/${entry.id}`);
                      await load();
                    } catch (caught) {
                      notify(errorMessage(caught), "error");
                    }
                  }}
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {access.canShare ? (
          <div className="row" style={{ marginTop: 10 }}>
            <select
              className="select input-sm"
              style={{ width: "auto" }}
              aria-label="Principal type"
              value={principalKind}
              onChange={(event) => {
                setPrincipalKind(event.target.value);
                setPrincipalId("");
              }}
            >
              <option value="user">User</option>
              <option value="group">Group</option>
            </select>
            <select
              className="select input-sm"
              style={{ maxWidth: 220 }}
              aria-label="Principal"
              value={principalId}
              onChange={(event) => setPrincipalId(event.target.value)}
            >
              <option value="">Select…</option>
              {principalKind === "user"
                ? members.map((member) => (
                    <option key={member.userId} value={member.userId}>
                      {member.name} ({member.email})
                    </option>
                  ))
                : groups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
            </select>
            <select
              className="select input-sm"
              style={{ width: "auto" }}
              aria-label="Access level"
              value={entryLevel}
              onChange={(event) => setEntryLevel(event.target.value)}
            >
              <option value="view">View</option>
              <option value="comment">Comment</option>
              <option value="edit">Edit</option>
              <option value="full">Full access</option>
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!principalId}
              onClick={() => void saveAccess({ entries: [{ principalKind, principalId, level: entryLevel }] })}
            >
              Grant
            </button>
          </div>
        ) : null}
      </section>

      {access.canShare ? (
        <section className="panel">
          <h3 style={{ fontSize: "var(--text-md)", marginBottom: 8 }}>Invite by email</h3>
          <div className="row">
            <input
              className="input"
              style={{ flex: 1, minWidth: 200 }}
              type="email"
              placeholder="person@example.com"
              aria-label="Invitee email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
            />
            <select
              className="select"
              style={{ width: "auto" }}
              aria-label="Invitee role"
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value)}
            >
              <option value="member">Member</option>
              <option value="guest">Guest (this page only)</option>
              <option value="admin">Admin</option>
              <option value="restricted">Restricted member</option>
            </select>
            {inviteRole === "guest" ? (
              <select
                className="select"
                style={{ width: "auto" }}
                aria-label="Guest level"
                value={inviteLevel}
                onChange={(event) => setInviteLevel(event.target.value)}
              >
                <option value="view">View</option>
                <option value="comment">Comment</option>
                <option value="edit">Edit</option>
                <option value="full">Full</option>
              </select>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!inviteEmail.trim()}
              onClick={async () => {
                try {
                  const result = await api.post<{ inviteToken: string }>(
                    `/api/workspaces/${props.workspaceId}/invitations`,
                    {
                      email: inviteEmail.trim(),
                      role: inviteRole,
                      ...(inviteRole === "guest" ? { pageId: props.pageId, level: inviteLevel } : {}),
                    },
                  );
                  setInviteResult(result.inviteToken);
                  setInviteEmail("");
                  notify("Invitation created.");
                } catch (caught) {
                  notify(errorMessage(caught), "error");
                }
              }}
            >
              Invite
            </button>
          </div>
          {inviteResult ? (
            <p className="small" style={{ marginTop: 8 }}>
              Invitation token: <code>{inviteResult}</code> - link:{" "}
              <code>
                {window.location.origin}/invite/{inviteResult}
              </code>
            </p>
          ) : null}
        </section>
      ) : null}
    </Modal>
  );
}

function AiPanel(props: {
  pageId: string;
  workspaceId: string;
  getPageText: () => string;
  onInsert: (text: string, mode: "append" | "replace") => Promise<void>;
  onClose: () => void;
}) {
  const { notify } = useToast();
  const [mode, setMode] = useState("improve");
  const [text, setText] = useState(props.getPageText());
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setText(props.getPageText());
  }, [props]);
  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const response = await api.post<{ text: string }>(`/api/workspaces/${props.workspaceId}/ai/write`, {
        action: mode,
        text: text.slice(0, 15_000),
      });
      setResult(response.text);
    } catch (caught) {
      notify(errorMessage(caught), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="AI assistance - Lume AI" onClose={props.onClose} wide>
      <div className="banner">
        Optional AI: the text is sent to the AI provider configured by the user in the workspace or on the server.
        Provider costs are the user's responsibility.
      </div>
      <div className="row" style={{ marginBottom: 8 }}>
        <select
          className="select"
          style={{ maxWidth: 200 }}
          aria-label="AI action"
          value={mode}
          onChange={(event) => setMode(event.target.value)}
        >
          <option value="improve">Improve writing</option>
          <option value="fix">Fix grammar</option>
          <option value="summarize">Summarize</option>
          <option value="translate">Translate to English</option>
          <option value="tone">Formal tone</option>
          <option value="continue">Continue writing</option>
        </select>
        <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => void run()}>
          {busy ? (
            <Spinner />
          ) : (
            <>
              <Icon name="sparkles" size={14} /> Generate
            </>
          )}
        </button>
      </div>
      <div className="field">
        <label className="label" htmlFor="ai-panel-text">
          Text
        </label>
        <textarea
          id="ai-panel-text"
          className="textarea"
          rows={8}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      {result ? (
        <div className="panel">
          <div className="row-between" style={{ marginBottom: 8 }}>
            <strong>Result</strong>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void navigator.clipboard?.writeText(result);
                notify("Copied.");
              }}
            >
              Copy
            </button>
          </div>
          <p style={{ whiteSpace: "pre-wrap", marginBottom: 12 }}>{result}</p>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={async () => {
                await props.onInsert(result, "append");
                notify("Inserted as a block.");
              }}
            >
              Insert as new block
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
