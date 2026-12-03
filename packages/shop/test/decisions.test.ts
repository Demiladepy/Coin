import { describe, expect, it } from "vitest";
import { ACTIONS } from "@coin/policy";
import type { CoinDecision } from "../src/index.js";
import {
  DecisionLog,
  coinGuard,
  createCoinExtension,
  issueActionToken,
  notify,
} from "../src/index.js";
import {
  AGENT,
  LEASE_EXPIRY,
  SECRET,
  SHOP,
  fakeDeps,
  fakeRecorder,
  settleResultContext,
  status,
  verifyContext,
} from "./helpers.js";

function decision(overrides: Partial<CoinDecision> = {}): CoinDecision {
  return {
    at: new Date("2026-12-03T10:00:00.000Z"),
    phase: "verify",
    action: "pay",
    agent: AGENT,
    allowed: true,
    refusal: null,
    message: "allowed",
    amount: 1800n,
    relationshipId: 7n,
    ...overrides,
  };
}

function token() {
  return issueActionToken(SECRET, {
    relationshipId: 7n,
    agent: AGENT,
    shop: SHOP,
    leaseExpiry: LEASE_EXPIRY,
  });
}

function fakeRes() {
  const sent: { code?: number; body?: unknown } = {};
  const res = {
    status(code: number) {
      sent.code = code;
      return res;
    },
    json(body: unknown) {
      sent.body = body;
      return body;
    },
    setHeader() {
      return undefined;
    },
  };
  return { res, sent };
}

describe("DecisionLog", () => {
  it("keeps the newest first", () => {
    const log = new DecisionLog();
    log.record(decision({ message: "first" }));
    log.record(decision({ message: "second" }));
    expect(log.entries.map((d) => d.message)).toEqual(["second", "first"]);
  });

  it("drops the oldest past its limit, not the newest", () => {
    const log = new DecisionLog(2);
    log.record(decision({ message: "a" }));
    log.record(decision({ message: "b" }));
    log.record(decision({ message: "c" }));
    expect(log.entries.map((d) => d.message)).toEqual(["c", "b"]);
  });

  it("counts allowed and refused", () => {
    const log = new DecisionLog();
    log.record(decision());
    log.record(decision({ allowed: false, refusal: "over_cap" }));
    log.record(decision({ allowed: false, refusal: "policy_denied" }));
    expect(log.counts).toEqual({ allowed: 1, refused: 2 });
  });

  it("hands out a copy, so a caller cannot edit the log", () => {
    const log = new DecisionLog();
    log.record(decision());
    const taken = log.entries as CoinDecision[];
    taken.length = 0;
    expect(log.entries).toHaveLength(1);
  });

  it("refuses a nonsensical limit rather than silently keeping nothing", () => {
    expect(() => new DecisionLog(0)).toThrow(/positive integer/);
    expect(() => new DecisionLog(1.5)).toThrow(/positive integer/);
  });

  it("clears", () => {
    const log = new DecisionLog();
    log.record(decision());
    log.clear();
    expect(log.entries).toHaveLength(0);
    expect(log.counts).toEqual({ allowed: 0, refused: 0 });
  });
});

describe("notify", () => {
  it("does nothing without an observer", () => {
    expect(() => notify(undefined, decision())).not.toThrow();
  });

  it("swallows a throwing observer", () => {
    expect(() =>
      notify(() => {
        throw new Error("the log is on fire");
      }, decision()),
    ).not.toThrow();
  });
});

describe("the guard reports its decisions", () => {
  it("records an allowed action with the agent and the relationship", async () => {
    const log = new DecisionLog();
    const { res } = fakeRes();
    await coinGuard(
      { deps: fakeDeps(), secret: SECRET, onDecision: log.observer },
      ACTIONS.viewOrders,
    )({ headers: { authorization: `Bearer ${token()}` } }, res, () => {});

    const [entry] = log.entries;
    expect(entry?.allowed).toBe(true);
    expect(entry?.phase).toBe("action");
    expect(entry?.action).toBe(ACTIONS.viewOrders);
    expect(entry?.agent).toBe(AGENT);
    expect(entry?.relationshipId).toBe(7n);
    // A non-payment action moves no money. That it has no amount is the point.
    expect(entry?.amount).toBeNull();
    // The message carries the agent's standing, not a restatement of the action.
    expect(entry?.message).toBe("allowed; 60.00 EURR left of 60.00 EURR this period");
  });

  it("records a policy refusal, and names which relationship was refused", async () => {
    const log = new DecisionLog();
    const { res, sent } = fakeRes();
    await coinGuard(
      { deps: fakeDeps(), secret: SECRET, onDecision: log.observer },
      ACTIONS.changeAddress,
    )({ headers: { authorization: `Bearer ${token()}` } }, res, () => {});

    expect(sent.code).toBe(403);
    const [entry] = log.entries;
    expect(entry?.allowed).toBe(false);
    expect(entry?.refusal).toBe("policy_denied");
    expect(entry?.agent).toBe(AGENT);
    expect(entry?.relationshipId).toBe(7n);
  });

  it("names nobody when the token is not ours, because it does not know", async () => {
    const log = new DecisionLog();
    const { res, sent } = fakeRes();
    await coinGuard(
      { deps: fakeDeps(), secret: SECRET, onDecision: log.observer },
      ACTIONS.viewOrders,
    )({ headers: { authorization: "Bearer not-a-real-token" } }, res, () => {});

    expect(sent.code).toBe(401);
    const [entry] = log.entries;
    expect(entry?.refusal).toBe("bad_token");
    expect(entry?.agent).toBeNull();
    expect(entry?.relationshipId).toBeNull();
  });

  it("serves the request even when the observer throws", async () => {
    const { res } = fakeRes();
    let nexted = false;
    await coinGuard(
      {
        deps: fakeDeps(),
        secret: SECRET,
        onDecision: () => {
          throw new Error("audit store unreachable");
        },
      },
      ACTIONS.viewOrders,
    )({ headers: { authorization: `Bearer ${token()}` } }, res, () => {
      nexted = true;
    });
    // Authority fails closed; bookkeeping fails open. Opposite answers, on
    // purpose: a log that can refuse a purchase is worse than no log.
    expect(nexted).toBe(true);
  });
});

describe("the extension reports its decisions", () => {
  function extension(log: DecisionLog, deps = fakeDeps()) {
    return createCoinExtension({
      deps,
      recorder: fakeRecorder(),
      contractAddress: "1234,0",
      onDecision: log.observer,
    });
  }

  it("records the verify check, with the amount and the agent", async () => {
    const log = new DecisionLog();
    await extension(log).hooks?.onBeforeVerify?.({} as never, verifyContext());
    const [entry] = log.entries;
    expect(entry?.phase).toBe("verify");
    expect(entry?.allowed).toBe(true);
    expect(entry?.agent).toBe(AGENT);
    expect(entry?.amount).toBe(1800n);
  });

  it("records a refusal with its code, so a merchant can answer 'why'", async () => {
    const log = new DecisionLog();
    const deps = fakeDeps({ initial: status({ live: false, reason: "RevokedByOwner", state: "Revoked" }) });
    await extension(log, deps).hooks?.onBeforeVerify?.({} as never, verifyContext());
    const [entry] = log.entries;
    expect(entry?.allowed).toBe(false);
    expect(entry?.refusal).toBe("not_live");
    expect(entry?.message).toMatch(/withdrawn/);
  });

  it("records the booking after money has moved", async () => {
    const log = new DecisionLog();
    await extension(log).hooks?.onAfterSettle?.({} as never, settleResultContext());
    const [entry] = log.entries;
    expect(entry?.phase).toBe("record");
    expect(entry?.allowed).toBe(true);
  });

  it("records an unrecorded spend as a refusal, since the cap is now wrong", async () => {
    const log = new DecisionLog();
    const ext = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder({ failTimes: 2 }),
      contractAddress: "1234,0",
      onDecision: log.observer,
    });
    await expect(
      ext.hooks?.onAfterSettle?.({} as never, settleResultContext()),
    ).rejects.toThrow();
    const [entry] = log.entries;
    expect(entry?.phase).toBe("record");
    expect(entry?.allowed).toBe(false);
    expect(entry?.refusal).toBe("unrecorded_spend");
  });

  it("still settles when the observer throws", async () => {
    const ext = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "1234,0",
      onDecision: () => {
        throw new Error("audit store unreachable");
      },
    });
    await expect(
      ext.hooks?.onBeforeVerify?.({} as never, verifyContext()),
    ).resolves.toBeUndefined();
  });
});
