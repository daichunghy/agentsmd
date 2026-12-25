import { dirOf, dirsDownTo } from "../paths.js";
import { codexChain } from "../targets/codex.js";
import type { Finding, Rule } from "./types.js";

/**
 * Codex loads one instruction file per directory from the repo root down to
 * where it was started, and stops at project_doc_max_bytes (32 KiB by
 * default). Every directory with its own AGENTS.md is a possible start.
 */
export const codexBudgetRule: Rule = {
  id: "codex-budget-overflow",
  defaultSeverity: "error",
  run(ctx) {
    const budget = ctx.inv.config.budgets.codexChainBytes;
    const starts = new Set([
      ctx.inv.cwdRel,
      ...ctx.inv.agentsFiles.map((a) => dirOf(a.rel)),
      ...ctx.inv.overrideFiles.map((f) => dirOf(f)),
    ]);
    const findings: Finding[] = [];
    const reported: string[] = [];
    for (const start of [...starts].sort()) {
      // One finding where the chain first goes over, not one per subfolder.
      if (dirsDownTo(start).some((d) => reported.includes(d))) continue;
      const chain = codexChain(ctx.fs, { ...ctx.inv, cwdRel: start });
      if (chain.totalBytes <= budget) continue;
      reported.push(start);
      findings.push({
        ruleId: this.id,
        // Codex is normally started at the root; a subfolder start is rarer.
        severity: start === ctx.inv.cwdRel || start === "" ? this.defaultSeverity : "warning",
        file: chain.files[chain.files.length - 1] ?? "AGENTS.md",
        line: 1,
        message: `codex instruction chain is ${chain.totalBytes} bytes, over the ${budget}-byte budget; codex silently truncates the tail`,
        fixHint: "split instructions into nested AGENTS.md files or shrink the root file",
      });
    }
    return findings;
  },
};
