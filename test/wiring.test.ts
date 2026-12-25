import { describe, expect, it } from "vitest";
import { buildInventory } from "../src/discovery.js";
import { runRules } from "../src/rules/registry.js";
import { claudeState, stubRule, claudeIgnoresAgentsRule, IMPORT_BEGIN, IMPORT_END } from "../src/targets/claude.js";
import { geminiState, geminiUnwiredRule } from "../src/targets/gemini.js";
import { runDoctor } from "../src/wiring.js";
import type { RuleContext } from "../src/rules/types.js";
import { canonicalJson } from "../src/canonical-json.js";
import { MemFs } from "./helpers.js";

function ctxFor(tree: Record<string, string>, cwdRel = ""): RuleContext {
  const fs = new MemFs(tree);
  return { fs, inv: buildInventory(fs, "", cwdRel) };
}

const STUB = [IMPORT_BEGIN, "@AGENTS.md", IMPORT_END].join("\n") + "\n";

describe("claudeState", () => {
  it("native when no CLAUDE.md anywhere", () => {
    expect(claudeState(ctxFor({ ".git/config": "", "AGENTS.md": "# g" }).fs, ctxFor({ ".git/config": "", "AGENTS.md": "# g" }).inv)).toBe("native");
  });
  it("wired for pristine stub", () => {
    const ctx = ctxFor({ ".git/config": "", "AGENTS.md": "# g", "CLAUDE.md": STUB });
    expect(claudeState(ctx.fs, ctx.inv)).toBe("wired");
    expect(runRules(ctx, [stubRule, claudeIgnoresAgentsRule])).toEqual([]);
  });
  it("broken when import line edited out", () => {
    const broken = STUB.replace("@AGENTS.md", "@OLD.md");
    const ctx = ctxFor({ ".git/config": "", "AGENTS.md": "# g", "CLAUDE.md": broken });
    expect(claudeState(ctx.fs, ctx.inv)).toBe("broken");
    const findings = runRules(ctx, [stubRule, claudeIgnoresAgentsRule]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ ruleId: "stub-broken", severity: "error", file: "CLAUDE.md" });
  });
  it("ignored for a hand-written CLAUDE.md without an import", () => {
    const ctx = ctxFor({ ".git/config": "", "AGENTS.md": "# g", "CLAUDE.md": "# my rules\n" });
    expect(claudeState(ctx.fs, ctx.inv)).toBe("ignored");
    const findings = runRules(ctx, [stubRule, claudeIgnoresAgentsRule]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ ruleId: "claude-ignores-agents", severity: "warning" });
  });
});

describe("geminiState", () => {
  it("absent without any gemini surface", () => {
    const ctx = ctxFor({ ".git/config": "", "AGENTS.md": "# g" });
    expect(geminiState(ctx.fs, ctx.inv)).toBe("absent");
    expect(runRules(ctx, [geminiUnwiredRule])).toEqual([]);
  });
  it("wired when context.fileName includes AGENTS.md", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "# g",
      "GEMINI.md": "# g2",
      ".gemini/settings.json": '{"context":{"fileName":["AGENTS.md","GEMINI.md"]}}',
    });
    expect(geminiState(ctx.fs, ctx.inv)).toBe("wired");
  });
  it("unwired when fileName misses AGENTS.md (string or array)", () => {
    for (const settings of ['{"context":{"fileName":"GEMINI.md"}}', '{"context":{"fileName":["GEMINI.md"]}}', "{"]) {
      const ctx = ctxFor({
        ".git/config": "",
        "AGENTS.md": "# g",
        "GEMINI.md": "# g2",
        ".gemini/settings.json": settings,
      });
      expect(geminiState(ctx.fs, ctx.inv)).toBe("unwired");
      expect(runRules(ctx, [geminiUnwiredRule])).toHaveLength(1);
    }
  });
});

describe("runDoctor", () => {
  it("summarizes every detected tool deterministically", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "# g",
      "CLAUDE.md": "# mine\n",
    });
    const a = runDoctor(ctx);
    const b = runDoctor(ctx);
    expect(a.summary).toBe(b.summary);
    expect(a.summary).toContain("codex: native");
    expect(a.summary).toContain("cursor: native AGENTS.md — present");
    expect(a.summary).toContain("claude-code: ignores AGENTS.md");
    expect(a.summary).toContain("gemini-cli: absent");
    expect(a.findings.map((f) => f.ruleId)).toEqual(["claude-ignores-agents"]);
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it("mentions .cursor/rules when rule files exist", () => {
    const withRules = ctxFor({
      ".git/config": "",
      "AGENTS.md": "# g",
      ".cursor/rules/a.mdc": "# rule",
    });
    expect(runDoctor(withRules).summary).toContain(".cursor/rules");
    expect(runDoctor(withRules).summary).toContain("1 file(s)");
    const none = ctxFor({ ".git/config": "", "AGENTS.md": "# g" });
    expect(runDoctor(none).summary).not.toContain(".cursor/rules");
  });
});
