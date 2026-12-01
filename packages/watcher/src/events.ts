/**
 * What the watcher sees.
 *
 * Two independent feeds, which is the whole point: the **contract's** events say
 * what Coin was told happened, and the **chain's** token transfers say what
 * actually happened. A hole between them is finding #1 — a payment that moved
 * money without being booked against the cap — and it is only visible because
 * the two are read separately.
 */

/** A `Spent` event from the relationship contract. */
export interface SpentEvent {
  readonly kind: "spent";
  readonly relationshipId: bigint;
  readonly amount: bigint;
  /** The settlement transaction hash, which is the join key to the transfer. */
  readonly paymentRef: string;
  readonly at: Date;
}

/** A token transfer out of an agent account, observed on chain. */
export interface TransferEvent {
  readonly kind: "transfer";
  readonly from: string;
  readonly to: string;
  readonly amount: bigint;
  readonly tokenId: string;
  readonly txHash: string;
  readonly at: Date;
}

/** A CIS-8004 Agent Registry entry changing state. */
export interface RegistryEvent {
  readonly kind: "registry";
  readonly agent: string;
  readonly active: boolean;
  readonly at: Date;
}

/** A relationship lifecycle event from the contract. */
export interface LifecycleEvent {
  readonly kind: "lifecycle";
  readonly relationshipId: bigint;
  readonly state: "Created" | "Accepted" | "Renewed" | "Revoked" | "Ended";
  readonly at: Date;
}

export type WatchedEvent = SpentEvent | TransferEvent | RegistryEvent | LifecycleEvent;

/** What the watcher needs to know about a relationship to judge an event. */
export interface WatchedRelationship {
  readonly id: bigint;
  readonly agent: string;
  readonly shop: string;
  readonly shopDomain: string;
  readonly tokenId: string;
  readonly decimals: number;
  readonly cap: bigint;
  readonly spentThisPeriod: bigint;
  readonly live: boolean;
  /**
   * Hours the owner expects their agent to shop in, in their own zone.
   * `fromHour` inclusive, `toHour` exclusive; a window that wraps midnight
   * (22 → 6) is allowed.
   */
  readonly allowedHours?: { readonly fromHour: number; readonly toHour: number; readonly timeZone?: string };
}

/** Where the watcher looks relationships up. */
export interface RelationshipBook {
  byId(id: bigint): WatchedRelationship | undefined;
  /** Every relationship this agent holds, with any shop. */
  byAgent(agent: string): readonly WatchedRelationship[];
  /** Every shop account this agent is allowed to pay. */
  shopsOf(agent: string): ReadonlySet<string>;
}

/** An in-memory book, which is all the demo and the tests need. */
export class SimpleBook implements RelationshipBook {
  private readonly rows = new Map<string, WatchedRelationship>();

  constructor(rows: readonly WatchedRelationship[] = []) {
    for (const row of rows) this.put(row);
  }

  put(row: WatchedRelationship): void {
    this.rows.set(row.id.toString(), row);
  }

  byId(id: bigint): WatchedRelationship | undefined {
    return this.rows.get(id.toString());
  }

  byAgent(agent: string): readonly WatchedRelationship[] {
    return [...this.rows.values()].filter((r) => r.agent === agent);
  }

  shopsOf(agent: string): ReadonlySet<string> {
    return new Set(this.byAgent(agent).map((r) => r.shop));
  }
}
