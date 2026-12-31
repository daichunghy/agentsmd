# GitHub Action usage

The Action lints instruction files, emits workflow-command annotations,
and writes a canonical score report. It does not run `sync`.

Config is auto-loaded from repo-root `agentsmd.config.json` when that
file exists. Optional input `config` points at another repository-relative
JSON file.

## Inputs

| Input | Default | Values |
| --- | --- | --- |
| `fail-on` | `error` | `error`, `warning`, `never` |
| `badge-write` | `false` | `true` writes `score.json` to `gh-pages` on `main`/`master` |
| `config` | (empty) | repository-relative JSON path; empty uses `agentsmd.config.json` |

## Outputs

| Output | Meaning |
| --- | --- |
| `score` | 0–100 integer |
| `report` | Path to `agentsmd-out/score.json` |

## Pull request check

```yaml
name: agentsmd
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  instruction-health:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: daichunghy/agentsmd@v0.2.0
        with:
          fail-on: error
          badge-write: false
```

Pin the tag or a commit SHA. There is no GitHub Marketplace listing.

For a ready-to-copy PR-only workflow that retains the score even when the
check fails, see [`docs/examples/pr-check.yml`](examples/pr-check.yml).
The check covers nested `AGENTS.md` files, not only the root. A dead-path
finding identifies the instruction file and line; newer Action revisions
also include the same fix hint as the CLI. To test the improved annotations
before a release, pin the commit containing that change instead of the
existing alpha tag. The report upload must run even after a failed check.

### Custom config file

Point `config` at any repository-relative JSON file when the default
repo-root `agentsmd.config.json` is not what the job should load. The
following consumer workflow lints with a stricter ruleset kept outside the
repo root:

```yaml
jobs:
  instruction-health-strict:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: daichunghy/agentsmd@v0.2.0
        with:
          fail-on: error
          config: .github/agentsmd.strict.json
```

The custom filename is loaded as-is: a missing file fails the job closed
rather than silently falling back to defaults, and its `rules` severities
change which findings can fail the check.

## Weekly rot (copy into *your* repo)

Silent drift happens between PRs. Copy
[`docs/examples/weekly-rot.yml`](examples/weekly-rot.yml) to
`.github/workflows/agentsmd-weekly.yml` in the repository you want to
score. Do not enable a cron that posts to `daichunghy/agentsmd` unless
you intend this repo to self-score on a schedule.

## Badge (optional)

With `badge-write: true` on the default branch, the Action commits
`score.json` to `gh-pages`, keeping whatever else is on that branch. Point
shields.io at that file as an endpoint badge. The job needs
`contents: write`.

## GitHub Code Scanning (`--sarif`)

`lint --sarif` emits deterministic SARIF 2.1.0 to stdout with zero runtime
dependencies. Upload it with `github/codeql-action/upload-sarif` so findings
appear in the repository's **Security → Code scanning** tab:

```yaml
name: agentsmd-sarif
on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read
  security-events: write

jobs:
  sarif:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - name: Lint instruction files to SARIF
        run: npx --yes @daichunghy/agentsmd lint --sarif > agentsmd.sarif
      - name: Upload SARIF to GitHub Code Scanning
        if: ${{ !cancelled() }}
        uses: github/codeql-action/upload-sarif@b96794f015dfd88f77b49b1c93e0fa7110f94c63 # v4.38.0
        with:
          sarif_file: agentsmd.sarif
          category: agentsmd
```

Use `if: ${{ !cancelled() }}` on the upload step because `lint --sarif` exits
non-zero when findings violate `failOn`.

## Local equivalent

```sh
npx @daichunghy/agentsmd doctor
npx @daichunghy/agentsmd lint --json
npx @daichunghy/agentsmd lint --sarif
npx @daichunghy/agentsmd score --json
```

See [`docs/case-study.md`](case-study.md) for real-world results across 14
public repositories.
