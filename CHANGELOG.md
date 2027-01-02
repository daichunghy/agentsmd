# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `dead-command` now checks `just <recipe>` invocations against `justfile` /
  `Justfile` recipes, aliases, and modules (#52, contributed by `@SuNeK9`).
- `dead-command` now checks `task <name>` invocations against the tasks and
  aliases in `Taskfile.yml` / `Taskfile.yaml` (#58, contributed by `@PhysBY`).
- `init --dry-run` previews starter files without writing to disk (#59,
  contributed by `@wakashegepromax`).
- `lint --sarif` outputs deterministic SARIF 2.1.0 for GitHub Code Scanning
  with zero runtime dependencies (#53).
- `docs/case-study.md` summarizes read-only dogfooding results across 14
  public repositories; `docs/github-action-usage.md` now includes a
  `github/codeql-action/upload-sarif` workflow example.

### Changed
- `claude-ignores-agents` now says so, and points at the line, when a Claude
  file links or mentions `AGENTS.md` without importing it (#60, contributed by
  `@PhysBY`).
- `init` and `sync` preserve symbolic links and multi-hard-link instruction
  files instead of overwriting through them (#61).
- CI and publish workflows now SHA-pin third-party actions, set
  `persist-credentials: false`, and declare explicit `timeout-minutes` (#54).
- CodeQL `init` and `analyze` are updated together to `v4.39.7` with grouped
  Dependabot updates (#64).

### Fixed
- Avoid false missing-script errors on `pnpm` executable shorthand (#57 was
  narrowed back to explicit `pnpm run <script>` in #67). Recognize Taskfile
  `.dist` and `.override` variants and avoid false positives for wildcard
  aliases (#67).
- `claude-ignores-agents`, `stub-broken`, and `sync --adopt` now use
  `@../AGENTS.md` (instead of `@AGENTS.md`) for `.claude/CLAUDE.md`, matching
  how Claude Code resolves `@import` paths relative to the importing file.
- `dead-path` no longer reports extensionless git branch names such as
  `` `test/patchgate-shadow-smoke` `` when described as a branch (including
  across wrapped lines). Real missing files, `./` paths, and trailing-slash
  directories are still flagged.

## [0.2.0] - 2026-12-25

### Added
- `explain [folder]`: what Claude Code, Codex, Gemini CLI, Copilot CLI and
  Cursor read and skip there, and why. Also an MCP tool, `agentsmd_explain`
- `sync --claude-stub` for Claude Code older than v2.1.277

### Fixed (files could be lost)
- `sync --adopt` on a `CLAUDE.md` symlinked to `AGENTS.md` overwrote
  `AGENTS.md`
- `sync` replaced a `.gemini/settings.json` that had comments or did not parse
  with only `context.fileName`
- `sync --copilot-copy` overwrote hand-written Copilot instructions
- The Action's `badge-write` force-pushed an empty branch over `gh-pages` and
  left the job checked out on it

### Fixed (false reports)
- `dead-path` no longer reports branches, packages, routes, placeholders or
  generated folders, and finds paths relative to the file or anywhere in the
  repository
- `dead-command` reads only code, so "make sure" is not a make target, and it
  knows every `package.json` and `Makefile` in the repository
- A hand-written `@AGENTS.md` import or a symlink counts as wired
- Nested `AGENTS.md` files are no longer "duplicates" of the root one

### Changed
- Action annotations include the fix hint and escape file names and messages
  correctly (#40)
- Claude Code reads `AGENTS.md` by itself since v2.1.277: `sync` no longer
  creates a `CLAUDE.md` when there is none
- `claude-unmanaged` is now `claude-ignores-agents`; the old name still works in
  config. It also reports nested `AGENTS.md` files that are never read
- The Codex budget is checked for every folder with instructions

## [0.1.0-alpha.3] - 2026-08-23

### Fixed
- CLI now rejects unknown flags, unexpected positional arguments, and valueless
  `--report` with exit code 2 instead of silently ignoring them. Previously
  `lint --path <other-repo>` evaluated the current directory without any
  warning (agentsmd is cwd-only by design; the error message says so).
- `sprawl-duplicate` also flags subset copies: a file whose tokens are ≥80%
  contained in `AGENTS.md` is now flagged even when symmetric similarity is
  below the 0.7 threshold. Short files (<20 unique tokens) stay exempt.
- `absolute-path-portability` now also detects absolute and `file://` targets
  inside markdown links (`](file:///Users/...)`), not only backticked paths —
  the exact portability bug class seen leaking local usernames into public
  instruction files.

## [0.1.0-alpha.2] - 2026-08-22

### Added
- Action `config` input and `ignore` prefixes in `agentsmd.config.json`
- `score --report <path>`
- Publish workflow (needs `NPM_TOKEN`) and `docs/publish.md`
- Static terminal demo at `docs/examples/demo.svg`

### Changed
- Version `0.1.0-alpha.2`; Action examples pin that tag
- Unmanaged `CLAUDE.md` can be `sprawl-duplicate` (managed stubs stay exempt)

### Fixed

- Root-only skip for `fixtures` / `coverage` / `action-dist` so nested
  `pkg/fixtures/AGENTS.md` is still inventoried
- Clone-first README (`npm install && npm run build`) until npm publish
- `findRepoRoot` accepts backslash cwd segments

### Added

- `agentsmd init [--json] [--config] [--force]` scaffolds a short root
  `AGENTS.md` (and optional `agentsmd.config.json`) in a git repository
- Root and per-command `--help` covering commands, flags, examples, and
  exit codes
- GitHub community files: contributing, code of conduct, security,
  support, CODEOWNERS, issue/PR templates, Dependabot
- GitHub Action usage docs and copy-paste example workflows

### Changed

- README drops the unpublished npm badge and states there is no
  Marketplace listing or `v0` Action tag yet

### Fixed

- `RealFs.writeUtf8` creates missing parent directories (`.gemini/`, `.github/`)
- Discovery skips `fixtures/`, `coverage/`, and `action-dist/`
- `sync` prints `sync --adopt` when `CLAUDE.md` is unmanaged
- `score` honors `failOn` like lint and doctor
- Doctor summary mentions `.cursor/rules` when those files exist

## [0.1.0-alpha.1] - 2026-08-22

### Added

- `agentsmd lint`, `doctor`, `sync`, and `score`
- GitHub Action with PR annotations, `score` output, and optional
  gh-pages badge data
- Deterministic JSON reports and score schema `1.0.0`
- Eleven lint rules (dead paths/commands, sprawl, budgets, hygiene)

[Unreleased]: https://github.com/daichunghy/agentsmd/compare/v0.2.0...main
[0.2.0]: https://github.com/daichunghy/agentsmd/releases/tag/v0.2.0
[0.1.0-alpha.2]: https://github.com/daichunghy/agentsmd/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/daichunghy/agentsmd/commits/main
