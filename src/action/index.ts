import * as core from "@actions/core";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson } from "../canonical-json.js";
import { ConfigError } from "../config.js";
import { contextFromCwd, lint } from "../lint.js";
import type { Finding } from "../rules/types.js";
import { computeScore, type ScoreReport } from "../score.js";
import { RealFs } from "../fs-types.js";

/** One GitHub workflow command annotation per finding. */
export function formatAnnotation(f: Finding): string {
  const escapeData = (value: string) => value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const file = escapeData(f.file).replace(/:/g, "%3A").replace(/,/g, "%2C");
  const msg = escapeData(`agentsmd ${f.ruleId}: ${f.message} (fix: ${f.fixHint})`);
  return `::${f.severity} file=${file},line=${f.line}::${msg}`;
}

export interface ActionResult {
  findings: Finding[];
  score: ScoreReport;
  fail: boolean;
  annotations: string[];
}

/** Pure evaluation used by tests; the action entry wraps it with IO. */
export function actionEvaluate(
  workspace: string,
  failOn: "error" | "warning" | "never",
  configPath?: string,
): ActionResult | { error: string } {
  let ctxOrErr;
  try {
    ctxOrErr = contextFromCwd(new RealFs(), workspace, configPath);
  } catch (e) {
    if (e instanceof ConfigError) return { error: e.message };
    throw e;
  }
  if ("error" in ctxOrErr) return { error: ctxOrErr.error };
  const { ctx } = ctxOrErr;
  const findings = lint(ctx);
  const score = computeScore(ctx, findings);
  const annotations = findings.map(formatAnnotation);
  const fail =
    failOn === "warning"
      ? findings.length > 0
      : failOn === "error"
        ? findings.some((f) => f.severity === "error")
        : false;
  return { findings, score, fail, annotations };
}

/**
 * Add score.json to gh-pages from a temporary worktree: the checkout stays as
 * it was, other files on the branch are kept and nothing is force-pushed.
 */
export function publishBadge(reportJson: string, repo: string): void {
  const dir = mkdtempSync(join(tmpdir(), "agentsmd-badge-"));
  const git = (cwd: string, ...args: string[]): void => {
    execFileSync("git", ["-C", cwd, ...args], { stdio: "inherit" });
  };
  const succeeds = (cwd: string, ...args: string[]): boolean =>
    spawnSync("git", ["-C", cwd, ...args], { stdio: "ignore" }).status === 0;
  const exists = succeeds(repo, "ls-remote", "--exit-code", "--heads", "origin", "gh-pages");
  if (exists) {
    git(repo, "fetch", "--depth=1", "origin", "gh-pages");
    git(repo, "worktree", "add", "--detach", dir, "FETCH_HEAD");
  } else {
    git(repo, "worktree", "add", "--detach", dir);
    git(dir, "checkout", "--orphan", "agentsmd-badge");
    git(dir, "rm", "-rfq", "--ignore-unmatch", ".");
  }
  try {
    writeFileSync(join(dir, "score.json"), reportJson);
    git(dir, "add", "-f", "score.json");
    if (!succeeds(dir, "diff", "--cached", "--quiet")) {
      const bot = ["-c", "user.name=agentsmd-bot", "-c", "user.email=agentsmd@users.noreply.github.com"];
      git(dir, ...bot, "commit", "-qm", "agentsmd: update score badge data");
      git(dir, "push", "origin", "HEAD:refs/heads/gh-pages");
    }
  } finally {
    git(repo, "worktree", "remove", "--force", dir);
    if (!exists) succeeds(repo, "branch", "-D", "agentsmd-badge");
  }
}

function main(): void {
  const failOnRaw = core.getInput("fail-on") || "error";
  if (failOnRaw !== "error" && failOnRaw !== "warning" && failOnRaw !== "never") {
    core.setFailed(`invalid fail-on value: ${failOnRaw}`);
    return;
  }
  const badgeWrite = core.getInput("badge-write") === "true";
  const configPath = core.getInput("config") || undefined;
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const result = actionEvaluate(workspace, failOnRaw, configPath);
  if ("error" in result) {
    core.setFailed(result.error);
    return;
  }
  for (const a of result.annotations) {
    process.stdout.write(a + "\n");
  }
  mkdirSync("agentsmd-out", { recursive: true });
  const reportJson = canonicalJson(result.score) + "\n";
  writeFileSync("agentsmd-out/score.json", reportJson);
  core.setOutput("score", String(result.score.score));
  core.setOutput("report", "agentsmd-out/score.json");

  if (badgeWrite) {
    const ref = process.env.GITHUB_REF ?? "";
    if (ref.endsWith("/main") || ref.endsWith("/master")) {
      try {
        publishBadge(reportJson, workspace);
      } catch (e) {
        core.warning(`badge-write failed: ${String(e)}`);
      }
    } else {
      core.info("badge-write skipped: not on the default branch");
    }
  }

  if (result.fail) {
    core.setFailed(
      `agentsmd found ${result.findings.length} finding(s) at fail-on=${failOnRaw}`,
    );
  }
}

main();
