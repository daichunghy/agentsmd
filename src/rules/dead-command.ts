import { baseOf } from "../paths.js";
import { codeCommands } from "./commands.js";
import { joinRel, type Finding, type Rule, type RuleContext } from "./types.js";

const RUNNERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const NAME = /^[\w][\w:.-]*[\w]$|^\w$/;
// Built-ins, aliases and commands forwarded to npm take precedence over shorthand scripts.
const PNPM_VERBS = new Set([
  "access", "add", "adduser", "approve-builds", "audit", "bin", "c", "cache",
  "cat-file", "cat-index", "clean", "completion", "config", "create", "dedupe",
  "deploy", "deprecate", "dist-tag", "dlx", "doctor", "env", "exec", "fetch",
  "find-hash", "get", "help", "i", "ignored-builds", "import", "info", "init",
  "install", "install-test", "it", "licenses", "link", "list", "ln", "login",
  "logout", "ls", "org", "outdated", "owner", "pack", "patch", "patch-commit",
  "patch-remove", "ping", "profile", "prune", "publish", "rb", "rebuild",
  "recursive", "remove", "rm", "root", "rt", "run", "run-script", "runtime",
  "search", "self-update", "server", "set", "setup", "show", "stage", "start",
  "store", "t", "team", "test", "token", "uninstall", "unlink", "unpublish",
  "up", "update", "upgrade", "version", "view", "whoami", "why",
]);
const JUST_VERBS = new Set([
  "choose", "completions", "dump", "edit", "evaluate", "fmt", "help", "init",
  "list", "show", "summary", "version",
]);

interface DefinedCommands {
  scripts: Set<string>;
  targets: Set<string>;
  /** A pattern or generated rule can build any target. */
  anyTarget: boolean;
  recipes?: Set<string>;
  /** Imports can provide recipes outside the discovered justfiles. */
  anyRecipe: boolean;
}

/** Scripts, targets and recipes from across the repo. */
function definedCommands(ctx: RuleContext): DefinedCommands {
  const out: DefinedCommands = {
    scripts: new Set(), targets: new Set(), anyTarget: false, anyRecipe: false,
  };
  for (const file of ctx.inv.files) {
    const base = baseOf(file);
    if (base === "package.json") {
      try {
        const pkg = JSON.parse(ctx.fs.readUtf8(joinRel(ctx.inv.root, file)) ?? "") as {
          scripts?: Record<string, unknown>;
        };
        for (const k of Object.keys(pkg.scripts ?? {})) out.scripts.add(k);
      } catch {
        /* malformed package.json is out of scope for this rule */
      }
    } else if (/^(GNUmakefile|[Mm]akefile)$|\.mk$/.test(base)) {
      const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, file)) ?? "";
      for (const m of text.matchAll(/^([^\s#:=\t][^#:=\n]*):(?!=)/gm)) {
        for (const target of m[1]!.trim().split(/\s+/)) {
          if (target.includes("%") || target.includes("$")) out.anyTarget = true;
          else out.targets.add(target);
        }
      }
    } else if (base === "justfile" || base === "Justfile") {
      const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, file));
      if (text === undefined || /^import\??[ \t]/m.test(text)) {
        out.anyRecipe = true;
        continue;
      }
      const recipes = (out.recipes ??= new Set());
      // Only top-level headers, including quiet and parameterized recipes. Exclude :=.
      for (const m of text.matchAll(/^@?([\w-]+)(?:[ \t][^:\r\n]*)?:(?!=)/gm)) {
        recipes.add(m[1]!);
      }
      // Aliases and module names are also valid first arguments.
      for (const m of text.matchAll(/^(?:alias|mod\??)[ \t]+([\w-]+)/gm)) {
        recipes.add(m[1]!);
      }
    }
  }
  return out;
}

/** Referenced package scripts, make targets and just recipes that are not defined. */
export const deadCommandRule: Rule = {
  id: "dead-command",
  defaultSeverity: "error",
  run(ctx) {
    const findings: Finding[] = [];
    const defined = definedCommands(ctx);
    for (const file of ctx.inv.instructionFiles) {
      const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, file));
      if (text === undefined) continue;
      for (const { line, words } of codeCommands(text)) {
        const [bin, verb, script] = words as [string, string, string?];
        const report = (message: string, fixHint: string): void => {
          findings.push({
            ruleId: "dead-command",
            severity: "error",
            file,
            line,
            message,
            fixHint,
          });
        };
        if (RUNNERS.has(bin) && verb === "run") {
          if (script !== undefined && NAME.test(script) && !defined.scripts.has(script)) {
            report(
              `\`${bin} run ${script}\` referenced but not defined in any package.json`,
              `add a "${script}" script or update the instruction`,
            );
          }
        } else if (bin === "pnpm" && words.length === 2) {
          if (NAME.test(verb) && !PNPM_VERBS.has(verb) && !defined.scripts.has(verb)) {
            report(
              `\`pnpm ${verb}\` referenced but not defined in any package.json`,
              `add a "${verb}" script or update the instruction`,
            );
          }
        } else if (bin === "npm" && (verb === "test" || verb === "start")) {
          if (!defined.scripts.has(verb)) {
            report(
              `\`npm ${verb}\` referenced but no "${verb}" script is defined`,
              `define "${verb}" in package.json or use \`npm run <script>\``,
            );
          }
        } else if (bin === "just" && defined.recipes && !defined.anyRecipe) {
          // Check only a literal first argument, never options, overrides or expansions.
          if (/^[a-zA-Z_][\w-]*$/.test(verb) && !JUST_VERBS.has(verb) && !defined.recipes.has(verb)) {
            report(
              `\`just ${verb}\` referenced but no such recipe exists`,
              `add a ${verb}: recipe to the justfile or update the instruction`,
            );
          }
        } else if (bin === "make" && !defined.anyTarget) {
          // -C and -f point at a Makefile we cannot name reliably.
          const args = words.slice(1);
          if (args.some((a) => /^(-C|-f|--directory|--file)/.test(a))) continue;
          const target = args.find((a) => !a.startsWith("-") && !a.includes("="));
          if (target !== undefined && NAME.test(target) && !defined.targets.has(target)) {
            report(
              `\`make ${target}\` referenced but no such target exists`,
              `add a ${target}: target to the Makefile or update the instruction`,
            );
          }
        }
      }
    }
    return findings;
  },
};
