# Lume design rules

1. **100% SVG icons.** No interface icon may be a character, emoji, Unicode arrow or font glyph. Use `<Icon name="…" />` / `<PageIcon />` from `apps/web/src/components/Icon.tsx` (our own SVG, `currentColor`, 24x24). Emojis are allowed only as user textual content when unavoidable - never as UI chrome.
2. **Minimalism.** Prefer thin-stroke icons (1.75), no saturated colors or excess pictograms; icons inherit the text color.
3. **Premium dark palette.** Default deep dark theme (`#0d0e10` canvas / `#111214` base / `#090a0b` typing boxes), surfaces with subtle depth, soft blue accent `#7aa2ff`.
4. **Rounded corners.** Consistent radii: inputs/buttons 8-10px, cards/toolbar 12-14px, modals 18px.
5. **Feedback.** Focus states with a soft ring, discreet hover, WCAG 2.2 AA contrast; no hard shadows or neon glow.
6. **No browser-default controls.** Never ship an input, textarea, select, button, checkbox, file input, scrollbar or any form control with browser default appearance. Style every control with Lume's design system (`.input`, `.textarea`, `SelectMenu`, `StatusPillSelect`, `DateField`, `DateTimeField`, `MultiSelectCell`, `ConnectorCell`, `ConfirmDialog`, `DialogProvider`), including typography, border, radius, background, hover/focus ring and disabled states. Native `<select>`, native date/time inputs, `window.confirm`/`window.prompt`, default textarea resize grips and unstyled scrollbars are forbidden. New textareas must set `appearance: none`, disable the native resize grip and match the site's typography and focus ring.
7. **Enforcement.** `pnpm check:icons` (CI) fails if it detects character/emoji icons outside the catalog; `pnpm check:text` fails on AI dashes; visual audits must verify that no control looks like a browser default.
