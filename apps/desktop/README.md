# Lume Desktop

Wrapper Electron (open source) com janela nativa, menu/atalhos, deep links `lume://` e cache offline do shell web (service worker + cache de sessão do Chromium). O app web completo é carregado de `LUME_APP_URL` (padrão `https://lume.local/app`; em dev use `http://localhost:5173/app`).

## Comandos

```bash
cd apps/desktop
pnpm install
pnpm check        # valida sintaxe de main.cjs/preload.cjs
LUME_APP_URL=http://localhost:5173/app pnpm start
pnpm build:linux  # requer toolchain Electron no ambiente
pnpm build:win    # executar em Windows/CI com runner windows-latest
```
## Limitação de verificação

O ambiente Linux deste repositório não possui Electron/Xcode/Windows instalados; a validação executada é `node --check` e o pipeline de CI define builds por plataforma. O funcional é o mesmo app web (offline parcial via service worker/cache).
