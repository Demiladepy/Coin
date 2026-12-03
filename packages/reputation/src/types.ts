import type { PublicKeyJwk, Receipt, Signed } from "@coin/receipts";
import type { RelationshipStatus } from "@coin/authority";

/**
 * # Standing, not a score
 *
 * The usual shape of agent reputation is a service that watches everybody and
 * sells a number. That is a new trusted party, a new thing to game, and a new
 * place where an agent's whole purchase history sits in one database. Coin has
 * a better position available, because it already has two kinds of checkable
 * fact:
 *
 * - **Relationships on a public contract.** Anyone with the contract address
 *   and a pair of accounts can read whether authority exists, is live, and how
 *   much of its budget is gone. No permission needed, nothing to ask for.
 * - **Receipts signed by shops.** Each shop publishes its own public key at
 *   its own domain. A receipt is that shop bound to a story it cannot later
 *   change.
 *
 * So standing is **evidence an agent carries**, read locally by whoever is
 * deciding. The agent chooses what to show. The reader verifies every
 * signature itself, reads the chain itself, and reaches its own conclusion —
 * which it can explain, because the output is facts and named signals rather
 * than a number.
 *
 * What this deliberately cannot do: tell you an agent is trustworthy. It can
 * tell you an agent has been trusted before, by whom, for how much, and for
 * how long — and it is loud about how thin that evidence is when it is thin.
 */

/** A receipt as an agent presents it: the document, and where to find the key. */
export interface PresentedReceipt {
  readonly signed: Signed;
  /**
   * The domain whose key signed it, as the agent claims.
   *
   * Claimed, not trusted: the reader looks the domain up in its own directory
   * and the receipt's own `domain` field has to agree. Otherwise an agent could
   * present a receipt from a shop nobody has heard of under the name of one
   * everybody has.
   */
  readonly domain: string;
}

/**
 * How a reader finds a shop's public key.
 *
 * Injected, because this is the one place where trust actually enters, and the
 * reader should decide how much it extends. Fetching `https://<domain>/coin/receipt-key`
 * trusts TLS and DNS for that domain, which is the same thing every other part
 * of the web trusts. A reader that wants more can pin keys it has seen before.
 */
export interface KeyDirectory {
  resolve(domain: string): Promise<PublicKeyJwk | null>;
}

/** Reading the relationship contract for a pair. The reader's own chain read. */
export type ResolveRelationship = (
  agent: string,
  shop: string,
) => Promise<RelationshipStatus | null>;

export type RejectionReason =
  | "no_key_for_domain"
  | "bad_signature"
  | "wrong_agent"
  | "domain_mismatch"
  | "duplicate"
  | "disputed"
  | "malformed";

export interface Rejected {
  readonly domain: string;
  readonly reason: RejectionReason;
  readonly message: string;
}

export interface ShopStanding {
  readonly domain: string;
  readonly shopAccount: string;
  readonly receipts: number;
  /** Base units, per asset, because two assets do not add up. */
  readonly settled: Readonly<Record<string, string>>;
  readonly first: string;
  readonly last: string;
  /**
   * What the chain says about this pair right now, as the reader read it.
   *
   * `null` means the reader could not find a relationship. That is not proof
   * of a forged receipt — a relationship can be revoked and deleted from the
   * agent's side of the story while the sale still happened — so it is
   * reported as a signal rather than treated as a rejection.
   */
  readonly relationship:
    | { readonly id: string; readonly state: string; readonly live: boolean }
    | null;
}

/**
 * A named thing a reader should weigh. Never a penalty, never a number.
 *
 * Signals are deliberately phrased as facts about the evidence rather than
 * judgements about the agent, so that a shop with a different appetite can
 * read the same standing and decide differently.
 */
export type Signal =
  | "no_evidence"
  | "single_shop"
  | "only_my_own_receipts"
  | "all_within_a_day"
  | "unverifiable_claims"
  | "disputed_receipts"
  | "no_live_relationship"
  | "receipt_without_relationship";

export interface Standing {
  readonly agent: string;
  readonly verified: number;
  readonly rejected: readonly Rejected[];
  readonly shops: readonly ShopStanding[];
  /** Base units by asset, across every shop. */
  readonly settled: Readonly<Record<string, string>>;
  readonly first: string | null;
  readonly last: string | null;
  readonly signals: readonly Signal[];
  /**
   * `unknown` — nothing checkable was shown.
   * `thin` — some, but a shop should look at the signals before leaning on it.
   * `established` — several shops, over time, with nothing disputed.
   */
  readonly reading: "unknown" | "thin" | "established";
  /** One line per reason, in plain language. This is what a person reads. */
  readonly because: readonly string[];
}

export type { Receipt };
