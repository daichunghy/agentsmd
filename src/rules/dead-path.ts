import { parseMarkdown } from "../markdown.js";
import { baseOf, dirOf, resolveRel } from "../paths.js";
import { joinRel, type Finding, type Rule, type RuleContext } from "./types.js";

/*
 * Backticks hold far more than paths: branches, packages, URLs routes, slash
 * commands, placeholders. A finding here has to be worth acting on, so a
 * token is only treated as a path on clear evidence, and anything that exists
 * anywhere in the repository counts as found.
 */

const TOKEN = /`([^`]+)`/g;
const CANDIDATE = /^(?:\.{1,2}\/)*\.?\w[\w\-./]*$/;
const LINE_SUFFIX = /(?::\d+)+$|#L\d+.*$/;
const KNOWN_EXT =
  /[\w-]\.(md|mdx|mdc|json|ya?ml|toml|ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|rb|php|swift|c|h|cpp|sh|sql|txt|lock|cfg|ini|html|css|scss)$/i;
/** Named in prose as concepts, whether or not the repo has one. */
const INSTRUCTION_NAMES = new Set([
  "AGENTS.md", "AGENTS.override.md", "CLAUDE.md", "CLAUDE.local.md", "GEMINI.md", "SKILL.md",
]);
/** `next.js` is a product, `actions/checkout` is a GitHub Action. */
const NOT_A_PATH =
  /(^|\/)(next|node|vue|nuxt|three|d3|express|react)\.js$|^actions\/(checkout|cache|github-script|setup-|upload-artifact|download-artifact)/i;
/** Import specifiers usually leave these off. */
const MODULE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".rs", ".go"];
/** A missing path under one of these is rot even if the folder went too. */
const SOURCE_DIRS = new Set([
  "src", "lib", "app", "apps", "packages", "crates", "test", "tests", "docs", "scripts",
]);
const DOMAIN = /^[\w-]+(\.[\w-]+)*\.(com|io|org|dev|ai|net|app|co)$/i;
/** Build output, dependencies and environments: absent from a clean checkout. */
const GENERATED = new Set([
  "node_modules", "dist", "build", "out", "target", "coverage",
  ".next", ".venv", "venv", "__pycache__",
]);
const PLACEHOLDER =
  /^path\/to\/|(^|\/)((my|your|some|example)[-_.]|(foo|bar|baz|kebab-case|camelCase|PascalCase|snake_case)([-_.\/]|$))|\.\.\.|YYYY|XXX|NNN/;

interface Ignore {
  names: string[];
  extensions: string[];
}

function readGitignore(ctx: RuleContext): Ignore {
  const out: Ignore = { names: [], extensions: [] };
  const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, ".gitignore")) ?? "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(\*\*\/|\/)/, "").replace(/\/(\*\*)?$/, "");
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    if (/^\*\.[\w.]+$/.test(line)) out.extensions.push(line.slice(1));
    else if (!/[*?[]/.test(line)) out.names.push(line);
  }
  return out;
}

function isIgnored(rel: string, ignore: Ignore): boolean {
  if (rel.split("/").some((s) => GENERATED.has(s))) return true;
  if (baseOf(rel).startsWith(".env")) return true;
  if (ignore.extensions.some((e) => rel.endsWith(e))) return true;
  return ignore.names.some((n) => `/${rel}/`.includes(`/${n}/`));
}

/** Every file and directory path, grouped by its last segment. */
function indexByName(files: string[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const file of files) {
    for (let path = file; path !== "" && !seen.has(path); path = dirOf(path)) {
      seen.add(path);
      const name = baseOf(path);
      const list = index.get(name);
      if (list === undefined) index.set(name, [path]);
      else list.push(path);
    }
  }
  return index;
}

/** Backtick-quoted relative paths that no longer exist. */
export const deadPathRule: Rule = {
  id: "dead-path",
  defaultSeverity: "error",
  run(ctx) {
    const findings: Finding[] = [];
    const ignore = readGitignore(ctx);
    const index = indexByName(ctx.inv.files);
    const exists = (rel: string | undefined): boolean =>
      rel !== undefined && ctx.fs.exists(joinRel(ctx.inv.root, rel));
    const existsSomewhere = (rel: string): boolean =>
      (index.get(baseOf(rel)) ?? []).some((p) => p === rel || p.endsWith(`/${rel}`));

    for (const file of ctx.inv.instructionFiles) {
      const text = ctx.fs.readUtf8(joinRel(ctx.inv.root, file));
      if (text === undefined) continue;
      const here = dirOf(file);
      const lines = parseMarkdown(text).lines;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (line.kind === "comment" || line.kind === "fence") continue;
        const prevLine = lines[i - 1];
        const nextLine = lines[i + 1];
        const prevText =
          prevLine && prevLine.kind !== "comment" && prevLine.kind !== "fence"
            ? prevLine.text
            : "";
        const nextText =
          nextLine && nextLine.kind !== "comment" && nextLine.kind !== "fence"
            ? nextLine.text
            : "";
        for (const m of line.text.matchAll(TOKEN)) {
          const token = m[1]!.replace(LINE_SUFFIX, "");
          if (!CANDIDATE.test(token)) continue;
          const rel = token.replace(/\/+$/, "");
          const plain = rel.replace(/^(\.{1,2}\/)+/, "");
          const first = plain.split("/")[0]!;
          const nested = plain.includes("/");
          if (nested && DOMAIN.test(first)) continue;
          // `.test.ts` and `.d.ts` name a kind of file, not one file.
          if (!rel.includes("/") && (rel.startsWith(".") || INSTRUCTION_NAMES.has(rel))) continue;
          // Outside the repository: nothing here to check it against.
          if (rel.startsWith("../") && resolveRel(here, rel) === undefined) continue;
          const evidence =
            KNOWN_EXT.test(baseOf(plain)) ||
            rel !== plain ||
            (nested &&
              (SOURCE_DIRS.has(first) || exists(resolveRel(here, first)) || exists(first)));
          if (!evidence || PLACEHOLDER.test(plain) || NOT_A_PATH.test(plain)) continue;
          if (isIgnored(plain, ignore)) continue;
          if (exists(resolveRel(here, rel)) || exists(resolveRel("", rel))) continue;
          if (!rel.startsWith("../") && existsSomewhere(plain)) continue;
          if (nested && MODULE_EXTENSIONS.some((e) => existsSomewhere(plain + e))) continue;
          if (/\bif (it )?(exists|present)\b/i.test(line.text)) continue;
          const after = `${line.text.slice((m.index ?? 0) + m[0].length)} ${nextText}`.trimStart();
          const before = `${prevText} ${line.text.slice(0, m.index ?? 0)}`;
          if (
            !KNOWN_EXT.test(baseOf(plain)) &&
            rel === plain &&
            !token.endsWith("/") &&
            (/^(?:[\w-]+\s+){0,2}branch(?:es)?\b/i.test(after) ||
              /\bbranch(?:es)?\s+(?:is|are|named|called)\b[^.!;]*$/i.test(before))
          ) {
            continue;
          }
          // A bare name may describe an output or a naming scheme, and a
          // generated file is absent from a clean checkout.
          const weak = !rel.includes("/") || /generated|gitignored/i.test(line.text);
          findings.push({
            ruleId: this.id,
            severity: weak ? "warning" : this.defaultSeverity,
            file,
            line: line.n,
            message: `path \`${rel}\` referenced in instructions does not exist`,
            fixHint: `remove or update the reference, or create ${rel}`,
          });
        }
      }
    }
    return findings;
  },
};
