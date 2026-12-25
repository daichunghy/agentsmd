# AGENTS.md

## Setup

Use Node.js 22.12+ for source development (CI uses Node 22). Run `npm ci`.
The packaged CLI's runtime requirement is Node.js >=18.

## Build

`npm run build` compiles `src/` to `dist/`. `npm run build:action` bundles
the GitHub Action entry to `action-dist/index.js` (committed).

## Test

`npm run verify` is the full gate: typecheck, build, action bundle, tests
(including golden fixtures, determinism, text/JSON parity, and process
tests). Run it before considering any change complete.

## Conventions

- TypeScript strict mode; no `any` in `src/`.
- The CLI keeps zero runtime dependencies; Action-only dependencies are
  inlined into `action-dist` at build time.
- Core logic is pure over the injected `FileReader`; tests use `MemFs`
  fixture trees from `fixtures/`.
- Lint/score output must stay deterministic: no timestamps, no absolute
  paths, canonical JSON with sorted keys.
- Conventional commits (`feat:`, `fix:`, `test:`, `chore:`, `docs:`).
- Rules about what each agent loads need a link to the vendor's own docs or
  source in the README.
