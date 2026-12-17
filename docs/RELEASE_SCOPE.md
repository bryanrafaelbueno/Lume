# Escopo de verificação da release v1.0.0

- Todos os 156 `VFY-TC` possuem evidência automatizada/local rastreável em `docs/traceability.md` (69 P0/P1/P2).
- **Fora do escopo acordado:** builds iOS/Android, pentest externo de equipe, credenciais live de terceiros, campo físico de leitores de tela, ambiente multi-região/autoscaling oficial e soak contínuo de 24h em infraestrutura dedicada.
- **Evidências locais fortes:** 114 testes Vitest, 25 E2E Playwright/axe, PostgreSQL 19 real + RLS, PITR PostgreSQL 18, Docker Compose up/seed/login, k6 carga/stress, Lighthouse desktop/mobile, SAST/DAST locais, `pnpm audit` 0 vulnerabilidades, Electron Linux build/smoke, Yjs CRDT backend+editor.
- **Deploy:** web/PWA + API HTTP na Vercel (`https://lume-workspace.vercel.app`) com PostgreSQL Neon persistente; WebSocket/workers/uploads persistentes exigem host dedicado (ver `docs/VERCEL.md`).
