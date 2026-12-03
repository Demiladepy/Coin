/**
 * # The standing instruction
 *
 * The renewer role exists because a lease is short on purpose: authority that
 * has to be renewed is authority that lapses when nobody is watching. But an
 * owner cannot be awake for every renewal, so they name a key that may renew
 * and nothing else — `set_renewer` on the contract, enforced by the contract.
 *
 * That key's authority is narrow but it is not *bounded*: the contract says
 * "this key may renew", not "this key may renew nine more times, and only
 * until Friday". Nothing on chain can say that. So the bound lives here, in
 * the instruction the owner writes for the service, and the service's honesty
 * about it is the whole point:
 *
 * > A compromised renewer key cannot spend, cannot create, and cannot stop you
 * > revoking. It can only keep a relationship alive. This file is what stops
 * > it keeping one alive forever.
 *
 * Which means the service must be able to say, out loud, that this bound is
 * **not** enforced by the chain. See `docs/01-findings.md`.
 */

export const MAX_LEASE_SECONDS = 7 * 24 * 60 * 60;

export class StandingError extends Error {}

/**
 * What the owner told the service to do about one relationship.
 *
 * Everything is a ceiling. There is no field here that lets the service do
 * more than the owner wrote down, and no field that the service may widen.
 */
export interface Standing {
  readonly relationshipId: bigint;
  /**
   * The lease to renew *to*, in seconds. The contract replaces rather than
   * extends, so this is the whole window, never an increment.
   */
  readonly leaseSeconds: number;
  /**
   * Renew when the lease has this much left or less. Must be shorter than
   * `leaseSeconds`, or the service would renew the instant it renewed.
   */
  readonly renewWithinSeconds: number;
  /**
   * How many times the service may renew, ever. Counted across restarts by
   * whatever persists `RenewalLedger`.
   *
   * `null` means "no count limit", which is a real choice an owner may make
   * and so is allowed — but `until` still applies, and one of the two must be
   * set. An instruction with neither is an unbounded standing authority
   * granted to an always-online key, which is the thing this file exists to
   * prevent.
   */
  readonly maxRenewals: number | null;
  /** The service stops renewing after this moment. `null` means no deadline. */
  readonly until: Date | null;
  /**
   * Stop renewing once this much of the budget is gone, as a fraction.
   *
   * A relationship that is burning its cap faster than the owner expected is
   * one the owner should look at before it gets another week of life. `null`
   * turns the check off.
   */
  readonly pauseAboveSpentFraction: number | null;
}

export interface StandingDraft {
  readonly relationshipId: bigint | string | number;
  readonly leaseSeconds: number;
  readonly renewWithinSeconds?: number;
  readonly maxRenewals?: number | null;
  readonly until?: Date | string | null;
  readonly pauseAboveSpentFraction?: number | null;
}

/**
 * A draft read out of a file, where nothing is guaranteed.
 *
 * `readStanding` takes either, and every field goes through a validator that
 * treats a missing field and a field of the wrong type the same way: it
 * refuses. So the loose shape costs nothing in safety and saves the caller
 * from casting a parsed JSON object at the boundary, which is exactly where a
 * cast would be a lie.
 */
export type LooseDraft = Readonly<Record<string, unknown>>;

/**
 * Validate an instruction before the service ever holds a key for it.
 *
 * Everything here refuses rather than corrects. A malformed standing
 * instruction is an owner who does not yet know what they authorised, and
 * quietly rounding it into something workable would be the service deciding
 * the owner's business for them.
 */
export function readStanding(input: StandingDraft | LooseDraft): Standing {
  const draft = input as StandingDraft;
  const relationshipId = readId(draft.relationshipId);

  const leaseSeconds = readPositiveInt(draft.leaseSeconds, "leaseSeconds");
  if (leaseSeconds > MAX_LEASE_SECONDS) {
    throw new StandingError(
      `leaseSeconds is ${leaseSeconds}; the contract refuses anything over ${MAX_LEASE_SECONDS}`,
    );
  }

  const renewWithinSeconds =
    draft.renewWithinSeconds === undefined
      ? defaultRenewWithin(leaseSeconds)
      : readPositiveInt(draft.renewWithinSeconds, "renewWithinSeconds");
  if (renewWithinSeconds >= leaseSeconds) {
    throw new StandingError(
      `renewWithinSeconds (${renewWithinSeconds}) must be shorter than leaseSeconds (${leaseSeconds}), or every renewal immediately asks for another`,
    );
  }

  const maxRenewals =
    draft.maxRenewals === undefined || draft.maxRenewals === null
      ? null
      : readPositiveInt(draft.maxRenewals, "maxRenewals");

  const until = readUntil(draft.until);

  if (maxRenewals === null && until === null) {
    throw new StandingError(
      "a standing instruction needs maxRenewals or until: without one of them the service would hold an unbounded renewal authority on an always-online key",
    );
  }

  const pauseAboveSpentFraction = readFraction(draft.pauseAboveSpentFraction);

  return {
    relationshipId,
    leaseSeconds,
    renewWithinSeconds,
    maxRenewals,
    until,
    pauseAboveSpentFraction,
  };
}

/**
 * A quarter of the lease, floored at a minute.
 *
 * Renewing at the last moment means one missed tick is a lapse; renewing at
 * the first moment means the lease is decorative. A quarter leaves three
 * chances to get it right.
 */
export function defaultRenewWithin(leaseSeconds: number): number {
  return Math.max(60, Math.floor(leaseSeconds / 4));
}

function readId(value: unknown): bigint {
  let id: bigint;
  try {
    if (typeof value === "bigint") id = value;
    else if (typeof value === "number" || typeof value === "string") id = BigInt(value);
    else throw new Error("not an id");
  } catch {
    throw new StandingError(`"${String(value)}" is not a relationship id`);
  }
  if (id < 0n) throw new StandingError(`relationship id ${id} is negative`);
  return id;
}

function readPositiveInt(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new StandingError(`${what} must be a positive whole number, not ${describe(value)}`);
  }
  return value;
}

function readUntil(value: unknown): Date | null {
  if (value === undefined || value === null) return null;
  if (!(value instanceof Date) && typeof value !== "string" && typeof value !== "number") {
    throw new StandingError(`until must be a date, not ${describe(value)}`);
  }
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) {
    throw new StandingError(`"${String(value)}" is not a date`);
  }
  return at;
}

function readFraction(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1) {
    throw new StandingError(
      `pauseAboveSpentFraction must be above 0 and at most 1, not ${describe(value)}`,
    );
  }
  return value;
}

/** Names a bad value without quoting an object someone else wrote. */
function describe(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (typeof value === "object") return Array.isArray(value) ? "an array" : "an object";
  return `${typeof value} ${JSON.stringify(value)}`;
}
