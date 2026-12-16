# Lume Mobile

- **PWA instalável**: o build web inclui `manifest.webmanifest` e service worker (`/sw.js`) com shell offline e fila offline do editor.
- **Capacitor**: `capacitor.config.ts` aponta `webDir: dist`; após `pnpm --filter @lume/web build && pnpm --filter @lume/mobile build`, rode `npx cap add android` / `npx cap add ios` em ambiente com Android Studio/Xcode e `npx cap sync`.
- **Toque/entrada**: layout responsivo (breakpoints 480/768/1024/1280) e alvos de toque ≥ 36px.

## Verificação neste ambiente

Build PWA/mobile validado com `pnpm --filter @lume/mobile build`. Builds nativos Android/iOS ficam `BLOCKED` neste ambiente Linux sem Android SDK/Xcode; o pipeline de CI pode executá-los em runners dedicados.
