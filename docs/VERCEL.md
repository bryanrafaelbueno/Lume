# Deploy na Vercel (web/PWA) + API persistente

A Vercel é usada para hospedar o **web/PWA** (build Vite/Capacitor/PWA) e fazer proxy same-origin de `/api`, `/v1`, `/mcp`, `/scim`.
Como o Lume usa Fastify persistente, PostgreSQL com RLS, WebSocket/Yjs e workers in-process, a API precisa de host com processo persistente
(ex.: Railway/Fly.io/Render + Neon/Supabase PostgreSQL). A Vercel **não** suporta WebSocket persistente nem workers de longa duração em Functions.

## Configuração

1. `vercel.json` na raiz define `framework: vite`, build `@lume/web`, `outputDirectory: apps/web/dist`, rewrites SPA e proxy `/api/*` → `/api/proxy`.
2. `api/proxy.ts` é a Function serverless que encaminha para `LUME_API_ORIGIN`.
3. Environment Variables da Vercel:
   - `LUME_API_ORIGIN=https://api.<seu-dominio>` (Fastify persistente com `DATABASE_URL` PostgreSQL, `LUME_SIGNING_SECRET`, `LUME_PUBLIC_URL=https://<dominio>`, `LUME_WEB_ORIGIN=https://<dominio>`).
   - IA é opcional: `LUME_AI_PROVIDER=none` por padrão ou configurada pelo usuário em Configurações → IA (opcional) no workspace.
4. WebSocket `/ws`: no cliente, use `VITE_API_WS_ORIGIN=wss://api.<seu-dominio>` (ou proxy de borda compatível com WS); a Vercel Functions HTTP não mantém WS.
5. Deploy realizado: **https://notion-alt-alpha.vercel.app** (projeto `notion-alt`, produção; `vercel-deploy.log`). Configure `LUME_API_ORIGIN` para a API persistente.

## Verificação local

- `pnpm --filter @lume/web build` gera `apps/web/dist`.
- O proxy pode ser testado localmente com `LUME_API_ORIGIN=http://127.0.0.1:8787`.
- `vercel.json` validado; deploy de produção ativo na Vercel (`vercel-deploy.log`).
