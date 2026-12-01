import type {
  RelationshipBook,
  SpentEvent,
  TransferEvent,
  WatchedEvent,
  WatchedRelationship,
} from "./events.js";
import {
  DEFAULT_THRESHOLDS,
  type Thresholds,
  type Trip,
  budgetNearlyGone,
  insideAllowedHours,
  outsideAllowedHours,
  registryWithdrawn,
  spendingBurst,
  unknownRecipient,
  unrecordedSpend,
} from "./rules.js";

/** What the owner is told. */
export interface Alert {
  readonly trip: Trip;
  /** Relationships actually revoked, with the transaction that did it. */
  readonly revoked: readonly { readonly relationshipId: bigint; readonly transactionHash: string }[];
  /** Relationships the rule asked to revoke but which could not be. */
  readonly failed: readonly { readonly relationshipId: bigint; readonly error: string }[];
  /**
   * A paragraph written by Claude, for the owner to read.
   *
   * Advisory and arrives **after** everything above is already decided and
   * done. `undefined` when no explainer is configured, or when it failed —
   * which changes nothing else.
   */
  readonly explanation?: string;
}

export interface WatcherConfig {
  readonly book: RelationshipBook;
  /** Calls the contract's owner-only `revoke`. */
  revoke(relationshipId: bigint, trip: Trip): Promise<{ readonly transactionHash: string }>;
  /** Delivers the alert to the owner. */
  notify(alert: Alert): Promise<void>;
  /**
   * Turns a decided trip into a paragraph. **Cannot change anything.**
   * See `explain.ts` for why its signature is `=> Promise<string>` and nothing
   * else.
   */
  explain?: (trip: Trip) => Promise<string>;
  readonly thresholds?: Partial<Thresholds>;
  now?: () => Date;
}

interface PendingTransfer {
  readonly transfer: TransferEvent;
  readonly relationship: WatchedRelationship;
}

/**
 * # The watcher
 *
 * It reads two feeds — the relationship contract's events, and token transfers
 * out of agent accounts — and compares them. Where they disagree, the cap is
 * wrong and nobody else would ever know.
 *
 * ## The rule that matters most
 *
 * **Rules decide. Claude explains. Claude can never revoke.**
 *
 * That is not a promise in a prompt, it is the shape of the code:
 *
 * 1. `evaluate()` is pure and deterministic, and the model is not called in it.
 * 2. `act()` performs the revoke, and the model is not called in it either.
 * 3. `explain()` runs **after** both, receives an already-executed decision,
 *    and returns a `string`. Its return type cannot express an action.
 * 4. Nothing reads that string. It is copied into `Alert.explanation` and sent
 *    to the owner. It is never parsed, matched, or branched on.
 * 5. If it throws, times out, or is not configured, the alert still goes out
 *    and the revoke has already happened.
 *
 * Inverting that order — asking a model whether to revoke — would put a
 * prompt-injectable component in charge of the one control the product exists
 * to provide. A `payment_ref` is attacker-chosen text that reaches this code
 * from the chain.
 */
export class Watcher {
  private readonly thresholds: Thresholds;
  private readonly now: () => Date;
  /** Transfers waiting for a `Spent` event to match them, keyed by tx hash. */
  private readonly pending = new Map<string, PendingTransfer>();
  /** Settlement times per relationship, for burst detection. */
  private readonly settlements = new Map<string, Date[]>();
  /** Relationships already revoked, so one incident does not revoke twice. */
  private readonly revoked = new Set<string>();
  /** Budget warnings already sent this period, so they do not repeat per payment. */
  private readonly warnedBudget = new Set<string>();

  constructor(private readonly config: WatcherConfig) {
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...config.thresholds };
    this.now = config.now ?? (() => new Date());
  }

  /** Feed one event in. Returns the alerts it produced, in order. */
  async ingest(event: WatchedEvent): Promise<readonly Alert[]> {
    const trips = this.evaluate(event);
    const alerts: Alert[] = [];
    for (const trip of trips) {
      alerts.push(await this.handle(trip));
    }
    return alerts;
  }

  /**
   * Check for transfers whose grace period has run out without a matching
   * `Spent`. Call on a timer; the gap is defined by the absence of an event, so
   * no event can trigger it.
   */
  async sweep(): Promise<readonly Alert[]> {
    const now = this.now();
    const alerts: Alert[] = [];
    for (const [txHash, entry] of [...this.pending]) {
      const waited = Math.floor((now.getTime() - entry.transfer.at.getTime()) / 1000);
      if (waited < this.thresholds.reconcileGraceSeconds) continue;
      this.pending.delete(txHash);
      alerts.push(await this.handle(unrecordedSpend(entry.transfer, entry.relationship, waited)));
    }
    return alerts;
  }

  /** For tests and for an operator dashboard: transfers still unmatched. */
  pendingTransfers(): readonly TransferEvent[] {
    return [...this.pending.values()].map((e) => e.transfer);
  }

  // -------------------------------------------------------------------------
  // decide — pure, deterministic, no model
  // -------------------------------------------------------------------------

  private evaluate(event: WatchedEvent): readonly Trip[] {
    switch (event.kind) {
      case "transfer":
        return this.onTransfer(event);
      case "spent":
        return this.onSpent(event);
      case "registry":
        return this.onRegistry(event);
      case "lifecycle":
        // A relationship the owner or the shop already closed needs no watching.
        if (event.state === "Revoked" || event.state === "Ended") {
          this.revoked.add(event.relationshipId.toString());
        }
        if (event.state === "Renewed" || event.state === "Accepted") {
          this.warnedBudget.delete(event.relationshipId.toString());
        }
        return [];
    }
  }

  private onTransfer(event: TransferEvent): readonly Trip[] {
    const stranger = unknownRecipient(event, this.config.book);
    if (stranger !== null) return [stranger];

    // A transfer to a shop the agent *is* allowed to pay. Hold it until a
    // `Spent` event books it, or until the grace period runs out.
    const relationship = this.config.book
      .byAgent(event.from)
      .find((r) => r.shop === event.to && r.tokenId === event.tokenId);
    if (relationship !== undefined) {
      this.pending.set(event.txHash, { transfer: event, relationship });
    }
    return [];
  }

  private onSpent(event: SpentEvent): readonly Trip[] {
    // The join key from the spike: `payment_ref` is the settlement tx hash.
    this.pending.delete(event.paymentRef);

    const relationship = this.config.book.byId(event.relationshipId);
    if (relationship === undefined) return [];

    const trips: Trip[] = [];
    const key = event.relationshipId.toString();

    const times = [...(this.settlements.get(key) ?? []), event.at].filter(
      (t) => event.at.getTime() - t.getTime() <= this.thresholds.burstWindowSeconds * 1000,
    );
    this.settlements.set(key, times);
    if (times.length > this.thresholds.burstCount) {
      trips.push(
        spendingBurst(relationship, times.length, this.thresholds.burstWindowSeconds, event.at),
      );
    }

    if (!insideAllowedHours(relationship, event.at)) {
      trips.push(outsideAllowedHours(relationship, event.at, this.thresholds.outsideHoursAction));
    }

    // Warn once per period, not once per payment.
    const spent = relationship.spentThisPeriod + event.amount;
    if (relationship.cap > 0n && !this.warnedBudget.has(key)) {
      const fraction = Number(spent) / Number(relationship.cap);
      if (fraction >= this.thresholds.budgetWarnFraction) {
        this.warnedBudget.add(key);
        trips.push(budgetNearlyGone(relationship, spent, fraction, event.at));
      }
    }

    return trips;
  }

  private onRegistry(event: WatchedEvent & { kind: "registry" }): readonly Trip[] {
    if (event.active) return [];
    const relationships = this.config.book.byAgent(event.agent);
    if (relationships.length === 0) return [];
    return [registryWithdrawn(event.agent, relationships, event.at)];
  }

  // -------------------------------------------------------------------------
  // act — then, and only then, explain
  // -------------------------------------------------------------------------

  private async handle(trip: Trip): Promise<Alert> {
    const revoked: { relationshipId: bigint; transactionHash: string }[] = [];
    const failed: { relationshipId: bigint; error: string }[] = [];

    if (trip.action === "revoke") {
      for (const id of trip.relationshipIds) {
        const key = id.toString();
        if (this.revoked.has(key)) continue;
        try {
          const { transactionHash } = await this.config.revoke(id, trip);
          this.revoked.add(key);
          revoked.push({ relationshipId: id, transactionHash });
        } catch (error) {
          // A relationship we could not revoke is the most important thing in
          // the alert, so it is reported rather than swallowed — and the other
          // relationships are still attempted.
          failed.push({ relationshipId: id, error: describe(error) });
        }
      }
    }

    // Everything above is now decided and done. Only now is a model involved,
    // and all it can produce is prose.
    let explanation: string | undefined;
    if (this.config.explain !== undefined) {
      try {
        explanation = await this.config.explain(trip);
      } catch {
        // An explanation that failed changes nothing: the revoke already
        // happened and the owner still gets the alert.
        explanation = undefined;
      }
    }

    const alert: Alert = {
      trip,
      revoked,
      failed,
      ...(explanation === undefined ? {} : { explanation }),
    };
    await this.config.notify(alert);
    return alert;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
