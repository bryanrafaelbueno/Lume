import { useMemo, useState } from "react";
import emojiData from "../iconEmojis.json";
import { ICON_NAMES, Icon, type IconName, PageIcon, parsePageIcon } from "./Icon";
import { Modal } from "./ui";

type IconCategoryId = "basic" | "media" | "data" | "work" | "people" | "security" | "tech";
type PickerTabId = "all" | IconCategoryId | "emojis";

interface EmojiItem {
  char: string;
  name: string;
  keywords: string;
  categoryId: string;
  categoryLabel: string;
}

const EMOJI_CATEGORIES = emojiData.categories as Array<{
  id: string;
  label: string;
  items: Array<{ char: string; name: string; keywords: string }>;
}>;

const ICON_CATEGORY_LABELS: Record<IconCategoryId, string> = {
  basic: "Basic",
  media: "Media",
  data: "Data",
  work: "Work",
  people: "People",
  security: "Security",
  tech: "Tech",
};

const ICON_GROUPS: Record<IconCategoryId, IconName[]> = {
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

const COLORS: Array<{ value: string | null; label: string }> = [
  { value: null, label: "Default color" },
  { value: "#f8fafc", label: "White" },
  { value: "#f87171", label: "Red" },
  { value: "#fb923c", label: "Orange" },
  { value: "#fbbf24", label: "Yellow" },
  { value: "#4ade80", label: "Green" },
  { value: "#2dd4bf", label: "Mint" },
  { value: "#38bdf8", label: "Cyan" },
  { value: "#7aa2ff", label: "Blue" },
  { value: "#a78bfa", label: "Purple" },
  { value: "#f472b6", label: "Pink" },
  { value: "#94a3b8", label: "Gray" },
];

const EMOJI_ITEMS: EmojiItem[] = EMOJI_CATEGORIES.flatMap((category) =>
  category.items.map((item) => ({
    ...item,
    categoryId: category.id,
    categoryLabel: category.label,
  })),
);

const EMOJI_BY_CHAR = new Map(EMOJI_ITEMS.map((item) => [item.char, item]));

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const ICON_ENTRIES = ICON_NAMES.filter((name) => name !== "lume")
  .map((name) => {
    const category =
      (Object.keys(ICON_GROUPS) as IconCategoryId[]).find((id) => ICON_GROUPS[id].includes(name)) ?? "basic";
    const label = ICON_KEYWORDS[name]?.split(" ")[0] ?? name.replace(/-/g, " ");
    return {
      name,
      category,
      label,
      search: normalize(`${name.replace(/-/g, " ")} ${label} ${ICON_KEYWORDS[name] ?? ""}`),
    };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const EMOJI_SEARCH = EMOJI_ITEMS.map((item) => ({
  item,
  search: normalize(`${item.name} ${item.keywords} ${item.categoryLabel}`),
}));

export function IconPicker(props: {
  value?: string | null;
  title?: string;
  onSelect: (value: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const initial = useMemo(() => parsePageIcon(props.value), [props.value]);
  const [draft, setDraft] = useState<string>(() => (props.value?.trim() ? props.value : "file-text"));
  const [tint, setTint] = useState<string | null>(initial.tint);
  const [tab, setTab] = useState<PickerTabId>(initial.kind === "emoji" ? "emojis" : "all");
  const [emojiCategory, setEmojiCategory] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [applying, setApplying] = useState(false);

  const parsedDraft = parsePageIcon(draft);
  const normalizedQuery = normalize(query);

  const iconResults = useMemo(
    () =>
      ICON_ENTRIES.filter((entry) => {
        if (tab !== "all" && tab !== "emojis" && entry.category !== tab) return false;
        if (tab === "emojis") return false;
        return !normalizedQuery || entry.search.includes(normalizedQuery);
      }),
    [tab, normalizedQuery],
  );

  const emojiResults = useMemo(
    () =>
      EMOJI_SEARCH.filter(({ item, search }) => {
        if (tab !== "all" && tab !== "emojis") return false;
        if (tab === "emojis" && emojiCategory !== "all" && item.categoryId !== emojiCategory) return false;
        return !normalizedQuery || search.includes(normalizedQuery);
      }),
    [tab, emojiCategory, normalizedQuery],
  );

  const totalCount = ICON_ENTRIES.length + EMOJI_ITEMS.length;
  const tabs: Array<{ id: PickerTabId; label: string; count: number }> = [
    { id: "all", label: "All", count: totalCount },
    ...(Object.keys(ICON_GROUPS) as IconCategoryId[]).map((id) => ({
      id,
      label: ICON_CATEGORY_LABELS[id],
      count: ICON_ENTRIES.filter((entry) => entry.category === id).length,
    })),
    { id: "emojis", label: "Emojis", count: EMOJI_ITEMS.length },
  ];

  const selectedIconName = parsedDraft.kind === "icon" ? parsedDraft.name : null;
  const selectedEmoji = parsedDraft.kind === "emoji" ? parsedDraft.emoji : null;
  const previewLabel =
    parsedDraft.kind === "emoji"
      ? (EMOJI_BY_CHAR.get(parsedDraft.emoji ?? "")?.name ?? parsedDraft.emoji ?? "Emoji")
      : (ICON_KEYWORDS[parsedDraft.name ?? "file-text"]?.split(" ")[0] ?? parsedDraft.name ?? "file-text");

  function selectIcon(name: IconName) {
    setDraft(tint ? `${tint}|${name}` : name);
  }

  function selectEmoji(item: EmojiItem) {
    setDraft(`emoji:${item.char}`);
  }

  function selectColor(value: string | null) {
    setTint(value);
    if (parsedDraft.kind === "icon" && parsedDraft.name) {
      setDraft(value ? `${value}|${parsedDraft.name}` : parsedDraft.name);
    }
  }

  function applySelection() {
    if (applying) return;
    setApplying(true);
    void Promise.resolve(props.onSelect(draft || "file-text")).finally(() => props.onClose());
  }

  const empty = iconResults.length === 0 && emojiResults.length === 0;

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
            autoFocus
          />
          {query ? (
            <button type="button" className="icon-picker-clear" aria-label="Clear search" onClick={() => setQuery("")}>
              <Icon name="x" size={13} />
            </button>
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
              {item.label} <span className="icon-picker-count">{item.count}</span>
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
                key={color.value ?? "auto"}
                type="button"
                className={`icon-picker-swatch${color.value === null ? " auto" : ""}${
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
          {empty ? (
            <div className="icon-picker-empty">
              <Icon name="search" size={20} />
              <span>No icons found for “{query}”.</span>
            </div>
          ) : (
            <>
              {iconResults.map((entry) => {
                const selected = parsedDraft.kind === "icon" && selectedIconName === entry.name;
                return (
                  <button
                    key={entry.name}
                    type="button"
                    className={`icon-picker-cell${selected ? " selected" : ""}`}
                    aria-label={`Select ${entry.label}`}
                    aria-pressed={selected}
                    title={entry.label}
                    onClick={() => selectIcon(entry.name)}
                    onDoubleClick={() => {
                      selectIcon(entry.name);
                      void Promise.resolve(props.onSelect(tint ? `${tint}|${entry.name}` : entry.name)).finally(() =>
                        props.onClose(),
                      );
                    }}
                  >
                    <PageIcon icon={tint ? `${tint}|${entry.name}` : entry.name} size={22} />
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
                    title={`${item.name}`}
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
          )}
        </div>
      </div>
    </Modal>
  );
}
