# ADR-0004 - Formula Engine próprio (parser + avaliador puro)

- Status: Aceito
- Decisão: lexer/parser recursivo descendente e avaliador em `packages/core/src/formula`, com avaliação preguiçosa de `if/ifs/?:/&&/||`, lambdas `current`/`index`, erros tipados (`E_*`), datas com fuso via `Intl`, limites de hops (2), data sources (10) e profundidade (15). O catálogo do blueprint lista 90 nomes nas tabelas §7.1-7.5 (o texto cita “88”); todos os 90 nomes listados foram implementados, além das 12 extensões propostas. `random()` permanece ausente.
- Consequências: motor determinístico e testável sem dependências; diferença de contagem 88 vs 90 documentada em `IMPLEMENTATION_NOTES.md`.
