import { type CSSProperties, type ReactNode, useId } from "react";

/**
 * Project rule: no UI icon may be rendered as a character/emoji.
 * All interface icons are custom SVGs (or derived from this catalog),
 * using `currentColor` to follow the theme with consistent sizing.
 */
const ICONS = {
  lume: (
    <>
      <path d="M8 4.5v15h8" strokeWidth="2.4" />
      <path
        d="M15.5 5.2l.55 1.25 1.25.55-1.25.55-.55 1.25-.55-1.25-1.25-.55 1.25-.55z"
        fill="currentColor"
        stroke="none"
      />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
    </>
  ),
  moon: <path d="M20 14.2A8.5 8.5 0 0 1 9.8 4a8.5 8.5 0 1 0 10.2 10.2z" />,
  monitor: (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8.5 20h7M12 16.5V20" />
    </>
  ),
  contrast: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
    </>
  ),
  "chevron-down": <path d="M6 9.5l6 6 6-6" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.6 3.8 5.4 3.8 8.5s-1.3 5.9-3.8 8.5c-2.5-2.6-3.8-5.4-3.8-8.5S9.5 6.1 12 3.5z" />
    </>
  ),
  "chevron-right": <path d="M9.5 6l6 6-6 6" />,
  "chevron-left": <path d="M14.5 6l-6 6 6 6" />,
  "arrow-up": <path d="M12 19V5M6.5 10.5L12 5l5.5 5.5" />,
  "arrow-down": <path d="M12 5v14M6.5 13.5L12 19l5.5-5.5" />,
  "arrow-left": <path d="M19 12H5M10.5 6.5L5 12l5.5 5.5" />,
  "arrow-right": <path d="M5 12h14M13.5 6.5L19 12l-5.5 5.5" />,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  "check-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.7 2.7L16 9.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M15.5 15.5L20 20" />
    </>
  ),
  home: (
    <>
      <path d="M4.5 10.5L12 4.2l7.5 6.3" />
      <path d="M6.5 9.5v9.5h11V9.5" />
      <path d="M10 19v-5.5h4V19" />
    </>
  ),
  inbox: (
    <>
      <path d="M4 5.5h16v13H4z" />
      <path d="M4 13h4l1.5 2h5L16 13h4" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  history: (
    <>
      <path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.6" />
      <path d="M4 4.5v4.1h4.1M12 7.8V12l2.8 1.8" />
    </>
  ),
  sparkles: (
    <>
      <path d="M12 3.5l1.7 4.5 4.5 1.7-4.5 1.7L12 16l-1.7-4.6L5.8 9.7l4.5-1.7z" />
      <path d="M18.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
    </>
  ),
  file: (
    <>
      <path d="M6.5 3.5h7L18 8v12.5H6.5z" />
      <path d="M13.5 3.5V8H18" />
    </>
  ),
  "file-text": (
    <>
      <path d="M6.5 3.5h7L18 8v12.5H6.5z" />
      <path d="M13.5 3.5V8H18M9 12h6M9 15.5h6" />
    </>
  ),
  folder: <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v8.8h-17z" />,
  library: (
    <>
      <path d="M4 5h4v14H4zM10 5h4v14h-4zM15.5 6.2l3.8-1 2.7 13.6-3.8 1z" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.8" rx="7.5" ry="3" />
      <path d="M4.5 5.8v6.2c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V5.8" />
      <path d="M4.5 12v6.2c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V12" />
    </>
  ),
  table: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15" />
    </>
  ),
  board: (
    <>
      <rect x="3.5" y="4.5" width="5" height="15" rx="1.5" />
      <rect x="9.5" y="4.5" width="5" height="10" rx="1.5" />
      <rect x="15.5" y="4.5" width="5" height="12" rx="1.5" />
    </>
  ),
  gallery: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M4.5 17l4.5-4 3 2.5 2.5-2 5 4" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="M4.5 17l4.5-4 3 2.5 2.5-2 5 4" />
    </>
  ),
  list: <path d="M8.5 6.5h11M8.5 12h11M8.5 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  "bar-chart": <path d="M4.5 19.5V4.5M4.5 19.5h15M8 16v-5M12 16V8M16 16v-3" />,
  "trending-up": <path d="M4 16l5-5 3.5 3.5L20 7M15 7h5v5" />,
  "map-pin": (
    <>
      <path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0c0 5.4 6.5 11 6.5 11z" />
      <circle cx="12" cy="10" r="2.2" />
    </>
  ),
  dashboard: (
    <>
      <rect x="3.5" y="4" width="7.5" height="7" rx="1.6" />
      <rect x="13" y="4" width="7.5" height="4.5" rx="1.6" />
      <rect x="3.5" y="13" width="7.5" height="7" rx="1.6" />
      <rect x="13" y="10.5" width="7.5" height="9.5" rx="1.6" />
    </>
  ),
  form: (
    <>
      <rect x="4.5" y="3.5" width="15" height="17" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </>
  ),
  "layout-template": (
    <>
      <rect x="3.5" y="4" width="17" height="6" rx="1.5" />
      <rect x="3.5" y="13" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  clipboard: (
    <>
      <rect x="5.5" y="5" width="13" height="15.5" rx="2" />
      <path d="M9 5V3.8h6V5M9 10h6M9 14h6" />
    </>
  ),
  puzzle: (
    <path d="M9.2 4.5a2 2 0 1 1 3.8.9l1.5-.1v3.2a2 2 0 1 1 .1 3.8v2.2h-3a2 2 0 1 1-3.8.1H5V9.3h3.1a2 2 0 0 1 1.1-4.8z" />
  ),
  zap: <path d="M13.2 3L5.5 13.2h6L9.8 21l8.2-11h-6.2z" />,
  trash: (
    <>
      <path d="M4.5 7h15M9 7V4.5h6V7M6.5 7l.8 12.5h9.4L17.5 7M10 10.5v6M14 10.5v6" />
    </>
  ),
  settings: (
    <>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  shield: <path d="M12 3.5l7.5 2.6v5.7c0 4.3-3.1 7.7-7.5 9.2-4.4-1.5-7.5-4.9-7.5-9.2V6.1z" />,
  code: <path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15" />,
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.3 0 2-.8 2-1.8 0-.7-.4-1.2-.4-1.9 0-.8.7-1.5 1.6-1.5h1.8a4.3 4.3 0 0 0 4.3-4.3c0-4.1-4.1-7.5-9.3-7.5z" />
      <circle cx="7.8" cy="11.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="10.3" cy="7.8" r="1" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="7.7" r="1" fill="currentColor" stroke="none" />
      <circle cx="17.3" cy="11.2" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  highlight: (
    <>
      <path d="M8.5 14.5l-3.5 3 1-4.5 8-8a2.1 2.1 0 0 1 3 3z" />
      <path d="M11 7.5l4.5 4.5M5 20h14" />
    </>
  ),
  "log-out": <path d="M10 4.5H5v15h5M14.5 8l4 4-4 4M8.5 12h10" />,
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 7.5-2M12 14.5v2" />
    </>
  ),
  "wifi-off": (
    <>
      <path d="M3.5 9.2a13 13 0 0 1 17 0M6.6 12.5a8.5 8.5 0 0 1 10.8 0M9.6 15.8a4 4 0 0 1 4.8 0M12 19.2h.01M3.5 3.5l17 17" />
    </>
  ),
  "message-circle": (
    <path d="M20 11.6a7.6 7.6 0 0 1-8 7.2 8.6 8.6 0 0 1-3.4-.7L4 19.5l1.4-4.1a6.9 6.9 0 0 1-1-3.5 7.6 7.6 0 0 1 7.6-7.2 7.6 7.6 0 0 1 8 6.9z" />
  ),
  link: (
    <>
      <path d="M10 13.5a4 4 0 0 0 5.6.2l2.3-2.3a4 4 0 0 0-5.6-5.6l-1.2 1.2" />
      <path d="M14 10.5a4 4 0 0 0-5.6-.2l-2.3 2.3a4 4 0 0 0 5.6 5.6l1.2-1.2" />
    </>
  ),
  "external-link": (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18 13.5V20H4V6h6.5" />
    </>
  ),
  bell: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  "bell-off": (
    <>
      <path d="M8.2 6.4A6 6 0 0 1 18 11v5.5l1.5 2H7M6 11v5.5l-1.5 2M10 20.5a2.2 2.2 0 0 0 4 0M3.5 3.5l17 17" />
    </>
  ),
  star: <path d="M12 3.7l2.6 5.3 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.8l5.9-.8z" />,
  "star-filled": (
    <path d="M12 3.7l2.6 5.3 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.5 9.8l5.9-.8z" fill="currentColor" />
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19.5a5.5 5.5 0 0 1 11 0M15.5 6a3 3 0 0 1 0 5.8M17 14.6a5 5 0 0 1 3.5 4.9" />
    </>
  ),
  plug: (
    <>
      <path d="M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21" />
    </>
  ),
  paperclip: (
    <path d="M20 11.5l-8.3 8.3a5 5 0 0 1-7.1-7.1l8.4-8.4a3.4 3.4 0 0 1 4.8 4.8l-8.3 8.3a1.8 1.8 0 0 1-2.6-2.6l7.6-7.6" />
  ),
  play: <path d="M8 5.5l10 6.5-10 6.5z" />,
  upload: <path d="M12 16V4.5M7.5 9L12 4.5 16.5 9M4.5 15v4.5h15V15" />,
  download: <path d="M12 4.5V16M7.5 11.5L12 16l4.5-4.5M4.5 15v4.5h15V15" />,
  menu: <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />,
  "more-horizontal": (
    <>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  "more-vertical": (
    <>
      <circle cx="12" cy="5.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="18.5" r="1.3" fill="currentColor" stroke="none" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  send: <path d="M20.5 3.5L9.5 14.5M20.5 3.5L14 20.5l-4.5-6-6-4.5z" />,
  "alert-triangle": (
    <>
      <path d="M12 4L2.8 19.5h18.4z" />
      <path d="M12 9.5v4.5M12 16.8h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 7.8h.01" />
    </>
  ),
  lightbulb: (
    <>
      <path d="M8.5 15.5a6 6 0 1 1 7 0c-.7.6-1 1.3-1 2.2H9.5c0-.9-.3-1.6-1-2.2z" />
      <path d="M9.7 20.5h4.6M10.3 17.7h3.4" />
    </>
  ),
  rocket: (
    <>
      <path d="M14 4.5c2.8 0 5.5 1 5.5 1s1 2.7 0 5.5c-.8 2.3-4 5.5-5.7 7l-4.3-4.3c1.5-1.7 4.7-4.9 7-5.7" />
      <path d="M9.5 13.7l-3.3-.4-.9 3.2 3.4 1 1 3.4 3.2-.9-.4-3.3M8.5 15.5l-4-4" />
    </>
  ),
  wrench: (
    <path d="M14.5 6.2a4.5 4.5 0 0 0-5.8 5.8L3.5 17.2a2.1 2.1 0 1 0 3 3l5.2-5.2a4.5 4.5 0 0 0 5.8-5.8l-2.7 2.7-2.6-.6-.6-2.6z" />
  ),
  scissors: (
    <>
      <circle cx="6" cy="7" r="2.4" />
      <circle cx="6" cy="17" r="2.4" />
      <path d="M8.2 8.2L20 17M8.2 15.8L20 7" />
    </>
  ),
  hand: (
    <path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V10M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5.5a1.5 1.5 0 0 1 3 0V13M17 12.5a1.5 1.5 0 0 1 3 0v2.8c0 3.4-2.5 5.7-5.8 5.7h-2.3c-2.8 0-4.4-1.6-5.8-4.4L4.8 13a1.6 1.6 0 0 1 2.7-1.7L8.8 13" />
  ),
  bot: (
    <>
      <rect x="4" y="7" width="16" height="12" rx="3" />
      <path d="M12 3.5V7M9 12.5h.01M15 12.5h.01M9.5 16h5" />
    </>
  ),
  "thumbs-up": (
    <>
      <path d="M7.5 10.5l3.3-6a1.6 1.6 0 0 1 3 1v3.5h4.6a2 2 0 0 1 2 2.3l-1 5.2a2.3 2.3 0 0 1-2.2 1.8H7.5" />
      <rect x="3.5" y="10.5" width="4" height="9" rx="1" />
    </>
  ),
  heart: <path d="M12 20s-7.5-4.3-7.5-9.6A4.4 4.4 0 0 1 12 7.5a4.4 4.4 0 0 1 7.5 2.9C19.5 15.7 12 20 12 20z" />,
  smile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.2 14.1c.9 1.4 2.2 2.1 3.8 2.1s2.9-.7 3.8-2.1M9 9.4h.01M15 9.4h.01" />
    </>
  ),
  building: (
    <>
      <path d="M4 20h16M6 20V5.5A1.5 1.5 0 0 1 7.5 4h9A1.5 1.5 0 0 1 18 5.5V20M9.5 8h.01M14.5 8h.01M9.5 11.5h.01M14.5 11.5h.01M10 20v-3.5h4V20" />
    </>
  ),
  "user-plus": (
    <>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3.5 20c.5-3.2 3-5 6.5-5s6 1.8 6.5 5M19 8v6M16 11h6" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8.5-8.5M16 7l2.5 2.5M13.5 9.5L16 12" />
    </>
  ),
  "party-popper": (
    <>
      <path d="M4 20l4.5-11.5L15.5 15z" />
      <path d="M13 9l1.5-3M16 11l3-1.5M15 5l1-2M19 9l2-1M17 15l2 1" />
    </>
  ),
  grip: (
    <>
      <circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  duplicate: (
    <>
      <rect x="8" y="8" width="11.5" height="11.5" rx="2" />
      <path d="M16 8V6.5a2 2 0 0 0-2-2H6.5a2 2 0 0 0-2 2V14a2 2 0 0 0 2 2H8" />
    </>
  ),
  "panel-left": (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15" />
    </>
  ),
  command: (
    <path d="M9 9V6.5A2.5 2.5 0 1 0 6.5 9H9zm0 0h6m-6 0v6m6-6V6.5A2.5 2.5 0 1 1 17.5 9H15zm0 0v6m0 0h2.5a2.5 2.5 0 1 1-2.5 2.5V15zm0 0H9m0 0v2.5A2.5 2.5 0 1 1 6.5 15H9z" />
  ),
  type: <path d="M5 6h14M12 6v13M8.5 19h7" />,
  pencil: (
    <>
      <path d="M4.5 19.5l4.2-1L19.3 7.9a2.1 2.1 0 0 0 0-3l-.2-.2a2.1 2.1 0 0 0-3 0L5.5 15.3l-1 4.2z" />
      <path d="M13.8 6.4l3.8 3.8" />
    </>
  ),
  "align-left": <path d="M4 6h16M4 10h10M4 14h16M4 18h10" />,
  "align-center": <path d="M4 6h16M7 10h10M4 14h16M7 18h10" />,
  "align-right": <path d="M4 6h16M10 10h10M4 14h16M10 18h10" />,
  hash: <path d="M9.5 4.5l-1.5 15M16 4.5l-1.5 15M4.5 9.5h15M4 14.5h15" />,
  "circle-dot": (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  mail: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" />
      <path d="M4.5 7.5l7.5 5.5 7.5-5.5" />
    </>
  ),
  phone: (
    <path d="M7.2 3.8h3l1.4 3.8-1.9 1.4a11.5 11.5 0 0 0 5.3 5.3l1.4-1.9 3.8 1.4v3a2 2 0 0 1-2.2 2A16.3 16.3 0 0 1 5.2 6a2 2 0 0 1 2-2.2z" />
  ),
  archive: (
    <>
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5" />
      <path d="M5 9v10.5h14V9M9.5 13h5" />
    </>
  ),
  refresh: <path d="M19.5 8.5V4.5h-4M4.5 15.5v4h4M19 9a7.5 7.5 0 0 0-13-2.5L4.5 8.5M5 15a7.5 7.5 0 0 0 13 2.5l1.5-2" />,
  help: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.3a2.5 2.5 0 1 1 4.2 1.9c-.9.7-1.8 1.2-1.8 2.5M12 16.8h.01" />
    </>
  ),
  "heading-1": (
    <>
      <path d="M4.5 6v12M11.5 6v12M4.5 12h7" />
      <path d="M15.5 10l2-1.5V18" />
    </>
  ),
  "heading-2": (
    <>
      <path d="M4.5 6v12M10.5 6v12M4.5 12h6" />
      <path d="M14.5 10.2a2 2 0 1 1 3.4 1.4L14.5 16h4.2" />
    </>
  ),
  "heading-3": (
    <>
      <path d="M4.5 6v12M10.5 6v12M4.5 12h6" />
      <path d="M14.5 9h4l-2.2 3a2.3 2.3 0 1 1-1.7 4" />
    </>
  ),
  "heading-4": (
    <>
      <path d="M4 6v12M9.5 6v12M4 12h5.5" />
      <path d="M14.5 6.5l4 6.5M18.5 6.5l-4 6.5M14 18h5" />
    </>
  ),
  "numbered-list": (
    <>
      <path d="M4.2 5.8h1v3.1M3.6 14.8c0-1.3 1.9-1.2 1.9-.2 0 .8-1.9 1.3-1.9 2.1h2.1" />
      <path d="M9.5 7h10.5M9.5 12h10.5M9.5 17h10.5" />
    </>
  ),
  "todo-list": (
    <>
      <rect x="3.5" y="4.5" width="5" height="5" rx="1.2" />
      <path d="M4.7 7l1 1 1.6-1.8M11.5 7H20M3.5 14h5M11.5 14H20M3.5 18h5M11.5 18H20" />
    </>
  ),
  "toggle-list": <path d="M4.5 8l3 2.5-3 2.5M11 10.5h8.5M4.5 16.5h.01M9.5 16.5h10M4.5 19.5h.01M9.5 19.5h10" />,
  quote: <path d="M5 8h4.5v4.5H6.5c0 2 .7 3.1 2.3 3.8M14 8h4.5v4.5h-3c0 2 .7 3.1 2.3 3.8" />,
  sigma: <path d="M17.5 6.5H6.5l5.5 5.5-5.5 5.5h11" />,
  sliders: (
    <>
      <path d="M4 7h7M15 7h5M4 17h3M11 17h9" />
      <circle cx="13" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  columns: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M12 4.5v15" />
    </>
  ),
  tabs: (
    <>
      <rect x="3.5" y="7" width="17" height="12.5" rx="2" />
      <path d="M8 7V4.5h8V7M8 12h8M8 16h5" />
    </>
  ),
  synced: (
    <>
      <rect x="4.5" y="4.5" width="15" height="15" rx="2.5" />
      <path d="M9 9.5L7 11.5l2 2M15 14.5l2-2-2-2M7.2 11.5h9.6" />
    </>
  ),
  video: (
    <>
      <rect x="3.5" y="6" width="12" height="12" rx="2" />
      <path d="M15.5 10.5l5-3v9l-5-3z" />
    </>
  ),
  audio: <path d="M5 10v4M8.5 7v10M12 4.5v15M15.5 8.5v7M19 10.5v3" />,
  embed: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 9l-2.5 3 2.5 3M14.5 9l2.5 3-2.5 3" />
    </>
  ),
  bookmark: <path d="M6.5 4h11v16l-5.5-3.5L6.5 20z" />,
  toc: <path d="M5 6h14M8.5 12h10.5M8.5 18h8M4.5 12h.01M4.5 18h.01" />,
  breadcrumb: <path d="M5.5 7.5L10 12l-4.5 4.5M12.5 7.5L17 12l-4.5 4.5" />,
  button: (
    <>
      <rect x="3.5" y="8" width="17" height="8" rx="4" />
      <path d="M8.5 12h7" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof ICONS;

export const ICON_NAMES = Object.keys(ICONS) as IconName[];

export function isIconName(value: string | null | undefined): value is IconName {
  return Boolean(value && value in ICONS);
}

export function Icon(props: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const size = props.size ?? 16;
  return (
    <svg
      className={`lume-icon${props.className ? ` ${props.className}` : ""}`}
      style={props.style}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={props.strokeWidth ?? 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[props.name]}
    </svg>
  );
}

export function LumeLogo(props: { size?: number; className?: string; title?: string }) {
  const uid = useId().replace(/:/g, "");
  const size = props.size ?? 24;
  return (
    <svg
      className={`lume-logo${props.className ? ` ${props.className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 256 256"
      role={props.title ? "img" : undefined}
      aria-label={props.title}
      aria-hidden={props.title ? undefined : true}
      focusable="false"
    >
      {props.title ? <title>{props.title}</title> : null}
      <defs>
        <linearGradient id={`lume-l-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#58B0FF" />
          <stop offset="0.52" stopColor="#4E7BFF" />
          <stop offset="1" stopColor="#9B8CFF" />
        </linearGradient>
        <linearGradient id={`lume-s-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#AFCBFF" />
        </linearGradient>
      </defs>
      <path
        d="M116 48H70a38 38 0 0 0-38 38v100a38 38 0 0 0 38 38h156v-48a30 30 0 0 0-30-30h-80V48z"
        fill={`url(#lume-l-${uid})`}
      />
      <path
        d="M184 38c2.8 31 10.5 43.5 39 44.5-28.5 1-36.2 13.5-39 44.5-2.8-31-10.5-43.5-39-44.5 28.5-1 36.2-13.5 39-44.5z"
        fill={`url(#lume-s-${uid})`}
      />
    </svg>
  );
}

const PAGE_ICON_ALIASES: Record<string, IconName> = {
  "📄": "file-text",
  "📝": "form",
  "📋": "clipboard",
  "📁": "folder",
  "🗂️": "folder",
  "👋": "hand",
  "🚀": "rocket",
  "💡": "lightbulb",
  "📊": "bar-chart",
  "📈": "trending-up",
  "📉": "bar-chart",
  "🗺️": "map-pin",
  "📅": "calendar",
  "⏱️": "clock",
  "🖼️": "image",
  "🎨": "palette",
  "🔧": "wrench",
  "🛠️": "wrench",
  "✂️": "scissors",
  "🔒": "lock",
  "🔍": "search",
  "⚙️": "settings",
  "🧩": "puzzle",
  "⚡": "zap",
  "🗑️": "trash",
  "🛡️": "shield",
  "🧑‍💻": "code",
  "🤖": "bot",
  "🔌": "plug",
  "👥": "users",
  "⭐": "star-filled",
  "★": "star-filled",
  "✦": "sparkles",
  "✨": "sparkles",
  "🎉": "party-popper",
};

export function pageIconName(value: string | null | undefined): IconName {
  if (!value) return "file-text";
  if (isIconName(value)) return value;
  return PAGE_ICON_ALIASES[value] ?? "file-text";
}

export interface ParsedPageIcon {
  kind: "icon" | "emoji" | "brand" | "custom";
  name: IconName | null;
  emoji: string | null;
  brandUrl: string | null;
  tint: string | null;
  customFileId?: string | null;
}

export const CUSTOM_ICON_PREFIX = "custom:";

export function encodeCustomIcon(fileId: string): string {
  return `${CUSTOM_ICON_PREFIX}${fileId}`;
}

export const BRAND_ICON_PREFIX = "brand:";

export function encodeBrandIcon(url: string, color: string | null): string {
  return `${BRAND_ICON_PREFIX}${encodeURIComponent(url)}${color ? `|${color.toLowerCase()}` : ""}`;
}

function currentIconTheme(): "light" | "dark" {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function brandIconProxyUrl(url: string, color: string | null, theme = currentIconTheme()): string {
  const params = new URLSearchParams({ url });
  if (color) params.set("color", color);
  else params.set("theme", theme);
  return `/api/icons/svg?${params.toString()}`;
}

export function parsePageIcon(value: string | null | undefined): ParsedPageIcon {
  const raw = (value ?? "").trim();
  if (raw.startsWith(CUSTOM_ICON_PREFIX)) {
    const fileId = raw.slice(CUSTOM_ICON_PREFIX.length).trim();
    if (/^fil_[A-Za-z0-9]+$/.test(fileId)) {
      return { kind: "custom", name: null, emoji: null, brandUrl: null, tint: null, customFileId: fileId };
    }
    return { kind: "icon", name: "file-text", emoji: null, brandUrl: null, tint: null };
  }
  if (raw.startsWith(BRAND_ICON_PREFIX)) {
    const rest = raw.slice(BRAND_ICON_PREFIX.length);
    const separator = rest.lastIndexOf("|");
    const tint =
      separator > 0 && /^#[0-9a-fA-F]{6}$/.test(rest.slice(separator + 1))
        ? rest.slice(separator + 1).toLowerCase()
        : null;
    const encoded = tint ? rest.slice(0, separator) : rest;
    try {
      const brandUrl = decodeURIComponent(encoded).trim();
      if (brandUrl) return { kind: "brand", name: null, emoji: null, brandUrl, tint };
    } catch {
      // Invalid brand payload falls through to the default icon.
    }
    return { kind: "icon", name: "file-text", emoji: null, brandUrl: null, tint };
  }
  const tintMatch = /^#([0-9a-fA-F]{6})\|(.+)$/.exec(raw);
  const tint = tintMatch ? `#${tintMatch[1]!.toLowerCase()}` : null;
  const body = tintMatch ? tintMatch[2]!.trim() : raw;
  if (body.startsWith("emoji:")) {
    const emoji = body.slice(6).trim();
    if (emoji) return { kind: "emoji", name: null, emoji, brandUrl: null, tint };
    return { kind: "icon", name: "sparkles", emoji: null, brandUrl: null, tint };
  }
  if (isIconName(body)) return { kind: "icon", name: body, emoji: null, brandUrl: null, tint };
  if (body && PAGE_ICON_ALIASES[body])
    return { kind: "icon", name: PAGE_ICON_ALIASES[body]!, emoji: null, brandUrl: null, tint };
  return { kind: "icon", name: "file-text", emoji: null, brandUrl: null, tint };
}

export function PageIcon(props: { icon?: string | null; size?: number; className?: string; emojiLabel?: string }) {
  const parsed = parsePageIcon(props.icon);
  const className = `page-icon${props.className ? ` ${props.className}` : ""}`;
  if (parsed.kind === "emoji") {
    return (
      <span
        className={`${className} page-emoji`}
        style={{ fontSize: props.size ?? 16, lineHeight: 1 }}
        role={props.emojiLabel ? "img" : undefined}
        aria-label={props.emojiLabel}
        aria-hidden={props.emojiLabel ? undefined : true}
      >
        {parsed.emoji}
      </span>
    );
  }
  if (parsed.kind === "custom" && parsed.customFileId) {
    const size = props.size ?? 16;
    return (
      <img
        className={`${className} page-custom-icon`}
        src={`/api/icons/file/${encodeURIComponent(parsed.customFileId)}`}
        width={size}
        height={size}
        style={{ width: size, height: size, objectFit: "contain" }}
        alt={props.emojiLabel ?? ""}
        role={props.emojiLabel ? "img" : undefined}
        aria-hidden={props.emojiLabel ? undefined : true}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    );
  }
  if (parsed.kind === "brand" && parsed.brandUrl) {
    const size = props.size ?? 16;
    return (
      <img
        className={`${className} page-brand-icon`}
        src={brandIconProxyUrl(parsed.brandUrl, parsed.tint)}
        width={size}
        height={size}
        style={{ width: size, height: size, objectFit: "contain" }}
        alt={props.emojiLabel ?? ""}
        role={props.emojiLabel ? "img" : undefined}
        aria-hidden={props.emojiLabel ? undefined : true}
        loading="lazy"
        decoding="async"
        draggable={false}
      />
    );
  }
  return (
    <Icon
      name={parsed.name ?? "file-text"}
      size={props.size}
      className={className}
      style={parsed.tint ? { color: parsed.tint } : undefined}
    />
  );
}

export function ReactionIcon(props: { emoji: string; size?: number }) {
  const map: Record<string, IconName> = {
    "👍": "thumbs-up",
    "❤️": "heart",
    "❤": "heart",
    "🎉": "party-popper",
    "😀": "sparkles",
    "😍": "heart",
    "🚀": "rocket",
    "👀": "search",
  };
  return <Icon name={map[props.emoji] ?? "sparkles"} size={props.size ?? 14} />;
}

/** Canonical reaction values (stored as keys); rendering is always SVG. */
export const REACTION_EMOJIS = ["👍", "❤️", "🎉"] as const;
