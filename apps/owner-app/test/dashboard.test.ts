/**
 * The band above the list makes one arithmetic claim, and it is the kind that
 * is wrong invisibly: a figure summed across two assets looks like a figure.
 */
import { describe, expect, it } from "vitest";
import type { Relationship } from "../src/data/store.js";
import { totalAllowed } from "../src/screens/Dashboard.js";

function relationship(
  tokenId: string,
  remaining: bigint,
  decimals = 6,
): Relationship {
  // Only the fields `totalAllowed` reads. The full `RelationshipStatus` has
  // fifteen more and none of them would make this test say anything else.
  const status = {
    id: 1n,
    agent: "a",
    shop: "s",
    owner: "o",
    state: "Active",
    live: true,
    reason: "Live",
    cap: 60_000_000n,
    spentThisPeriod: 0n,
    remaining,
    tokenId,
    decimals,
    policyHash: "c".repeat(64),
    consentAnchor: "d".repeat(64),
    leaseExpiry: new Date("2026-12-13T12:00:00.000Z"),
    periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    settledCount: 0n,
  } as never;
  return {
    status,
    leaseSeconds: 604_800,
    shopDomain: "vinoteca.example",
    shopName: "Vinoteca",
    agentName: "the agent",
    categories: ["wine"],
  };
}

describe("what is still allowed across every live relationship", () => {
  it("adds up relationships in one asset", () => {
    const total = totalAllowed([
      relationship("CCD", 24_000_000n),
      relationship("CCD", 6_500_000n),
    ]);
    expect(total).toBe("30.500000 CCD");
  });

  it("refuses to add base units across two assets", () => {
    // 24 CCD at six decimals and 24 EURR at two are not 48 of anything, and a
    // total that looked plausible would be wrong in a way nobody would catch.
    const total = totalAllowed([
      relationship("CCD", 24_000_000n),
      relationship("EURR", 2_400n, 2),
    ]);
    expect(total).toBeNull();
  });

  it("says nothing rather than zero when none is live", () => {
    expect(totalAllowed([])).toBe("nothing");
  });

  it("carries the asset's own decimals, not a guess", () => {
    expect(totalAllowed([relationship("EURR", 1_800n, 2)])).toBe("18.00 EURR");
  });
});
