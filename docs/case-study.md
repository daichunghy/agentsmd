# Case study: linting `AGENTS.md` across 14 real repositories

After shipping `agentsmd` v0.2.0, we ran it read-only against 14 public
repositories — 7 of our own and 7 external projects — to test whether its
rules find real instruction drift without crying wolf.

## Results

### Own repositories (7)

| Repository | Score | Notable outcome |
| --- | --- | --- |
| `daichunghy/agentsmd` | 100 / 100 | Clean after dogfooding |
| `daichunghy/opensheet-ai` | 100 / 100 | Clean |
| `daichunghy/vn-sme-bench` | 100 / 100 | Clean |
| `daichunghy/clickwarden` | 100 / 100 | Clean |
| `daichunghy/vietnam-brand-design-systems` | 100 / 100 | Clean |
| `daichunghy/vietnamese-traditional-colors-patterns` | 100 / 100 | Clean |
| `daichunghy/patchgate` | 74 / 100 | `freshness` reached `30 / 30` after fixing a `dead-path` false positive on wrapped git branch names (#47) |

### External repositories (7)

Tested read-only against `Echoyard`, `whisperkey`, `node-html-parser`,
`wordtide`, `sea-g2p`, `Podiom`, and `pygraphistry`:

- **Zero false positives** across the 7 external repositories.
- Flagged **real prose-only links** in `Podiom/.claude/CLAUDE.md` and
  `pygraphistry/CLAUDE.md`: both referenced `AGENTS.md` in prose rather than
  with a Claude Code `@import`, so Claude Code does not automatically load
  `AGENTS.md` when reading those files.
- Uncovered a **real bug in `agentsmd` itself** (#48): inside
  `.claude/CLAUDE.md`, Claude Code resolves `@import` paths relative to the
  importing file, so the import must be `@../AGENTS.md`, not `@AGENTS.md`.

## What shipped from this audit

- **Wrapped git branch names (#47):** `dead-path` no longer reports
  extensionless git branch names described as branches, even when wrapped
  across lines.
- **Relative `.claude/CLAUDE.md` imports (#48):** `claude-ignores-agents`,
  `stub-broken`, and `sync --adopt` now use `@../AGENTS.md` inside `.claude/`.
- **`justfile` recipe checking (#52):** contributed by `@SuNeK9` in response
  to `good first issue` #50, extending `dead-command` beyond `npm`/`pnpm`/
  `yarn`/`bun run` and `Makefile` targets. Follow-up #67 narrowed `pnpm`
  shorthand (#57, also by `@SuNeK9`) back to explicit `pnpm run <script>` so
  executables like `pnpm tsc` or `pnpm jest` are never falsely flagged.
- **`Taskfile` task checking (#58, hardened in #67) & prose-only `AGENTS.md`
  link detection (#60):** contributed by `@PhysBY`, directly addressing the
  `Podiom` and `pygraphistry` prose-only link pattern surfaced in this audit.
- **`init --dry-run` (#59):** contributed by `@wakashegepromax`, letting teams
  preview starter files before writing to disk.
- **Deterministic SARIF 2.1.0 output (#53):** `agentsmd lint --sarif` emits
  zero-dependency SARIF 2.1.0 for direct upload to GitHub Code Scanning (see
  [`docs/github-action-usage.md`](github-action-usage.md)).

## Reproducing locally

Inside any git repository (read-only, no network, no AI calls):

```sh
npx @daichunghy/agentsmd explain
npx @daichunghy/agentsmd lint
npx @daichunghy/agentsmd score
```

If `explain` or `lint` disagrees with a real coding agent's behavior or flags
a false positive, [open an issue](https://github.com/daichunghy/agentsmd/issues)
with the file layout and tool version.
