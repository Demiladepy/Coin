import { type TickReport, ccd } from "@coin/renewer";

/**
 * A tick, as lines a person reads.
 *
 * The service runs unattended, so its log is the only place anyone ever sees
 * what it decided. Every line says what it did and why, in that order, and a
 * tick where nothing happened still prints — a silent service and a dead
 * service look identical, and only one of them is fine.
 */
export function renderTick(report: TickReport): string {
  const lines: string[] = [];
  lines.push(`[${report.at.toISOString()}] fuel: ${report.fuel.note}`);

  if (report.decisions.length === 0) {
    lines.push("  nothing to watch");
    return lines.join("\n");
  }

  for (const decision of report.decisions) {
    const verb = decision.act === "renew" ? "RENEW" : decision.act === "stop" ? "STOP " : "hold ";
    lines.push(`  ${verb} ${decision.reason.padEnd(16)} ${decision.message}`);
  }

  for (const { relationshipId, transactionHash } of report.renewed) {
    lines.push(`  renewed ${relationshipId} in ${transactionHash}`);
  }
  for (const { relationshipId, error } of report.failed) {
    lines.push(`  FAILED  ${relationshipId}: ${error}`);
  }
  for (const { relationshipId } of report.stopped) {
    lines.push(`  dropped ${relationshipId} from the list`);
  }
  return lines.join("\n");
}

/** The same tick as JSON, for a health endpoint or a log collector. */
export function tickPayload(report: TickReport): Record<string, unknown> {
  return {
    at: report.at.toISOString(),
    fuel: {
      ccd: report.fuel.microCcd === null ? null : ccd(report.fuel.microCcd),
      floorCcd: ccd(report.fuel.floorMicroCcd),
      enough: report.fuel.enough,
      note: report.fuel.note,
    },
    decisions: report.decisions.map((decision) => ({
      relationshipId: decision.relationshipId.toString(),
      act: decision.act,
      reason: decision.reason,
      message: decision.message,
    })),
    renewed: report.renewed.map((entry) => ({
      relationshipId: entry.relationshipId.toString(),
      transactionHash: entry.transactionHash,
    })),
    failed: report.failed.map((entry) => ({
      relationshipId: entry.relationshipId.toString(),
      error: entry.error,
    })),
    stopped: report.stopped.map((entry) => ({
      relationshipId: entry.relationshipId.toString(),
      reason: entry.reason,
    })),
  };
}
