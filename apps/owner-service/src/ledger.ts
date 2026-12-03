import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { RenewalLedger } from "@coin/renewer";

interface Row {
  readonly count: number;
  readonly lastAt: string;
  readonly lastTransaction: string;
}

/**
 * The renewal count, on disk.
 *
 * `maxRenewals` is a bound over the life of the owner's instruction. A count
 * that resets when the process restarts is not that bound — it is a bound on
 * uptime, which an attacker who can restart the service can set to zero. So
 * the count is written down, and the service refuses to pretend otherwise:
 * if this file cannot be written, the service stops rather than renewing on a
 * count it will forget.
 *
 * Written whole and renamed into place, so a crash mid-write leaves the old
 * file rather than a truncated one.
 */
export class FileLedger implements RenewalLedger {
  private rows: Map<string, Row>;

  constructor(private readonly path: string) {
    this.rows = read(path);
  }

  renewalsSoFar(id: bigint): number {
    return this.rows.get(id.toString())?.count ?? 0;
  }

  record(id: bigint, transactionHash: string, at: Date): void {
    const key = id.toString();
    const previous = this.rows.get(key)?.count ?? 0;
    this.rows.set(key, {
      count: previous + 1,
      lastAt: at.toISOString(),
      lastTransaction: transactionHash,
    });
    this.flush();
  }

  /** What the service has done, for the report and for the owner to read. */
  get summary(): readonly { readonly relationshipId: string; readonly count: number; readonly lastAt: string }[] {
    return [...this.rows.entries()].map(([relationshipId, row]) => ({
      relationshipId,
      count: row.count,
      lastAt: row.lastAt,
    }));
  }

  /** Prove the file is writable before the service holds a key, not after. */
  check(): void {
    this.flush();
  }

  private flush(): void {
    const body = JSON.stringify(Object.fromEntries(this.rows), null, 2);
    const temporary = `${this.path}.writing`;
    writeFileSync(temporary, `${body}\n`, "utf8");
    renameSync(temporary, this.path);
  }
}

function read(path: string): Map<string, Row> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    // No ledger yet is the ordinary first run.
    return new Map();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // A corrupt ledger must not read as "zero renewals so far", which would
    // hand back the whole quota.
    throw new Error(
      `the renewal ledger at ${path} is not valid JSON; fix or delete it deliberately — treating it as empty would hand the service a fresh quota`,
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`the renewal ledger at ${path} is not an object of relationship ids`);
  }
  const rows = new Map<string, Row>();
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== "object" || value === null) continue;
    const row = value as Partial<Row>;
    const count = typeof row.count === "number" && Number.isInteger(row.count) && row.count >= 0 ? row.count : null;
    if (count === null) {
      throw new Error(`the renewal ledger at ${path} has a bad count for relationship ${key}`);
    }
    rows.set(key, {
      count,
      lastAt: typeof row.lastAt === "string" ? row.lastAt : "",
      lastTransaction: typeof row.lastTransaction === "string" ? row.lastTransaction : "",
    });
  }
  return rows;
}
