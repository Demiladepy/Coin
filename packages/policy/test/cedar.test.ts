import { describe, expect, it } from "vitest";
import { ACTIONS, evaluateAction, lintPolicy } from "../src/index.js";
import { AGENT, SHOP, wineShopTerms } from "./fixtures.js";

const terms = wineShopTerms();

function decide(action: string, context?: Record<string, string | number | boolean>) {
  return evaluateAction(terms, context ? { agent: AGENT, shop: SHOP, action, context } : { agent: AGENT, shop: SHOP, action });
}

describe("the demo wine shop policy", () => {
  it("parses", () => {
    expect(lintPolicy(terms).parses).toBe(true);
  });

  it("allows paying for what the owner agreed to buy", () => {
    expect(decide(ACTIONS.pay, { category: "wine" }).allowed).toBe(true);
    expect(decide(ACTIONS.pay, { category: "groceries" }).allowed).toBe(true);
  });

  it("refuses paying for anything else", () => {
    const d = decide(ACTIONS.pay, { category: "electronics" });
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain("not allowed");
  });

  it("refuses a payment with no category at all, rather than assuming one", () => {
    expect(decide(ACTIONS.pay).allowed).toBe(false);
    expect(decide(ACTIONS.pay, { category: "" }).allowed).toBe(false);
  });

  it("allows viewing orders", () => {
    expect(decide(ACTIONS.viewOrders).allowed).toBe(true);
  });

  it("refuses changing the delivery address — the 1:15 beat in the demo", () => {
    const d = decide(ACTIONS.changeAddress);
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain("changeAddress");
  });

  it("refuses anything that moves money back out", () => {
    expect(decide(ACTIONS.refund).allowed).toBe(false);
    expect(decide(ACTIONS.changePaymentMethod).allowed).toBe(false);
  });

  it("defaults to deny for an action nobody wrote a rule for", () => {
    // Adding a route to the shop must never widen an existing relationship.
    expect(decide("exportCustomerList").allowed).toBe(false);
    expect(decide("deleteAccount").allowed).toBe(false);
    expect(decide("").allowed).toBe(false);
  });

  it("names the policies that decided, for the owner's audit trail", () => {
    expect(decide(ACTIONS.viewOrders).policies.length).toBeGreaterThan(0);
  });
});

describe("failing closed", () => {
  it("denies when the policy does not parse, instead of throwing or allowing", () => {
    const broken = wineShopTerms({ cedarPolicy: "this is not cedar at all {{{" });
    const d = evaluateAction(broken, { agent: AGENT, shop: SHOP, action: ACTIONS.viewOrders });
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain("could not be evaluated");
    expect(lintPolicy(broken).parses).toBe(false);
  });

  it("denies when the policy is empty", () => {
    const empty = wineShopTerms({ cedarPolicy: "// nothing here" });
    expect(evaluateAction(empty, { agent: AGENT, shop: SHOP, action: ACTIONS.pay }).allowed).toBe(false);
  });

  it("lets forbid beat permit, even when the permit is written later", () => {
    const contradictory = wineShopTerms({
      cedarPolicy: `
        forbid (principal, action == Action::"changeAddress", resource);
        permit (principal, action == Action::"changeAddress", resource);
      `,
    });
    expect(
      evaluateAction(contradictory, { agent: AGENT, shop: SHOP, action: ACTIONS.changeAddress }).allowed,
    ).toBe(false);
  });
});

describe("scoping", () => {
  it("is evaluated for the agent and shop in the request", () => {
    // The demo policy is written with unconstrained principal/resource, so a
    // different agent still resolves — the *relationship* is what binds the
    // policy to one agent and one shop, and the tenth rule checks that first.
    const other = evaluateAction(terms, {
      agent: "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX",
      shop: SHOP,
      action: ACTIONS.viewOrders,
    });
    expect(other.allowed).toBe(true);
  });

  it("supports a policy that pins one agent, for owners who want belt and braces", () => {
    const pinned = wineShopTerms({
      cedarPolicy: `permit (principal == Coin::Agent::"${AGENT}", action == Action::"viewOrders", resource);`,
    });
    expect(evaluateAction(pinned, { agent: AGENT, shop: SHOP, action: ACTIONS.viewOrders }).allowed).toBe(true);
    expect(
      evaluateAction(pinned, {
        agent: "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX",
        shop: SHOP,
        action: ACTIONS.viewOrders,
      }).allowed,
    ).toBe(false);
  });
});
