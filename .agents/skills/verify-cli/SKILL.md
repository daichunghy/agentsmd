---
name: verify-cli
description: Verify changes to @daichunghy/agentsmd against strict TypeScript, zero-runtime-dependency CLI rules, deterministic output, committed action-dist bundle, and npm run verify.
---

# Verify `@daichunghy/agentsmd`

Use this skill before completing any change in `daichunghy/agentsmd`.

## Steps

1. Confirm invariants:
   - No `any` in `src/` (TypeScript strict mode).
   - The CLI keeps zero runtime dependencies; Action-only dependencies are bundled into `action-dist/index.js`.
   - Core logic stays pure over the injected `FileReader`; tests use `MemFs` fixtures.
   - Output stays deterministic (no timestamps, no absolute paths, canonical sorted JSON).
   - Rules about what each coding agent loads link to the vendor's own docs or source in `README.md`.
2. Run the full verification gate:
   ```bash
   npm run verify
   ```
   This runs typecheck, build, `build:action`, all Vitest suites (golden, determinism, text/JSON parity, MCP, badge, process, consumer CI), and `scripts/check-action-dist.mjs`.
3. If `src/action/` or Action dependencies changed, confirm `action-dist/index.js` is rebuilt and committed in the same PR.
4. Keep claims honest: do not claim external adoption, registry downloads, or vendor compatibility without live evidence.
