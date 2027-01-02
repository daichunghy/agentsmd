import { describe, expect, it } from "vitest";
import { buildInventory } from "../src/discovery.js";
import { canonicalJson } from "../src/canonical-json.js";
import { lint } from "../src/lint.js";
import {
  exitCodeFor,
  renderJson,
  renderSarif,
  renderText,
} from "../src/report.js";
import { runRules } from "../src/rules/registry.js";
import { deadCommandRule } from "../src/rules/dead-command.js";
import { deadPathRule } from "../src/rules/dead-path.js";
import type { RuleContext } from "../src/rules/types.js";
import { MemFs } from "./helpers.js";

function ctxFor(tree: Record<string, string>): RuleContext {
  const fs = new MemFs(tree);
  const inv = buildInventory(fs, "", "");
  return { fs, inv };
}

const TREE: Record<string, string> = {
  ".git/config": "",
  "AGENTS.md": [
    "# Guide",
    "",
    "Code lives in `src/missing`.",
    "",
    "Run `npm run build` before committing.",
    "Sanity: `npm run ok`.",
  ].join("\n"),
  "package.json": JSON.stringify({ scripts: { ok: "echo ok" } }),
};

describe("dead-path", () => {
  it("flags missing backtick paths at the right line", () => {
    const findings = runRules(ctxFor(TREE), [deadPathRule]);
    const f = findings.find((x) => x.ruleId === "dead-path");
    expect(f).toMatchObject({
      file: "AGENTS.md",
      line: 3,
      severity: "error",
    });
    expect(f?.message).toContain("src/missing");
  });

  it("ignores plain words and URLs", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "Use `npm` and see `https://x.dev/y` and `docs`.",
    });
    expect(runRules(ctx, [deadPathRule])).toEqual([]);
  });

  it("ignores extensionless git branch names while keeping real missing paths", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "The remaining",
        "branches are `main`, the stale `test/patchgate-shadow-smoke`",
        "draft branch.",
        "Update `test/missing.test.ts` on this branch.",
        "Edit `./test/missing` before pushing.",
        "Open `test/missing-dir/` on the branch.",
        "Earlier note: the branch is `main`. Edit `test/real-missing` next.",
      ].join("\n"),
    });
    const flagged = runRules(ctx, [deadPathRule]).map((f) => f.message);
    expect(flagged).toEqual([
      "path `test/missing.test.ts` referenced in instructions does not exist",
      "path `./test/missing` referenced in instructions does not exist",
      "path `test/missing-dir` referenced in instructions does not exist",
      "path `test/real-missing` referenced in instructions does not exist",
    ]);
  });
});

describe("dead-command", () => {
  it("flags undefined npm scripts", () => {
    const findings = runRules(ctxFor(TREE), [deadCommandRule]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "dead-command",
      file: "AGENTS.md",
      line: 5,
    });
  });

  it("checks explicit pnpm run against scripts in any package.json", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "Run `pnpm run build` and `pnpm run lint`.",
        "```sh",
        "$ pnpm run test:unit && pnpm run build:docs",
        "```",
      ].join("\n"),
      "package.json": JSON.stringify({ scripts: { build: "tsc" } }),
      "packages/app/package.json": JSON.stringify({ scripts: { "test:unit": "vitest" } }),
    });
    expect(runRules(ctx, [deadCommandRule])).toMatchObject([
      {
        ruleId: "dead-command",
        file: "AGENTS.md",
        line: 1,
        severity: "error",
        message: "`pnpm run lint` referenced but not defined in any package.json",
      },
      { line: 3, message: "`pnpm run build:docs` referenced but not defined in any package.json" },
    ]);
  });

  it("does not treat valid pnpm executable shorthand as missing package scripts", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "`pnpm jest` `pnpm tsc` `pnpm custom-tool` `pnpm run missing`",
      "package.json": JSON.stringify({ devDependencies: { jest: "^30.0.0", typescript: "^7.0.0" } }),
    });
    expect(runRules(ctx, [deadCommandRule]).map((f) => f.message)).toEqual([
      "`pnpm run missing` referenced but not defined in any package.json",
    ]);
  });

  it("skips pnpm built-ins and aliases but still checks explicit run scripts", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "`pnpm install`, `pnpm add`, `pnpm dlx`, `pnpm exec`, `pnpm remove`, `pnpm update`",
        "`pnpm audit`, `pnpm test`, `pnpm start`, `pnpm i`, `pnpm rm`, `pnpm up`, `pnpm run`",
        "`pnpm run install --silent`",
      ].join("\n"),
    });
    expect(runRules(ctx, [deadCommandRule]).map((f) => f.message)).toEqual([
      "`pnpm run install` referenced but not defined in any package.json",
    ]);
  });

  it("skips pnpm options, overrides, non-literal names and extra arguments", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "`pnpm --version`, `pnpm -r`, `pnpm --filter app build`, `pnpm mode=dev`",
        "`pnpm $TASK`, `pnpm build-${TARGET}`, `pnpm {{script}}`, `pnpm test:*`",
        "`pnpm tools/build`, `pnpm tools\\build`, `pnpm missing --watch`, `pnpm missing arg`",
      ].join("\n"),
    });
    expect(runRules(ctx, [deadCommandRule])).toEqual([]);
  });

  it.each(["justfile", "tools/Justfile"])("checks recipes from %s", (file) => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "Run `just build-site docs` or `just b`.",
        "```sh",
        "$ just check && just missing-recipe",
        "```",
      ].join("\n"),
      [file]: "alias b := build-site\n@build-site dir: check\n    echo {{dir}}\ncheck:\n",
    });
    expect(runRules(ctx, [deadCommandRule])).toMatchObject([
      {
        ruleId: "dead-command",
        file: "AGENTS.md",
        line: 3,
        severity: "error",
        message: "`just missing-recipe` referenced but no such recipe exists",
      },
    ]);
  });

  it("ignores just commands without a justfile", () => {
    const ctx = ctxFor({ ".git/config": "", "AGENTS.md": "Run `just missing`." });
    expect(runRules(ctx, [deadCommandRule])).toEqual([]);
  });

  it("does not count assignments or recipe bodies as just recipes", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "Run `just mode` and `just echo`.",
      justfile: "mode := 'dev'\nbuild:\n    echo mode: {{mode}}\n",
    });
    expect(runRules(ctx, [deadCommandRule]).map((f) => f.message)).toEqual([
      "`just mode` referenced but no such recipe exists",
      "`just echo` referenced but no such recipe exists",
    ]);
  });

  it("skips just options, help, and non-literal recipe names", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "Just run the tests. `just help`, `just list`, `just --show build`, `just -f other deploy`",
        "`just $TASK`, `just build-${TARGET}`, `just {{recipe}}`, `just mode=dev build`",
        "`just tools::build` or `just tools build`",
      ].join("\n"),
      Justfile: "mod tools\ntest:\n",
    });
    expect(runRules(ctx, [deadCommandRule])).toEqual([]);
  });

  it("does not assume a recipe is missing when the justfile imports other recipes", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "Run `just deploy`.",
      justfile: "import? 'local.just'\nbuild:\n",
    });
    expect(runRules(ctx, [deadCommandRule])).toEqual([]);
  });

  const TASKFILE = [
    "version: '3'",
    "vars:",
    "  mode: dev",
    "tasks:",
    "  # everything",
    "  default:",
    "    cmds: [task: build]",
    "  build:",
    "    aliases: [b, 'bundle']",
    "    cmds:",
    "      - echo building",
    "      - task: lint:css",
    '  "lint:css": stylelint .',
    "  check: # all checks",
    "    aliases:",
    "      - verify",
    "      - c # short",
    "    vars:",
    "      nested: 1",
    "    cmds:",
    "      - |",
    "        inner: text",
    "",
  ].join("\n");
  const taskMessages = (instructions: string, taskfile = TASKFILE, file = "Taskfile.yml"): string[] =>
    runRules(ctxFor({ ".git/config": "", "AGENTS.md": instructions, [file]: taskfile }), [deadCommandRule]).map(
      (f) => f.message,
    );

  it.each(["Taskfile.yml", "Taskfile.yaml", "taskfile.yml", "tools/taskfile.yaml"])("checks tasks from %s", (file) => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": [
        "Run `task build`, `task b`, `task bundle` or `task lint:css`.",
        "```sh",
        "$ task check && task verify && task c && task missing:task",
        "```",
      ].join("\n"),
      [file]: TASKFILE,
    });
    expect(runRules(ctx, [deadCommandRule])).toMatchObject([
      {
        ruleId: "dead-command",
        file: "AGENTS.md",
        line: 3,
        severity: "error",
        message: "`task missing:task` referenced but no such task exists",
      },
    ]);
  });

  it.each(["Taskfile.dist.yml", "taskfile.dist.yaml"])("checks default tasks in %s", (file) => {
    expect(taskMessages("`task build` `task gone`", TASKFILE, file)).toEqual([
      "`task gone` referenced but no such task exists",
    ]);
  });

  it("does not report tasks supplied by a local override", () => {
    const ctx = ctxFor({
      ".git/config": "",
      "AGENTS.md": "`task deploy` `task gone`",
      "Taskfile.yml": "tasks:\n  build: make\n",
      "Taskfile.override.yml": "tasks:\n  deploy: make deploy\n",
    });
    expect(runRules(ctx, [deadCommandRule]).map((f) => f.message)).toEqual([
      "`task gone` referenced but no such task exists",
    ]);
  });

  it.each(["aliases: ['start:*']", "aliases:\n      - 'start:*'"])("does not assert wildcard alias is missing (%s)", (aliases) => {
    expect(taskMessages("`task start:api`", "tasks:\n  start:\n    " + aliases + "\n")).toEqual([]);
  });

  it("does not count other Taskfile keys as tasks", () => {
    const names = ["mode", "cmds", "nested", "inner", "version"];
    expect(taskMessages(names.map((n) => `\`task ${n}\``).join(" "))).toEqual(
      names.map((n) => `\`task ${n}\` referenced but no such task exists`),
    );
  });

  it("reads a Taskfile with Windows line endings", () => {
    expect(taskMessages("`task build` `task c` `task gone`", TASKFILE.replaceAll("\n", "\r\n"))).toEqual([
      "`task gone` referenced but no such task exists",
    ]);
  });

  it("skips task flags, variables, and non-literal task names", () => {
    expect(
      taskMessages(
        "Any task works. `task`, `task --list`, `task -t other.yml deploy`, `task MODE=dev build`, `task $NAME`, `task build-${TARGET}`, `task {{.NAME}}`, `task <name>`",
      ),
    ).toEqual([]);
  });

  it("ignores task commands without a Taskfile", () => {
    const ctx = ctxFor({ ".git/config": "", "AGENTS.md": "Run `task missing`." });
    expect(runRules(ctx, [deadCommandRule])).toEqual([]);
  });

  it.each([
    ["includes", "version: '3'\nincludes:\n  docs: ./docs\ntasks:\n  build: make\n"],
    ["a wildcard task", "tasks:\n  start:*:\n    cmds: []\n"],
    ["flow-style tasks", "tasks: { build: make }\n"],
    ["a merged task", "tasks:\n  <<: *shared\n  build: make\n"],
    ["aliases from an anchor", "tasks:\n  build:\n    aliases: *names\n"],
  ])("does not assume a task is missing when the Taskfile has %s", (_, taskfile) => {
    expect(taskMessages("Run `task deploy`.", taskfile)).toEqual([]);
  });
});

describe("registry + renderers", () => {
  it("applies severity overrides and off", () => {
    const ctx = ctxFor({
      ...TREE,
      "agentsmd.config.json": '{"rules":{"dead-path":"warning","dead-command":"off"}}',
    });
    const findings = runRules(ctx, [deadPathRule, deadCommandRule]);
    expect(findings.map((f) => f.ruleId)).toEqual(["dead-path"]);
    expect(findings[0]?.severity).toBe("warning");
  });

  it("text/JSON parity and determinism", () => {
    const ctx = ctxFor(TREE);
    const a = lint(ctx);
    const b = lint(ctx);
    expect(renderJson(a)).toBe(renderJson(b));
    expect(JSON.parse(renderJson(a))).toEqual(a);
    const text = renderText(a);
    for (const f of a) {
      expect(text).toContain(`${f.file}:${f.line}`);
    }
    expect(renderText([])).toBe("agentsmd: no findings\n");
  });

  it("canonical json has sorted keys", () => {
    const s = canonicalJson({ b: 1, a: { z: 1, c: 2 } });
    expect(s.indexOf('"a"')).toBeLessThan(s.indexOf('"b"'));
  });

  it("exit codes follow fail-on threshold", () => {
    const err = { ruleId: "x", severity: "error" as const, file: "a", line: 1, message: "m", fixHint: "h" };
    const warn = { ...err, severity: "warning" as const };
    expect(exitCodeFor([], "error")).toBe(0);
    expect(exitCodeFor([warn], "error")).toBe(0);
    expect(exitCodeFor([warn], "warning")).toBe(1);
    expect(exitCodeFor([err], "error")).toBe(1);
  });

  it("renders deterministic SARIF 2.1.0 with sorted rules and relative URIs", () => {
    const ctx = ctxFor(TREE);
    const findings = lint(ctx);
    const sarifA = renderSarif(findings, "0.2.0");
    const sarifB = renderSarif(findings, "0.2.0");
    expect(sarifA).toBe(sarifB);
    const parsed = JSON.parse(sarifA) as {
      version: string;
      $schema: string;
      runs: Array<{
        tool: { driver: { name: string; version: string; rules: Array<{ id: string }> } };
        results: Array<{
          ruleId: string;
          level: string;
          message: { text: string };
          locations: Array<{ physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }>;
        }>;
      }>;
    };
    expect(parsed.version).toBe("2.1.0");
    expect(parsed.$schema).toContain("sarif-2.1.0");
    const run = parsed.runs[0]!;
    expect(run.tool.driver.name).toBe("agentsmd");
    expect(run.tool.driver.version).toBe("0.2.0");
    const ruleIds = run.tool.driver.rules.map((r) => r.id);
    expect(ruleIds).toEqual([...ruleIds].sort());
    expect(run.results.length).toBe(findings.length);
    for (const [idx, result] of run.results.entries()) {
      const expected = findings[idx]!;
      expect(result.ruleId).toBe(expected.ruleId);
      expect(result.level).toBe(expected.severity);
      expect(result.message.text).toContain(expected.fixHint);
      const loc = result.locations[0]!.physicalLocation;
      expect(loc.artifactLocation.uri).toBe(expected.file);
      expect(loc.artifactLocation.uri.startsWith("/")).toBe(false);
      expect(loc.region.startLine).toBe(Math.max(1, expected.line));
    }
    const empty = JSON.parse(renderSarif([], "0.2.0")) as {
      runs: Array<{ results: unknown[]; tool: { driver: { rules: unknown[] } } }>;
    };
    expect(empty.runs[0]!.results).toEqual([]);
    expect(empty.runs[0]!.tool.driver.rules).toEqual([]);
  });
});
