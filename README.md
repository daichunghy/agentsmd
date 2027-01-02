# agentsmd

**See which instruction files your coding agents really read.**

[![CI](https://github.com/daichunghy/agentsmd/actions/workflows/ci.yml/badge.svg)](https://github.com/daichunghy/agentsmd/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@daichunghy/agentsmd)](https://www.npmjs.com/package/@daichunghy/agentsmd)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

You wrote an `AGENTS.md`. One agent follows it, another never sees it, and
nothing tells you. A `CLAUDE.md` in the folder switches it off for Claude Code.
Gemini CLI does not read it unless configured. Codex cuts it off at 32 KiB.

```console
$ npx @daichunghy/agentsmd explain api
Instruction files for an agent started in api/

Claude Code
  reads  CLAUDE.md
  skips  AGENTS.md  (CLAUDE.md exists and nothing imports this file)
  skips  api/AGENTS.md  (CLAUDE.md exists and nothing imports this file)

Codex
  reads  AGENTS.md  (38 bytes)
  reads  api/AGENTS.md  (40 bytes)

Gemini CLI
  reads  GEMINI.md
  skips  AGENTS.md  (context.fileName does not list AGENTS.md)
  skips  api/AGENTS.md  (context.fileName does not list AGENTS.md)

Copilot CLI
  reads  AGENTS.md
  reads  CLAUDE.md
  reads  api/AGENTS.md
  reads  GEMINI.md

Cursor
  reads  AGENTS.md
  reads  api/AGENTS.md
```

No dependencies, no network, no AI calls. Requires Node.js 18+ for the packaged
CLI (or Node.js 22.12+ for source development), inside a git repository.

## Commands

| Command | What it does |
| --- | --- |
| `explain [folder]` | What each agent reads and skips there, and why |
| `lint` | Finds instructions that no longer match the repository (`--json`, `--sarif`) |
| `sync` | Writes the missing wiring so every agent gets `AGENTS.md` |
| `doctor` | One line per tool: is `AGENTS.md` reaching it? |
| `init` | Writes a starter `AGENTS.md` (`--dry-run`, `--config`, `--force`, `--json`) |
| `score` | 0 to 100, with the reason for every point lost |
| `mcp` | Serves `explain`, `lint`, `doctor` and `score` to agents over MCP |

Run them as `npx @daichunghy/agentsmd <command>`, or install once with
`npm install --global @daichunghy/agentsmd` and type `agentsmd <command>`.

## init

`init --dry-run` previews starter files without writing to disk. `init --force`
can replace ordinary existing starter files, but skips symbolic links and files
with multiple hard links.

## lint

```console
$ npx @daichunghy/agentsmd lint
api/AGENTS.md:3 error dead-path — path `src/handlers` referenced in instructions does not exist
CLAUDE.md:1 warning claude-ignores-agents — Claude Code reads CLAUDE.md and never reads AGENTS.md, because nothing imports it
```

| Rule | Level | Catches |
| --- | --- | --- |
| `dead-path` | error | a path in backticks that is gone |
| `dead-command` | error | `npm run x`, `pnpm run x`, `make x`, `just x` or `task x`, written as code, that is not defined |
| `codex-budget-overflow` | error | more than 32 KiB of instructions, which Codex truncates |
| `claude-ignores-agents` | warning | an `AGENTS.md` that a `CLAUDE.md` hides from Claude Code |
| `gemini-unwired` | warning | Gemini CLI set up but not reading `AGENTS.md` |
| `sprawl-duplicate` | error | another instruction file copying `AGENTS.md` |
| `stub-broken` | error | a generated file that was edited by hand |
| `secret-like` | error | a key or token inside instructions |
| `claude-length-warn` | warning | `CLAUDE.md` over about 200 lines |
| `todo-rot` | warning | TODO or FIXME an agent may act on |
| `absolute-path-portability` | warning | a path that only exists on one machine |

For pnpm, the rule checks explicit `pnpm run <script>` only: [shorthand may invoke an executable](https://pnpm.io/cli/exec), not a package script. For Task, it recognizes the [standard, .dist and .override Taskfile names](https://taskfile.dev/docs/guide/running-tasks#choose-a-file-name) and avoids declaring a task missing when wildcard names or aliases prevent complete enumeration.

A linter that cries wolf gets switched off, so `dead-path` ignores branch
names, package names, routes, placeholders and generated folders, and a path
that exists anywhere in the repository counts as found. A bare file name or a
file described as generated is only a warning.

Change levels in `agentsmd.config.json`
([example](docs/examples/agentsmd.config.json)):

```json
{ "rules": { "todo-rot": "off" }, "failOn": "warning", "ignore": ["vendor/"] }
```

## sync

Claude Code v2.1.277 and later reads `AGENTS.md` by itself, until a
`CLAUDE.md` or `CLAUDE.local.md` appears. `sync` writes only what is missing:

- an `@AGENTS.md` import when a `CLAUDE.md` hides it (hand-written files need
  `--adopt`, which keeps their text)
- a one-line `CLAUDE.md` beside each nested `AGENTS.md` that is hidden
- `AGENTS.md` in Gemini CLI's `context.fileName`

It never writes `AGENTS.md`, never writes through a symlink (including linked
parent directories) or a file with multiple hard links, and never replaces a file you wrote. When repairing a managed Claude import,
it preserves text outside the import block and leaves ambiguous blocks for
manual repair. Personal `CLAUDE.local.md` is never rewritten. Use
`--claude-stub` if your team runs an older Claude Code.

## GitHub Action

```yaml
- uses: actions/checkout@v4
- uses: daichunghy/agentsmd@v0.2.0
  with:
    fail-on: error # error | warning | never
```

Findings show up on the lines of the pull request, or in GitHub Code
Scanning via `lint --sarif`.
[Inputs, outputs, SARIF upload and the score badge](docs/github-action-usage.md) ·
[14-repo case study](docs/case-study.md).

## MCP

```json
{ "mcpServers": { "agentsmd": { "command": "npx", "args": ["@daichunghy/agentsmd", "mcp"] } } }
```

## Where the rules come from

`explain` assumes each tool's default settings and looks only at files in the
repository, not in your home directory.

- [Claude Code](https://code.claude.com/docs/en/memory#agents-md)
- [Codex](https://github.com/openai/codex/blob/main/codex-rs/core/src/agents_md.rs)
- [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/gemini-md.md)
- [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-custom-instructions)
- [Cursor](https://cursor.com/docs/context/rules)

These tools change often. If `explain` disagrees with what your agent did,
[open an issue](https://github.com/daichunghy/agentsmd/issues) with the file
layout and the tool version.

## Contributing

See [CONTRIBUTING](.github/CONTRIBUTING.md) and the
[good first issues](https://github.com/daichunghy/agentsmd/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22).
`npm run verify` must pass. [Changelog](CHANGELOG.md) · [Security](.github/SECURITY.md) · MIT

## Windows notes (`npm pack` / bin)

For a focused Windows repository-discovery smoke test from a source checkout,
run `npm run build` followed by `npm run test:windows-pack`. The CI workflow
runs this test on `windows-latest` using a real temporary Git repository.
