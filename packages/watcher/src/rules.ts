import { formatAmount } from "@coin/authority/browser";
import type { RelationshipBook, TransferEvent, WatchedRelationship } from "./events.js";

/**
 * What a tripwire asks the watcher to do.
 *
 * **Not every trip is a revoke**, and the plan's "auto-revoke on a rule hit"
 * would be wrong for at least one rule: revoking because an agent spent 80% of
 * what the owner explicitly allowed it to spend would be revoking the system
 * for working. So each rule declares its own action, and the owner can tighten
 * the ones that default to a warning.
 */
export type TripAction = "revoke" | "warn";

export type TripRule =
  | "unknown_recipient"
  | "unrecorded_spend"
  | "spending_burst"
  | "budget_nearly_gone"
  | "outside_allowed_hours"
  | "registry_withdrawn";

export interface Trip {
  readonly rule: TripRule;
  readonly action: TripAction;
  /** Every relationship this trip applies to. A compromised key implicates all of them. */
  readonly relationshipIds: readonly bigint[];
  readonly agent: string;
  /** One line, plain language, written by the rule — never by a model. */
  readonly summary: string;
  /**
   * The facts the rule decided on. Passed to the explainer as **data**, and
   * shown to the owner. Values here can come from the chain, so nothing may
   * treat them as instructions.
   */
  readonly facts: Readonly<Record<string, string>>;
  readonly at: Date;
}

export interface Thresholds {
  /** A transfer with no matching `Spent` after this long is a reconciliation failure. */
  readonly reconcileGraceSeconds: number;
  /** More than this many settlements inside the burst window trips. */
  readonly burstCount: number;
  readonly burstWindowSeconds: number;
  /** Fraction of the cap that raises a warning. */
  readonly budgetWarnFraction: number;
  /** Whether shopping outside the owner's hours revokes, or only warns. */
  readonly outsideHoursAction: TripAction;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  // Settlement waits for finality (~10s) and `record_spend` is a second
  // transaction after it, so anything under about half a minute would cry wolf.
  reconcileGraceSeconds: 90,
  burstCount: 5,
  burstWindowSeconds: 60,
  budgetWarnFraction: 0.8,
  // A warning by default: shopping at an odd hour is suspicious, not proof, and
  // an owner woken at 3am by a false revoke stops trusting the product.
  outsideHoursAction: "warn",
};

/**
 * A transfer to an account that is not any shop this agent has a relationship
 * with. The agent is paying a stranger, which is what a stolen key looks like.
 *
 * Revokes **every** relationship the agent holds, not just one: the signal is
 * about the key, not about one shop.
 */
export function unknownRecipient(
  transfer: TransferEvent,
  book: RelationshipBook,
): Trip | null {
  const relationships = book.byAgent(transfer.from);
  if (relationships.length === 0) return null;
  if (book.shopsOf(transfer.from).has(transfer.to)) return null;

  return {
    rule: "unknown_recipient",
    action: "revoke",
    relationshipIds: relationships.filter((r) => r.live).map((r) => r.id),
    agent: transfer.from,
    summary: `This agent paid an account it has no relationship with.`,
    facts: {
      paidTo: transfer.to,
      amount: `${transfer.amount.toString()} ${transfer.tokenId}`,
      transaction: transfer.txHash,
      knownShops: [...book.shopsOf(transfer.from)].join(", ") || "none",
    },
    at: transfer.at,
  };
}

/**
 * Money left the agent account to a shop it *does* have a relationship with,
 * and no `Spent` event ever booked it against the cap.
 *
 * This is the hole in docs/01-findings.md #1 happening: the cap is now wrong,
 * and nothing on chain knows it. Settlement and spend-recording can never be
 * atomic — rule 9 of the x402 Concordium scheme allows exactly one transfer
 * operation per transaction — so this gap is structural, and watching for it is
 * the only thing that closes it.
 */
export function unrecordedSpend(
  transfer: TransferEvent,
  relationship: WatchedRelationship,
  waitedSeconds: number,
): Trip {
  return {
    rule: "unrecorded_spend",
    action: "revoke",
    relationshipIds: [relationship.id],
    agent: transfer.from,
    summary: `A payment moved money but was never counted against the budget.`,
    facts: {
      shop: relationship.shopDomain,
      amount: formatAmount(transfer.amount, relationship),
      transaction: transfer.txHash,
      waited: `${waitedSeconds} seconds`,
    },
    at: transfer.at,
  };
}

/** More settlements in a short window than a person shops. */
export function spendingBurst(
  relationship: WatchedRelationship,
  count: number,
  windowSeconds: number,
  at: Date,
): Trip {
  return {
    rule: "spending_burst",
    action: "revoke",
    relationshipIds: [relationship.id],
    agent: relationship.agent,
    summary: `This agent made ${count} payments in under ${windowSeconds} seconds.`,
    facts: {
      shop: relationship.shopDomain,
      payments: String(count),
      window: `${windowSeconds} seconds`,
    },
    at,
  };
}

/**
 * The budget is nearly gone. **A warning, never a revoke** — this is the cap
 * doing exactly what the owner set it up to do.
 */
export function budgetNearlyGone(
  relationship: WatchedRelationship,
  spent: bigint,
  fraction: number,
  at: Date,
): Trip {
  return {
    rule: "budget_nearly_gone",
    action: "warn",
    relationshipIds: [relationship.id],
    agent: relationship.agent,
    summary: `This agent has spent ${Math.round(fraction * 100)}% of its budget for the period.`,
    facts: {
      shop: relationship.shopDomain,
      spent: formatAmount(spent, relationship),
      cap: formatAmount(relationship.cap, relationship),
    },
    at,
  };
}

/** A settlement outside the hours the owner said they shop. */
export function outsideAllowedHours(
  relationship: WatchedRelationship,
  at: Date,
  action: TripAction,
): Trip {
  const hours = relationship.allowedHours;
  return {
    rule: "outside_allowed_hours",
    action,
    relationshipIds: [relationship.id],
    agent: relationship.agent,
    summary: `This agent paid at an hour you said you do not shop.`,
    facts: {
      shop: relationship.shopDomain,
      at: at.toISOString(),
      youAllowed: hours === undefined ? "any hour" : `${hours.fromHour}:00 to ${hours.toHour}:00`,
    },
    at,
  };
}

/** The agent is no longer a registered agent. */
export function registryWithdrawn(
  agent: string,
  relationships: readonly WatchedRelationship[],
  at: Date,
): Trip {
  return {
    rule: "registry_withdrawn",
    action: "revoke",
    relationshipIds: relationships.filter((r) => r.live).map((r) => r.id),
    agent,
    summary: `This agent's registry entry was withdrawn, so it is no longer a registered agent.`,
    facts: {
      shops: relationships.map((r) => r.shopDomain).join(", ") || "none",
    },
    at,
  };
}

/** Whether `at` falls inside the owner's shopping hours. */
export function insideAllowedHours(relationship: WatchedRelationship, at: Date): boolean {
  const hours = relationship.allowedHours;
  if (hours === undefined) return true;

  const hour = hourIn(at, hours.timeZone);
  const { fromHour, toHour } = hours;
  // A window that wraps midnight, e.g. 22 → 6.
  if (fromHour <= toHour) return hour >= fromHour && hour < toHour;
  return hour >= fromHour || hour < toHour;
}

function hourIn(at: Date, timeZone: string | undefined): number {
  if (timeZone === undefined) return at.getUTCHours();
  try {
    const text = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      hour12: false,
      timeZone,
    }).format(at);
    const parsed = Number.parseInt(text, 10);
    return Number.isNaN(parsed) ? at.getUTCHours() : parsed % 24;
  } catch {
    // An unknown zone must not make the rule throw mid-stream.
    return at.getUTCHours();
  }
}
