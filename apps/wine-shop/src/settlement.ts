/**
 * # Everything settlement needs, and a straight answer about what is missing
 *
 * `POST /orders` on the deployment answers 503, and has since the first
 * commit, because Coin has never had a facilitator API key. The code around
 * that gap is written and tested; what is not written down anywhere a machine
 * can check is **exactly** what has to be true before the 503 stops.
 *
 * This module is that list, in one place, as a value. Nothing here contacts
 * anything: `planSettlement` reads an environment and says ready or not ready
 * and why. The shop uses it to decide whether to register the payment
 * middleware, the 503 uses it to name the missing variables rather than
 * gesture at them, `/coin/settlement` serves it so a reader can check without
 * shell access, and `scripts/check-settlement.mjs` acts on it.
 *
 * ## The rule this module exists to enforce
 *
 * A facilitator key alone is **not** enough, and shipping as though it were
 * would be the worst bug this project could have. The deployed shop holds no
 * chain key, so its `recordSpend` is a fail-open stand-in that reports the
 * relationship's unchanged balance and says it did not book anything. That is
 * correct while no money moves. The moment a facilitator settles a real
 * payment, a recorder that cannot write means money moves and the cap never
 * advances — the agent could spend its sixty CCD over and over and the
 * contract would keep saying sixty remaining.
 *
 * So settlement needs two things, not one: a facilitator to move the money and
 * a key to book it. `planSettlement` refuses to report ready without both, and
 * names whichever is missing.
 */

export interface SettlementEnv {
  readonly [name: string]: string | undefined;
}

/** A variable settlement needs, and what it is for, in a reader's words. */
export interface MissingSetting {
  readonly name: string;
  readonly why: string;
}

export interface SettlementPlan {
  /** True only when money can both move and be booked. */
  readonly ready: boolean;
  /** Empty when ready. Ordered as someone would fill them in. */
  readonly missing: readonly MissingSetting[];
  readonly facilitatorUrl: string | null;
  /** Whether a key is present. Never the key. */
  readonly facilitatorKeyPresent: boolean;
  /** The account that will sign `record_spend`, which the chain can check. */
  readonly recorderAccount: string | null;
  /** The path the recorder's key is read from. A path, never contents. */
  readonly recorderKeyFile: string | null;
  /** One sentence, written to be shown to someone who did not read this file. */
  readonly summary: string;
}

const FACILITATOR_URL = "COIN_FACILITATOR_URL";
const FACILITATOR_KEY = "COIN_FACILITATOR_API_KEY";
const RECORDER_ACCOUNT = "COIN_SPEND_RECORDER_ACCOUNT";
const RECORDER_KEY_FILE = "COIN_SPEND_RECORDER_KEY_FILE";

function read(env: SettlementEnv, name: string): string | null {
  const value = env[name];
  return value === undefined || value.trim() === "" ? null : value.trim();
}

/**
 * What settlement has, what it lacks, and whether that adds up to ready.
 *
 * Pure. It reads an object and returns a value, so the shop, the 503, the
 * route and the preflight script all answer the same question the same way,
 * and a test can ask it about an environment that does not exist.
 */
export function planSettlement(env: SettlementEnv): SettlementPlan {
  const facilitatorUrl = read(env, FACILITATOR_URL);
  const facilitatorKey = read(env, FACILITATOR_KEY);
  const recorderAccount = read(env, RECORDER_ACCOUNT);
  const recorderKeyFile = read(env, RECORDER_KEY_FILE);

  const missing: MissingSetting[] = [];
  if (facilitatorKey === null) {
    missing.push({
      name: FACILITATOR_KEY,
      why: "the bearer for the x402 facilitator this shop uses -- a hosted one, or the one scripts/facilitator.mjs runs. Without it no payment can be verified or settled.",
    });
  }
  if (facilitatorUrl === null) {
    missing.push({
      name: FACILITATOR_URL,
      why: "the facilitator's base URL -- a local one you run (@x402/concordium ships the implementation) or a hosted one whose hostname you have confirmed. Not a guessed hostname: that is where a bearer token goes to leak.",
    });
  }
  if (recorderKeyFile === null) {
    missing.push({
      name: RECORDER_KEY_FILE,
      why: "a Concordium wallet export, OUTSIDE this repository, for the account that signs record_spend. Without it the shop can take money it cannot book, and a cap that is never debited is not a cap.",
    });
  }
  if (recorderAccount === null) {
    missing.push({
      name: RECORDER_ACCOUNT,
      why: "the address that key belongs to. The contract only lets the facilitator the shop named at accept book a spend, so this has to be that account.",
    });
  }

  const ready = missing.length === 0;
  return {
    ready,
    missing,
    facilitatorUrl,
    facilitatorKeyPresent: facilitatorKey !== null,
    recorderAccount,
    recorderKeyFile,
    summary: ready
      ? `Settlement is configured: payments go to ${facilitatorUrl ?? "the facilitator"} and spends are booked on chain by ${recorderAccount ?? "the recorder"}.`
      : summarise(missing, facilitatorKey !== null),
  };
}

function summarise(missing: readonly MissingSetting[], hasKey: boolean): string {
  const names = missing.map((m) => m.name).join(", ");
  if (!hasKey) {
    return `POST /orders answers 503 because this shop has no x402 facilitator key. Missing: ${names}. A faked settlement would make every other claim in this repository worthless, so it refuses instead.`;
  }
  return `POST /orders answers 503 although a facilitator key is set, because settlement also needs somewhere to book the spend. Missing: ${names}. A shop that takes money it cannot book has a cap that is never debited, which is worse than a shop that takes no money.`;
}

/**
 * The plan as JSON, for `/coin/settlement`.
 *
 * Deliberately not the plan itself: `facilitatorKeyPresent` is a boolean
 * because the key must never be in a response, and the URL is included
 * because it is public infrastructure and a reader checking which facilitator
 * this shop trusts is the point of the route.
 */
export function settlementPayload(plan: SettlementPlan): unknown {
  return {
    ready: plan.ready,
    summary: plan.summary,
    missing: plan.missing.map((m) => ({ variable: m.name, why: m.why })),
    facilitator: { url: plan.facilitatorUrl, keyConfigured: plan.facilitatorKeyPresent },
    spendRecorder: { account: plan.recorderAccount, keyFileConfigured: plan.recorderKeyFile !== null },
    note:
      "Nothing here was contacted to answer this. It is what the shop was configured with. " +
      "Run scripts/check-settlement.mjs to find out whether the facilitator accepts the key and " +
      "whether the chain agrees the recorder may book a spend.",
  };
}
