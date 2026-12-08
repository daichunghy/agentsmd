import { spawnSync } from "node:child_process";

// Local development may regenerate and stage the bundle before committing.
// CI builds from a clean checkout; a diff means the published Action is stale.
if (process.env.GITHUB_ACTIONS === "true") {
  const result = spawnSync("git", ["diff", "--exit-code", "--no-ext-diff", "--", "action-dist/index.js"], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error("Committed Action bundle differs from npm run build:action; regenerate and commit it.");
    process.exitCode = result.status ?? 1;
  }
}
