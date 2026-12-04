import type { CoinTerms, PolicyContextValue } from "@coin/policy";

/** Lifecycle of a relationship, as the contract reports it. */
export type RelationshipState = "Pending" | "Active" | "Revoked" | "Ended";

/** Why a relationship is or is not live. Mirrors the contract's `Reason`. */
export type RelationshipReason =
  | "Live"
  | "AwaitingShop"
  | "AcceptWindowClosed"
  | "RevokedByOwner"
  | "EndedByShop"
  | "LeaseExpired";

/**
 * The contract's `StatusResponse`, in TypeScript.
 *
 * Amounts are `bigint` base units, never `number`: a PLT with many decimals
 * overruns `Number.MAX_SAFE_INTEGER` and a cap that silently loses precision is
 * not a cap.
 */
export interface RelationshipStatus {
  readonly id: bigint;
  readonly live: boolean;
  readonly reason: RelationshipReason;
  readonly state: RelationshipState;
  readonly owner: string;
  readonly renewer: string | null;
  readonly agent: string;
  readonly shop: string;
  readonly facilitator: string | null;
  /** Lower-case hex. */
  readonly shopDomainHash: string;
  /** Lower-case hex. */
  readonly policyHash: string;
  /**
   * SHA-256 of the owner's consent document, lower-case hex.
   *
   * Read from the contract rather than from the creation event, so a shop can
   * check the consent it was handed at any point in the relationship's life
   * and not only in the minutes after it was created.
   */
  readonly consentAnchor: string;
  /** Registered PLT symbol or `"CCD"`. */
  readonly tokenId: string;
  readonly decimals: number;
  readonly cap: bigint;
  readonly spentThisPeriod: bigint;
  readonly remaining: bigint;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly leaseExpiry: Date;
  /** Block time the contract computed this answer at. */
  readonly now: Date;
  readonly settledCount: bigint;
  readonly totalSettled: bigint;
}

/** Which sub-rule of the tenth rule refused, in the order they run. */
export type CoinRefusal =
  | "malformed_payment"
  | "no_relationship"
  | "not_live"
  | "wrong_agent"
  | "wrong_shop"
  | "wrong_token"
  | "domain_mismatch"
  | "agent_not_registered"
  | "over_cap"
  | "policy_unavailable"
  | "policy_hash_mismatch"
  | "policy_denied";

export interface TenthRuleRefused {
  readonly ok: false;
  readonly refusal: CoinRefusal;
  /**
   * One line, plain language, safe to put on screen and to hand back to the
   * agent. This is what the demo shows at 1:15 and 1:40.
   */
  readonly message: string;
  /** Present whenever a relationship was found, even if it refused. */
  readonly status?: RelationshipStatus;
}

export interface TenthRuleAllowed {
  readonly ok: true;
  readonly status: RelationshipStatus;
  /** The amount this payment will settle, in base units. */
  readonly amount: bigint;
  /** The action the policy was asked about. */
  readonly action: string;
  /** Remaining budget after this payment, if it settles. */
  readonly remainingAfter: bigint;
}

export type TenthRuleResult = TenthRuleAllowed | TenthRuleRefused;

/** Pointer to the agent's CIS-8004 Agent Registry entry. */
export interface AgentRegistryRef {
  readonly registryIndex: bigint;
  readonly registrySubindex: bigint;
  readonly entryId: string;
}

/**
 * Everything the tenth rule needs from the outside world, as one injectable
 * object, so the rule itself is a pure function of its inputs and can be tested
 * without a node, a wallet or a shop.
 */
export interface CoinAuthorityDeps {
  /**
   * The contract's `resolve(agent, shop)` view. `null` when that pair has no
   * relationship at all.
   */
  resolve(agent: string, shop: string): Promise<RelationshipStatus | null>;
  /**
   * Whether the agent's Agent Registry entry is active. Read off-chain so that
   * a cross-contract call is not in the payment path.
   */
  isAgentActive(agent: string, relationshipId: bigint): Promise<boolean>;
  /**
   * The shop's own copy of the terms document for a relationship. `null` when
   * the shop has lost it — which must refuse, not allow.
   */
  loadTerms(relationshipId: bigint): Promise<CoinTerms | null>;
}

/** What the shop says this request is, carried in `PaymentRequirements.extra.coin`. */
export interface CoinRequirementsExtra {
  readonly action?: string;
  readonly context?: Readonly<Record<string, PolicyContextValue>>;
  /**
   * Optional disambiguator for an agent that holds several relationships with
   * one shop. Never required: the spike showed `(agent, shop)` is always
   * available and the extension echo is not dependable.
   */
  readonly relationshipId?: string;
}

/** What `record_spend` books against a relationship after settlement. */
export interface SpendRecord {
  readonly relationshipId: bigint;
  readonly amount: bigint;
  /** Must equal the relationship's on-chain `policy_hash`. */
  readonly policyHash: string;
  /** The settlement transaction hash, so the watcher can join the two. */
  readonly paymentRef: string;
  /**
   * The `settled_count` this call expects the relationship to be at.
   *
   * Optimistic concurrency, which is what makes a retry safe: settlement and
   * spend-recording cannot be atomic (rule 9 of the Concordium scheme allows
   * exactly one transfer operation per transaction), so a timed-out record call
   * leaves the caller unsure whether it landed. A retry carrying a stale count
   * is refused by the contract instead of double-counting. See
   * docs/01-findings.md #12.
   */
  readonly expectedSettledCount: bigint;
}

export interface SpendRecorder {
  /** Calls the relationship contract's `record_spend`. */
  recordSpend(record: SpendRecord): Promise<{ readonly transactionHash: string; readonly remaining: bigint }>;
}

/**
 * A settlement that moved money but whose spend could not be booked.
 *
 * This is the reconciliation gap from docs/01-findings.md #1, surfaced the
 * moment it happens. The watcher also detects it independently by matching PLT
 * transfers out of the agent account against `Spent` events.
 */
export interface ReconciliationGap {
  readonly relationshipId: bigint;
  readonly amount: bigint;
  readonly paymentRef: string;
  readonly error: string;
  /** Whether the shop refused to fulfil as a result. */
  readonly failedClosed: boolean;
}
