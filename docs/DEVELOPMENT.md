# Lume - guia de desenvolvimento

## Visão técnica

Monorepo pnpm + TypeScript estrito:

```
apps/
├── server/      Fastify 5 + PostgreSQL/PGlite, auth/CSRF/RLS, Yjs CRDT, Lume Mail, IA opcional, admin, API /v1, MCP
├── web/         React 19 + Vite 6 + Lume Design System (PWA, i18n pt-BR/en-US/es-ES)
├── desktop/     Electron (build Linux + smoke)
├── mobile/      PWA + configuração Capacitor
└── clipper/     Extensão Chrome Manifest V3
packages/
├── core/        domínio puro: permissões, blocos, fórmula, databases, busca, import/export
├── sdk/         SDK TypeScript
└── cli/         CLI `lume`
api/             OpenAPI 3.1 + proxy Vercel
infra/           migrações SQL reversíveis (0001 init, 0002 Yjs, 0003 Mail)
scripts/         validações OpenAPI, contraste, ícones SVG, texto, DR/PITR, captura
tests/e2e/       Playwright + axe + baseline visual
vercel.json      deploy web/PWA + proxy API
docker-compose.yml
```

## Comandos

```bash
pnpm lint            # Biome
pnpm check:icons     # proíbe ícones em caractere/emoji; tudo em SVG próprio
pnpm check:text      # proíbe travessões em-dash/en-dash em textos do projeto
pnpm typecheck       # TypeScript estrito em todo o monorepo
pnpm test            # 115 testes Vitest (core + integração/API/segurança/Yjs/mail)
pnpm test:e2e        # 26 testes Playwright + axe + visual
pnpm build           # web + server + SDK + CLI + mobile PWA + clipper
pnpm exec tsx scripts/validate-openapi.ts
pnpm exec tsx scripts/check-contrast.ts
pnpm exec tsx scripts/bench.ts
```

## Variáveis de ambiente

| Variável                                                 | Descrição                                                                                           |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                           | PostgreSQL; se omitido usa PGlite em `.data/pglite`                                                 |
| `PORT` / `HOST`                                          | porta e bind da API                                                                                 |
| `LUME_SIGNING_SECRET`                                    | segredo para criptografia de segredos, webhooks e URLs assinadas                                    |
| `LUME_PUBLIC_URL` / `LUME_WEB_ORIGIN`                    | URLs públicas de links, CORS e origem do WebSocket                                                  |
| `LUME_AI_PROVIDER`                                       | `none` (padrão), `openai`, `anthropic` ou `ollama`                                                  |
| `LUME_AI_API_KEY` / `LUME_AI_BASE_URL` / `LUME_AI_MODEL` | credenciais do provedor de IA (também configuráveis por workspace na UI)                            |
| `LUME_STORAGE_DRIVER`                                    | `local` (padrão) ou `s3` (MinIO/S3)                                                                 |
| `LUME_SEED_EMAIL` / `LUME_SEED_PASSWORD`                 | opcional: controla credenciais do seed local; se omitido gera senha aleatória e imprime no terminal |

A IA é opcional: sem provedor configurado os endpoints retornam `503 ai_not_configured`. O custo do provedor é do usuário; a plataforma não intermedeia billing nem créditos de IA.

## Verificação e release

- Evidências em `evidence/onda-5/v1.0.0-candidate` e `evidence/onda-5/e2e`.
- Release atual: `v1.0.0` (`156/156 VFY-TC`, Gates 1-7 aprovados no escopo ADR-0007).
- `docs/RELEASE_SCOPE.md`, `docs/CONFORMANCE_REPORT.md`, `docs/traceability.md`, `PLAN.md`, `HANDOFF.md`.
- Segurança: RLS PostgreSQL, SAST Semgrep 0 erros, DAST ZAP local 0 altas/críticas, `pnpm audit` 0 vulnerabilidades, CSP, `check:icons` e `check:text` no CI.

## Deploy

- Web/PWA + API HTTP: Vercel em `https://lume-workspace.vercel.app` usando Fastify empacotado em `api/proxy.js` e PostgreSQL Neon persistente via `DATABASE_URL` (ver `docs/VERCEL.md`).
- WebSocket/Yjs, workers in-process e uploads persistentes: usar host com processo persistente (Docker Compose ou Railway/Fly.io/Render) apontando o cliente para `VITE_API_WS_ORIGIN`.
- Docker: `docker compose up --build` (web `:8080`, API `:8787`, PostgreSQL, Redis, MinIO).
