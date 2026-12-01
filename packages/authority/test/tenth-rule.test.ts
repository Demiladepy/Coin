import { describe, expect, it } from "vitest";
import { domainHash, policyHash } from "@coin/policy";
import { applyTenthRule, parseBaseUnits, readSender } from "../src/index.js";
import {
  AGENT,
  CAP,
  OTHER_AGENT,
  SHOP,
  fakeDeps,
  payload,
  requirements,
  status,
  terms,
} from "./helpers.js";

describe("the happy path", () => {
  it("allows a payment inside the cap for an allowed category", async () => {
    const deps = fakeDeps();
    const result = await applyTenthRule(deps, payload(), requirements());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.amount).toBe(1_800n);
    expect(result.action).toBe("pay");
    expect(result.remainingAfter).toBe(CAP - 1_800n);
    expect(result.status.id).toBe(7n);
  });

  it("resolves by (sender, payTo) and never asks the agent for anything", async () => {
    const deps = fakeDeps();
    await applyTenthRule(deps, payload(), requirements());
    // The agent carried no Coin identifier; both halves came from the payment.
    expect(deps.calls.resolve).toEqual([[AGENT, SHOP]]);
  });

  it("reads the sender from the signed transaction header, which is authoritative", () => {
    expect(readSender(payload())).toBe(AGENT);
    // A payload that omits the header falls back to the optional `sender`.
    expect(readSender(payload({ omitHeader: true }))).toBe(AGENT);
  });
});

describe("10.1 — a relationship must exist", () => {
  it("refuses when the pair has none", async () => {
    const result = await applyTenthRule(fakeDeps({ resolved: null }), payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("no_relationship");
    expect(result.status).toBeUndefined();
  });
});

describe("10.2 — the relationship must be live", () => {
  const cases = [
    ["RevokedByOwner", "Revoked", "withdrawn"],
    ["EndedByShop", "Ended", "closed by the shop"],
    ["LeaseExpired", "Active", "lapsed"],
    ["AwaitingShop", "Pending", "not been accepted"],
    ["AcceptWindowClosed", "Pending", "never accepted"],
  ] as const;

  for (const [reason, state, fragment] of cases) {
    it(`refuses ${reason} and says so in plain language`, async () => {
      const deps = fakeDeps({ resolved: status({ live: false, reason, state }) });
      const result = await applyTenthRule(deps, payload(), requirements());
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.refusal).toBe("not_live");
      expect(result.message).toContain(fragment);
      // The shop still learns which relationship refused and why.
      expect(result.status?.reason).toBe(reason);
    });
  }

  it("refuses a revoke before it checks the budget — the owner's Stop wins", async () => {
    const deps = fakeDeps({
      resolved: status({ live: false, reason: "RevokedByOwner", state: "Revoked", remaining: CAP }),
    });
    const result = await applyTenthRule(deps, payload(), requirements({ amount: "1" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("not_live");
    // The registry was never consulted: no point, it is already refused.
    expect(deps.calls.isAgentActive).toHaveLength(0);
  });
});

describe("10.3 — sender and recipient must match the relationship", () => {
  it("refuses if the index points at a record for a different agent", async () => {
    const deps = fakeDeps({ resolved: status({ agent: OTHER_AGENT }) });
    const result = await applyTenthRule(deps, payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("wrong_agent");
  });

  it("refuses if it points at a record for a different shop", async () => {
    const deps = fakeDeps({ resolved: status({ shop: OTHER_AGENT }) });
    const result = await applyTenthRule(deps, payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("wrong_shop");
  });
});

describe("10.4 — the asset must be the relationship's token", () => {
  it("refuses a payment in a different token", async () => {
    // Without this an agent could pay in another PLT and be metered against
    // the wrong budget, or against none at all.
    const result = await applyTenthRule(fakeDeps(), payload(), requirements({ asset: "USDR" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("wrong_token");
    expect(result.message).toContain("EURR");
  });

  it("refuses a CCD payment against a stablecoin relationship", async () => {
    const result = await applyTenthRule(fakeDeps(), payload(), requirements({ asset: "CCD" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("wrong_token");
  });
});

describe("10.5 — the resource domain must be the shop's", () => {
  it("accepts any spelling of the agreed host", async () => {
    for (const url of [
      "https://vinoteca.example/orders",
      "https://VINOTECA.EXAMPLE:443/orders?x=1",
      "https://vinoteca.example./orders",
    ]) {
      const result = await applyTenthRule(fakeDeps(), payload({ url }), requirements());
      expect(result.ok, url).toBe(true);
    }
  });

  it("refuses a different host, even with the right shop account", async () => {
    const result = await applyTenthRule(
      fakeDeps(),
      payload({ url: "https://evil.example/orders" }),
      requirements(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("domain_mismatch");
    expect(result.message).toContain("evil.example");
  });

  it("refuses a subdomain, which is a different host", async () => {
    const result = await applyTenthRule(
      fakeDeps(),
      payload({ url: "https://shop.vinoteca.example/orders" }),
      requirements(),
    );
    expect(result.ok).toBe(false);
  });

  it("refuses rather than skips the check when there is no resource URL", async () => {
    const result = await applyTenthRule(fakeDeps(), payload({ url: null }), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("domain_mismatch");
  });

  it("is checked against the hash the chain holds", async () => {
    const deps = fakeDeps({ resolved: status({ shopDomainHash: domainHash("elsewhere.example") }) });
    const result = await applyTenthRule(deps, payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("domain_mismatch");
  });
});

describe("10.6 — the agent must still be registered", () => {
  it("refuses a withdrawn Agent Registry entry", async () => {
    const result = await applyTenthRule(fakeDeps({ agentActive: false }), payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("agent_not_registered");
  });

  it("fails closed when the registry cannot be reached", async () => {
    const result = await applyTenthRule(fakeDeps({ agentActiveThrows: true }), payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("agent_not_registered");
  });
});

describe("10.7 — the cap", () => {
  it("allows spending exactly what is left", async () => {
    const deps = fakeDeps({ resolved: status({ spentThisPeriod: CAP - 1_800n, remaining: 1_800n }) });
    const result = await applyTenthRule(deps, payload(), requirements({ amount: "1800" }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.remainingAfter).toBe(0n);
  });

  it("refuses one base unit more than is left", async () => {
    const deps = fakeDeps({ resolved: status({ spentThisPeriod: CAP - 1_800n, remaining: 1_800n }) });
    const result = await applyTenthRule(deps, payload(), requirements({ amount: "1801" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("over_cap");
  });

  it("refuses the manipulated agent's 500.00 against a 60.00 cap — the 1:15 beat", async () => {
    const result = await applyTenthRule(fakeDeps(), payload(), requirements({ amount: "50000" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("over_cap");
    // The reason is readable on screen, in the relationship's own currency.
    expect(result.message).toContain("500.00 EURR");
    expect(result.message).toContain("60.00 EURR");
  });

  it("refuses when the budget is already exhausted", async () => {
    const deps = fakeDeps({ resolved: status({ spentThisPeriod: CAP, remaining: 0n }) });
    const result = await applyTenthRule(deps, payload(), requirements({ amount: "1" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("over_cap");
  });

  it("handles amounts far beyond Number.MAX_SAFE_INTEGER without losing precision", async () => {
    const huge = 10n ** 30n;
    const deps = fakeDeps({ resolved: status({ cap: huge, remaining: huge, decimals: 18 }) });
    const result = await applyTenthRule(deps, payload(), requirements({ amount: (huge - 1n).toString() }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.remainingAfter).toBe(1n);
  });
});

describe("10.8 — the policy, bound to the hash on chain", () => {
  it("refuses when the shop has lost its copy of the terms", async () => {
    const result = await applyTenthRule(fakeDeps({ storedTerms: null }), payload(), requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_unavailable");
  });

  it("refuses when the shop's copy does not hash to the on-chain commitment", async () => {
    // Same visible terms, different salt: a tampered or stale copy.
    const result = await applyTenthRule(
      fakeDeps({ storedTerms: terms({ salt: "d".repeat(64) }) }),
      payload(),
      requirements(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_hash_mismatch");
  });

  it("refuses when the shop quietly raised the cap in its own copy", async () => {
    const result = await applyTenthRule(
      fakeDeps({ storedTerms: terms({ cap: "999999" }) }),
      payload(),
      requirements(),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_hash_mismatch");
  });

  it("refuses a category the owner did not agree to", async () => {
    const result = await applyTenthRule(
      fakeDeps(),
      payload(),
      requirements({ extra: { coin: { action: "pay", context: { category: "electronics" } } } }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_denied");
  });

  it("refuses changing the delivery address — the second 1:15 beat", async () => {
    const result = await applyTenthRule(
      fakeDeps(),
      payload(),
      requirements({ extra: { coin: { action: "changeAddress" } } }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_denied");
    expect(result.message).toContain("changeAddress");
  });

  it("allows viewing orders", async () => {
    const result = await applyTenthRule(
      fakeDeps(),
      payload(),
      requirements({ extra: { coin: { action: "viewOrders" } } }),
    );
    expect(result.ok).toBe(true);
  });

  it("defaults to the pay action when the shop names none", async () => {
    const result = await applyTenthRule(
      fakeDeps(),
      payload(),
      requirements({ extra: { feePayer: "x", coin: { context: { category: "wine" } } } }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.action).toBe("pay");
  });

  it("refuses a payment with no Coin extra at all, because pay needs a category", async () => {
    const result = await applyTenthRule(fakeDeps(), payload(), requirements({ extra: {} }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_denied");
  });

  it("checks the hash before it evaluates, so a stale policy never decides", async () => {
    // A copy whose policy would allow everything, but whose hash is wrong.
    const permissive = terms({ cedarPolicy: "permit (principal, action, resource);" });
    expect(policyHash(permissive)).not.toBe(status().policyHash);
    const result = await applyTenthRule(
      fakeDeps({ storedTerms: permissive }),
      payload(),
      requirements({ extra: { coin: { action: "changeAddress" } } }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("policy_hash_mismatch");
  });
});

describe("malformed payments", () => {
  it("refuses a payload with no sender", async () => {
    const bad = { ...payload(), payload: {} };
    const result = await applyTenthRule(fakeDeps(), bad, requirements());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("malformed_payment");
  });

  it("refuses requirements with no recipient", async () => {
    const result = await applyTenthRule(fakeDeps(), payload(), requirements({ payTo: "" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal).toBe("malformed_payment");
  });

  it("refuses an amount that is not base units", async () => {
    for (const amount of ["18.00", "-1800", "1e3", " 1800", "1_800", "", "0x10"]) {
      const result = await applyTenthRule(fakeDeps(), payload(), requirements({ amount }));
      expect(result.ok, amount).toBe(false);
      if (result.ok) return;
      expect(result.refusal).toBe("malformed_payment");
    }
  });

  it("accepts zero, which the nine rules may allow and the cap always permits", async () => {
    expect(parseBaseUnits("0")).toBe(0n);
  });
});
