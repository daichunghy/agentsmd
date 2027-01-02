import { ConfigError } from "./config.js";
import { canonicalJson } from "./canonical-json.js";
import { findRepoRoot } from "./discovery.js";
import { explain, renderExplain } from "./explain.js";
import { resolveTargetDir } from "./target-dir.js";
import { contextFromCwd, lint } from "./lint.js";
import { RealFs, type WriteReader } from "./fs-types.js";
import { EXAMPLE_CONFIG, runInit, STARTER_AGENTS_MD } from "./init.js";
import { exitCodeFor, renderJson, renderSarif, renderText } from "./report.js";
import { computeScore, renderScoreText } from "./score.js";
import { runSync } from "./sync.js";
import { runDoctor } from "./wiring.js";
import { VERSION } from "./version.js";

const ROOT_HELP = `\
agentsmd — one source of truth for AI agent instructions

Usage:
  agentsmd <command> [options]
  agentsmd --version
  agentsmd --help

Commands:
  init     Create a starter AGENTS.md (and optional config)
  doctor   Verify which AI tools load your AGENTS.md
  explain  Show which files each agent reads and skips in a folder
  lint     Find instruction rot (dead paths, sprawl, budgets, …)
  sync     Wire Claude Code and Gemini CLI to AGENTS.md
  score    Score instruction health 0–100
  mcp      Start Model Context Protocol (MCP) server for AI agents

Flags:
  --json            Canonical JSON output (init, doctor, lint, score)
  --sarif           Deterministic SARIF 2.1.0 output (lint)
  --adopt           Wrap existing CLAUDE.md without deleting content (sync)
  --copilot-copy    Also write a managed Copilot Chat copy (sync)
  --claude-stub     Write CLAUDE.md even if none exists (sync; old Claude Code)
  --force           Overwrite files that init would otherwise skip
  --config          Write agentsmd.config.json (init)
  --dry-run         Preview starter files without writing to disk (init)
  -h, --help        Show help
  -v, --version     Print version

Examples:
  npx @daichunghy/agentsmd explain packages/api
  npx @daichunghy/agentsmd doctor
  npx @daichunghy/agentsmd init --config
  npx @daichunghy/agentsmd lint --json
  npx @daichunghy/agentsmd lint --sarif
  npx @daichunghy/agentsmd sync --adopt
  npx @daichunghy/agentsmd score --json

Exit codes:
  0  success / clean
  1  findings at or above fail-on (lint, doctor, score)
  2  usage or configuration error
`;

const INIT_HELP = `\
Usage: agentsmd init [--json] [--config] [--force] [--dry-run]

Create a short starter AGENTS.md when the root file is missing.
Even --force leaves symbolic links and multiply linked files unchanged.
Never writes CLAUDE.md, GEMINI.md, or Copilot instruction files
(use agentsmd sync for wiring).

Options:
  --config   Write agentsmd.config.json when missing
  --force    Overwrite AGENTS.md and/or config with the starter
  --dry-run  Preview starter files without writing to disk
  --json     Canonical JSON: { "skipped": [...], "wrote": [...] }
  -h, --help Show this help

Exit 0 on write or skip; 2 when not in a git repository.
`;

const LINT_HELP = `\
Usage: agentsmd lint [--json | --sarif]

Find instruction rot: dead paths, dead commands, sprawl, budgets, hygiene.

Options:
  --json     Canonical JSON findings
  --sarif    Deterministic SARIF 2.1.0 output for GitHub Code Scanning
  -h, --help Show this help

Exit 0 when clean; 1 when findings meet fail-on (default: error);
2 when not in a git repository or config is invalid.
`;

const DOCTOR_HELP = `\
Usage: agentsmd doctor [--json]

Verify that each detected agent tool loads AGENTS.md.

Options:
  --json     Canonical JSON (findings + summary)
  -h, --help Show this help

Exit 0 when clean; 1 when findings meet fail-on (default: error);
2 when not in a git repository or config is invalid.

Example:
  npx @daichunghy/agentsmd doctor
`;

const SYNC_HELP = `\
Usage: agentsmd sync [--adopt] [--claude-stub] [--copilot-copy]

Write only the wiring that is missing. Claude Code v2.1.277+ reads AGENTS.md
by itself, so nothing is written for it unless a CLAUDE.md hides AGENTS.md.
Never writes AGENTS.md, through a symlink, or to multiply linked files.
A second run changes nothing.

Options:
  --adopt         Add the import to a hand-written CLAUDE.md, keeping its text
  --claude-stub   Write CLAUDE.md even if none exists (older Claude Code)
  --copilot-copy  Write a managed .github/copilot-instructions.md
  -h, --help      Show this help

Exit 0 on success, including when a file is left for you to change;
2 when not in a git repository or config is invalid.
`;

const EXPLAIN_HELP = `\
Usage: agentsmd explain [folder] [--json]

For an agent started in that folder (default: the current one), list the
repository files Claude Code, Codex, Gemini CLI, Copilot CLI and Cursor
read, the ones they skip, and why. Assumes each tool's default settings.

Options:
  --json     Canonical JSON
  -h, --help Show this help

Exit 0; 2 when not in a git repository or the folder is outside it.
`;

const SCORE_HELP = `\
Usage: agentsmd score [--json] [--report <path>]

Score instruction health 0–100 (coverage, freshness, wiring, size).

Options:
  --json     Canonical JSON matching schemas/score-report.schema.json
  --report   Write the same JSON to a file (parents created)
  -h, --help Show this help

Exit 0 when findings are below fail-on (default: error);
1 when findings meet the threshold; 2 when not in a git repository
or config is invalid.
`;

export async function runCli(argv: string[]): Promise<number> {
  const cmd = argv[0];
  if (cmd === "--version" || cmd === "-v") {
    process.stdout.write(VERSION + "\n");
    return 0;
  }
  if (cmd === undefined || cmd === "--help" || cmd === "-h") {
    process.stdout.write(ROOT_HELP);
    return 0;
  }
  if (cmd === "init") {
    return initCommand(argv.slice(1));
  }
  if (cmd === "lint") {
    return lintCommand(argv.slice(1));
  }
  if (cmd === "explain") {
    return explainCommand(argv.slice(1));
  }
  if (cmd === "doctor") {
    return doctorCommand(argv.slice(1));
  }
  if (cmd === "sync") {
    return syncCommand(argv.slice(1));
  }
  if (cmd === "score") {
    return scoreCommand(argv.slice(1));
  }
  if (cmd === "mcp") {
    return mcpCommand(argv.slice(1));
  }
  process.stderr.write(`unknown command: ${cmd}\n`);
  return 2;
}

function wantsHelp(args: string[]): boolean {
  return args.includes("--help") || args.includes("-h");
}

function initCommand(args: string[]): number {
  if (wantsHelp(args)) {
    process.stdout.write(INIT_HELP);
    return 0;
  }
  const invalid = validateArgs("init", args);
  if (invalid !== undefined) return usageError(invalid);
  const json = args.includes("--json");
  const config = args.includes("--config");
  const force = args.includes("--force");
  const dryRun = args.includes("--dry-run");
  const fs = new RealFs();
  const root = findRepoRoot(fs, process.cwd());
  if (root === undefined) {
    process.stderr.write("not inside a git repository\n");
    return 2;
  }
  const result = runInit(fs, root, { config, force, dryRun });
  if (json) {
    process.stdout.write(
      canonicalJson(dryRun ? { ...result, dryRun: true } : result) + "\n",
    );
  } else if (dryRun) {
    const plannedContent: Record<string, string> = {
      "AGENTS.md": STARTER_AGENTS_MD,
      "agentsmd.config.json": EXAMPLE_CONFIG,
    };
    for (const rel of result.wrote) {
      process.stdout.write(`would write ${rel}\n`);
      const content = plannedContent[rel];
      if (content !== undefined) process.stdout.write(`${content}\n`);
    }
    for (const rel of result.skipped) {
      process.stdout.write(`${rel} already exists\n`);
    }
  } else {
    for (const rel of result.wrote) process.stdout.write(`wrote ${rel}\n`);
    for (const rel of result.skipped) {
      process.stdout.write(`${rel} already exists\n`);
    }
    if (result.wrote.includes("AGENTS.md")) {
      process.stdout.write("next: agentsmd doctor\n");
    }
  }
  return 0;
}

function takeArg(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith("-")) return undefined;
  return value;
}

interface CommandArgSpec {
  readonly flags: readonly string[];
  readonly valueFlags?: readonly string[];
  /** How many positional arguments the command takes (default 0). */
  readonly positionals?: number;
}

const COMMAND_ARGS: Record<string, CommandArgSpec> = {
  init: { flags: ["--json", "--config", "--force", "--dry-run", "-h", "--help"] },
  lint: { flags: ["--json", "--sarif", "-h", "--help"] },
  doctor: { flags: ["--json", "-h", "--help"] },
  sync: { flags: ["--adopt", "--claude-stub", "--copilot-copy", "-h", "--help"] },
  explain: { flags: ["--json", "-h", "--help"], positionals: 1 },
  score: { flags: ["--json", "-h", "--help"], valueFlags: ["--report"] },
  mcp: { flags: ["-h", "--help"] },
};

/**
 * Strict argument validation: unknown flags and positional arguments are
 * usage errors (exit 2) rather than being silently ignored, so a typo like
 * `lint --path <other-repo>` cannot make the tool evaluate the wrong
 * repository without any warning. agentsmd always runs in the current
 * directory.
 */
function validateArgs(command: string, args: string[]): string | undefined {
  const spec = COMMAND_ARGS[command];
  if (spec === undefined) return undefined;
  let positionals = 0;
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (spec.valueFlags?.includes(token)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("-")) {
        return `${command}: ${token} requires a value`;
      }
      i += 1;
      continue;
    }
    if (!spec.flags.includes(token)) {
      if (token.startsWith("-")) {
        return `${command}: unknown flag ${token} (agentsmd runs in the current directory; cd into the target repository first)`;
      }
      positionals += 1;
      if (positionals > (spec.positionals ?? 0)) {
        return `${command}: unexpected argument ${token}`;
      }
    }
  }
  return undefined;
}

function usageError(message: string): number {
  process.stderr.write(`${message}\nRun 'agentsmd <command> --help' for usage.\n`);
  return 2;
}

function scoreCommand(args: string[]): number {
  if (wantsHelp(args)) {
    process.stdout.write(SCORE_HELP);
    return 0;
  }
  const invalid = validateArgs("score", args);
  if (invalid !== undefined) return usageError(invalid);
  const json = args.includes("--json");
  const reportPath = takeArg(args, "--report");
  let ctxOrErr;
  try {
    ctxOrErr = contextFromCwd(new RealFs(), process.cwd());
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`config error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if ("error" in ctxOrErr) {
    process.stderr.write(ctxOrErr.error + "\n");
    return 2;
  }
  const { ctx } = ctxOrErr;
  const findings = lint(ctx);
  const report = computeScore(ctx, findings);
  const jsonText = canonicalJson(report) + "\n";
  if (reportPath !== undefined) {
    new RealFs().writeUtf8(reportPath, jsonText);
  }
  process.stdout.write(json || reportPath !== undefined ? jsonText : renderScoreText(report));
  return exitCodeFor(findings, ctx.inv.config.failOn);
}

function syncCommand(args: string[]): number {
  if (wantsHelp(args)) {
    process.stdout.write(SYNC_HELP);
    return 0;
  }
  const invalid = validateArgs("sync", args);
  if (invalid !== undefined) return usageError(invalid);
  const adopt = args.includes("--adopt");
  const claudeStub = args.includes("--claude-stub");
  const copilotCopy = args.includes("--copilot-copy");
  let ctxOrErr;
  try {
    ctxOrErr = contextFromCwd(new RealFs(), process.cwd());
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`config error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if ("error" in ctxOrErr) {
    process.stderr.write(ctxOrErr.error + "\n");
    return 2;
  }
  const { ctx } = ctxOrErr;
  const result = runSync(ctx.fs as WriteReader, ctx.inv, { adopt, claudeStub, copilotCopy });
  const notes = [...(result.adoptHint === undefined ? [] : [result.adoptHint]), ...result.notes];
  for (const rel of result.changed) process.stdout.write(`wrote ${rel}\n`);
  for (const note of notes) process.stderr.write(note + "\n");
  if (result.changed.length === 0 && notes.length === 0) {
    process.stdout.write("agentsmd: nothing to change\n");
  }
  return 0;
}

function explainCommand(args: string[]): number {
  if (wantsHelp(args)) {
    process.stdout.write(EXPLAIN_HELP);
    return 0;
  }
  const invalid = validateArgs("explain", args);
  if (invalid !== undefined) return usageError(invalid);
  let ctxOrErr;
  try {
    ctxOrErr = contextFromCwd(new RealFs(), process.cwd());
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`config error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if ("error" in ctxOrErr) {
    process.stderr.write(ctxOrErr.error + "\n");
    return 2;
  }
  const { ctx } = ctxOrErr;
  const target = args.find((a) => !a.startsWith("-"));
  const dir = resolveTargetDir(ctx, process.cwd(), target);
  if (dir === undefined) {
    process.stderr.write(`explain: ${target} is not a path inside this repository\n`);
    return 2;
  }
  const tools = explain(ctx, dir);
  process.stdout.write(
    args.includes("--json")
      ? canonicalJson({ directory: dir, tools }) + "\n"
      : renderExplain(tools, dir),
  );
  return 0;
}

function doctorCommand(args: string[]): number {
  if (wantsHelp(args)) {
    process.stdout.write(DOCTOR_HELP);
    return 0;
  }
  const invalid = validateArgs("doctor", args);
  if (invalid !== undefined) return usageError(invalid);
  const json = args.includes("--json");
  let ctxOrErr;
  try {
    ctxOrErr = contextFromCwd(new RealFs(), process.cwd());
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`config error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if ("error" in ctxOrErr) {
    process.stderr.write(ctxOrErr.error + "\n");
    return 2;
  }
  const result = runDoctor(ctxOrErr.ctx);
  const out = json
    ? canonicalJson({ findings: result.findings, summary: result.summary }) + "\n"
    : result.summary + "\n" + renderText(result.findings);
  process.stdout.write(out);
  return exitCodeFor(result.findings, ctxOrErr.ctx.inv.config.failOn);
}

function lintCommand(args: string[]): number {
  if (wantsHelp(args)) {
    process.stdout.write(LINT_HELP);
    return 0;
  }
  const invalid = validateArgs("lint", args);
  if (invalid !== undefined) return usageError(invalid);
  const json = args.includes("--json");
  const sarif = args.includes("--sarif");
  if (json && sarif) {
    return usageError("lint: --json and --sarif cannot be used together");
  }
  let ctxOrErr;
  try {
    ctxOrErr = contextFromCwd(new RealFs(), process.cwd());
  } catch (e) {
    if (e instanceof ConfigError) {
      process.stderr.write(`config error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
  if ("error" in ctxOrErr) {
    process.stderr.write(ctxOrErr.error + "\n");
    return 2;
  }
  const findings = lint(ctxOrErr.ctx);
  const out = json
    ? renderJson(findings)
    : sarif
      ? renderSarif(findings, VERSION)
      : renderText(findings);
  process.stdout.write(out);
  return exitCodeFor(findings, ctxOrErr.ctx.inv.config.failOn);
}

const MCP_HELP = `\
Usage: agentsmd mcp

Start the Model Context Protocol (MCP) server over stdio for AI agents
(Claude Desktop, Cursor, Antigravity, OpenCode, Cline).

Options:
  -h, --help Show this help
`;

async function mcpCommand(args: string[]): Promise<number> {
  if (wantsHelp(args)) {
    process.stdout.write(MCP_HELP);
    return 0;
  }
  const invalid = validateArgs("mcp", args);
  if (invalid !== undefined) return usageError(invalid);
  const { runMcpServer } = await import("./mcp.js");
  return runMcpServer();
}

