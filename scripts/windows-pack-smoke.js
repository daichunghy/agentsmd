// Smoke-test the actual built CLI and repository discovery, not a mock filesystem.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const entry = typeof pkg.bin === "string" ? pkg.bin : pkg.bin.agentsmd;
assert.equal(typeof entry, "string");
const bin = fileURLToPath(new URL("../" + entry, import.meta.url));
const root = mkdtempSync(join(tmpdir(), "agentsmd repo "));
try {
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const guide = "# Guide\n\n## Setup\nInstall.\n";
  writeFileSync(join(root, "AGENTS.md"), guide);
  const nested = join(root, "tài liệu", "nested folder");
  mkdirSync(nested, { recursive: true });
  const doctor = (cwd) => JSON.parse(execFileSync(process.execPath, [bin, "doctor", "--json"], {
    cwd, encoding: "utf8",
  }));
  const atRoot = doctor(root);
  assert.ok(atRoot.summary.includes("codex: native AGENTS.md"));
  assert.ok(atRoot.summary.includes("chain 1 file(s), " + Buffer.byteLength(guide) + " byte(s)"));
  assert.deepEqual(doctor(nested), atRoot);
  const childGuide = "# Nested guide\n";
  const parentGuide = "# Intermediate guide\n";
  writeFileSync(join(root, "tài liệu", "AGENTS.md"), parentGuide);
  assert.ok(doctor(nested).summary.includes(
    "chain 2 file(s), " + (Buffer.byteLength(guide) + Buffer.byteLength(parentGuide)) + " byte(s)",
  ));
  writeFileSync(join(nested, "AGENTS.md"), childGuide);
  assert.ok(doctor(nested).summary.includes(
    "chain 3 file(s), " + (Buffer.byteLength(guide) + Buffer.byteLength(parentGuide) + Buffer.byteLength(childGuide)) + " byte(s)",
  ));
  assert.deepEqual(doctor(root).summary, atRoot.summary);
  console.log("Real Git repository: root and nested doctor checks passed.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
