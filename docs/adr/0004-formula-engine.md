# ADR-0004 - Own Formula Engine (parser + pure evaluator)

- Status: Accepted
- Decision: recursive descent lexer/parser and evaluator in `packages/core/src/formula`, with lazy evaluation of `if/ifs/?:/&&/||`, `current`/`index` lambdas, typed errors (`E_*`), timezone-aware dates via `Intl`, hop limits (2), data sources (10) and depth (15). The blueprint catalog lists 90 names in tables §7.1-7.5 (the text mentions "88"); all 90 listed names were implemented, plus the 12 proposed extensions. `random()` remains absent.
- Consequences: deterministic engine, testable without dependencies; count difference 88 vs 90 documented in `IMPLEMENTATION_NOTES.md`.
