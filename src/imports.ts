import type { FileReader } from "./fs-types.js";
import { parseMarkdown } from "./markdown.js";
import { dirOf, resolveRel } from "./paths.js";
import { joinRel } from "./rules/types.js";

const IMPORT = /(?:^|[\s(])@([^\s`<>()]+)/g;
/** Claude Code follows imports up to four hops. */
const MAX_DEPTH = 4;

/** Existing repo files that `rel` pulls in with `@path` (code is ignored). */
export function importsOf(fs: FileReader, root: string, rel: string): string[] {
  const text = fs.readUtf8(joinRel(root, rel));
  if (text === undefined) return [];
  const out: string[] = [];
  for (const line of parseMarkdown(text).lines) {
    if (line.kind === "fence" || line.kind === "comment") continue;
    for (const m of line.text.replace(/`[^`]*`/g, " ").matchAll(IMPORT)) {
      const raw = m[1]!.replace(/[.,;:!?]+$/, "");
      if (raw.startsWith("/") || raw.startsWith("~")) continue;
      const target = resolveRel(dirOf(rel), raw);
      if (target === undefined || target === "" || out.includes(target)) continue;
      if (fs.readUtf8(joinRel(root, target)) !== undefined) out.push(target);
    }
  }
  return out;
}

/** Every file reached from `rel` through imports, in load order. */
export function importClosure(fs: FileReader, root: string, rel: string): string[] {
  const seen: string[] = [];
  const visit = (file: string, depth: number): void => {
    if (depth >= MAX_DEPTH) return;
    for (const next of importsOf(fs, root, file)) {
      if (next === rel || seen.includes(next)) continue;
      seen.push(next);
      visit(next, depth + 1);
    }
  };
  visit(rel, 0);
  return seen;
}

/** True when both names point at one file (same path, or a symlink). */
export function isSameFile(fs: FileReader, root: string, a: string, b: string): boolean {
  if (a === b) return true;
  const ra = fs.realPath(joinRel(root, a));
  return ra !== undefined && ra === fs.realPath(joinRel(root, b));
}

/** True when loading `from` also delivers the content of `target`. */
export function pullsIn(fs: FileReader, root: string, from: string, target: string): boolean {
  if (fs.readUtf8(joinRel(root, target)) === undefined) return false;
  return [from, ...importClosure(fs, root, from)].some((f) => isSameFile(fs, root, f, target));
}
