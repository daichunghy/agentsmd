import { sha256Hex } from "./canonical-json.js";
import type { RepoInventory } from "./discovery.js";
import { hasLinkedComponent, type WriteReader } from "./fs-types.js";
import { pullsIn } from "./imports.js";
import { inDir } from "./paths.js";
import { joinRel } from "./rules/types.js";
import {
  CLAUDE_ONLY_BEGIN,
  CLAUDE_ONLY_END,
  IMPORT_BEGIN,
  IMPORT_END,
  brokenStub,
  claudeFilesIn,
  claudeState,
  importLineFor,
  nestedAgentsDirs,
} from "./targets/claude.js";
import { copilotCopyState } from "./targets/copilot.js";
import { GEMINI_SETTINGS, geminiSettings, geminiState } from "./targets/gemini.js";

export interface SyncOptions {
  adopt: boolean;
  copilotCopy: boolean;
  /** Write a root CLAUDE.md even though Claude Code v2.1.277+ does not need it. */
  claudeStub?: boolean;
}

export interface SyncResult {
  changed: string[];
  /** Set when unmanaged CLAUDE.md was left untouched (need `sync --adopt`). */
  adoptHint: string | undefined;
  /** Things sync will not do on its own, one sentence each. */
  notes: string[];
}

export const ADOPT_HINT =
  "agentsmd: unmanaged CLAUDE.md left unchanged; run sync --adopt to wrap existing content";

function importBlock(rel: string): string {
  return `${IMPORT_BEGIN}\n${importLineFor(rel)}\n${IMPORT_END}\n`;
}

function buildStub(rel: string, claudeOnly: string | undefined): string {
  const block = importBlock(rel);
  if (claudeOnly === undefined) return block;
  return `${block}\n${CLAUDE_ONLY_BEGIN}\n${claudeOnly}${CLAUDE_ONLY_END}\n`;
}

/** Replace just one unambiguous managed import block, leaving all other bytes intact. */
function repairImportBlock(text: string, rel: string): string | undefined {
  const begin = text.indexOf(IMPORT_BEGIN);
  const end = text.indexOf(IMPORT_END);
  if (begin < 0 || end < begin ||
      begin !== text.lastIndexOf(IMPORT_BEGIN) || end !== text.lastIndexOf(IMPORT_END)) {
    return undefined;
  }
  const before = text.slice(0, begin);
  const after = text.slice(end + IMPORT_END.length);
  if ((before !== "" && !before.endsWith("\n")) ||
      (after !== "" && !/^\r?\n/.test(after))) return undefined;
  const body = text.slice(begin + IMPORT_BEGIN.length, end);
  const newline = body.match(/^\r?\n/)?.[0];
  if (newline === undefined || !body.endsWith("\n")) return undefined;
  // A missing or single old import is repairable; prose or multiple imports
  // may be handwritten and must not be discarded automatically.
  const old = body.trim();
  if (old !== "" && !/^@\S+$/.test(old)) return undefined;
  return before + IMPORT_BEGIN + newline + importLineFor(rel) + newline + IMPORT_END + after;
}

function ensureTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text : text + "\n";
}

/**
 * Generate and repair the minimal wiring artifacts. Never writes AGENTS.md,
 * never writes through a symlink or modifies a multiply linked file, and never replaces hand-written content
 * without `--adopt`. A second run changes nothing.
 */
export function runSync(fs: WriteReader, inv: RepoInventory, opts: SyncOptions): SyncResult {
  const result: SyncResult = { changed: [], adoptHint: undefined, notes: [] };
  syncClaude(fs, inv, opts, result);
  syncGemini(fs, inv, result);
  if (opts.copilotCopy) syncCopilot(fs, inv, result);
  return result;
}

function write(fs: WriteReader, inv: RepoInventory, rel: string, text: string, out: SyncResult): void {
  if (hasLinkedComponent(fs, inv.root, rel)) {
    out.notes.push(`agentsmd: ${rel} is or passes through a symlink; left unchanged`);
    return;
  }
  const path = joinRel(inv.root, rel);
  if (fs.isHardLinked(path)) {
    out.notes.push(`agentsmd: ${rel} has multiple hard links; left unchanged`);
    return;
  }
  fs.writeUtf8(path, text);
  out.changed.push(rel);
}

function adoptOrHint(
  fs: WriteReader,
  inv: RepoInventory,
  rel: string,
  adopt: boolean,
  out: SyncResult,
): void {
  if (!adopt) {
    out.adoptHint = ADOPT_HINT;
    return;
  }
  const body = ensureTrailingNewline(fs.readUtf8(joinRel(inv.root, rel)) ?? "");
  write(fs, inv, rel, buildStub(rel, body), out);
}

/** The file in `dir` that sync may wrap: CLAUDE.local.md is personal, never wrapped. */
function sharedClaudeFile(files: string[]): string | undefined {
  return files.find((f) => !f.endsWith("CLAUDE.local.md"));
}

function syncClaude(fs: WriteReader, inv: RepoInventory, opts: SyncOptions, out: SyncResult): void {
  const state = claudeState(fs, inv);
  const rootFiles = claudeFilesIn(fs, inv.root, "");
  if (state === "broken") {
    const rel = brokenStub(fs, inv)!;
    const repaired = repairImportBlock(fs.readUtf8(joinRel(inv.root, rel)) ?? "", rel);
    if (repaired === undefined) {
      out.notes.push(`agentsmd: ${rel} has an ambiguous managed import block; left unchanged, repair the import manually`);
    } else {
      write(fs, inv, rel, repaired, out);
    }
  } else if (state === "native" && opts.claudeStub === true) {
    write(fs, inv, "CLAUDE.md", importBlock("CLAUDE.md"), out);
  } else if (state === "ignored") {
    const shared = sharedClaudeFile(rootFiles);
    if (shared === undefined) write(fs, inv, "CLAUDE.md", importBlock("CLAUDE.md"), out);
    else adoptOrHint(fs, inv, shared, opts.adopt, out);
  }
  // Once a root Claude file exists, nested AGENTS.md files need their own.
  if (claudeFilesIn(fs, inv.root, "").length === 0) return;
  for (const dir of nestedAgentsDirs(inv)) {
    const own = claudeFilesIn(fs, inv.root, dir);
    const agents = inDir(dir, "AGENTS.md");
    if (own.some((f) => pullsIn(fs, inv.root, f, agents))) continue;
    const shared = sharedClaudeFile(own);
    const target = inDir(dir, "CLAUDE.md");
    if (shared === undefined) write(fs, inv, target, importBlock(target), out);
    else adoptOrHint(fs, inv, shared, opts.adopt, out);
  }
}

function syncGemini(fs: WriteReader, inv: RepoInventory, out: SyncResult): void {
  if (fs.readUtf8(joinRel(inv.root, "AGENTS.md")) === undefined) return;
  if (geminiState(fs, inv) !== "unwired") return;
  const settings = geminiSettings(fs, inv.root);
  const manual = `add "AGENTS.md" to context.fileName in ${GEMINI_SETTINGS} yourself`;
  if (settings !== undefined && (settings.data === undefined || settings.hasComments)) {
    const why = settings.data === undefined ? "is not a JSON object" : "has comments";
    out.notes.push(`agentsmd: ${GEMINI_SETTINGS} ${why}; left unchanged, ${manual}`);
    return;
  }
  const data = settings?.data ?? {};
  const context = data["context"] ?? {};
  if (typeof context !== "object" || context === null || Array.isArray(context)) {
    out.notes.push(`agentsmd: context in ${GEMINI_SETTINGS} is not an object; ${manual}`);
    return;
  }
  const current = (context as Record<string, unknown>)["fileName"];
  const list =
    typeof current === "string"
      ? [current]
      : Array.isArray(current)
        ? [...current]
        : ["GEMINI.md"];
  (context as Record<string, unknown>)["fileName"] = [...list, "AGENTS.md"];
  data["context"] = context;
  write(fs, inv, GEMINI_SETTINGS, JSON.stringify(data, null, 2) + "\n", out);
}

function syncCopilot(fs: WriteReader, inv: RepoInventory, out: SyncResult): void {
  const agents = fs.readUtf8(joinRel(inv.root, "AGENTS.md"));
  if (agents === undefined) return;
  const rel = ".github/copilot-instructions.md";
  const body = ensureTrailingNewline(agents);
  const next = `<!-- agentsmd:managed sha256:${sha256Hex(body).slice(0, 8)} -->\n${body}`;
  if (fs.readUtf8(joinRel(inv.root, rel)) === next) return;
  if (copilotCopyState(fs, inv) === "unmanaged") {
    out.notes.push(`agentsmd: ${rel} was written by hand; left unchanged (move it first to get a managed copy)`);
    return;
  }
  write(fs, inv, rel, next, out);
}
