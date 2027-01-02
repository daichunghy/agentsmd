import { describe, expect, it } from "vitest";
import { buildInventory } from "../src/discovery.js";
import { runSync } from "../src/sync.js";
import { claudeState } from "../src/targets/claude.js";
import { geminiState } from "../src/targets/gemini.js";
import type { WriteReader } from "../src/fs-types.js";
import { MemFs } from "./helpers.js";

function make(tree: Record<string, string>): { fs: WriteReader; inv: ReturnType<typeof buildInventory> } {
  const fs = new MemFs(tree);
  return { fs, inv: buildInventory(fs, "", "") };
}

const IMPORT_BLOCK =
  "<!-- agentsmd:begin:import -->\n@AGENTS.md\n<!-- agentsmd:end:import -->\n";

describe("sync claude stub", () => {
  it("creates a pristine stub for older Claude Code only when asked", () => {
    const { fs, inv } = make({ ".git/config": "", "AGENTS.md": "# g\n" });
    expect(runSync(fs, inv, { adopt: false, claudeStub: true, copilotCopy: false }).changed).toEqual(["CLAUDE.md"]);
    expect(fs.readUtf8("CLAUDE.md")).toBe(IMPORT_BLOCK);
    expect(claudeState(fs, inv)).toBe("wired");
  });

  it("repairs a broken stub while preserving claude-only content", () => {
    const broken =
      "<!-- agentsmd:begin:import -->\n@OLD.md\n<!-- agentsmd:end:import -->\n\n" +
      "<!-- agentsmd:begin:claude-only -->\nClaude-specific rule\n<!-- agentsmd:end:claude-only -->\n";
    const { fs, inv } = make({ ".git/config": "", "AGENTS.md": "# g\n", "CLAUDE.md": broken });
    expect(runSync(fs, inv, { adopt: false, copilotCopy: false }).changed).toEqual(["CLAUDE.md"]);
    const text = fs.readUtf8("CLAUDE.md") ?? "";
    expect(text).toContain("@AGENTS.md");
    expect(text).toContain("Claude-specific rule\n");
    expect(claudeState(fs, inv)).toBe("wired");
  });

  it("repairs only the managed import, preserving surrounding instructions and CRLF", () => {
    const broken = IMPORT_BLOCK.replace("@AGENTS.md", "@OLD.md").replaceAll("\n", "\r\n");
    const prefix = "# Team rules\r\nKeep release notes.\r\n\r\n";
    const suffix = "\r\n<!-- agentsmd:begin:claude-only -->\r\nCustom rule\r\n<!-- agentsmd:end:claude-only -->\r\n\r\nKeep local conventions.\r\n";
    const before = prefix + broken + suffix;
    const { fs, inv } = make({ ".git/config": "", "AGENTS.md": "# g\n", "CLAUDE.md": before });
    const result = runSync(fs, inv, { adopt: false, copilotCopy: false });
    expect(result.changed).toEqual(["CLAUDE.md"]);
    expect(fs.readUtf8("CLAUDE.md")).toBe(before.replace("@OLD.md", "@AGENTS.md"));
    expect(runSync(fs, inv, { adopt: false, copilotCopy: false }).changed).toEqual([]);
  });

  it.each([
    IMPORT_BLOCK.replace("@AGENTS.md", "A handwritten rule."),
    IMPORT_BLOCK.replace("@AGENTS.md", "@OLD.md") + IMPORT_BLOCK,
    IMPORT_BLOCK.replace("@AGENTS.md", "@OLD.md\n@OTHER.md"),
  ])("does not rewrite an ambiguous managed import block", (before) => {
    const { fs, inv } = make({ ".git/config": "", "AGENTS.md": "# g\n", "CLAUDE.md": before });
    const result = runSync(fs, inv, { adopt: false, copilotCopy: false });
    expect(result.changed).toEqual([]);
    expect(result.notes.join("\n")).toContain("left unchanged");
    expect(fs.readUtf8("CLAUDE.md")).toBe(before);
  });

  it("never repairs the personal Claude file, even if it has managed markers", () => {
    const personal = "# My private instructions\n" + IMPORT_BLOCK.replace("@AGENTS.md", "@OLD.md");
    const { fs, inv } = make({ ".git/config": "", "AGENTS.md": "# g\n", "CLAUDE.local.md": personal });
    const result = runSync(fs, inv, { adopt: true, copilotCopy: false });
    expect(result.changed).toEqual(["CLAUDE.md"]);
    expect(fs.readUtf8("CLAUDE.local.md")).toBe(personal);
    expect(fs.readUtf8("CLAUDE.md")).toBe(IMPORT_BLOCK);
    expect(claudeState(fs, inv)).toBe("wired");
  });

  it("refuses unmanaged files without --adopt and wraps with it", () => {
    const { fs, inv } = make({
      ".git/config": "",
      "AGENTS.md": "# g\n",
      "CLAUDE.md": "# my own rules\nmore\n",
    });
    const refused = runSync(fs, inv, { adopt: false, copilotCopy: false });
    expect(refused.changed).toEqual([]);
    expect(refused.adoptHint).toContain("sync --adopt");
    expect(fs.readUtf8("CLAUDE.md")).toBe("# my own rules\nmore\n");
    expect(runSync(fs, inv, { adopt: true, copilotCopy: false }).changed).toEqual(["CLAUDE.md"]);
    const text = fs.readUtf8("CLAUDE.md") ?? "";
    expect(text).toContain(IMPORT_BLOCK);
    expect(text).toContain("# my own rules\nmore\n");
    expect(claudeState(fs, inv)).toBe("wired");
  });
});

const STUB = IMPORT_BLOCK;

describe("sync gemini", () => {
  it("creates settings preserving unrelated keys", () => {
    const { fs, inv } = make({
      ".git/config": "",
      "AGENTS.md": "# g\n",
      "CLAUDE.md": STUB,
      "GEMINI.md": "# g2\n",
      ".gemini/settings.json": '{"theme":"dark","context":{"fileName":"GEMINI.md"}}',
    });
    expect(runSync(fs, inv, { adopt: false, copilotCopy: false }).changed).toEqual([".gemini/settings.json"]);
    const parsed = JSON.parse(fs.readUtf8(".gemini/settings.json")!) as {
      theme: string;
      context: { fileName: string[] };
    };
    expect(parsed.theme).toBe("dark");
    expect(parsed.context.fileName).toEqual(["GEMINI.md", "AGENTS.md"]);
    expect(geminiState(fs, inv)).toBe("wired");
  });

  it("creates settings when only GEMINI.md exists", () => {
    const { fs, inv } = make({
      ".git/config": "",
      "AGENTS.md": "# g\n",
      "CLAUDE.md": STUB,
      "GEMINI.md": "# g2\n",
    });
    runSync(fs, inv, { adopt: false, copilotCopy: false });
    expect(geminiState(fs, inv)).toBe("wired");
  });

  it("writes nothing when only AGENTS.md exists: Claude Code reads it natively", () => {
    const { fs, inv } = make({ ".git/config": "", "AGENTS.md": "# g\n" });
    expect(runSync(fs, inv, { adopt: false, copilotCopy: false }).changed).toEqual([]);
    expect(fs.readUtf8("CLAUDE.md")).toBeUndefined();
  });
});

describe("sync copilot copy", () => {
  it("writes a hashed managed copy only when asked", () => {
    const { fs, inv } = make({
      ".git/config": "",
      "AGENTS.md": "# g\n",
      "CLAUDE.md": STUB,
    });
    expect(runSync(fs, inv, { adopt: false, copilotCopy: false }).changed).toEqual([]);
    const first = fs.readUtf8(".github/copilot-instructions.md");
    expect(first).toBeUndefined();
    expect(runSync(fs, inv, { adopt: false, copilotCopy: true }).changed).toEqual([
      ".github/copilot-instructions.md",
    ]);
    expect(fs.readUtf8(".github/copilot-instructions.md")).toMatch(
      /^<!-- agentsmd:managed sha256:[0-9a-f]{8} -->\n# g\n$/,
    );
  });
});

describe("idempotency", () => {
  it("second sync run produces no changes", () => {
    const { fs, inv } = make({
      ".git/config": "",
      "AGENTS.md": "# g\n",
      "GEMINI.md": "# g2\n",
      "CLAUDE.md": "# legacy\n",
    });
    const first = runSync(fs, inv, { adopt: true, copilotCopy: true });
    expect(first.changed.length).toBeGreaterThan(0);
    expect(first.adoptHint).toBeUndefined();
    const second = runSync(fs, inv, { adopt: true, copilotCopy: true });
    expect(second.changed).toEqual([]);
    expect(second.adoptHint).toBeUndefined();
  });

  it("adopts .claude/CLAUDE.md with @../AGENTS.md and keeps it wired", () => {
    const { fs, inv } = make({
      ".git/config": "",
      "AGENTS.md": "# g\n",
      ".claude/CLAUDE.md": "Read AGENTS.md first.\n",
    });
    const first = runSync(fs, inv, { adopt: true, copilotCopy: false });
    expect(first.changed).toEqual([".claude/CLAUDE.md"]);
    const content = fs.readUtf8(".claude/CLAUDE.md") ?? "";
    expect(content).toContain("@../AGENTS.md");
    expect(content).not.toContain("@AGENTS.md");
    expect(content).toContain("Read AGENTS.md first.");
    const second = runSync(fs, inv, { adopt: true, copilotCopy: false });
    expect(second.changed).toEqual([]);
  });
});
