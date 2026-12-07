/**
 * # The shop's record of what it allowed and what it refused
 *
 * The tenth rule's answer is the most interesting thing a Coin shop knows, and
 * until now it was thrown away the moment the response went out. A merchant
 * integrating Coin needs it for three reasons:
 *
 * - **Support.** An agent's owner asks why a purchase failed. "Refused" is not
 *   an answer; `policy_denied` with the action name is.
 * - **Reconciliation.** A settle that the shop could not book has to be
 *   findable afterwards.
 * - **Trust.** A shop that can show a refusal is a shop that can show the check
 *   is real. This is also what the demo's door panel renders.
 *
 * Deliberately in-memory and bounded. A shop with real traffic writes these to
 * its own store; keeping a database out of the demo keeps the deployment to one
 * process, and the shape below is what it would insert.
 */

/** Where the decision was made. */
export type DecisionPhase =
  /** x402 `onBeforeVerify` — authority before the transaction is checked. */
  | "verify"
  /** x402 `onBeforeSettle` — authority again, immediately before money moves. */
  | "settle"
  /** Money moved; this is whether the spend was booked against the cap. */
  | "record"
  /** A non-payment route, judged by the action token and the policy. */
  | "action";

/** One authority decision. Every field is present; absence is `null`. */
export interface CoinDecision {
  readonly at: Date;
  readonly phase: DecisionPhase;
  /** The action the policy was asked about, e.g. `pay` or `change_address`. */
  readonly action: string;
  /** The agent's account, when it was known. A bad token names nobody. */
  readonly agent: string | null;
  readonly allowed: boolean;
  /** The refusal code — `null` when allowed. */
  readonly refusal: string | null;
  /** One sentence, written for a person. */
  readonly message: string;
  /** Atomic units, when the decision was about a payment. */
  readonly amount: bigint | null;
  readonly relationshipId: bigint | null;
  /**
   * Who asked. `"request"` means an agent did; `"self-check"` means the shop
   * asked itself at boot.
   *
   * It exists so the feed cannot mislead. A deployed shop with an empty
   * decision feed tells a reader nothing, and the fix -- running the real guard
   * against the real relationship when the process starts -- produces rows that
   * are genuine decisions but were not provoked by a customer. Rendering those
   * identically to a real request would be a small lie in the one place this
   * project cannot afford one, so they carry a label instead.
   */
  readonly origin?: "request" | "self-check";
}

/** Called with each decision. Must not throw; see {@link DecisionLog.observer}. */
export type DecisionObserver = (decision: CoinDecision) => void;

/**
 * A bounded log, newest first.
 *
 * The oldest entries are dropped rather than the newest, because the question a
 * merchant asks is "what just happened".
 */
export class DecisionLog {
  private readonly items: CoinDecision[] = [];

  constructor(private readonly limit: number = 50) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`DecisionLog limit must be a positive integer, got ${String(limit)}`);
    }
  }

  record(decision: CoinDecision): void {
    this.items.unshift(decision);
    if (this.items.length > this.limit) this.items.length = this.limit;
  }

  /** Newest first. A copy: the caller cannot mutate the log. */
  get entries(): readonly CoinDecision[] {
    return [...this.items];
  }

  get counts(): { readonly allowed: number; readonly refused: number } {
    let allowed = 0;
    for (const item of this.items) if (item.allowed) allowed += 1;
    return { allowed, refused: this.items.length - allowed };
  }

  clear(): void {
    this.items.length = 0;
  }

  /**
   * This log as an observer, with the guarantee that matters: **a failure to
   * record never fails a payment.**
   *
   * An audit log that can refuse a purchase is a worse audit log than none,
   * because the failure mode is invisible and the blast radius is revenue. The
   * whole project fails closed on authority and must fail open on bookkeeping,
   * and those are opposite answers on purpose.
   */
  get observer(): DecisionObserver {
    return (decision) => {
      try {
        this.record(decision);
      } catch {
        // Swallowed deliberately. See above.
      }
    };
  }
}

/** Calls an observer without letting it break the caller. */
export function notify(
  observer: DecisionObserver | undefined,
  decision: CoinDecision,
): void {
  if (observer === undefined) return;
  try {
    observer(decision);
  } catch {
    // An observer is a bystander. It does not get a vote on the request.
  }
}
