import type { RelationshipStatus } from "@coin/authority";
import { describe, expect, it } from "vitest";
import {
  InMemoryLedger,
  type RenewalDecision,
  Renewer,
  type RenewerDeps,
  type Standing,
  StandingError,
  ccd,
  decide,
  defaultRenewWithin,
  fractionSpent,
  readStanding,
} from "../src/index.js";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const RENEWER = "3JzqJH2FqYk9J8HjX3rJ6cH2xw6sQJ5dXfLw2v7Uo5W8x9Qk2s";
const NOW = new Date("2026-12-03T12:00:00.000Z");

function status(overrides: Partial<RelationshipStatus> = {}): RelationshipStatus {
  return {
    id: 7n,
    live: true,
    reason: "Live",
    state: "Active",
    owner: OWNER,
    renewer: RENEWER,
    agent: AGENT,
    shop: SHOP,
    facilitator: null,
    shopDomainHash: "a".repeat(64),
    policyHash: "b".repeat(64),
    consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    tokenId: "CCD",
    decimals: 6,
    cap: 1_000n,
    spentThisPeriod: 0n,
    remaining: 1_000n,
    periodStart: new Date("2026-12-01T00:00:00.000Z"),
    periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    // 10 minutes of lease left, measured on the chain's clock.
    leaseExpiry: new Date(NOW.getTime() + 10 * 60 * 1000),
    now: NOW,
    settledCount: 0n,
    totalSettled: 0n,
    ...overrides,
  };
}

function standing(overrides: Partial<Standing> = {}): Standing {
  return {
    relationshipId: 7n,
    leaseSeconds: 24 * 60 * 60,
    renewWithinSeconds: 60 * 60,
    maxRenewals: 10,
    until: null,
    pauseAboveSpentFraction: null,
    ...overrides,
  };
}

function at(input: Partial<Parameters<typeof decide>[0]> = {}): RenewalDecision {
  return decide({
    standing: standing(),
    status: status(),
    renewerAccount: RENEWER,
    renewalsSoFar: 0,
    now: NOW,
    ...input,
  });
}

describe("readStanding", () => {
  it("refuses an instruction with no bound at all", () => {
    expect(() => readStanding({ relationshipId: 1, leaseSeconds: 3600 })).toThrow(StandingError);
    // ...because that is an unbounded renewal authority on an always-online key.
    expect(() => readStanding({ relationshipId: 1, leaseSeconds: 3600, maxRenewals: 5 })).not.toThrow();
    expect(() =>
      readStanding({ relationshipId: 1, leaseSeconds: 3600, until: "2026-12-09T00:00:00Z" }),
    ).not.toThrow();
  });

  it("refuses a lease longer than the contract allows", () => {
    expect(() =>
      readStanding({ relationshipId: 1, leaseSeconds: 8 * 24 * 3600, maxRenewals: 1 }),
    ).toThrow(/604800/);
  });

  it("refuses a renewal window that is not shorter than the lease", () => {
    expect(() =>
      readStanding({ relationshipId: 1, leaseSeconds: 3600, renewWithinSeconds: 3600, maxRenewals: 1 }),
    ).toThrow(/shorter/);
  });

  it("defaults the window to a quarter of the lease, floored at a minute", () => {
    expect(defaultRenewWithin(24 * 3600)).toBe(6 * 3600);
    expect(defaultRenewWithin(60)).toBe(60);
    expect(readStanding({ relationshipId: 1, leaseSeconds: 3600, maxRenewals: 1 }).renewWithinSeconds).toBe(900);
  });

  it("refuses a nonsense fraction, a bad date, and a negative id", () => {
    const base = { relationshipId: 1, leaseSeconds: 3600, maxRenewals: 1 };
    expect(() => readStanding({ ...base, pauseAboveSpentFraction: 0 })).toThrow(StandingError);
    expect(() => readStanding({ ...base, pauseAboveSpentFraction: 1.5 })).toThrow(StandingError);
    expect(() => readStanding({ ...base, until: "not a date" })).toThrow(StandingError);
    expect(() => readStanding({ ...base, relationshipId: -1 })).toThrow(StandingError);
    expect(() => readStanding({ ...base, relationshipId: "seven" })).toThrow(StandingError);
  });

  it("accepts a fraction of exactly 1, which means 'only when it is all gone'", () => {
    expect(readStanding({ relationshipId: 1, leaseSeconds: 3600, maxRenewals: 1, pauseAboveSpentFraction: 1 }).pauseAboveSpentFraction).toBe(1);
  });
});

describe("decide", () => {
  it("renews a lease inside the window", () => {
    const d = at();
    expect(d.act).toBe("renew");
    expect(d.reason).toBe("due");
    expect(d.leaseSeconds).toBe(24 * 60 * 60);
  });

  it("holds a lease that is not due yet", () => {
    const d = at({ status: status({ leaseExpiry: new Date(NOW.getTime() + 5 * 60 * 60 * 1000) }) });
    expect(d.act).toBe("hold");
    expect(d.reason).toBe("not_due");
  });

  it("renews a lease that has already lapsed, and says so", () => {
    const d = at({ status: status({ leaseExpiry: new Date(NOW.getTime() - 90 * 1000) }) });
    expect(d.act).toBe("renew");
    expect(d.reason).toBe("lapsed");
    expect(d.message).toContain("90s ago");
  });

  it("holds when the contract could not be read", () => {
    const d = at({ status: null });
    expect(d.act).toBe("hold");
    expect(d.reason).toBe("unreadable");
  });

  it("stops on a revoked or ended relationship", () => {
    for (const state of ["Revoked", "Ended"] as const) {
      const d = at({ status: status({ state }) });
      expect(d.act).toBe("stop");
      expect(d.reason).toBe("terminal");
    }
  });

  it("holds a pending relationship rather than sending a call the contract refuses", () => {
    const d = at({ status: status({ state: "Pending" }) });
    expect(d.act).toBe("hold");
    expect(d.reason).toBe("not_active");
  });

  it("stops when the contract names a different renewer, or none", () => {
    const rotated = at({ status: status({ renewer: AGENT }) });
    expect(rotated.act).toBe("stop");
    expect(rotated.reason).toBe("not_the_renewer");

    const removed = at({ status: status({ renewer: null }) });
    expect(removed.act).toBe("stop");
    expect(removed.message).toContain("removed the role");
  });

  it("stops at the owner's deadline, counting the moment itself as past", () => {
    const d = at({ standing: standing({ until: NOW }) });
    expect(d.act).toBe("stop");
    expect(d.reason).toBe("deadline_passed");
  });

  it("stops when the renewal count is spent", () => {
    expect(at({ renewalsSoFar: 9 }).act).toBe("renew");
    const d = at({ renewalsSoFar: 10 });
    expect(d.act).toBe("stop");
    expect(d.reason).toBe("quota_spent");
  });

  it("holds, not stops, when spending is above the owner's threshold", () => {
    const d = at({
      standing: standing({ pauseAboveSpentFraction: 0.8 }),
      status: status({ spentThisPeriod: 800n, remaining: 200n }),
    });
    expect(d.act).toBe("hold");
    expect(d.reason).toBe("spending_high");
    expect(d.message).toContain("80%");
  });

  it("reports a terminal state ahead of this service's own limits", () => {
    // Both are true; the fact about the world wins, because "quota spent" would
    // send the owner looking at the wrong thing.
    const d = at({ status: status({ state: "Revoked" }), renewalsSoFar: 99, standing: standing({ until: NOW }) });
    expect(d.reason).toBe("terminal");
  });

  it("uses the chain's clock for the lease and the wall clock for the deadline", () => {
    // Chain is a minute behind the wall clock. The lease still has 10 minutes
    // on the chain's own reckoning, so a 1-minute window holds.
    const chainNow = new Date(NOW.getTime() - 60 * 1000);
    const d = at({
      standing: standing({ renewWithinSeconds: 60 }),
      status: status({ now: chainNow, leaseExpiry: new Date(chainNow.getTime() + 10 * 60 * 1000) }),
    });
    expect(d.reason).toBe("not_due");
  });
});

describe("fractionSpent", () => {
  it("is 0 for a zero cap rather than dividing by it", () => {
    expect(fractionSpent(status({ cap: 0n, spentThisPeriod: 5n }))).toBe(0);
  });

  it("survives a cap far larger than Number can hold", () => {
    const huge = 10n ** 30n;
    expect(fractionSpent(status({ cap: huge, spentThisPeriod: huge / 2n }))).toBeCloseTo(0.5, 3);
  });

  it("never exceeds 1", () => {
    expect(fractionSpent(status({ cap: 10n, spentThisPeriod: 50n }))).toBe(1);
  });
});

describe("ccd", () => {
  it("writes microCCD as CCD with six decimals", () => {
    expect(ccd(2_000_000n)).toBe("2.000000");
    expect(ccd(1n)).toBe("0.000001");
    expect(ccd(0n)).toBe("0.000000");
  });
});

interface Harness {
  readonly deps: RenewerDeps;
  readonly calls: { readonly id: bigint; readonly leaseSeconds: number }[];
  setStatus(next: RelationshipStatus | null): void;
  setBalance(next: bigint): void;
  failNext(message: string): void;
  throwOnRead(): void;
}

function harness(options: { balance?: bigint | "absent" | "throws" } = {}): Harness {
  let current: RelationshipStatus | null = status();
  let balance = options.balance === undefined || typeof options.balance !== "bigint" ? 10_000_000n : options.balance;
  let failure: string | null = null;
  let readThrows = false;
  const calls: { id: bigint; leaseSeconds: number }[] = [];

  const deps: RenewerDeps = {
    async status() {
      if (readThrows) throw new Error("node unreachable");
      return current;
    },
    async renew(id, leaseSeconds) {
      calls.push({ id, leaseSeconds });
      if (failure !== null) {
        const message = failure;
        failure = null;
        throw new Error(message);
      }
      return { transactionHash: `tx-${id}-${calls.length}` };
    },
    now: () => NOW,
  };
  if (options.balance === "throws") {
    (deps as { balance?: () => Promise<bigint> }).balance = async () => {
      throw new Error("grpc down");
    };
  } else if (options.balance !== "absent") {
    (deps as { balance?: () => Promise<bigint> }).balance = async () => balance;
  }

  return {
    deps,
    calls,
    setStatus(next) {
      current = next;
    },
    setBalance(next) {
      balance = next;
    },
    failNext(message) {
      failure = message;
    },
    throwOnRead() {
      readThrows = true;
    },
  };
}

describe("Renewer", () => {
  it("renews what is due and records it", async () => {
    const h = harness();
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing());

    const report = await service.tick();
    expect(report.renewed).toEqual([{ relationshipId: 7n, transactionHash: "tx-7-1" }]);
    expect(report.failed).toEqual([]);
    expect(h.calls).toEqual([{ id: 7n, leaseSeconds: 24 * 60 * 60 }]);
    expect(report.fuel.enough).toBe(true);
  });

  it("counts renewals against the owner's maximum across ticks", async () => {
    const h = harness();
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER, ledger: new InMemoryLedger() });
    service.watch(standing({ maxRenewals: 2 }));

    await service.tick();
    await service.tick();
    const third = await service.tick();

    expect(h.calls).toHaveLength(2);
    expect(third.renewed).toEqual([]);
    expect(third.stopped).toHaveLength(1);
    expect(third.decisions[0]?.reason).toBe("quota_spent");
    // And it is off the list, so a fourth tick does not even read it.
    expect(service.watching).toEqual([]);
  });

  it("will not write with no way to check its fuel", async () => {
    const h = harness({ balance: "absent" });
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing());

    const report = await service.tick();
    expect(h.calls).toEqual([]);
    expect(report.fuel.enough).toBe(false);
    expect(report.decisions[0]?.reason).toBe("low_fuel");
    expect(report.fuel.note).toContain("will not write");
  });

  it("will not write when the balance read fails", async () => {
    const h = harness({ balance: "throws" });
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing());

    const report = await service.tick();
    expect(h.calls).toEqual([]);
    expect(report.fuel.microCcd).toBeNull();
    expect(report.fuel.note).toContain("grpc down");
  });

  it("holds a due renewal under the fuel floor and names the top-up", async () => {
    const h = harness({ balance: 1_500_000n });
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER, fuelFloorMicroCcd: 2_000_000n });
    service.watch(standing());

    const report = await service.tick();
    expect(h.calls).toEqual([]);
    const only = report.decisions[0];
    expect(only?.act).toBe("hold");
    expect(only?.reason).toBe("low_fuel");
    expect(only?.message).toContain("1.500000 CCD");
    expect(only?.message).toContain("top it up");
  });

  it("does nothing when it cannot read the contract, and does not throw", async () => {
    const h = harness();
    h.throwOnRead();
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing());

    const report = await service.tick();
    expect(h.calls).toEqual([]);
    expect(report.decisions[0]?.reason).toBe("unreadable");
    // Still watching: an outage is not a reason to forget the instruction.
    expect(service.watching).toHaveLength(1);
  });

  it("keeps going when one relationship's renewal fails", async () => {
    const h = harness();
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing({ relationshipId: 7n }));
    service.watch(standing({ relationshipId: 8n }));
    h.failNext("expired transaction");

    const report = await service.tick();
    expect(report.failed).toEqual([{ relationshipId: 7n, error: "expired transaction" }]);
    expect(report.renewed).toHaveLength(1);
    expect(report.renewed[0]?.relationshipId).toBe(8n);
  });

  it("does not count a failed renewal against the owner's maximum", async () => {
    const h = harness();
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing({ maxRenewals: 1 }));
    h.failNext("expired transaction");

    await service.tick();
    const second = await service.tick();
    expect(second.renewed).toHaveLength(1);
  });

  it("drops a relationship the owner revoked, without touching it", async () => {
    const h = harness();
    h.setStatus(status({ state: "Revoked" }));
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing());

    const report = await service.tick();
    expect(h.calls).toEqual([]);
    expect(report.stopped[0]?.reason).toContain("revoked");
    expect(service.watching).toEqual([]);
  });

  it("stops itself when the owner rotates the renewer key away", async () => {
    const h = harness();
    h.setStatus(status({ renewer: "4abcDifferentAccountEntirely000000000000000000000000" }));
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing());

    const report = await service.tick();
    expect(h.calls).toEqual([]);
    expect(report.decisions[0]?.reason).toBe("not_the_renewer");
  });

  it("replaces an instruction rather than watching a relationship twice", async () => {
    const h = harness();
    const service = new Renewer({ deps: h.deps, renewerAccount: RENEWER });
    service.watch(standing({ leaseSeconds: 3600 }));
    service.watch(standing({ leaseSeconds: 7200 }));

    expect(service.watching).toHaveLength(1);
    await service.tick();
    expect(h.calls).toEqual([{ id: 7n, leaseSeconds: 7200 }]);
  });
});
