import { baseOf, dirOf, dirsDownTo, inDir } from "./paths.js";
import { importClosure, isSameFile } from "./imports.js";
import { joinRel, type RuleContext } from "./rules/types.js";
import { claudeFilesIn } from "./targets/claude.js";
import { geminiFileNames } from "./targets/gemini.js";

export interface ExplainEntry {
  file: string;
  note?: string;
}

export interface ToolView {
  tool: "claude-code" | "codex" | "gemini-cli" | "copilot-cli" | "cursor";
  name: string;
  reads: ExplainEntry[];
  skips: ExplainEntry[];
}

/**
 * Which repository files each agent loads when it is started in `dir`
 * (repo-relative, "" for the root), with each tool's default settings.
 * Personal files outside the repository are not considered.
 */
export function explain(ctx: RuleContext, dir: string): ToolView[] {
  return [claude(ctx, dir), codex(ctx, dir), gemini(ctx, dir), copilot(ctx, dir), cursor(ctx, dir)];
}

function has(ctx: RuleContext, rel: string): boolean {
  return ctx.fs.readUtf8(joinRel(ctx.inv.root, rel)) !== undefined;
}

/** `names` in every directory from the root down to `dir`. */
function along(ctx: RuleContext, dir: string, names: string[]): string[] {
  return dirsDownTo(dir)
    .flatMap((d) => names.map((n) => inDir(d, n)))
    .filter((rel) => has(ctx, rel));
}

/** Add each file, then whatever it imports, once. */
function load(ctx: RuleContext, view: ToolView, files: string[], imports: boolean): void {
  const add = (file: string, note?: string): void => {
    if (view.reads.some((r) => isSameFile(ctx.fs, ctx.inv.root, r.file, file))) return;
    view.reads.push(note === undefined ? { file } : { file, note });
  };
  for (const file of files) {
    add(file);
    if (!imports) continue;
    for (const next of importClosure(ctx.fs, ctx.inv.root, file)) add(next, `imported by ${file}`);
  }
}

function delivered(ctx: RuleContext, view: ToolView, file: string): boolean {
  return view.reads.some((r) => isSameFile(ctx.fs, ctx.inv.root, r.file, file));
}

function claude(ctx: RuleContext, dir: string): ToolView {
  const view: ToolView = { tool: "claude-code", name: "Claude Code", reads: [], skips: [] };
  const own = dirsDownTo(dir).flatMap((d) => claudeFilesIn(ctx.fs, ctx.inv.root, d));
  const agents = along(ctx, dir, ["AGENTS.md", ".claude/AGENTS.md"]);
  load(ctx, view, own.length > 0 ? own : agents, true);
  for (const file of agents) {
    const same = view.reads.find((r) => isSameFile(ctx.fs, ctx.inv.root, r.file, file));
    if (same === undefined) {
      view.skips.push({ file, note: `${own[0]} exists and nothing imports this file` });
    } else if (same.file !== file) {
      same.note = `same file as ${file}`;
    }
  }
  for (const file of ctx.inv.files) {
    if (!file.startsWith(".claude/rules/") || !file.endsWith(".md")) continue;
    const scoped = /^paths:/m.test(frontmatter(ctx, file));
    view.reads.push({ file, note: scoped ? "only for matching paths" : "rule file" });
  }
  for (const file of along(ctx, dir, ["AGENTS.override.md"])) {
    view.skips.push({ file, note: "Claude Code does not read override files" });
  }
  return view;
}

function codex(ctx: RuleContext, dir: string): ToolView {
  const view: ToolView = { tool: "codex", name: "Codex", reads: [], skips: [] };
  const budget = ctx.inv.config.budgets.codexChainBytes;
  let left = budget;
  for (const d of dirsDownTo(dir)) {
    const override = inDir(d, "AGENTS.override.md");
    const agents = inDir(d, "AGENTS.md");
    const overridden = has(ctx, override);
    if (overridden && has(ctx, agents)) {
      view.skips.push({ file: agents, note: "replaced by AGENTS.override.md" });
    }
    const file = overridden ? override : agents;
    const bytes = ctx.fs.readBytes(joinRel(ctx.inv.root, file))?.length;
    if (bytes === undefined) continue;
    if ((ctx.fs.readUtf8(joinRel(ctx.inv.root, file)) ?? "").trim() === "") {
      view.skips.push({ file, note: "empty" });
    } else if (left === 0) {
      view.skips.push({ file, note: `the ${budget}-byte budget is already used up` });
    } else {
      const note = bytes > left ? `cut off: only ${left} of ${bytes} bytes fit` : `${bytes} bytes`;
      view.reads.push({ file, note });
      left -= Math.min(left, bytes);
    }
  }
  return view;
}

function gemini(ctx: RuleContext, dir: string): ToolView {
  const view: ToolView = { tool: "gemini-cli", name: "Gemini CLI", reads: [], skips: [] };
  const names = geminiFileNames(ctx.fs, ctx.inv.root);
  load(ctx, view, along(ctx, dir, names), true);
  for (const file of along(ctx, dir, ["AGENTS.md", "GEMINI.md"])) {
    if (delivered(ctx, view, file)) continue;
    view.skips.push({ file, note: `context.fileName does not list ${baseOf(file)}` });
  }
  return view;
}

function copilot(ctx: RuleContext, dir: string): ToolView {
  const view: ToolView = { tool: "copilot-cli", name: "Copilot CLI", reads: [], skips: [] };
  const repoWide = ".github/copilot-instructions.md";
  if (has(ctx, repoWide)) load(ctx, view, [repoWide], true);
  load(ctx, view, along(ctx, dir, ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md"]), true);
  load(ctx, view, along(ctx, dir, ["GEMINI.md"]), false);
  for (const file of ctx.inv.copilotPathInstructions) {
    view.reads.push({ file, note: "only for files matching applyTo" });
  }
  return view;
}

function frontmatter(ctx: RuleContext, rel: string): string {
  const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, rel)) ?? "";
  return /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
}

function cursor(ctx: RuleContext, dir: string): ToolView {
  const view: ToolView = { tool: "cursor", name: "Cursor", reads: [], skips: [] };
  load(ctx, view, along(ctx, dir, ["AGENTS.md"]), false);
  const ruleDirs = dirsDownTo(dir).map((d) => inDir(d, ".cursor/rules"));
  for (const file of ctx.inv.files) {
    if (!ruleDirs.includes(dirOf(file))) continue;
    if (file.endsWith(".mdc")) {
      const always = /^alwaysApply:\s*true\b/m.test(frontmatter(ctx, file));
      view.reads.push(always ? { file } : { file, note: "only when the rule applies" });
    } else if (file.endsWith(".md")) {
      view.skips.push({ file, note: "not .mdc, so the Cursor editor ignores it" });
    }
  }
  return view;
}

export function renderExplain(views: ToolView[], dir: string): string {
  const line = (verb: string, e: ExplainEntry): string =>
    `  ${verb}  ${e.file}${e.note === undefined ? "" : `  (${e.note})`}`;
  const blocks = views.map((v) =>
    [
      v.name,
      ...(v.reads.length === 0 ? ["  reads  nothing"] : v.reads.map((e) => line("reads", e))),
      ...v.skips.map((e) => line("skips", e)),
    ].join("\n"),
  );
  const where = dir === "" ? "the repository root" : `${dir}/`;
  return `Instruction files for an agent started in ${where}\n\n${blocks.join("\n\n")}\n`;
}
