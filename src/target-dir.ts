import { relative, resolve } from "node:path";
import { dirOf } from "./paths.js";
import { joinRel, type RuleContext } from "./rules/types.js";

/** Repo-relative folder for `target` (a folder or file, default `cwd`). */
export function resolveTargetDir(
  ctx: RuleContext,
  cwd: string,
  target: string | undefined,
): string | undefined {
  const root = ctx.inv.root === "" ? "/" : ctx.inv.root;
  const rel = relative(root, resolve(cwd, target ?? ".")).replace(/\\/g, "/");
  if (rel === ".." || rel.startsWith("../") || /^[A-Za-z]:/.test(rel)) return undefined;
  if (rel === "") return rel;
  const path = joinRel(ctx.inv.root, rel);
  if (!ctx.fs.exists(path)) return undefined;
  return ctx.fs.listDir(path) === undefined ? dirOf(rel) : rel;
}
