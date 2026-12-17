# Lume design rules

1. **100% SVG icons.** No interface icon may be a character, emoji, Unicode arrow or font glyph. Use `<Icon name="…" />` / `<PageIcon />` from `apps/web/src/components/Icon.tsx` (our own SVG, `currentColor`, 24x24). Emojis are allowed only as user textual content when unavoidable - never as UI chrome.
2. **Minimalism.** Prefer thin-stroke icons (1.75), no saturated colors or excess pictograms; icons inherit the text color.
3. **Premium dark palette.** Default deep dark theme (`#0d0e10` canvas / `#111214` base / `#090a0b` typing boxes), surfaces with subtle depth, soft blue accent `#7aa2ff`.
4. **Rounded corners.** Consistent radii: inputs/buttons 8-10px, cards/toolbar 12-14px, modals 18px.
5. **Feedback.** Focus states with a soft ring, discreet hover, WCAG 2.2 AA contrast; no hard shadows or neon glow.
6. **Enforcement.** `pnpm check:icons` (CI) fails if it detects character/emoji icons outside the catalog.
