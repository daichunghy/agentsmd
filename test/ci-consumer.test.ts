import { spawnSync } from "node:child_process";
import {
  mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

function run(command: string, args: string[], cwd: string, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  if (result.error) throw result.error;
  return { code: result.status, out: result.stdout + result.stderr };
}

function mustRun(command: string, args: string[], cwd: string) {
  const result = run(command, args, cwd);
  expect(result.code, result.out).toBe(0);
  return result.out;
}

it("gates a clean consumer PR using the packed CLI and bundled Action", () => {
  const project = resolve(process.cwd());
  const tmp = mkdtempSync(join(tmpdir(), "agentsmd-pr-consumer-"));
  const consumer = join(tmp, "consumer");
  const nested = "packages/ops,west%/AGENTS.md";
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Run this test via npm run test");
  try {
    mkdirSync(join(consumer, "packages", "ops,west%"), { recursive: true });
    mkdirSync(join(consumer, "src"));
    writeFileSync(join(consumer, "package.json"), '{"private":true}\n');
    writeFileSync(join(consumer, ".gitignore"), "node_modules/\nagentsmd-out/\n");
    writeFileSync(join(consumer, "src", "keep.ts"), "export {};\n");
    writeFileSync(join(consumer, "AGENTS.md"), "# Project guide\n\n## Setup\nInstall dependencies.\n\n## Build\nCompile the project.\n\n## Test\nRun the test suite.\n\n## Conventions\nPrefer simple changes.\n");
    writeFileSync(join(consumer, nested), "# Package instructions\n\nRead \x60src/keep.ts\x60 before editing.\n");
    mustRun("git", ["init", "-q"], consumer);
    mustRun("git", ["add", "-A"], consumer);
    mustRun("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "base"], consumer);

    // Install the real package built by npm run build, without registry downloads.
    mustRun(process.execPath, [npm, "pack", "--ignore-scripts", "--pack-destination", tmp], project);
    const tarball = readdirSync(tmp).find((name) => name.endsWith(".tgz"));
    expect(tarball).toBeDefined();
    mustRun(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", join(tmp, tarball!)], consumer);
    const cli = join(consumer, "node_modules", "@daichunghy", "agentsmd", "dist", "main.js");
    const lint = () => run(process.execPath, [cli, "lint"], consumer);
    const output = join(tmp, "github-output");
    const action = () => {
      writeFileSync(output, "");
      return run(process.execPath, [join(project, "action-dist", "index.js")], consumer, {
        ...process.env,
        GITHUB_WORKSPACE: consumer,
        GITHUB_REF: "refs/pull/1/merge",
        GITHUB_OUTPUT: output,
        "INPUT_FAIL-ON": "error",
        "INPUT_BADGE-WRITE": "false",
        INPUT_CONFIG: "",
      });
    };
    const report = () => JSON.parse(readFileSync(join(consumer, "agentsmd-out", "score.json"), "utf8"));

    const greenCli = lint();
    expect(greenCli.code, greenCli.out).toBe(0);
    expect(greenCli.out).toContain("no findings");
    const greenAction = action();
    expect(greenAction.code, greenAction.out).toBe(0);
    expect(report().score).toBe(100);
    expect(readFileSync(output, "utf8")).toContain("agentsmd-out/score.json");
    console.log("GREEN: packed CLI=0; bundled Action=0; score=100");

    // Simulate a PR changing only the nested instruction.
    mustRun("git", ["checkout", "-qb", "broken-instructions"], consumer);
    writeFileSync(join(consumer, nested), "# Package instructions\n\nRead \x60docs/missing.md\x60 before editing.\n");
    mustRun("git", ["add", nested], consumer);
    mustRun("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "break nested path"], consumer);
    const redCli = lint();
    expect(redCli.code, redCli.out).toBe(1);
    const message = "path \x60docs/missing.md\x60 referenced in instructions does not exist";
    const hint = "remove or update the reference, or create docs/missing.md";
    expect(redCli.out).toContain(nested + ":3 error dead-path");
    expect(redCli.out).toContain(message + " (fix: " + hint + ")");
    const redAction = action();
    expect(redAction.code, redAction.out).toBe(1);
    const annotation = "::error file=packages/ops%2Cwest%25/AGENTS.md,line=3::agentsmd dead-path: " + message + " (fix: " + hint + ")";
    expect(redAction.out).toContain(annotation);
    expect(report().score).toBe(90);
    expect(readFileSync(output, "utf8")).toContain("agentsmd-out/score.json");
    console.log("RED (expected): packed CLI=1; bundled Action=1; score=90");
    console.log("Diagnostic: " + JSON.stringify(annotation));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 60_000);
