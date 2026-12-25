import { joinRel, type Finding, type Rule } from "./types.js";
import { isSameFile } from "../imports.js";
import { baseOf } from "../paths.js";
import { IMPORT_BEGIN } from "../targets/claude.js";

const THRESHOLD = 0.7;
/** Catches files that copy a part of AGENTS.md. */
const CONTAINMENT_THRESHOLD = 0.8;
/** Fewer copied lines than this is a quote, not a copy. */
const MIN_LINES = 3;

/** Normalize text for similarity: lowercase, strip md syntax, split tokens. */
export function normalizeTokens(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/<!--.*?-->/gs, "")
    .replace(/[`*_#\[\]()>-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return new Set(cleaned === "" ? [] : cleaned.split(" "));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Lines long enough to be a sentence or a command of their own. */
function substantialLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => [...normalizeTokens(l)].join(" "))
    .filter((l) => l.length >= 20);
}

/**
 * Share of `other`'s lines copied from `source`. Whole lines, because any
 * two documents in one language share most of their words.
 */
function containment(source: string, other: string): number {
  const lines = substantialLines(other);
  if (lines.length < MIN_LINES) return 0;
  const have = new Set(substantialLines(source));
  return lines.filter((l) => have.has(l)).length / lines.length;
}

/**
 * Sprawl detection: another instruction file duplicating the AGENTS.md
 * content. Managed stubs and managed copies are exempt (their body is
 * markers plus a reference, not a duplicate).
 */
export const sprawlRule: Rule = {
  id: "sprawl-duplicate",
  defaultSeverity: "error",
  run(ctx) {
    const rootAgents = ctx.inv.agentsFiles.find((a) => a.rel === "AGENTS.md");
    if (rootAgents === undefined) return [];
    const source = ctx.fs.readUtf8(joinRel(ctx.inv.root, "AGENTS.md"));
    if (source === undefined) return [];
    const sourceTokens = normalizeTokens(source);
    const findings: Finding[] = [];

    for (const file of ctx.inv.instructionFiles) {
      // Nested AGENTS.md files are a hierarchy, not copies.
      if (baseOf(file) === "AGENTS.md") continue;
      // A symlink to AGENTS.md is the same file, not a copy that can drift.
      if (isSameFile(ctx.fs, ctx.inv.root, file, "AGENTS.md")) continue;
      const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, file));
      if (text === undefined) continue;
      const first = (text.split(/\r?\n/)[0] ?? "").trim();
      if (/^<!-- agentsmd:managed/.test(first) || first === IMPORT_BEGIN) continue;
      const otherTokens = normalizeTokens(text);
      const sim = jaccard(sourceTokens, otherTokens);
      const contained = containment(source, text);
      if (sim >= THRESHOLD || contained >= CONTAINMENT_THRESHOLD) {
        const overlap = Math.max(sim, contained);
        findings.push({
          ruleId: this.id,
          severity: this.defaultSeverity,
          file,
          line: 1,
          message: `content overlaps AGENTS.md by ${(overlap * 100).toFixed(0)}% — duplicated instruction files rot silently`,
          fixHint: `delete ${file} or wire the tool to AGENTS.md with \`agentsmd sync\``,
        });
      }
    }
    return findings;
  },
};
