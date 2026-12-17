# Lume Desktop (legacy, out of scope)

Lume is a web-only product. This folder is an optional legacy Electron wrapper kept for historical reference only and is not part of the supported product.

The wrapper loads the web app from `LUME_APP_URL` (default `https://lume.local/app`; for local development use `http://localhost:5173/app`) and provides a native window, menu/shortcuts, `lume://` deep links and offline cache of the web shell.

## Commands

```bash
cd apps/desktop
pnpm install
pnpm check        # validates syntax of main.cjs/preload.cjs
LUME_APP_URL=http://localhost:5173/app pnpm start
pnpm build:linux  # requires an Electron toolchain in the environment
pnpm build:win    # run on Windows or a CI runner with windows-latest
```

## Verification limitation

Desktop is not part of the supported web product; use the web app at https://lume-workspace.vercel.app.
