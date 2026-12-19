import { useEffect, useMemo, useState } from "react";
import { api } from "../api";

import emojiData from "../iconEmojis.json";
import { uploadWorkspaceFile } from "../upload";
import {
  brandIconProxyUrl,
  encodeBrandIcon,
  encodeCustomIcon,
  ICON_NAMES,
  Icon,
  type IconName,
  PageIcon,
  parsePageIcon,
} from "./Icon";
import { Modal } from "./ui";

interface EmojiItem {
  char: string;
  name: string;
  keywords: string;
  categoryId: string;
  categoryLabel: string;
}

interface BrandIcon {
  id: number;
  title: string;
  categories: string[];
  url: string;
  source: "svgl" | "thesvg";
  aliases?: string[];
}

interface BrandCatalog {
  icons: BrandIcon[];
  categories: Array<{ category: string; total: number }>;
  total: number;
}

const EMOJI_CATEGORIES = emojiData.categories as Array<{
  id: string;
  label: string;
  items: Array<{ char: string; name: string; keywords: string }>;
}>;

const ICON_GROUPS: Record<string, IconName[]> = {
  basic: [
    "file",
    "file-text",
    "folder",
    "home",
    "search",
    "menu",
    "plus",
    "minus",
    "x",
    "check",
    "check-circle",
    "arrow-up",
    "arrow-down",
    "arrow-left",
    "arrow-right",
    "chevron-down",
    "chevron-right",
    "chevron-left",
    "more-horizontal",
    "more-vertical",
    "copy",
    "link",
    "paperclip",
    "info",
    "alert-triangle",
    "lightbulb",
    "sparkles",
    "help",
    "refresh",
    "star",
    "star-filled",
    "heart",
    "log-out",
    "circle-dot",
  ],
  media: [
    "image",
    "play",
    "upload",
    "download",
    "send",
    "archive",
    "mail",
    "inbox",
    "bell",
    "bell-off",
    "message-circle",
    "wifi-off",
  ],
  data: [
    "database",
    "table",
    "board",
    "gallery",
    "list",
    "bar-chart",
    "trending-up",
    "map-pin",
    "dashboard",
    "form",
    "clipboard",
    "hash",
    "type",
    "command",
  ],
  work: [
    "calendar",
    "clock",
    "history",
    "puzzle",
    "zap",
    "trash",
    "settings",
    "palette",
    "wrench",
    "rocket",
    "grip",
    "duplicate",
    "panel-left",
    "scissors",
  ],
  people: ["user", "users", "hand", "thumbs-up", "party-popper", "bot"],
  security: ["shield", "lock", "unlock"],
  tech: ["code", "sun", "moon", "contrast", "globe", "plug"],
};

const ICON_KEYWORDS: Partial<Record<IconName, string>> = {
  file: "file archive",
  "file-text": "document page text",
  folder: "folder directory",
  home: "home house start",
  search: "search find magnifier",
  menu: "menu hamburger",
  plus: "add new",
  minus: "remove",
  x: "close cancel",
  check: "confirm done",
  "check-circle": "confirm done",
  "arrow-up": "arrow up move up",
  "arrow-down": "arrow down move down",
  "arrow-left": "arrow left back",
  "arrow-right": "arrow right forward",
  "chevron-down": "arrow down expand",
  "chevron-right": "arrow right",
  "chevron-left": "arrow left",
  "more-horizontal": "more options",
  "more-vertical": "more options",
  copy: "duplicate copy",
  link: "address url",
  paperclip: "attachment clip",
  info: "information",
  "alert-triangle": "alert warning caution",
  lightbulb: "idea bulb",
  sparkles: "shine magic ai",
  help: "help question",
  refresh: "refresh reload",
  star: "favorite star",
  "star-filled": "favorite star",
  heart: "heart love",
  "log-out": "log out sign out",
  image: "image photo picture",
  play: "play video",
  upload: "upload send up",
  download: "download",
  send: "send",
  archive: "archive box",
  mail: "email mail message",
  inbox: "inbox notifications",
  bell: "bell notification",
  "bell-off": "mute notification",
  "message-circle": "comment conversation chat",
  "wifi-off": "no internet offline",
  database: "database data",
  table: "table spreadsheet",
  board: "kanban board",
  gallery: "gallery cards",
  list: "list",
  "bar-chart": "chart report",
  "trending-up": "growth rising",
  "map-pin": "location map place",
  dashboard: "dashboard overview",
  form: "form",
  clipboard: "clipboard tasks",
  hash: "hash number",
  type: "text typography",
  command: "command shortcut",
  calendar: "calendar date",
  clock: "clock time",
  history: "history versions",
  puzzle: "puzzle integration",
  zap: "lightning automation energy",
  trash: "trash delete",
  settings: "settings gear adjustments",
  palette: "art colors theme",
  wrench: "wrench tool adjust",
  rocket: "rocket launch startup",
  grip: "drag handle",
  duplicate: "duplicate copy",
  "panel-left": "sidebar panel",
  user: "user person profile",
  users: "people team members",
  hand: "hand wave",
  "thumbs-up": "like thumbs up",
  "party-popper": "party celebration",
  bot: "robot ai agent",
  shield: "shield security protection",
  lock: "padlock locked private",
  unlock: "unlocked open",
  code: "code programming developer",
  sun: "sun light theme",
  moon: "moon dark night theme",
  contrast: "high contrast accessibility",
  globe: "world public site internet",
  plug: "connector integration",
};

// Same palette as Delta.tools' icon picker: original colors plus monochrome tints.
const COLORS: Array<{ value: string | null; label: string }> = [
  { value: null, label: "Original colors" },
  { value: "#ffffff", label: "White" },
  { value: "#ff5c5c", label: "Red" },
  { value: "#ff9f43", label: "Orange" },
  { value: "#ffd166", label: "Yellow" },
  { value: "#4ade80", label: "Green" },
  { value: "#00d4aa", label: "Teal" },
  { value: "#38bdf8", label: "Sky" },
  { value: "#818cf8", label: "Indigo" },
  { value: "#a78bfa", label: "Violet" },
  { value: "#f472b6", label: "Pink" },
  { value: "#f97316", label: "Coral" },
  { value: "#94a3b8", label: "Slate" },
];

const EMOJI_ITEMS: EmojiItem[] = EMOJI_CATEGORIES.flatMap((category) =>
  category.items.map((item) => ({
    ...item,
    categoryId: category.id,
    categoryLabel: category.label,
  })),
);

const EMOJI_BY_CHAR = new Map(EMOJI_ITEMS.map((item) => [item.char, item]));

const CATALOG_CACHE_KEY = "lume_icon_catalog_v1";
const CATALOG_CACHE_TTL = 10 * 60 * 1000;
const BRAND_ICON_PAGE_SIZE = 48;

let memoryCatalog: { at: number; data: BrandCatalog } | null = null;

function readCachedCatalog(): BrandCatalog | null {
  if (memoryCatalog && Date.now() - memoryCatalog.at < CATALOG_CACHE_TTL) return memoryCatalog.data;
  try {
    const raw = window.localStorage.getItem(CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; data?: BrandCatalog };
    if (!parsed.at || !parsed.data || Date.now() - parsed.at > CATALOG_CACHE_TTL) return null;
    if (!Array.isArray(parsed.data.icons)) return null;
    memoryCatalog = { at: parsed.at, data: parsed.data };
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedCatalog(data: BrandCatalog): void {
  memoryCatalog = { at: Date.now(), data };
  try {
    window.localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Storage full or private mode: keep the in-memory cache only.
  }
}

async function fetchBrandCatalog(force = false): Promise<BrandCatalog> {
  if (!force) {
    const cached = readCachedCatalog();
    if (cached) return cached;
  }
  const response = await fetch("/api/icons/catalog", { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`Icon catalog HTTP ${response.status}`);
  const data = (await response.json()) as BrandCatalog;
  if (!Array.isArray(data.icons) || !Array.isArray(data.categories)) throw new Error("Invalid icon catalog");
  writeCachedCatalog(data);
  return data;
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const ICON_ENTRIES = ICON_NAMES.filter((name) => name !== "lume")
  .map((name) => ({
    name,
    label: ICON_KEYWORDS[name]?.split(" ")[0] ?? name.replace(/-/g, " "),
    search: normalize(`${name.replace(/-/g, " ")} ${ICON_KEYWORDS[name] ?? ""}`),
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

const EMOJI_SEARCH = EMOJI_ITEMS.map((item) => ({
  item,
  search: normalize(`${item.name} ${item.keywords} ${item.categoryLabel}`),
}));

export function IconPicker(props: {
  value?: string | null;
  title?: string;
  workspaceId: string;
  onSelect: (value: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const initial = useMemo(() => parsePageIcon(props.value), [props.value]);
  const [draft, setDraft] = useState<string>(() => (props.value?.trim() ? props.value : "file-text"));
  const [tint, setTint] = useState<string | null>(initial.tint);
  const [tab, setTab] = useState<string>(() => {
    if (initial.kind === "emoji") return "emojis";
    if (initial.kind === "custom") return "workspace";
    if (initial.kind === "brand") return "all";
    return "lume";
  });
  const [emojiCategory, setEmojiCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [applying, setApplying] = useState(false);
  const [brandCatalog, setBrandCatalog] = useState<BrandCatalog | null>(() => readCachedCatalog());
  const [catalogLoading, setCatalogLoading] = useState(!brandCatalog);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogReload, setCatalogReload] = useState(0);
  const [brandLimit, setBrandLimit] = useState(BRAND_ICON_PAGE_SIZE);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [customName, setCustomName] = useState("");
  const [workspaceEmojis, setWorkspaceEmojis] = useState<Array<{ id: string; name: string; fileId: string }>>([]);

  useEffect(() => {
    api
      .get<{ emojis: Array<{ id: string; name: string; fileId: string }> }>(
        `/api/workspaces/${props.workspaceId}/emojis`,
      )
      .then((result) => setWorkspaceEmojis(result.emojis))
      .catch(() => undefined);
  }, [props.workspaceId]);

  const needsBrandCatalog = tab !== "lume" && tab !== "emojis" && tab !== "workspace";
  useEffect(() => {
    if (!needsBrandCatalog || brandCatalog) return;
    let cancelled = false;
    setCatalogLoading(true);
    setCatalogError(false);
    fetchBrandCatalog(catalogReload > 0)
      .then((data) => {
        if (cancelled) return;
        setBrandCatalog(data);
      })
      .catch(() => {
        if (!cancelled) setCatalogError(true);
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [needsBrandCatalog, brandCatalog, catalogReload]);

  useEffect(() => {
    setBrandLimit(BRAND_ICON_PAGE_SIZE);
  }, [tab, query]);

  const parsedDraft = parsePageIcon(draft);
  const normalizedQuery = normalize(query);

  const tabs = useMemo(() => {
    const entries: Array<{ id: string; label: string; count: number }> = [
      { id: "all", label: "All", count: brandCatalog?.total ?? 0 },
      { id: "workspace", label: "Workspace", count: workspaceEmojis.length },
      { id: "emojis", label: "Emojis", count: EMOJI_ITEMS.length },
      { id: "lume", label: "Lume", count: ICON_ENTRIES.length },
    ];
    for (const category of brandCatalog?.categories ?? []) {
      entries.push({ id: category.category, label: category.category, count: category.total });
    }
    return entries;
  }, [brandCatalog, workspaceEmojis.length]);

  const brandResults = useMemo(() => {
    if (tab === "emojis" || tab === "lume" || tab === "workspace") return [];
    const source = brandCatalog?.icons ?? [];
    return source.filter((icon) => {
      if (tab !== "all" && !icon.categories.includes(tab)) return false;
      if (!normalizedQuery) return true;
      return normalize(`${icon.title} ${(icon.aliases ?? []).join(" ")}`).includes(normalizedQuery);
    });
  }, [brandCatalog, tab, normalizedQuery]);

  const lumeResults = useMemo(() => {
    if (tab !== "lume") return [];
    return ICON_ENTRIES.filter((entry) => !normalizedQuery || entry.search.includes(normalizedQuery));
  }, [tab, normalizedQuery]);

  const emojiResults = useMemo(() => {
    if (tab !== "emojis") return [];
    return EMOJI_SEARCH.filter(({ item, search }) => {
      if (emojiCategory !== "all" && item.categoryId !== emojiCategory) return false;
      return !normalizedQuery || search.includes(normalizedQuery);
    });
  }, [tab, emojiCategory, normalizedQuery]);

  const workspaceEmojiResults = useMemo(() => {
    if (tab !== "workspace") return [];
    if (!normalizedQuery) return workspaceEmojis;
    return workspaceEmojis.filter((emoji) => normalize(emoji.name).includes(normalizedQuery));
  }, [tab, normalizedQuery, workspaceEmojis]);

  const customEmojiInEmojiTab = useMemo(() => {
    if (tab !== "emojis" || emojiCategory !== "all") return [];
    if (!normalizedQuery) return workspaceEmojis;
    return workspaceEmojis.filter((emoji) => normalize(emoji.name).includes(normalizedQuery));
  }, [tab, emojiCategory, normalizedQuery, workspaceEmojis]);

  const selectedBrandUrl = parsedDraft.kind === "brand" ? parsedDraft.brandUrl : null;
  const selectedIconName = parsedDraft.kind === "icon" ? parsedDraft.name : null;
  const selectedEmoji = parsedDraft.kind === "emoji" ? parsedDraft.emoji : null;

  const previewLabel = useMemo(() => {
    if (parsedDraft.kind === "custom") return customName || "Custom icon";
    if (parsedDraft.kind === "emoji") {
      return EMOJI_BY_CHAR.get(parsedDraft.emoji ?? "")?.name ?? parsedDraft.emoji ?? "Emoji";
    }
    if (parsedDraft.kind === "brand") {
      const match = brandCatalog?.icons.find((icon) => icon.url === parsedDraft.brandUrl);
      return match?.title ?? "Brand icon";
    }
    return ICON_KEYWORDS[parsedDraft.name ?? "file-text"]?.split(" ")[0] ?? parsedDraft.name ?? "file-text";
  }, [brandCatalog, customName, parsedDraft]);

  function selectBrand(icon: BrandIcon) {
    setDraft(encodeBrandIcon(icon.url, tint));
  }

  function selectLume(name: IconName) {
    setDraft(tint ? `${tint}|${name}` : name);
  }

  function selectEmoji(item: EmojiItem) {
    setDraft(`emoji:${item.char}`);
  }

  function selectColor(value: string | null) {
    setTint(value);
    if (parsedDraft.kind === "brand" && parsedDraft.brandUrl) {
      setDraft(encodeBrandIcon(parsedDraft.brandUrl, value));
    } else if (parsedDraft.kind === "icon" && parsedDraft.name) {
      setDraft(value ? `${value}|${parsedDraft.name}` : parsedDraft.name);
    }
  }

  async function uploadCustomIcon(file: File) {
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const allowedExtensions = ["svg", "png", "jpg", "jpeg", "webp", "gif"];
    const allowedTypes = ["image/svg+xml", "image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];
    if (!allowedTypes.includes(file.type.toLowerCase()) && !allowedExtensions.includes(extension)) {
      setUploadError("Choose an SVG, PNG or JPG image.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setUploadError("Custom icons must be 2 MB or smaller.");
      return;
    }
    setUploading(true);
    setUploadError(null);
    // Let the grid unmount its remote icon previews first so the browser
    // cancels queued image downloads and frees connections for the upload.
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.setTimeout(resolve, 0));
    });
    try {
      const result = await uploadWorkspaceFile(props.workspaceId, file);
      setDraft(encodeCustomIcon(result.file.id));
      setCustomName(file.name);
      setQuery("");
    } catch (caught) {
      setUploadError(caught instanceof Error ? caught.message : "Could not upload this icon.");
    } finally {
      setUploading(false);
    }
  }

  function applySelection() {
    if (applying) return;
    setApplying(true);
    void Promise.resolve(props.onSelect(draft || "file-text")).finally(() => props.onClose());
  }

  const brandIconsVisible = brandResults.slice(0, brandLimit);
  const remainingBrandIcons = brandResults.length - brandIconsVisible.length;
  const empty =
    tab === "emojis"
      ? emojiResults.length === 0 && customEmojiInEmojiTab.length === 0
      : tab === "lume"
        ? lumeResults.length === 0
        : tab === "workspace"
          ? workspaceEmojiResults.length === 0
          : !catalogLoading && !catalogError && brandResults.length === 0;

  return (
    <Modal
      title={props.title ?? "Choose an icon"}
      onClose={props.onClose}
      className="icon-picker-modal"
      footer={
        <div className="icon-picker-footer">
          <span className="icon-picker-preview">
            <span className="icon-picker-preview-glyph">
              <PageIcon icon={draft} size={20} emojiLabel={previewLabel} />
            </span>
            <span>{previewLabel}</span>
          </span>
          <div className="row">
            <button type="button" className="btn" onClick={props.onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={applying} onClick={applySelection}>
              Use icon
            </button>
          </div>
        </div>
      }
    >
      <div className="icon-picker">
        <div className="icon-picker-search">
          <span className="icon-picker-search-icon">
            <Icon name="search" size={15} />
          </span>
          <input
            className="input icon-picker-input"
            aria-label="Search icons"
            placeholder="Search icons or emojis…"
            data-autofocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button type="button" className="icon-picker-clear" aria-label="Clear search" onClick={() => setQuery("")}>
              <Icon name="x" size={13} />
            </button>
          ) : null}
        </div>

        <div className="icon-picker-custom">
          <label className={`btn btn-sm icon-picker-upload${uploading ? " is-busy" : ""}`}>
            <Icon name="upload" size={14} /> {uploading ? "Uploading…" : "Upload custom icon"}
            <input
              type="file"
              className="sr-only"
              aria-label="Upload custom icon"
              accept=".svg,.png,.jpg,.jpeg,image/svg+xml,image/png,image/jpeg"
              disabled={uploading}
              onChange={(event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                if (file) void uploadCustomIcon(file).finally(() => (input.value = ""));
              }}
            />
          </label>
          <span className="small">SVG, PNG or JPG · up to 2 MB</span>
          {uploadError ? (
            <span className="small icon-picker-upload-error" role="alert">
              {uploadError}
            </span>
          ) : null}
        </div>

        <div className="icon-picker-pills" role="group" aria-label="Icon categories">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`icon-picker-pill${tab === item.id ? " active" : ""}`}
              aria-pressed={tab === item.id}
              onClick={() => {
                setTab(item.id);
                if (item.id === "emojis") setEmojiCategory("all");
              }}
            >
              {item.label} {item.count > 0 ? <span className="icon-picker-count">{item.count}</span> : null}
            </button>
          ))}
        </div>

        {tab === "emojis" ? (
          <div className="icon-picker-pills icon-picker-subpills" role="group" aria-label="Emoji categories">
            <button
              type="button"
              className={`icon-picker-pill icon-picker-pill-sm${emojiCategory === "all" ? " active" : ""}`}
              aria-pressed={emojiCategory === "all"}
              onClick={() => setEmojiCategory("all")}
            >
              All <span className="icon-picker-count">{EMOJI_ITEMS.length}</span>
            </button>
            {EMOJI_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                className={`icon-picker-pill icon-picker-pill-sm${emojiCategory === category.id ? " active" : ""}`}
                aria-pressed={emojiCategory === category.id}
                onClick={() => setEmojiCategory(category.id)}
              >
                {category.label} <span className="icon-picker-count">{category.items.length}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="icon-picker-colors" role="group" aria-label="Icon color">
            {COLORS.map((color) => (
              <button
                key={color.value ?? "original"}
                type="button"
                className={`icon-picker-swatch${color.value === null ? " original" : ""}${
                  tint === color.value ? " active" : ""
                }`}
                style={color.value ? { backgroundColor: color.value } : undefined}
                aria-label={color.label}
                aria-pressed={tint === color.value}
                title={color.label}
                onClick={() => selectColor(color.value)}
              />
            ))}
          </div>
        )}

        <div className="icon-picker-grid" role="group" aria-label="Available icons">
          {tab === "workspace" ? (
            workspaceEmojiResults.length === 0 ? (
              <div className="icon-picker-empty">
                <Icon name="sparkles" size={20} />
                <span>
                  {workspaceEmojis.length === 0
                    ? "No custom emojis yet. Add them in Settings -> Emoji."
                    : "No workspace emojis match your search."}
                </span>
              </div>
            ) : (
              workspaceEmojiResults.map((emoji) => {
                const icon = encodeCustomIcon(emoji.fileId);
                const selected = parsedDraft.kind === "custom" && parsedDraft.customFileId === emoji.fileId;
                return (
                  <button
                    key={emoji.id}
                    type="button"
                    className={`icon-picker-cell emoji${selected ? " selected" : ""}`}
                    aria-label={`Select workspace emoji ${emoji.name}`}
                    aria-pressed={selected}
                    title={`:${emoji.name}:`}
                    onClick={() => {
                      setDraft(icon);
                      setCustomName(emoji.name);
                    }}
                    onDoubleClick={() => {
                      setDraft(icon);
                      setCustomName(emoji.name);
                      void Promise.resolve(props.onSelect(icon)).finally(() => props.onClose());
                    }}
                  >
                    <PageIcon icon={icon} size={26} emojiLabel={emoji.name} />
                  </button>
                );
              })
            )
          ) : tab === "emojis" ? (
            empty ? (
              <div className="icon-picker-empty">
                <Icon name="search" size={20} />
                <span>No icons found for “{query}”.</span>
              </div>
            ) : (
              <>
                {customEmojiInEmojiTab.map((emoji) => {
                  const icon = encodeCustomIcon(emoji.fileId);
                  const selected = parsedDraft.kind === "custom" && parsedDraft.customFileId === emoji.fileId;
                  return (
                    <button
                      key={`workspace:${emoji.id}`}
                      type="button"
                      className={`icon-picker-cell emoji${selected ? " selected" : ""}`}
                      aria-label={`Select workspace emoji ${emoji.name}`}
                      aria-pressed={selected}
                      title={`:${emoji.name}:`}
                      onClick={() => {
                        setDraft(icon);
                        setCustomName(emoji.name);
                      }}
                      onDoubleClick={() => {
                        setDraft(icon);
                        setCustomName(emoji.name);
                        void Promise.resolve(props.onSelect(icon)).finally(() => props.onClose());
                      }}
                    >
                      <PageIcon icon={icon} size={26} emojiLabel={emoji.name} />
                    </button>
                  );
                })}
                {emojiResults.map(({ item }) => {
                  const selected = selectedEmoji === item.char;
                  return (
                    <button
                      key={`${item.categoryId}:${item.char}`}
                      type="button"
                      className={`icon-picker-cell emoji${selected ? " selected" : ""}`}
                      aria-label={`Select emoji ${item.name}`}
                      aria-pressed={selected}
                      title={item.name}
                      onClick={() => selectEmoji(item)}
                      onDoubleClick={() => {
                        selectEmoji(item);
                        void Promise.resolve(props.onSelect(`emoji:${item.char}`)).finally(() => props.onClose());
                      }}
                    >
                      <span className="icon-picker-emoji" aria-hidden="true">
                        {item.char}
                      </span>
                    </button>
                  );
                })}
              </>
            )
          ) : tab === "lume" ? (
            lumeResults.length === 0 ? (
              <div className="icon-picker-empty">
                <Icon name="search" size={20} />
                <span>No icons found for “{query}”.</span>
              </div>
            ) : (
              lumeResults.map((entry) => {
                const selected = parsedDraft.kind === "icon" && selectedIconName === entry.name;
                return (
                  <button
                    key={entry.name}
                    type="button"
                    className={`icon-picker-cell${selected ? " selected" : ""}`}
                    aria-label={`Select ${entry.label}`}
                    aria-pressed={selected}
                    title={entry.label}
                    onClick={() => selectLume(entry.name)}
                    onDoubleClick={() => {
                      selectLume(entry.name);
                      void Promise.resolve(props.onSelect(tint ? `${tint}|${entry.name}` : entry.name)).finally(() =>
                        props.onClose(),
                      );
                    }}
                  >
                    <PageIcon icon={tint ? `${tint}|${entry.name}` : entry.name} size={24} />
                  </button>
                );
              })
            )
          ) : catalogLoading && !brandCatalog ? (
            <div className="icon-picker-empty">
              <span>Loading icons…</span>
            </div>
          ) : catalogError && !brandCatalog ? (
            <div className="icon-picker-empty">
              <span>Could not load the brand icon catalog.</span>
              <button type="button" className="btn btn-sm" onClick={() => setCatalogReload((value) => value + 1)}>
                Retry
              </button>
            </div>
          ) : empty ? (
            <div className="icon-picker-empty">
              <Icon name="search" size={20} />
              <span>No icons found for “{query}”.</span>
            </div>
          ) : (
            <>
              {brandIconsVisible.map((icon) => {
                const selected = parsedDraft.kind === "brand" && selectedBrandUrl === icon.url;
                return (
                  <button
                    key={`${icon.source}:${icon.id}`}
                    type="button"
                    className={`icon-picker-cell brand${selected ? " selected" : ""}`}
                    aria-label={`Select ${icon.title}`}
                    aria-pressed={selected}
                    title={icon.title}
                    onClick={() => selectBrand(icon)}
                    onDoubleClick={() => {
                      selectBrand(icon);
                      void Promise.resolve(props.onSelect(encodeBrandIcon(icon.url, tint))).finally(() =>
                        props.onClose(),
                      );
                    }}
                  >
                    {uploading ? (
                      <span className="icon-picker-cell-loading" aria-hidden="true" />
                    ) : (
                      <img
                        src={brandIconProxyUrl(icon.url, tint)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                      />
                    )}
                  </button>
                );
              })}
              {remainingBrandIcons > 0 ? (
                <button
                  type="button"
                  className="icon-picker-more"
                  onClick={() => setBrandLimit((value) => value + BRAND_ICON_PAGE_SIZE)}
                >
                  Show more ({remainingBrandIcons} remaining)
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
