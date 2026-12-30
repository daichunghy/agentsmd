import type { Finding } from "./rules/types.js";
import { canonicalJson } from "./canonical-json.js";

/** Human-readable, deterministic text report. */
export function renderText(findings: Finding[]): string {
  if (findings.length === 0) return "agentsmd: no findings\n";
  const lines = findings.map(
    (f) =>
      `${f.file}:${f.line} ${f.severity} ${f.ruleId} — ${f.message} (fix: ${f.fixHint})`,
  );
  return lines.join("\n") + "\n";
}

/** Canonical JSON report (sorted keys, stable bytes). */
export function renderJson(findings: Finding[]): string {
  return canonicalJson(findings) + "\n";
}

/** Deterministic SARIF 2.1.0 report for GitHub Code Scanning (no timestamps or absolute paths). */
export function renderSarif(findings: Finding[], version: string): string {
  const ruleIds = [...new Set(findings.map((f) => f.ruleId))].sort();
  const rules = ruleIds.map((id) => ({
    id,
    shortDescription: { text: `agentsmd rule: ${id}` },
  }));
  const results = findings.map((f) => ({
    level: f.severity,
    locations: [
      {
        physicalLocation: {
          artifactLocation: {
            uri: f.file.replaceAll("\\", "/"),
          },
          region: {
            startLine: Math.max(1, f.line),
          },
        },
      },
    ],
    message: {
      text: `${f.message} (fix: ${f.fixHint})`,
    },
    ruleId: f.ruleId,
  }));
  const log = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [
      {
        results,
        tool: {
          driver: {
            informationUri: "https://github.com/daichunghy/agentsmd",
            name: "agentsmd",
            rules,
            version,
          },
        },
      },
    ],
    version: "2.1.0",
  };
  return canonicalJson(log) + "\n";
}

/** Exit code per fail-on threshold: 1 when any finding meets it. */
export function exitCodeFor(
  findings: Finding[],
  failOn: "error" | "warning",
): number {
  const hit =
    failOn === "warning"
      ? findings.length > 0
      : findings.some((f) => f.severity === "error");
  return hit ? 1 : 0;
}
