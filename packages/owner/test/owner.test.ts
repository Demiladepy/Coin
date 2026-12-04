import { describe, expect, it } from "vitest";
import type { RelationshipStatus } from "@coin/authority";
import { ACTIONS, domainHash, evaluateAction, policyHash } from "@coin/policy";
import {
  type CoinFace,
  type RelationshipChoices,
  SetupError,
  actionWords,
  hashConsent,
  parseMajorUnits,
  prepareRelationship,
  viewCoin,
} from "../src/index.js";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const RENEWER = "3JzqJH2FqYk9J8HjX3rJ6cH2xw6sQJ5dXfLw2v7Uo5W8x9Qk2s";
const NOW = new Date("2026-12-01T12:00:00.000Z");
const SALT = "a".repeat(64);

/** The relationship from the video: EUR 60 a month at the wine shop. */
function choices(overrides: Partial<RelationshipChoices> = {}): RelationshipChoices {
  return {
    owner: OWNER,
    agent: AGENT,
    shop: { account: SHOP, domain: "vinoteca.example" },
    token: { id: "EURR", decimals: 2 },
    capMajor: "60",
    periodDays: 30,
    leaseHours: 24,
    allowedCategories: ["groceries", "wine"],
    allowedActions: [ACTIONS.viewOrders],
    ...overrides,
  };
}

const prepare = (o: Partial<RelationshipChoices> = {}, extra = {}) =>
  prepareRelationship(choices(o), { now: NOW, salt: SALT, ...extra });

describe("parseMajorUnits", () => {
  it("converts what a human types into base units, with no float in the way", () => {
    expect(parseMajorUnits("60", 2)).toBe(6_000n);
    expect(parseMajorUnits("60.00", 2)).toBe(6_000n);
    expect(parseMajorUnits("60.5", 2)).toBe(6_050n);
    expect(parseMajorUnits("0.01", 2)).toBe(1n);
    expect(parseMajorUnits("60", 0)).toBe(60n);
    // 0.1 + 0.2 territory. A float would get this wrong.
    expect(parseMajorUnits("0.3", 18)).toBe(300_000_000_000_000_000n);
  });

  it("refuses more precision than the token has, rather than rounding the cap", () => {
    expect(() => parseMajorUnits("60.005", 2)).toThrow(SetupError);
    expect(() => parseMajorUnits("1.5", 0)).toThrow(SetupError);
  });

  it("refuses anything that is not a plain amount", () => {
    for (const bad of ["", "sixty", "-60", "60.", "6e1", "60,00", " ", "0x10"]) {
      expect(() => parseMajorUnits(bad, 2), bad).toThrow(SetupError);
    }
  });
});

describe("prepareRelationship", () => {
  it("produces terms, hashes and contract parameters that agree with each other", () => {
    const prepared = prepare();

    expect(prepared.capBaseUnits).toBe(6_000n);
    expect(prepared.terms.cap).toBe("6000");
    expect(prepared.terms.periodSeconds).toBe(30 * 24 * 60 * 60);
    expect(prepared.terms.leaseSeconds).toBe(24 * 60 * 60);
    expect(prepared.policyHash).toBe(policyHash(prepared.terms));
    expect(prepared.shopDomainHash).toBe(domainHash("vinoteca.example"));

    // The contract parameters carry exactly those hashes.
    expect(prepared.createParams.terms.policy_hash).toBe(prepared.policyHash);
    expect(prepared.createParams.shop_domain_hash).toBe(prepared.shopDomainHash);
    expect(prepared.createParams.consent_anchor).toBe(prepared.consentAnchor);
    expect(prepared.createParams.terms.cap).toBe("6000");
    expect(prepared.createParams.renewer).toBeNull();
  });

  it("writes a statement a human can actually read before saying yes", () => {
    const { terms } = prepare();
    expect(terms.statement).toContain("60 EURR");
    expect(terms.statement).toContain("vinoteca.example");
    expect(terms.statement).toContain("groceries and wine");
    expect(terms.statement).toContain("I can stop it at any time");
    expect(terms.statement).not.toMatch(/hash|sha|0x/i);
  });

  it("never leaks a code identifier into the sentence being agreed to", () => {
    // This sentence is what the owner consents to, and its hash goes on chain.
    const { terms } = prepare({ allowedActions: [ACTIONS.viewOrders] });
    expect(terms.statement).toContain("see its past orders");
    expect(terms.statement).not.toContain("viewOrders");
    // No camelCase anywhere in it.
    expect(terms.statement).not.toMatch(/[a-z][A-Z]/);
  });

  it("degrades an unknown action into English rather than into jargon", () => {
    expect(actionWords("scheduleDelivery")).toBe("schedule delivery");
    expect(actionWords("export_customer_list")).toBe("export customer list");
    expect(actionWords("viewOrders")).toBe("see its past orders");
  });

  it("generates a policy that allows what was chosen and nothing else", () => {
    const { terms } = prepare();
    const ask = (action: string, context?: Record<string, string>) =>
      evaluateAction(terms, context ? { agent: AGENT, shop: SHOP, action, context } : { agent: AGENT, shop: SHOP, action });

    expect(ask(ACTIONS.pay, { category: "wine" }).allowed).toBe(true);
    expect(ask(ACTIONS.pay, { category: "groceries" }).allowed).toBe(true);
    expect(ask(ACTIONS.pay, { category: "electronics" }).allowed).toBe(false);
    expect(ask(ACTIONS.pay).allowed).toBe(false);
    expect(ask(ACTIONS.viewOrders).allowed).toBe(true);
    // Always forbidden, whatever the owner chose.
    expect(ask(ACTIONS.changeAddress).allowed).toBe(false);
    expect(ask(ACTIONS.refund).allowed).toBe(false);
    // Default deny for anything nobody mentioned.
    expect(ask("exportCustomerList").allowed).toBe(false);
  });

  it("cannot be talked into allowing an address change", () => {
    // Even if the owner asks for it, Cedar's forbid wins.
    const { terms } = prepare({ allowedActions: [ACTIONS.changeAddress, ACTIONS.refund] });
    expect(evaluateAction(terms, { agent: AGENT, shop: SHOP, action: ACTIONS.changeAddress }).allowed).toBe(false);
    expect(evaluateAction(terms, { agent: AGENT, shop: SHOP, action: ACTIONS.refund }).allowed).toBe(false);
  });

  it("salts the terms, so the same choices twice do not share a hash", () => {
    const a = prepareRelationship(choices(), { now: NOW });
    const b = prepareRelationship(choices(), { now: NOW });
    expect(a.terms.salt).not.toBe(b.terms.salt);
    expect(a.policyHash).not.toBe(b.policyHash);
  });

  it("normalises the shop domain so the hash cannot disagree", () => {
    const prepared = prepare({ shop: { account: SHOP, domain: "HTTPS://Vinoteca.Example:443/wine" } });
    expect(prepared.terms.shop.domain).toBe("vinoteca.example");
    expect(prepared.shopDomainHash).toBe(domainHash("vinoteca.example"));
  });

  it("records the renewal key when the owner names one, and refuses the agent", () => {
    expect(prepare({ renewer: RENEWER }).createParams.renewer).toBe(RENEWER);
    expect(() => prepare({ renewer: AGENT })).toThrow(SetupError);
  });

  it("refuses choices the contract would reject, before anything is signed", () => {
    expect(() => prepare({ capMajor: "0" })).toThrow(SetupError);
    expect(() => prepare({ allowedCategories: [] })).toThrow(SetupError);
    expect(() => prepare({ leaseHours: 24 * 8 })).toThrow(SetupError);
    expect(() => prepare({ periodDays: 0 })).toThrow(SetupError);
    expect(() => prepare({ agent: OWNER })).toThrow(SetupError);
    expect(() => prepare({ shop: { account: OWNER, domain: "x.example" } })).toThrow(SetupError);
  });
});

describe("the consent anchor", () => {
  it("commits to the statement and the terms together", () => {
    const prepared = prepare();
    expect(prepared.consent.statement).toBe(prepared.terms.statement);
    expect(prepared.consent.policyHash).toBe(prepared.policyHash);
    expect(prepared.consentAnchor).toMatch(/^[0-9a-f]{64}$/);
    expect(hashConsent(prepared.consent)).toBe(prepared.consentAnchor);
  });

  it("points at a real on-chain identity event when one was obtained", () => {
    // This is what makes the anchor mean something — finding #6. The anchor,
    // the record hash and the verifier travel together, because any one of
    // them alone is uncheckable.
    const verification = {
      anchor: "f".repeat(64),
      recordHash: "a".repeat(64),
      verifier: "3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8",
    };
    const withProof = prepare({}, { verification });
    const without = prepare();
    expect(withProof.consent.verification).toEqual(verification);
    expect(withProof.consentAnchor).not.toBe(without.consentAnchor);
    // A consent with no proof must not be able to masquerade as one that has
    // it: the chain records which kind was agreed.
    expect(without.consent.verification).toBeUndefined();
  });

  it("changes if any word of the consent changes", () => {
    const base = prepare().consentAnchor;
    expect(prepare({ capMajor: "61" }).consentAnchor).not.toBe(base);
    expect(prepareRelationship(choices(), { now: new Date("2026-12-01T12:00:01Z"), salt: SALT }).consentAnchor).not.toBe(
      base,
    );
  });
});

// ---------------------------------------------------------------------------
// the coin
// ---------------------------------------------------------------------------

function status(overrides: Partial<RelationshipStatus> = {}): RelationshipStatus {
  return {
    id: 7n,
    live: true,
    reason: "Live",
    state: "Active",
    owner: OWNER,
    renewer: null,
    agent: AGENT,
    shop: SHOP,
    facilitator: null,
    shopDomainHash: domainHash("vinoteca.example"),
    policyHash: "b".repeat(64),
    consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    tokenId: "EURR",
    decimals: 2,
    cap: 6_000n,
    spentThisPeriod: 1_800n,
    remaining: 4_200n,
    periodStart: new Date("2026-11-20T00:00:00Z"),
    periodEnd: new Date("2026-12-20T00:00:00Z"),
    leaseExpiry: new Date("2026-12-02T12:00:00Z"),
    now: NOW,
    settledCount: 1n,
    totalSettled: 1_800n,
    ...overrides,
  };
}

// The locale is pinned here, not inside `viewCoin`: a test that asserts a
// formatted time must say which clock it means, and the app itself must follow
// the owner's own locale rather than a hard-coded one.
const view = (s = status(), extra = {}) =>
  viewCoin(s, {
    now: NOW,
    leaseSeconds: 24 * 60 * 60,
    shopDomain: "vinoteca.example",
    timeZone: "UTC",
    locale: "en-GB",
    ...extra,
  });

describe("the coin", () => {
  it("shows heads and the words from the design, not just a colour", () => {
    const coin = view();
    expect(coin.face).toBe<CoinFace>("live");
    expect(coin.headline).toBe("Allowed at vinoteca.example until 12:00.");
    expect(coin.detail).toBe("18.00 EURR of 60.00 EURR spent, 42.00 EURR left.");
    expect(coin.canStop).toBe(true);
    expect(coin.canRenew).toBe(true);
  });

  it("drains the rim as expiry nears and refills it on renewal", () => {
    expect(view().rim).toBeCloseTo(1, 5);
    const halfway = view(status({ leaseExpiry: new Date("2026-12-02T00:00:00Z") }));
    expect(halfway.rim).toBeCloseTo(0.5, 2);
    const nearlyOut = view(status({ leaseExpiry: new Date("2026-12-01T12:30:00Z") }));
    expect(nearlyOut.rim).toBeLessThan(0.05);
  });

  it("fills the face with the budget spent", () => {
    expect(view().fill).toBeCloseTo(0.3, 5);
    expect(view(status({ spentThisPeriod: 6_000n, remaining: 0n })).fill).toBe(1);
    expect(view(status({ spentThisPeriod: 0n, remaining: 6_000n })).fill).toBe(0);
  });

  it("warns before it stops", () => {
    const soon = view(status({ leaseExpiry: new Date("2026-12-01T12:30:00Z") }));
    expect(soon.face).toBe<CoinFace>("expiring");
    expect(soon.headline).toContain("stops in 30 minutes");
  });

  it("flips to void and stamps it when the owner taps Stop — the 1:40 beat", () => {
    const revoked = view(
      status({ live: false, reason: "RevokedByOwner", state: "Revoked" }),
      { previousFace: "live" },
    );
    expect(revoked.face).toBe<CoinFace>("void");
    expect(revoked.headline).toBe("Stopped. Your agent can no longer buy at vinoteca.example.");
    // The one big animation in the product, and only on the transition.
    expect(revoked.justVoided).toBe(true);
    expect(revoked.canStop).toBe(false);
    expect(revoked.canRenew).toBe(false);
  });

  it("does not replay the flip once it is already void", () => {
    const again = view(status({ live: false, reason: "RevokedByOwner", state: "Revoked" }), {
      previousFace: "void",
    });
    expect(again.justVoided).toBe(false);
  });

  it("voids when the lease lapses with nobody acting — the 2:05 beat", () => {
    const lapsed = view(
      status({ live: false, reason: "LeaseExpired", leaseExpiry: new Date("2026-12-01T11:00:00Z") }),
      { previousFace: "expiring" },
    );
    expect(lapsed.face).toBe<CoinFace>("void");
    expect(lapsed.headline).toContain("nothing renewed it");
    expect(lapsed.rim).toBe(0);
    expect(lapsed.justVoided).toBe(true);
    // The owner's renewal service can still bring it back.
    expect(lapsed.canRenew).toBe(true);
  });

  it("waits visibly for the shop", () => {
    const pending = view(status({ live: false, reason: "AwaitingShop", state: "Pending" }));
    expect(pending.face).toBe<CoinFace>("pending");
    expect(pending.headline).toContain("Waiting for vinoteca.example to accept");
    expect(pending.canRenew).toBe(false);
    // The owner can still withdraw a request nobody accepted.
    expect(pending.canStop).toBe(true);
  });

  it("says when the shop walked away", () => {
    const ended = view(status({ live: false, reason: "EndedByShop", state: "Ended" }));
    expect(ended.headline).toContain("Closed by vinoteca.example");
  });

  it("tells the time in the owner's own locale, not a hard-coded one", () => {
    const uk = viewCoin(status(), { now: NOW, timeZone: "UTC", locale: "en-GB", shopDomain: "x.example" });
    const us = viewCoin(status(), { now: NOW, timeZone: "UTC", locale: "en-US", shopDomain: "x.example" });
    expect(uk.headline).toContain("12:00");
    expect(us.headline).toContain("12:00 PM");
  });

  it("falls back to a short account when there is no domain to show", () => {
    const coin = viewCoin(status(), { now: NOW, timeZone: "UTC" });
    expect(coin.headline).toContain("…");
    expect(coin.headline).not.toContain(SHOP);
  });

  it("never shows a rim or fill outside 0 to 1", () => {
    const past = view(status({ leaseExpiry: new Date("2020-01-01T00:00:00Z") }));
    expect(past.rim).toBe(0);
    const overspent = view(status({ spentThisPeriod: 99_999n, remaining: 0n }));
    expect(overspent.fill).toBe(1);
    const noCap = view(status({ cap: 0n, spentThisPeriod: 0n, remaining: 0n }));
    expect(noCap.fill).toBe(0);
  });
});
