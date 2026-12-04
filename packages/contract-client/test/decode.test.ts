import { describe, expect, it } from "vitest";
import { DecodeError, asBigInt, asEnumTag, asOptionalAccount, asTimestamp, decodeStatusResponse } from "../src/index.js";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const SPONSOR = "3JzqJH2FqYk9J8HjX3rJ6cH2xw6sQJ5dXfLw2v7Uo5W8x9Qk2s";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

/** The shape the contract's schema renders, with wide integers as strings. */
function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "7",
    live: true,
    reason: { Live: [] },
    status: { Active: [] },
    owner: OWNER,
    renewer: { None: [] },
    agent: AGENT,
    shop: SHOP,
    facilitator: { Some: [SPONSOR] },
    shop_domain_hash: HASH_A,
    policy_hash: HASH_B,
    consent_anchor: HASH_C,
    token_id: "EURR",
    decimals: 2,
    cap: "6000",
    spent_this_period: "1800",
    remaining: "4200",
    period_start: "2026-11-20T00:00:00Z",
    period_end: "2026-12-20T00:00:00Z",
    lease_expiry: "2026-12-02T12:00:00Z",
    now: "2026-12-01T12:00:00Z",
    settled_count: "1",
    total_settled: "1800",
    ...overrides,
  };
}

describe("decodeStatusResponse", () => {
  it("reads the schema's JSON into the shape the tenth rule expects", () => {
    const s = decodeStatusResponse(raw());
    expect(s.id).toBe(7n);
    expect(s.live).toBe(true);
    expect(s.reason).toBe("Live");
    expect(s.state).toBe("Active");
    expect(s.owner).toBe(OWNER);
    expect(s.renewer).toBeNull();
    expect(s.agent).toBe(AGENT);
    expect(s.shop).toBe(SHOP);
    expect(s.facilitator).toBe(SPONSOR);
    expect(s.shopDomainHash).toBe(HASH_A);
    expect(s.policyHash).toBe(HASH_B);
    expect(s.tokenId).toBe("EURR");
    expect(s.decimals).toBe(2);
    expect(s.cap).toBe(6000n);
    expect(s.spentThisPeriod).toBe(1800n);
    expect(s.remaining).toBe(4200n);
    expect(s.leaseExpiry.toISOString()).toBe("2026-12-02T12:00:00.000Z");
    expect(s.settledCount).toBe(1n);
    expect(s.totalSettled).toBe(1800n);
  });

  it("accepts integers as numbers as well as strings", () => {
    const s = decodeStatusResponse(raw({ id: 7, cap: 6000, settled_count: 1 }));
    expect(s.id).toBe(7n);
    expect(s.cap).toBe(6000n);
    expect(s.settledCount).toBe(1n);
  });

  it("accepts bare enum tags as well as the tagged-object form", () => {
    const s = decodeStatusResponse(raw({ reason: "LeaseExpired", status: "Active" }));
    expect(s.reason).toBe("LeaseExpired");
    expect(s.state).toBe("Active");
  });

  it("accepts millisecond timestamps as well as RFC 3339", () => {
    const s = decodeStatusResponse(raw({ lease_expiry: 1_764_676_800_000 }));
    expect(s.leaseExpiry.getTime()).toBe(1_764_676_800_000);
  });

  it("keeps a u128 that no float could hold", () => {
    // 2^100 base units. A `number` would round this; the cap must not.
    const huge = (2n ** 100n).toString();
    const s = decodeStatusResponse(raw({ cap: huge, remaining: huge, total_settled: huge }));
    expect(s.cap).toBe(2n ** 100n);
    expect(s.remaining).toBe(2n ** 100n);
  });

  it("reads every lifecycle state and reason the contract can report", () => {
    for (const reason of [
      "Live",
      "AwaitingShop",
      "AcceptWindowClosed",
      "RevokedByOwner",
      "EndedByShop",
      "LeaseExpired",
    ]) {
      expect(decodeStatusResponse(raw({ reason })).reason).toBe(reason);
    }
    for (const status of ["Pending", "Active", "Revoked", "Ended"]) {
      expect(decodeStatusResponse(raw({ status })).state).toBe(status);
    }
  });
});

describe("refusing what it cannot read with certainty", () => {
  it("throws on a missing or malformed field rather than guessing", () => {
    expect(() => decodeStatusResponse(raw({ id: undefined }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ live: "yes" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ cap: "-1" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ cap: "6000.5" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ token_id: 42 }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ lease_expiry: "not a date" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(null)).toThrow(DecodeError);
    expect(() => decodeStatusResponse([])).toThrow(DecodeError);
  });

  it("throws on an unknown reason or state, instead of passing it through", () => {
    // A contract upgrade that added a state must not be read as a live one.
    expect(() => decodeStatusResponse(raw({ reason: "SomethingNew" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ status: "Frozen" }))).toThrow(DecodeError);
  });

  it("throws on a hash that is not 32 bytes of hex", () => {
    expect(() => decodeStatusResponse(raw({ policy_hash: "abc" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ policy_hash: "z".repeat(64) }))).toThrow(DecodeError);
    // The consent anchor is held to the same standard. A status that decoded
    // a malformed one would hand the accept gate a value to compare against,
    // and comparing against nonsense is how a check becomes decorative.
    expect(() => decodeStatusResponse(raw({ consent_anchor: "abc" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ consent_anchor: undefined }))).toThrow(DecodeError);
  });

  it("throws on something that is not an account address", () => {
    expect(() => decodeStatusResponse(raw({ agent: "not-an-account" }))).toThrow(DecodeError);
    expect(() => decodeStatusResponse(raw({ agent: "0OIl" + "x".repeat(40) }))).toThrow(DecodeError);
  });

  it("refuses a u128 that arrived as an unsafe float", () => {
    expect(() => asBigInt(2 ** 60, "cap")).toThrow(DecodeError);
    expect(() => asBigInt(1.5, "cap")).toThrow(DecodeError);
    expect(() => asBigInt(-1, "cap")).toThrow(DecodeError);
  });
});

describe("Option and enum helpers", () => {
  it("reads both spellings of None", () => {
    expect(asOptionalAccount({ None: [] }, "renewer")).toBeNull();
    expect(asOptionalAccount(null, "renewer")).toBeNull();
    expect(asOptionalAccount(undefined, "renewer")).toBeNull();
  });

  it("reads Some whether it is wrapped in an array or not", () => {
    expect(asOptionalAccount({ Some: [OWNER] }, "renewer")).toBe(OWNER);
    expect(asOptionalAccount({ Some: OWNER }, "renewer")).toBe(OWNER);
    expect(asOptionalAccount(OWNER, "renewer")).toBe(OWNER);
  });

  it("throws on a Some that does not hold an account", () => {
    expect(() => asOptionalAccount({ Some: ["nope"] }, "renewer")).toThrow(DecodeError);
    expect(() => asOptionalAccount({ Other: [] }, "renewer")).toThrow(DecodeError);
  });

  it("throws on an enum object with more than one key", () => {
    expect(() => asEnumTag({ Live: [], Revoked: [] }, "reason")).toThrow(DecodeError);
  });

  it("refuses a negative millisecond timestamp", () => {
    expect(() => asTimestamp(-1, "now")).toThrow(DecodeError);
    expect(() => asTimestamp({}, "now")).toThrow(DecodeError);
  });
});
