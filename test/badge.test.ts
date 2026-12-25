import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { publishBadge } from "../src/action/index.js";

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

describe("badge-write", () => {
  it("adds score.json to gh-pages and keeps the site and the checkout", () => {
    const origin = mkdtempSync(join(tmpdir(), "agentsmd-origin-"));
    const work = mkdtempSync(join(tmpdir(), "agentsmd-work-"));
    git(origin, "init", "--bare", "-b", "main");
    git(work, "init", "-b", "main");
    git(work, "remote", "add", "origin", origin);
    writeFileSync(join(work, "code.txt"), "x");
    git(work, "add", "-A");
    git(work, "commit", "-m", "init");
    git(work, "push", "origin", "main");

    publishBadge('{"score":1}\n', work); // creates the branch
    expect(git(origin, "ls-tree", "--name-only", "gh-pages")).toBe("score.json");

    git(work, "fetch", "origin", "gh-pages");
    git(work, "checkout", "-b", "site", "FETCH_HEAD");
    writeFileSync(join(work, "index.html"), "site");
    git(work, "add", "-A");
    git(work, "commit", "-m", "site");
    git(work, "push", "origin", "HEAD:gh-pages");
    git(work, "checkout", "main");

    publishBadge('{"score":2}\n', work);
    expect(git(origin, "ls-tree", "--name-only", "gh-pages")).toBe("index.html\nscore.json");
    expect(git(origin, "show", "gh-pages:score.json")).toBe('{"score":2}');
    expect(git(work, "branch", "--show-current")).toBe("main");
    expect(existsSync(join(work, "code.txt"))).toBe(true);
  });
});
