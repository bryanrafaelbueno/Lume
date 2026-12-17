# Regras de design do Lume

1. **Ícones 100% SVG.** Nenhum ícone de interface pode ser caractere, emoji, seta unicode ou glifo de fonte. Use `<Icon name="…" />` / `<PageIcon />` de `apps/web/src/components/Icon.tsx` (SVG próprio, `currentColor`, 24×24). Emojis são permitidos apenas como conteúdo textual do usuário quando inevitável - nunca como chrome da UI.
2. **Minimalismo.** Prefira ícones de traço fino (1.75), sem cores saturadas nem excesso de pictogramas; ícones herdam a cor do texto.
3. **Paleta escura premium.** Tema padrão escuro profundo (`#0d0e10` canvas / `#111214` base / `#090a0b` caixas de digitação), superfícies com profundidade sutil, acento azul suave `#7aa2ff`.
4. **Cantos arredondados.** Raios consistentes: inputs/botões 8-10px, cards/toolbar 12-14px, modais 18px.
5. **Feedback.** Estados de foco com anel suave, hover discreto, contraste WCAG 2.2 AA; nada de sombras duras ou brilho neon.
6. **Enforcement.** `pnpm check:icons` (CI) falha se detectar ícones em caractere/emoji fora do catálogo.
