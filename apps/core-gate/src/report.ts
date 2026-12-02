import type { GateReport } from "./gate.js";

/**
 * The transcript.
 *
 * Two audiences: whoever is running the gate, and the submission. The explorer
 * links at the bottom are exactly the ones the checklist asks for, so they get
 * collected by running the gate rather than hunted for afterwards.
 */
export function renderTranscript(report: GateReport): string {
  const lines: string[] = [];
  const seconds = ((report.finishedAt.getTime() - report.startedAt.getTime()) / 1000).toFixed(1);

  lines.push("");
  lines.push(`Coin — Batch 4 core gate`);
  lines.push(
    report.rehearsal
      ? `REHEARSAL — real authority logic, simulated chain and shop. Proves the sequence, not the transport.`
      : `LIVE — ${report.network}`,
  );
  lines.push("=".repeat(76));

  for (const [index, step] of report.steps.entries()) {
    lines.push("");
    lines.push(`${step.ok ? "PASS" : "FAIL"}  ${index + 1}. ${step.name}`);
    lines.push(`      expected  ${step.expected}`);
    lines.push(`      got       ${step.got}`);
    if (!step.ok) lines.push(`      ^^^^ this is why the gate did not pass`);
    for (const evidence of step.evidence) {
      lines.push(`      ${evidence.label}: ${evidence.url}`);
    }
  }

  const failed = report.steps.filter((s) => !s.ok);
  lines.push("");
  lines.push("=".repeat(76));
  lines.push(
    `${report.passed ? "GATE PASSED" : "GATE FAILED"} — ${report.steps.length - failed.length}/${report.steps.length} steps in ${seconds}s`,
  );
  if (!report.passed) {
    for (const step of failed) lines.push(`  failed: ${step.name} — ${step.got}`);
  }

  const evidence = report.steps.flatMap((s) => s.evidence);
  if (evidence.length > 0) {
    lines.push("");
    lines.push("Explorer links, for the submission checklist:");
    const seen = new Set<string>();
    for (const item of evidence) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      lines.push(`  ${item.label.padEnd(26)} ${item.url}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
