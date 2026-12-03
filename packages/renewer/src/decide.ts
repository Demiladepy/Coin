import type { RelationshipStatus } from "@coin/authority";
import type { Standing } from "./standing.js";

/**
 * Why the service is doing, or not doing, what it is about to do.
 *
 * Every reason here is a sentence the owner can read in a log and act on. None
 * of them is "unknown": a decision the service cannot explain is a decision it
 * should not have made.
 */
export type RenewalReason =
  | "due"
  | "lapsed"
  | "not_due"
  | "unreadable"
  | "not_active"
  | "terminal"
  | "not_the_renewer"
  | "deadline_passed"
  | "quota_spent"
  | "spending_high"
  | "low_fuel";

export interface RenewalDecision {
  readonly relationshipId: bigint;
  /**
   * `renew` acts. `hold` does nothing this tick and will look again. `stop`
   * does nothing ever again and asks to be taken off the list — it is the
   * service telling the owner that its instruction is finished or void.
   */
  readonly act: "renew" | "hold" | "stop";
  readonly reason: RenewalReason;
  /** One line for the log, written here and never by a model. */
  readonly message: string;
  /** The lease the service would set, when it acts. */
  readonly leaseSeconds: number | null;
}

export interface DecideInput {
  readonly standing: Standing;
  /** `null` when the contract could not be read. Not the same as "no relationship". */
  readonly status: RelationshipStatus | null;
  /** The account the service holds the renew-only key for. */
  readonly renewerAccount: string;
  /** How many times this service has already renewed this relationship. */
  readonly renewalsSoFar: number;
  /** Wall clock, for the owner's deadline. Lease arithmetic uses the chain's own clock. */
  readonly now: Date;
}

/**
 * Should the service renew?
 *
 * Pure, ordered, and closed by default: the only path to `renew` runs past
 * every check. The order matters — a relationship that is already revoked must
 * be reported as revoked, not as "quota spent", because the first is a fact
 * about the world and the second is a fact about this service.
 *
 * ## Two clocks
 *
 * The lease lives on chain, so whether a lease is nearly out is answered with
 * the chain's own `now` — the block time the contract computed the status at.
 * The owner's deadline lives on a calendar, so it is answered with the wall
 * clock. Mixing them would make a node a few seconds behind look like an
 * expired instruction.
 */
export function decide(input: DecideInput): RenewalDecision {
  const { standing, status, renewerAccount, renewalsSoFar, now } = input;
  const id = standing.relationshipId;

  // Could not ask. Silence from the node is not permission.
  if (status === null) {
    return hold(id, "unreadable", `could not read relationship ${id}; holding`);
  }

  if (status.state === "Revoked" || status.state === "Ended") {
    return {
      relationshipId: id,
      act: "stop",
      reason: "terminal",
      message: `relationship ${id} is ${status.state.toLowerCase()}; nothing renews it`,
      leaseSeconds: null,
    };
  }

  // Pending means the shop has not accepted. `renew` requires Active, so the
  // contract would reject this — and a relationship nobody accepted has no
  // lease worth defending yet.
  if (status.state !== "Active") {
    return hold(id, "not_active", `relationship ${id} is ${status.state.toLowerCase()}; holding`);
  }

  // The owner may have rotated the renewer key, or removed the role. Either
  // way this service is no longer the one, and should say so rather than
  // sending transactions the contract will refuse.
  if (status.renewer !== renewerAccount) {
    return {
      relationshipId: id,
      act: "stop",
      reason: "not_the_renewer",
      message:
        status.renewer === null
          ? `relationship ${id} has no renewer; the owner removed the role`
          : `relationship ${id} names a different renewer; this service is not it`,
      leaseSeconds: null,
    };
  }

  if (standing.until !== null && now.getTime() >= standing.until.getTime()) {
    return {
      relationshipId: id,
      act: "stop",
      reason: "deadline_passed",
      message: `the owner's instruction for ${id} ran out at ${standing.until.toISOString()}`,
      leaseSeconds: null,
    };
  }

  if (standing.maxRenewals !== null && renewalsSoFar >= standing.maxRenewals) {
    return {
      relationshipId: id,
      act: "stop",
      reason: "quota_spent",
      message: `renewed ${id} ${renewalsSoFar} times, which is all the owner allowed`,
      leaseSeconds: null,
    };
  }

  // Not a refusal of authority — a refusal to extend one quietly. The owner
  // asked to be the one who decides whether a fast-spending agent gets another
  // week, so the lease is allowed to lapse while they look.
  if (standing.pauseAboveSpentFraction !== null && status.cap > 0n) {
    const fraction = fractionSpent(status);
    if (fraction >= standing.pauseAboveSpentFraction) {
      return hold(
        id,
        "spending_high",
        `relationship ${id} has spent ${percent(fraction)} of its budget, at or above the ${percent(standing.pauseAboveSpentFraction)} the owner set; holding for them to look`,
      );
    }
  }

  const left = Math.floor((status.leaseExpiry.getTime() - status.now.getTime()) / 1000);
  if (left > standing.renewWithinSeconds) {
    return hold(
      id,
      "not_due",
      `relationship ${id} has ${left}s of lease left, more than the ${standing.renewWithinSeconds}s window; holding`,
    );
  }

  // A lapsed lease is still renewable on purpose: this is the service coming
  // back after an outage, which is the case the contract was written for.
  const lapsed = left <= 0;
  return {
    relationshipId: id,
    act: "renew",
    reason: lapsed ? "lapsed" : "due",
    message: lapsed
      ? `relationship ${id} lapsed ${-left}s ago; renewing to ${standing.leaseSeconds}s`
      : `relationship ${id} has ${left}s left; renewing to ${standing.leaseSeconds}s`,
    leaseSeconds: standing.leaseSeconds,
  };
}

/** How much of this period's budget is gone, 0 to 1. */
export function fractionSpent(status: RelationshipStatus): number {
  if (status.cap <= 0n) return 0;
  // Through Number only after the division is bounded, so a cap larger than
  // `Number.MAX_SAFE_INTEGER` still gives a sane fraction.
  const scaled = (status.spentThisPeriod * 10_000n) / status.cap;
  return Math.min(1, Number(scaled) / 10_000);
}

function percent(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

function hold(id: bigint, reason: RenewalReason, message: string): RenewalDecision {
  return { relationshipId: id, act: "hold", reason, message, leaseSeconds: null };
}
