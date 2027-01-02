import type { RepoInventory } from "../discovery.js";
import type { FileReader } from "../fs-types.js";
import { pullsIn } from "../imports.js";
import { baseOf, dirOf, inDir } from "../paths.js";
import { joinRel, type Finding, type Rule } from "../rules/types.js";
import { copilotCopyState } from "./copilot.js";

export const IMPORT_BEGIN = "<!-- agentsmd:begin:import -->";
export const IMPORT_END = "<!-- agentsmd:end:import -->";
export const CLAUDE_ONLY_BEGIN = "<!-- agentsmd:begin:claude-only -->";
export const CLAUDE_ONLY_END = "<!-- agentsmd:end:claude-only -->";

/**
 * A directory holding any of these makes Claude Code read CLAUDE.md files
 * only: AGENTS.md then reaches it through an `@import` or a symlink.
 */
export const CLAUDE_NAMES = ["CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"];

export function claudeFilesIn(fs: FileReader, root: string, dir: string): string[] {
  return CLAUDE_NAMES.map((n) => inDir(dir, n)).filter(
    (rel) => fs.readUtf8(joinRel(root, rel)) !== undefined,
  );
}

export type ClaudeState =
  /** No root AGENTS.md, so there is nothing to wire. */
  | "no-agents"
  /** No CLAUDE.md anywhere at the root: Claude Code reads AGENTS.md itself. */
  | "native"
  /** A Claude file imports or links AGENTS.md. */
  | "wired"
  /** A Claude file exists and AGENTS.md never reaches Claude Code. */
  | "ignored"
  /** An agentsmd stub whose import line was edited away. */
  | "broken";

/** Relative import line that reaches the sibling AGENTS.md from a Claude file. */
export function importLineFor(claudeFile: string): string {
  return baseOf(dirOf(claudeFile)) === ".claude" ? "@../AGENTS.md" : "@AGENTS.md";
}

/** The agentsmd-managed file with a damaged import block, if any. */
export function brokenStub(fs: FileReader, inv: RepoInventory): string | undefined {
  for (const rel of claudeFilesIn(fs, inv.root, "")) {
    // Personal instructions are never an automatically repaired managed stub.
    if (rel.endsWith("CLAUDE.local.md")) continue;
    const text = fs.readUtf8(joinRel(inv.root, rel)) ?? "";
    const begin = text.indexOf(IMPORT_BEGIN);
    const end = text.indexOf(IMPORT_END);
    if (begin === -1 || end === -1 || end < begin) continue;
    const block = text.slice(begin + IMPORT_BEGIN.length, end);
    const expected = importLineFor(rel);
    if (!block.split(/\r?\n/).some((l) => l.trim() === expected)) return rel;
  }
  return undefined;
}

export function claudeState(fs: FileReader, inv: RepoInventory): ClaudeState {
  if (brokenStub(fs, inv) !== undefined) return "broken";
  if (fs.readUtf8(joinRel(inv.root, "AGENTS.md")) === undefined) return "no-agents";
  const files = claudeFilesIn(fs, inv.root, "");
  if (files.length === 0) return "native";
  return files.some((f) => pullsIn(fs, inv.root, f, "AGENTS.md")) ? "wired" : "ignored";
}

/** Directories below the root that have their own AGENTS.md. */
export function nestedAgentsDirs(inv: RepoInventory): string[] {
  return inv.agentsFiles
    .map((a) => (baseOf(a.rel) === "AGENTS.md" ? dirOf(a.rel) : ""))
    .filter((d) => d !== "" && baseOf(d) !== ".claude");
}

function warn(file: string, message: string, fixHint: string): Finding {
  return { ruleId: "claude-ignores-agents", severity: "warning", file, line: 1, message, fixHint };
}

export function claudeFindings(fs: FileReader, inv: RepoInventory): Finding[] {
  const out: Finding[] = [];
  const rootFiles = claudeFilesIn(fs, inv.root, "");
  const state = claudeState(fs, inv);
  if (state === "broken") {
    const file = brokenStub(fs, inv)!;
    out.push({
      ruleId: "stub-broken",
      severity: "error",
      file,
      line: 1,
      message: `managed ${file} stub is missing or edited the ${importLineFor(file)} import`,
      fixHint: "run `agentsmd sync` to restore the import block",
    });
  }
  if (state === "ignored") {
    const file = rootFiles[0]!;
    out.push(
      warn(
        file,
        `Claude Code reads ${file} and never reads AGENTS.md, because nothing imports it`,
        file === "CLAUDE.local.md"
          ? "run `agentsmd sync` to add a CLAUDE.md that imports AGENTS.md"
          : `add an \`${importLineFor(file)}\` line to it, or run \`agentsmd sync --adopt\``,
      ),
    );
  }
  const unread: string[] = [];
  for (const dir of nestedAgentsDirs(inv)) {
    const agents = inDir(dir, "AGENTS.md");
    const own = claudeFilesIn(fs, inv.root, dir);
    if (own.length === 0) {
      if (rootFiles.length > 0) unread.push(agents);
    } else if (!own.some((f) => pullsIn(fs, inv.root, f, agents))) {
      const file = own[0]!;
      out.push(
        warn(
          file,
          `Claude Code reads this file and never reads ${agents}, because nothing imports it`,
          `add an \`${importLineFor(file)}\` line to it`,
        ),
      );
    }
  }
  if (unread.length > 0) {
    const shown = unread.slice(0, 3).join(", ");
    const more = unread.length > 3 ? ` and ${unread.length - 3} more` : "";
    out.push(
      warn(
        rootFiles[0]!,
        `Claude Code never reads ${unread.length} nested AGENTS.md file(s) because ${rootFiles[0]} exists: ${shown}${more}`,
        "run `agentsmd sync` to add a one-line CLAUDE.md next to each",
      ),
    );
  }
  return out;
}

export const stubRule: Rule = {
  id: "stub-broken",
  defaultSeverity: "error",
  run(ctx) {
    const out = claudeFindings(ctx.fs, ctx.inv).filter((f) => f.ruleId === "stub-broken");
    if (copilotCopyState(ctx.fs, ctx.inv) === "managed-broken") {
      out.push({
        ruleId: this.id,
        severity: this.defaultSeverity,
        file: ctx.inv.copilotInstructions ?? ".github/copilot-instructions.md",
        line: 1,
        message: "managed Copilot copy was edited after generation (hash mismatch)",
        fixHint: "run `agentsmd sync --copilot-copy` to regenerate it",
      });
    }
    return out;
  },
};

export const claudeIgnoresAgentsRule: Rule = {
  id: "claude-ignores-agents",
  defaultSeverity: "warning",
  run(ctx) {
    return claudeFindings(ctx.fs, ctx.inv).filter((f) => f.ruleId === "claude-ignores-agents");
  },
};
