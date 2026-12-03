import type { RelationshipStatus } from "@coin/authority";
import { type RenewalDecision, decide } from "./decide.js";
import type { Standing } from "./standing.js";

/**
 * What the service can do to the world. Three verbs, and one of them writes.
 *
 * The key behind `renew` may call the contract's `renew` and nothing else —
 * the contract enforces that, not this interface. What this interface enforces
 * is that the *service* has no other verb to reach for: there is no revoke
 * here, no create, no transfer. A bug in the loop cannot spend money because
 * the loop was never handed anything that spends money.
 */
export interface RenewerDeps {
  status(id: bigint): Promise<RelationshipStatus | null>;
  renew(id: bigint, leaseSeconds: number): Promise<{ readonly transactionHash: string }>;
  /**
   * The renewer account's own CCD, in microCCD, for fees.
   *
   * Optional, and when it is absent the service says so rather than assuming
   * it has fuel. An always-online renewer that runs out of CCD fails in the
   * worst way available — silently, one lease at a time — so this is checked
   * before every write and reported on every tick.
   */
  balance?(): Promise<bigint>;
  now?(): Date;
}

export interface RenewerConfig {
  readonly deps: RenewerDeps;
  /** The account the renew-only key belongs to. Compared against the contract's answer. */
  readonly renewerAccount: string;
  /**
   * Below this, the service stops writing and asks to be topped up.
   *
   * Default 2 CCD: an update is fractions of a CCD, so this is roughly a day
   * of renewals of headroom rather than a last gasp.
   */
  readonly fuelFloorMicroCcd?: bigint;
  readonly ledger?: RenewalLedger;
}

/**
 * How many times this service has renewed each relationship.
 *
 * The owner's `maxRenewals` is a count over the life of the instruction, not
 * over the life of the process, so this has to outlive a restart to mean
 * anything. The in-memory default does not — and `InMemoryLedger` says so, so
 * that a deployment which never swapped it is a deliberate choice rather than
 * an accident.
 */
export interface RenewalLedger {
  renewalsSoFar(id: bigint): number;
  record(id: bigint, transactionHash: string, at: Date): void;
}

/** A ledger that forgets on restart, which means `maxRenewals` starts over. */
export class InMemoryLedger implements RenewalLedger {
  private readonly counts = new Map<string, number>();

  renewalsSoFar(id: bigint): number {
    return this.counts.get(id.toString()) ?? 0;
  }

  record(id: bigint): void {
    const key = id.toString();
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }
}

export interface Fuel {
  /** `null` when `deps.balance` was not provided, or threw. */
  readonly microCcd: bigint | null;
  readonly floorMicroCcd: bigint;
  /** False when the balance is under the floor, and when it could not be read. */
  readonly enough: boolean;
  readonly note: string;
}

export interface TickReport {
  readonly at: Date;
  readonly fuel: Fuel;
  /** Every relationship considered, in the order it was considered. */
  readonly decisions: readonly RenewalDecision[];
  readonly renewed: readonly {
    readonly relationshipId: bigint;
    readonly transactionHash: string;
  }[];
  readonly failed: readonly { readonly relationshipId: bigint; readonly error: string }[];
  /** Relationships taken off the list this tick, with why. */
  readonly stopped: readonly { readonly relationshipId: bigint; readonly reason: string }[];
}

/**
 * # The renewer
 *
 * The owner's always-online half. It holds one key, that key may do one thing,
 * and this loop is the only thing that asks it to.
 *
 * It is the mirror of the watcher: the watcher's job is to end a relationship
 * early, and this one's is to keep it from ending by accident. They are written
 * the same way on purpose — pure decision, injected effects, nothing in the
 * loop that can act beyond what the owner wrote down.
 *
 * ## What it refuses to do
 *
 * - It will not renew past the owner's deadline or count.
 * - It will not renew what it cannot read. A node outage holds; it never acts.
 * - It will not renew while the agent is spending faster than the owner's
 *   threshold, so a surprise lapses rather than rolling on.
 * - It will not write with no fuel, and it will not pretend it has fuel it
 *   could not check.
 * - It will not throw. One relationship failing must not cost the others their
 *   lease, so every failure is a line in the report and the loop continues.
 */
export class Renewer {
  private readonly standings = new Map<string, Standing>();
  private readonly ledger: RenewalLedger;
  private readonly floor: bigint;

  constructor(private readonly config: RenewerConfig) {
    this.ledger = config.ledger ?? new InMemoryLedger();
    this.floor = config.fuelFloorMicroCcd ?? 2_000_000n;
  }

  /** Put a relationship under the instruction, or replace its instruction. */
  watch(standing: Standing): void {
    this.standings.set(standing.relationshipId.toString(), standing);
  }

  /** Take one off the list. The service never renews what it is not watching. */
  unwatch(id: bigint): void {
    this.standings.delete(id.toString());
  }

  get watching(): readonly Standing[] {
    return [...this.standings.values()];
  }

  async tick(): Promise<TickReport> {
    const at = this.config.deps.now?.() ?? new Date();
    const fuel = await this.readFuel();

    const decisions: RenewalDecision[] = [];
    const renewed: { relationshipId: bigint; transactionHash: string }[] = [];
    const failed: { relationshipId: bigint; error: string }[] = [];
    const stopped: { relationshipId: bigint; reason: string }[] = [];

    for (const standing of this.watching) {
      const id = standing.relationshipId;

      const status = await this.readStatus(id);
      const decided = decide({
        standing,
        status,
        renewerAccount: this.config.renewerAccount,
        renewalsSoFar: this.ledger.renewalsSoFar(id),
        now: at,
      });

      if (decided.act === "stop") {
        decisions.push(decided);
        this.unwatch(id);
        stopped.push({ relationshipId: id, reason: decided.message });
        continue;
      }

      if (decided.act === "hold") {
        decisions.push(decided);
        continue;
      }

      // Authority says renew. Ability may still say no, and the downgrade is
      // reported as its own reason rather than hidden inside a failure.
      if (!fuel.enough) {
        decisions.push({
          ...decided,
          act: "hold",
          reason: "low_fuel",
          message: `${decided.message} — held: ${fuel.note}`,
          leaseSeconds: null,
        });
        continue;
      }

      decisions.push(decided);
      try {
        const { transactionHash } = await this.config.deps.renew(
          id,
          decided.leaseSeconds ?? standing.leaseSeconds,
        );
        this.ledger.record(id, transactionHash, at);
        renewed.push({ relationshipId: id, transactionHash });
      } catch (error) {
        failed.push({ relationshipId: id, error: readError(error) });
      }
    }

    return { at, fuel, decisions, renewed, failed, stopped };
  }

  private async readStatus(id: bigint): Promise<RelationshipStatus | null> {
    try {
      return await this.config.deps.status(id);
    } catch {
      // A thrown read is not an answer, and `decide` turns `null` into a hold.
      // The distinction the contract client draws — rejection means "no
      // relationship", a throw means "could not ask" — collapses here on
      // purpose, because both of them mean the same thing to a service whose
      // only safe move is to do nothing.
      return null;
    }
  }

  private async readFuel(): Promise<Fuel> {
    const read = this.config.deps.balance;
    if (read === undefined) {
      return {
        microCcd: null,
        floorMicroCcd: this.floor,
        enough: false,
        note: "no way to check the renewer's CCD balance was configured, so the service will not write",
      };
    }
    let microCcd: bigint;
    try {
      microCcd = await read();
    } catch (error) {
      return {
        microCcd: null,
        floorMicroCcd: this.floor,
        enough: false,
        note: `could not read the renewer's balance: ${readError(error)}`,
      };
    }
    if (microCcd < this.floor) {
      return {
        microCcd,
        floorMicroCcd: this.floor,
        enough: false,
        note: `the renewer has ${ccd(microCcd)} CCD, under the ${ccd(this.floor)} CCD floor — top it up or leases will start lapsing`,
      };
    }
    return {
      microCcd,
      floorMicroCcd: this.floor,
      enough: true,
      note: `${ccd(microCcd)} CCD`,
    };
  }
}

/** microCCD to a readable CCD figure. CCD has six decimals. */
export function ccd(microCcd: bigint): string {
  const whole = microCcd / 1_000_000n;
  const fraction = (microCcd < 0n ? -microCcd : microCcd) % 1_000_000n;
  return `${whole}.${fraction.toString().padStart(6, "0")}`;
}

function readError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
