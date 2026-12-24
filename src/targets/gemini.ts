import type { RepoInventory } from "../discovery.js";
import type { FileReader } from "../fs-types.js";
import { pullsIn } from "../imports.js";
import { stripJsonComments } from "../jsonc.js";
import { joinRel, type Finding, type Rule } from "../rules/types.js";

export const GEMINI_SETTINGS = ".gemini/settings.json";

export interface GeminiSettings {
  data: Record<string, unknown> | undefined;
  /** Rewriting a file with comments would delete them. */
  hasComments: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Undefined when there is no settings file; `data` is undefined when unreadable. */
export function geminiSettings(fs: FileReader, root: string): GeminiSettings | undefined {
  const text = fs.readUtf8(joinRel(root, GEMINI_SETTINGS));
  if (text === undefined) return undefined;
  const stripped = stripJsonComments(text);
  const hasComments = stripped !== text;
  try {
    const data: unknown = JSON.parse(stripped);
    return { data: isObject(data) ? data : undefined, hasComments };
  } catch {
    return { data: undefined, hasComments };
  }
}

/** File names Gemini CLI loads in this project (default: GEMINI.md). */
export function geminiFileNames(fs: FileReader, root: string): string[] {
  const context = geminiSettings(fs, root)?.data?.["context"];
  const name = isObject(context) ? context["fileName"] : undefined;
  if (typeof name === "string") return [name];
  if (Array.isArray(name)) return name.filter((n): n is string => typeof n === "string");
  return ["GEMINI.md"];
}

export type GeminiState = "absent" | "wired" | "unwired";

export function geminiState(fs: FileReader, inv: RepoInventory): GeminiState {
  const hasGemini = fs.exists(joinRel(inv.root, "GEMINI.md"));
  if (!hasGemini && geminiSettings(fs, inv.root) === undefined) return "absent";
  const names = geminiFileNames(fs, inv.root);
  if (names.includes("AGENTS.md")) return "wired";
  return hasGemini && pullsIn(fs, inv.root, "GEMINI.md", "AGENTS.md") ? "wired" : "unwired";
}

export function geminiFindings(fs: FileReader, inv: RepoInventory): Finding[] {
  if (fs.readUtf8(joinRel(inv.root, "AGENTS.md")) === undefined) return [];
  if (geminiState(fs, inv) !== "unwired") return [];
  return [
    {
      ruleId: "gemini-unwired",
      severity: "warning",
      file: GEMINI_SETTINGS,
      line: 1,
      message: "Gemini CLI detected but context.fileName does not include AGENTS.md",
      fixHint: "run `agentsmd sync` to add AGENTS.md to context.fileName",
    },
  ];
}

export const geminiUnwiredRule: Rule = {
  id: "gemini-unwired",
  defaultSeverity: "warning",
  run(ctx) {
    return geminiFindings(ctx.fs, ctx.inv);
  },
};
