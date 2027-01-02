import { describe, expect, it } from "vitest";
import { execSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  cpSync,
  readdirSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  linkSync,
  statSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXAMPLE_CONFIG, STARTER_AGENTS_MD } from "../src/init.js";

function run(cmd: string, cwd: string): { code: number; out: string } {
  const result = spawnSync(cmd, { cwd, encoding: "utf8", shell: true });
  return {
    code: result.status ?? 1,
    out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

describe("process release gate", () => {
  it("packed tarball runs --version", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-pack-"));
    execSync(`npm pack --silent --pack-destination ${JSON.stringify(tmp)}`, {
      cwd: process.cwd(),
    });
    const tarball = readdirSync(tmp).find((f) => f.endsWith(".tgz"));
    expect(tarball).toBeDefined();
    execSync(`tar -xzf ${join(tmp, tarball!)}`, { cwd: tmp });
    const v = run("node package/dist/main.js --version", tmp);
    expect(v.code).toBe(0);
    expect(v.out.trim()).toMatch(/^\d+\.\d+\.\d+/);
    const fixture = mkdtempSync(join(tmpdir(), "agentsmd-pack-lint-"));
    mkdirSync(join(fixture, ".git"));
    writeFileSync(join(fixture, ".git/config"), "");
    writeFileSync(
      join(fixture, "AGENTS.md"),
      "# Guide\n\n## Setup\nInstall.\n\n## Build\nBuild.\n\n## Test\nTest.\n\n## Conventions\nStyle.\n",
    );
    const packed = `node ${join(tmp, "package/dist/main.js")}`;
    const linted = run(`${packed} lint`, fixture);
    expect(linted.code).toBe(0);
    const synced = run(`${packed} sync --claude-stub`, fixture);
    expect(synced.code).toBe(0);
    expect(synced.out).toContain("wrote");
  });

  it("doctor works inside a real git repo copy of a fixture", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-doc-"));
    cpSync(join(process.cwd(), "fixtures", "healthy-single-tool"), tmp, {
      recursive: true,
    });
    run("git init -b main", tmp);
    mkdirSync(join(tmp, ".git"), { recursive: true });
    writeFileSync(join(tmp, ".git", "config"), "");
    run("git config user.email t@t", tmp);
    run("git config user.name t", tmp);
    run("git add -A", tmp);
    run('git commit -m init --quiet --no-verify --allow-empty', tmp);
    const result = run(`node ${join(process.cwd(), "dist", "main.js")} doctor`, tmp);
    expect(result.code).toBe(0);
    expect(result.out).toContain("codex: native AGENTS.md — chain 1 file(s)");
    expect(result.out).toContain("claude-code: native AGENTS.md");
  });

  it("init fails outside a git repository", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-nogit-"));
    const result = run(`node ${join(process.cwd(), "dist", "main.js")} init`, tmp);
    expect(result.code).toBe(2);
    expect(result.out).toContain("not inside a git repository");
  });

  it("init creates, refuses overwrite, honors --force/--config/--json", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-init-"));
    mkdirSync(join(tmp, ".git"));
    writeFileSync(join(tmp, ".git/config"), "");
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;

    const created = run(`${bin} init --json`, tmp);
    expect(created.code).toBe(0);
    expect(created.out).toBe('{"skipped":[],"wrote":["AGENTS.md"]}\n');
    expect(readFileSync(join(tmp, "AGENTS.md"), "utf8")).toBe(STARTER_AGENTS_MD);

    const skipped = run(`${bin} init --json`, tmp);
    expect(skipped.code).toBe(0);
    expect(skipped.out).toBe('{"skipped":["AGENTS.md"],"wrote":[]}\n');

    writeFileSync(join(tmp, "AGENTS.md"), "# custom\n");
    const forced = run(`${bin} init --force`, tmp);
    expect(forced.code).toBe(0);
    expect(forced.out).toContain("wrote AGENTS.md");
    expect(readFileSync(join(tmp, "AGENTS.md"), "utf8")).toBe(STARTER_AGENTS_MD);

    const cfg = run(`${bin} init --config --json`, tmp);
    expect(cfg.code).toBe(0);
    expect(cfg.out).toBe(
      '{"skipped":["AGENTS.md"],"wrote":["agentsmd.config.json"]}\n',
    );
    expect(readFileSync(join(tmp, "agentsmd.config.json"), "utf8")).toBe(
      EXAMPLE_CONFIG,
    );
    expect(run(`${bin} init --config --json`, tmp).out).toBe(
      '{"skipped":["AGENTS.md","agentsmd.config.json"],"wrote":[]}\n',
    );
  });

  it.skipIf(process.platform === "win32")("init preserves linked files even with --force", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-linked-init-"));
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const original = join(tmp, "personal.md");
    const missing = join(tmp, "missing.json");
    writeFileSync(original, "# personal instructions\n");
    symlinkSync(original, join(repo, "AGENTS.md"));
    symlinkSync(missing, join(repo, "agentsmd.config.json"));
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    const result = run(`${bin} init --force --config --json`, repo);
    expect(result.code).toBe(0);
    expect(result.out).toBe('{"skipped":["AGENTS.md","agentsmd.config.json"],"wrote":[]}\n');
    expect(readFileSync(original, "utf8")).toBe("# personal instructions\n");
    expect(existsSync(missing)).toBe(false);
  });

  it("init --force preserves multiply linked instruction and config files", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-hardlink-init-"));
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    const original = join(tmp, "personal.md");
    const config = join(tmp, "personal.json");
    writeFileSync(original, "# personal instructions\n");
    writeFileSync(config, '{"failOn":"warning"}\n');
    linkSync(original, join(repo, "AGENTS.md"));
    linkSync(config, join(repo, "agentsmd.config.json"));
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    const result = run(`${bin} init --force --config --json`, repo);
    expect(result.code).toBe(0);
    expect(result.out).toBe('{"skipped":["AGENTS.md","agentsmd.config.json"],"wrote":[]}\n');
    expect(readFileSync(original, "utf8")).toBe("# personal instructions\n");
    expect(readFileSync(config, "utf8")).toBe('{"failOn":"warning"}\n');
    expect(statSync(original).nlink).toBe(2);
    expect(statSync(config).nlink).toBe(2);
  });

  it("sync never overwrites a shared inode, including its own AGENTS.md", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-hardlink-sync-"));
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, ".gemini"));
    mkdirSync(join(repo, ".github"));
    const agents = join(repo, "AGENTS.md");
    const settings = join(tmp, "settings.json");
    const copilot = join(tmp, "copilot.md");
    const managed = "<!-- agentsmd:managed sha256:00000000 -->\n# shared copy\n";
    writeFileSync(agents, "# instructions\n");
    writeFileSync(join(repo, "GEMINI.md"), "# gemini\n");
    writeFileSync(settings, '{"theme":"dark"}\n');
    writeFileSync(copilot, managed);
    linkSync(agents, join(repo, "CLAUDE.md"));
    linkSync(settings, join(repo, ".gemini", "settings.json"));
    linkSync(copilot, join(repo, ".github", "copilot-instructions.md"));
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    const result = run(`${bin} sync --adopt --copilot-copy`, repo);
    expect(result.code).toBe(0);
    expect(result.out).not.toContain("wrote ");
    for (const name of ["CLAUDE.md", ".gemini/settings.json", ".github/copilot-instructions.md"]) {
      expect(result.out).toContain(`agentsmd: ${name} has multiple hard links; left unchanged`);
    }
    expect(readFileSync(agents, "utf8")).toBe("# instructions\n");
    expect(readFileSync(settings, "utf8")).toBe('{"theme":"dark"}\n');
    expect(readFileSync(copilot, "utf8")).toBe(managed);
    expect(statSync(agents).nlink).toBe(2);
    expect(statSync(settings).nlink).toBe(2);
    expect(statSync(copilot).nlink).toBe(2);
  });

  it.skipIf(process.platform === "win32")("sync does not write through linked parent directories", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-linked-sync-"));
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    writeFileSync(join(repo, "AGENTS.md"), "# instructions\n");
    writeFileSync(join(repo, "GEMINI.md"), "# gemini\n");
    for (const dir of [".gemini", ".github", ".claude"]) {
      mkdirSync(join(tmp, dir));
      symlinkSync(join(tmp, dir), join(repo, dir), "dir");
    }
    writeFileSync(join(tmp, ".gemini", "settings.json"), '{"theme":"dark"}\n');
    writeFileSync(join(tmp, ".claude", "CLAUDE.md"), "# personal\n");
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    const result = run(`${bin} sync --adopt --copilot-copy`, repo);
    expect(result.code).toBe(0);
    expect(result.out).toContain(".gemini/settings.json");
    expect(result.out).toContain(".github/copilot-instructions.md");
    expect(result.out).toContain(".claude/CLAUDE.md");
    expect(result.out).not.toContain("wrote ");
    expect(readFileSync(join(tmp, ".gemini", "settings.json"), "utf8")).toBe('{"theme":"dark"}\n');
    expect(readFileSync(join(tmp, ".claude", "CLAUDE.md"), "utf8")).toBe("# personal\n");
    expect(existsSync(join(tmp, ".github", "copilot-instructions.md"))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("sync leaves dangling output links alone", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-dangling-sync-"));
    const repo = join(tmp, "repo");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, ".github"));
    writeFileSync(join(repo, "AGENTS.md"), "# instructions\n");
    const missing = join(tmp, "missing.md");
    symlinkSync(missing, join(repo, ".github", "copilot-instructions.md"));
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    const result = run(`${bin} sync --copilot-copy`, repo);
    expect(result.code).toBe(0);
    expect(result.out).toContain("left unchanged");
    expect(existsSync(missing)).toBe(false);
  });

  it("sync repairs only shared import markers and preserves personal instructions", () => {
    const repo = mkdtempSync(join(tmpdir(), "agentsmd-repair-"));
    mkdirSync(join(repo, ".git"));
    writeFileSync(join(repo, "AGENTS.md"), "# instructions\n");
    const block = "<!-- agentsmd:begin:import -->\r\n@OLD.md\r\n<!-- agentsmd:end:import -->\r\n";
    const shared = "# Team rules\r\n" + block + "\r\nKeep this note.\r\n";
    const personal = "# Personal rules\r\n" + block;
    writeFileSync(join(repo, "CLAUDE.md"), shared);
    writeFileSync(join(repo, "CLAUDE.local.md"), personal);
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    expect(run(`${bin} sync --adopt`, repo).code).toBe(0);
    expect(readFileSync(join(repo, "CLAUDE.md"), "utf8")).toBe(shared.replace("@OLD.md", "@AGENTS.md"));
    expect(readFileSync(join(repo, "CLAUDE.local.md"), "utf8")).toBe(personal);
    expect(run(`${bin} sync --adopt`, repo).out).not.toContain("wrote ");
  });

  it("sync prints sync --adopt for unmanaged CLAUDE.md and is silent on the next run", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-adopt-"));
    cpSync(join(process.cwd(), "fixtures", "adopt"), tmp, { recursive: true });
    mkdirSync(join(tmp, ".git"), { recursive: true });
    writeFileSync(join(tmp, ".git/config"), "");
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    const before = readFileSync(join(tmp, "CLAUDE.md"), "utf8");

    const refused = run(`${bin} sync`, tmp);
    expect(refused.code).toBe(0);
    expect(refused.out).toContain("sync --adopt");
    expect(refused.out).not.toContain("nothing to change");
    expect(readFileSync(join(tmp, "CLAUDE.md"), "utf8")).toBe(before);

    expect(run(`${bin} sync --adopt`, tmp).code).toBe(0);
    const second = run(`${bin} sync`, tmp);
    expect(second.code).toBe(0);
    expect(second.out).toContain("agentsmd: nothing to change");
    expect(second.out).not.toContain("sync --adopt");
  });

  it("score honors failOn from config", () => {
    const tmp = mkdtempSync(join(tmpdir(), "agentsmd-score-"));
    mkdirSync(join(tmp, ".git"));
    writeFileSync(join(tmp, ".git/config"), "");
    writeFileSync(
      join(tmp, "AGENTS.md"),
      "# Guide\n\n## Setup\nInstall.\n\n## Build\nBuild.\n\n## Test\nTest.\n\n## Conventions\nStyle.\n",
    );
    writeFileSync(join(tmp, "CLAUDE.md"), "# hand written\n");
    writeFileSync(
      join(tmp, "agentsmd.config.json"),
      '{"failOn":"error"}\n',
    );
    const bin = `node ${join(process.cwd(), "dist", "main.js")}`;
    expect(run(`${bin} score`, tmp).code).toBe(0);
    writeFileSync(
      join(tmp, "agentsmd.config.json"),
      '{"failOn":"warning"}\n',
    );
    expect(run(`${bin} score`, tmp).code).toBe(1);
  });
});
