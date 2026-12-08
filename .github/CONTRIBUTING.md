# Contributing

Thanks for helping with agentsmd. Keep changes small and testable.

## Find your first contribution

- Browse [good first issues](https://github.com/daichunghy/agentsmd/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22). Each issue describes a user-facing problem and acceptance criteria.
- Check linked pull requests and comments before starting. If you want to take an issue, leave a short note about your approach so work is not duplicated.
- You can also try the CLI in a repository you control and report a reproducible problem using a reduced fixture. Never share private instructions or credentials.
- We welcome independent contributions of tests, fixes and documentation that improve the project. You do not need prior experience with agentsmd.

## Setup

For a source checkout, use Node.js 22.12+ (CI runs Node 22) and npm. The packaged CLI declares Node.js >=18; that is a separate runtime requirement.

Fork the repository, clone your fork and create a branch:

```sh
git clone https://github.com/YOUR-USERNAME/agentsmd.git
cd agentsmd
git switch -c fix/short-description
npm ci
npm run verify
```

For a focused test, run `npm test -- test/markdown.test.ts` (substitute the relevant test file). Run the complete verification gate before submitting.

## Verify

`npm run verify` is the full gate: typecheck, build, action bundle, tests
(including golden fixtures, determinism, text/JSON parity, and process
tests). Run it before opening a PR.

```sh
npm run verify
```

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:`, `fix:`, `test:`, `chore:`, `docs:`

## Code rules

- TypeScript strict mode; no `any` in `src/`.
- The CLI has **zero runtime dependencies**. Action-only deps are inlined
  into `action-dist` at build time — do not add them to the published CLI.
- Lint, doctor, score, and `--json` output must stay deterministic: no
  timestamps, no absolute paths, canonical JSON with sorted keys.
- `sync` never modifies `AGENTS.md`. `init` may create a missing root
  `AGENTS.md` (or overwrite it only with `--force`).
- Do not expand scope into merge gates, policy evaluation, or a registry without discussing it first. Changes to the existing MCP server should be scoped and tested.

## Tests

- Unit tests live in `test/` and use `MemFs` trees.
- Fixture repos live in `fixtures/`; update `test/golden/*.json` when a
  fixture's lint/score output intentionally changes.
- Prefer covering a new flag or command with a CLI or process test.

## Pull requests

1. One concern per PR.
2. Describe the user-visible change.
3. Include the linked issue (when applicable), reproduction or motivation, and actual verification results. If a check could not run, explain why rather than marking it passed.
4. Review any generated changes yourself and disclose material AI assistance in the PR. Do not submit unreviewed output, bulk cosmetic changes, or fabricated test evidence.
5. Be ready to discuss feedback; review and merge depend on correctness, scope and maintainer capacity. There is no guarantee of acceptance.
