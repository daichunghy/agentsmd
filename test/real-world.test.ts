import { describe, expect, it } from "vitest";
import { buildInventory } from "../src/discovery.js";
import { explain } from "../src/explain.js";
import { lint } from "../src/lint.js";
import { runSync } from "../src/sync.js";
import type { RuleContext } from "../src/rules/types.js";
import { MemFs } from "./helpers.js";

/* Each case comes from running agentsmd on large public repositories. */

function repo(files: Record<string, string>, links: Record<string, string> = {}): RuleContext & { fs: MemFs } {
  const fs = new MemFs({ ".git/config": "", ...files }, links);
  return { fs, inv: buildInventory(fs, "", "") };
}

const ids = (ctx: RuleContext) => lint(ctx).map((f) => f.ruleId);
const messages = (ctx: RuleContext) => lint(ctx).map((f) => f.message);
const SYNC = { adopt: false, copilotCopy: false };

describe("dead-path does not cry wolf", () => {
  it("ignores branches, packages, routes, commands, patterns and outputs", () => {
    const ctx = repo({
      ".gitignore": "*.log\n/reports/\n",
      "AGENTS.md": [
        "`origin/main`, `feat/`, `langchain-ai/langchain-aws`, `actions/checkout`, `try/finally`",
        "`next/font`, `next.js`, `/merging-prs`, `/g`, `github.com/a/b.md`, `.spec.ts`, `CLAUDE.md`",
        "`path/to/file.ts`, `my-component.tsx`, `packages/ui/...`, `../sibling-repo`",
        "`node_modules/next/dist/docs`, `.env.local`, `debug.log`, `reports/summary.md`",
      ].join("\n"),
    });
    expect(messages(ctx)).toEqual([]);
  });

  it("resolves from the file's folder, by suffix and without a module extension", () => {
    const ctx = repo({
      "AGENTS.md": "`page.tsx`, `server/index.ts`, `hooks/useThing`",
      "apps/web/AGENTS.md": "`src/page.tsx` and `./src/page.tsx:12`",
      "apps/web/src/page.tsx": "",
      "packages/core/server/index.ts": "",
      "packages/core/hooks/useThing.ts": "",
    });
    expect(messages(ctx)).toEqual([]);
  });

  it("still reports removed files, and only warns for a bare name", () => {
    const ctx = repo({ "AGENTS.md": "`src/gone.ts`\n`settings.json`\n" });
    expect(lint(ctx).map((f) => [f.severity, f.line])).toEqual([["error", 1], ["warning", 2]]);
  });
});

describe("dead-command reads code, not prose", () => {
  it("ignores English and finds nested Makefiles and package.json files", () => {
    const ctx = repo({
      "AGENTS.md": [
        "Please make sure to make changes and npm run the thing.",
        "`make -C sub anything`, `FOO=1 make lint`, `pnpm run docs`",
        "```sh",
        "make test # make sure it passes",
        "```",
      ].join("\n"),
      "libs/a/Makefile": ".PHONY: test\ntest lint:\n\techo\n",
      "docs/package.json": '{"scripts":{"docs":"x"}}',
    });
    expect(messages(ctx)).toEqual([]);
  });

  it("reports a missing target or script written as code", () => {
    const ctx = repo({ "AGENTS.md": "Run `make nope && pnpm run gone`.\n", Makefile: "test:\n\techo\n" });
    expect(ids(ctx)).toEqual(["dead-command", "dead-command"]);
  });
});

describe("Claude Code and AGENTS.md", () => {
  it("accepts a hand-written import and a symlink", () => {
    expect(ids(repo({ "AGENTS.md": "# g", "CLAUDE.md": "@AGENTS.md\n\nMore." }))).toEqual([]);
    expect(ids(repo({ "AGENTS.md": "# g" }, { "CLAUDE.md": "AGENTS.md" }))).toEqual([]);
  });

  it("says nothing about a CLAUDE.md when there is no AGENTS.md", () => {
    expect(ids(repo({ "CLAUDE.md": "# mine" }))).toEqual([]);
  });

  it("catches CLAUDE.local.md switching AGENTS.md off", () => {
    const ctx = repo({ "AGENTS.md": "# g", "CLAUDE.local.md": "my notes" });
    expect(ids(ctx)).toEqual(["claude-ignores-agents"]);
    expect(runSync(ctx.fs, ctx.inv, SYNC).changed).toEqual(["CLAUDE.md"]);
    expect(ids(ctx)).toEqual([]);
  });

  it("catches nested AGENTS.md files hidden by a root CLAUDE.md, and sync fixes them", () => {
    const ctx = repo({ "AGENTS.md": "# g", "CLAUDE.md": "@AGENTS.md\n", "api/AGENTS.md": "# api" });
    expect(messages(ctx)[0]).toContain("never reads 1 nested AGENTS.md");
    expect(runSync(ctx.fs, ctx.inv, SYNC).changed).toEqual(["api/CLAUDE.md"]);
    const after = buildInventory(ctx.fs, "", "");
    expect(lint({ fs: ctx.fs, inv: after })).toEqual([]);
    expect(runSync(ctx.fs, after, SYNC).changed).toEqual([]);
  });
});

describe("sync never destroys files", () => {
  it("leaves a CLAUDE.md symlink and its AGENTS.md alone, even with --adopt", () => {
    const ctx = repo({ "AGENTS.md": "# keep me\n" }, { "CLAUDE.md": "AGENTS.md" });
    expect(runSync(ctx.fs, ctx.inv, { adopt: true, copilotCopy: true }).changed).not.toContain("CLAUDE.md");
    expect(ctx.fs.readUtf8("AGENTS.md")).toBe("# keep me\n");
  });

  it("does not rewrite Gemini settings that have comments or are invalid", () => {
    for (const settings of ['{\n  // mine\n  "theme": "dark"\n}', "{ broken"]) {
      const ctx = repo({ "AGENTS.md": "# g", ".gemini/settings.json": settings });
      const result = runSync(ctx.fs, ctx.inv, SYNC);
      expect(result.changed).toEqual([]);
      expect(result.notes).toHaveLength(1);
      expect(ctx.fs.readUtf8(".gemini/settings.json")).toBe(settings);
    }
  });

  it("does not overwrite hand-written Copilot instructions", () => {
    const ctx = repo({ "AGENTS.md": "# g", ".github/copilot-instructions.md": "mine\n" });
    const result = runSync(ctx.fs, ctx.inv, { adopt: true, copilotCopy: true });
    expect(result.changed).toEqual([]);
    expect(ctx.fs.readUtf8(".github/copilot-instructions.md")).toBe("mine\n");
  });
});

describe("hierarchies", () => {
  it("treats nested AGENTS.md as a hierarchy, not a duplicate", () => {
    const text = "Run the whole test suite before you commit.\nKeep every function small.\nNever edit generated files.\n";
    expect(ids(repo({ "AGENTS.md": text, "api/AGENTS.md": text }))).toEqual([]);
  });

  it("checks the Codex budget for every folder that has instructions", () => {
    const ctx = repo({ "AGENTS.md": "a".repeat(20000), "api/AGENTS.md": "b".repeat(20000), "api/v1/AGENTS.md": "c" });
    expect(lint(ctx).map((f) => [f.ruleId, f.severity, f.file])).toEqual([
      ["codex-budget-overflow", "warning", "api/AGENTS.md"],
    ]);
  });
});

describe("explain", () => {
  const ctx = repo({
    "AGENTS.md": "root",
    "CLAUDE.md": "claude only",
    "api/AGENTS.md": "api",
    "api/AGENTS.override.md": "override",
    "GEMINI.md": "gem",
    ".cursor/rules/a.mdc": "---\nalwaysApply: true\n---\nx",
    ".cursor/rules/b.md": "x",
  });
  const view = (tool: string) => {
    const v = explain(ctx, "api").find((t) => t.tool === tool)!;
    return { reads: v.reads.map((e) => e.file), skips: v.skips.map((e) => e.file) };
  };

  it("lists what each tool reads and skips", () => {
    expect(view("claude-code")).toEqual({
      reads: ["CLAUDE.md"],
      skips: ["AGENTS.md", "api/AGENTS.md", "api/AGENTS.override.md"],
    });
    expect(view("codex")).toEqual({ reads: ["AGENTS.md", "api/AGENTS.override.md"], skips: ["api/AGENTS.md"] });
    expect(view("gemini-cli")).toEqual({ reads: ["GEMINI.md"], skips: ["AGENTS.md", "api/AGENTS.md"] });
    expect(view("cursor")).toEqual({
      reads: ["AGENTS.md", "api/AGENTS.md", ".cursor/rules/a.mdc"],
      skips: [".cursor/rules/b.md"],
    });
    expect(view("copilot-cli").reads).toEqual(["AGENTS.md", "CLAUDE.md", "api/AGENTS.md", "GEMINI.md"]);
  });
});
