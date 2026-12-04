import type {
  RelationshipReason,
  RelationshipState,
  RelationshipStatus,
} from "@coin/authority";

export class DecodeError extends Error {}

/**
 * Turn the contract's `StatusResponse`, as the schema renders it in JSON, into
 * a {@link RelationshipStatus}.
 *
 * ## Why this is deliberately tolerant about integers and timestamps
 *
 * Concordium's schema-based JSON does not render every integer the same way:
 * small widths come back as JSON numbers, wide ones (`u64`, `u128`) as strings
 * to stay exact. Rather than hard-code a guess about each field, every integer
 * here accepts a string or a number and ends up a `bigint`. A `number` is never
 * trusted to hold the value: `cap` and `total_settled` are `u128` on chain and
 * would silently lose precision past 2^53.
 *
 * It is tolerant about *shape* and strict about *meaning*: anything it cannot
 * read with certainty throws, because a status this code half-understood is
 * exactly what must not be allowed to authorise a payment.
 */
export function decodeStatusResponse(value: unknown): RelationshipStatus {
  const o = asObject(value, "StatusResponse");
  return {
    id: asBigInt(o["id"], "id"),
    live: asBoolean(o["live"], "live"),
    reason: asReason(o["reason"]),
    state: asState(o["status"]),
    owner: asAccount(o["owner"], "owner"),
    renewer: asOptionalAccount(o["renewer"], "renewer"),
    agent: asAccount(o["agent"], "agent"),
    shop: asAccount(o["shop"], "shop"),
    facilitator: asOptionalAccount(o["facilitator"], "facilitator"),
    shopDomainHash: asHex32(o["shop_domain_hash"], "shop_domain_hash"),
    policyHash: asHex32(o["policy_hash"], "policy_hash"),
    consentAnchor: asHex32(o["consent_anchor"], "consent_anchor"),
    tokenId: asString(o["token_id"], "token_id"),
    decimals: asSmallNumber(o["decimals"], "decimals"),
    cap: asBigInt(o["cap"], "cap"),
    spentThisPeriod: asBigInt(o["spent_this_period"], "spent_this_period"),
    remaining: asBigInt(o["remaining"], "remaining"),
    periodStart: asTimestamp(o["period_start"], "period_start"),
    periodEnd: asTimestamp(o["period_end"], "period_end"),
    leaseExpiry: asTimestamp(o["lease_expiry"], "lease_expiry"),
    now: asTimestamp(o["now"], "now"),
    settledCount: asBigInt(o["settled_count"], "settled_count"),
    totalSettled: asBigInt(o["total_settled"], "total_settled"),
  };
}

const REASONS: readonly RelationshipReason[] = [
  "Live",
  "AwaitingShop",
  "AcceptWindowClosed",
  "RevokedByOwner",
  "EndedByShop",
  "LeaseExpired",
];

const STATES: readonly RelationshipState[] = ["Pending", "Active", "Revoked", "Ended"];

function asReason(value: unknown): RelationshipReason {
  const tag = asEnumTag(value, "reason");
  const found = REASONS.find((r) => r === tag);
  if (found === undefined) throw new DecodeError(`unknown reason ${JSON.stringify(tag)}`);
  return found;
}

function asState(value: unknown): RelationshipState {
  const tag = asEnumTag(value, "status");
  const found = STATES.find((s) => s === tag);
  if (found === undefined) throw new DecodeError(`unknown status ${JSON.stringify(tag)}`);
  return found;
}

/**
 * A fieldless Rust enum renders as `{"Active": []}`. Accept a bare `"Active"`
 * too, which is how some tooling prints it.
 */
export function asEnumTag(value: unknown, field: string): string {
  if (typeof value === "string") return value;
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value as Record<string, unknown>);
    if (keys.length === 1 && keys[0] !== undefined) return keys[0];
  }
  throw new DecodeError(`${field} is not an enum tag: ${JSON.stringify(value)}`);
}

/** `Option<AccountAddress>` renders as `{"None": []}` / `{"Some": ["3kB…"]}`. */
export function asOptionalAccount(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value === "" ? null : value;
  if (typeof value === "object" && !Array.isArray(value)) {
    const o = value as Record<string, unknown>;
    if ("None" in o) return null;
    if ("Some" in o) {
      const some = o["Some"];
      if (Array.isArray(some) && some.length === 1) return asAccount(some[0], field);
      return asAccount(some, field);
    }
  }
  throw new DecodeError(`${field} is not an Option<AccountAddress>: ${JSON.stringify(value)}`);
}

function asObject(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new DecodeError(`${field} is not an object`);
  }
  return value as Record<string, unknown>;
}

function asBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new DecodeError(`${field} is not a boolean`);
  return value;
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string") throw new DecodeError(`${field} is not a string`);
  return value;
}

/** Base58 Concordium account address. Length-checked, not checksum-checked. */
function asAccount(value: unknown, field: string): string {
  const s = asString(value, field);
  if (!/^[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(s)) {
    throw new DecodeError(`${field} is not a Concordium account address: ${JSON.stringify(s)}`);
  }
  return s;
}

function asHex32(value: unknown, field: string): string {
  const s = asString(value, field).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(s)) throw new DecodeError(`${field} is not a 32-byte hex hash`);
  return s;
}

/**
 * An unsigned integer, however the schema chose to render it.
 *
 * A JSON `number` is only accepted when it is a safe integer, so a `u128` that
 * came back as a float cannot quietly become an approximate cap.
 */
export function asBigInt(value: unknown, field: string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) throw new DecodeError(`${field} is negative`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new DecodeError(`${field} is not a safe non-negative integer: ${value}`);
    }
    return BigInt(value);
  }
  if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value)) {
    return BigInt(value);
  }
  throw new DecodeError(`${field} is not an unsigned integer: ${JSON.stringify(value)}`);
}

function asSmallNumber(value: unknown, field: string): number {
  const n = asBigInt(value, field);
  if (n > 255n) throw new DecodeError(`${field} is out of range: ${n.toString()}`);
  return Number(n);
}

/**
 * A `Timestamp` renders as an RFC 3339 string. Milliseconds since the epoch are
 * accepted too, for tooling that prints the raw value.
 */
export function asTimestamp(value: unknown, field: string): Date {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new DecodeError(`${field} is not a millisecond timestamp: ${value}`);
    }
    return new Date(value);
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new DecodeError(`${field} is not a readable timestamp: ${JSON.stringify(value)}`);
    }
    return parsed;
  }
  throw new DecodeError(`${field} is not a timestamp: ${JSON.stringify(value)}`);
}
