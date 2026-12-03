import { WINE_SHOP_POLICY, assertValidTerms, policyHash } from "@coin/policy";
import { describe, expect, it } from "vitest";
import {
  type Bridge,
  CART_MANDATE_KEY,
  INTENT_MANDATE_KEY,
  MandateError,
  decimalText,
  findMandate,
  fromBaseUnits,
  importCart,
  importIntent,
  readCartMandate,
  readIntentMandate,
  toBaseUnits,
} from "../src/index.js";

const OWNER = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";
const AGENT = "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE";
const SHOP = "2y57FyMyqAfY7X1SuSWJ5VMt1Z3ZgxbKt9w5mGoTwqA7YcpbXr";

/** A year out, so the lease is never shortened by the clock in these tests. */
const FAR = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

function bridge(overrides: Partial<Bridge> = {}): Bridge {
  return {
    owner: OWNER,
    agent: AGENT,
    resolveMerchant: (name) =>
      name === "Vinoteca" ? { account: SHOP, domain: "vinoteca.example" } : null,
    token: { id: "EURR", decimals: 2 },
    periodSeconds: 30 * 24 * 60 * 60,
    leaseSeconds: 24 * 60 * 60,
    cedarPolicy: WINE_SHOP_POLICY,
    capBaseUnits: 6_000n,
    salt: "c".repeat(64),
    ...overrides,
  };
}

function intent(overrides: Record<string, unknown> = {}) {
  return {
    natural_language_description: "Buy me wine and groceries, up to about 60 euros a month.",
    merchants: ["Vinoteca"],
    intent_expiry: FAR,
    ...overrides,
  };
}

function cart(overrides: Record<string, unknown> = {}) {
  const { contents: contentsOverride, ...rest } = overrides;
  return {
    ...rest,
    contents: {
      id: "cart-1",
      user_cart_confirmation_required: false,
      cart_expiry: FAR,
      merchant_name: "Vinoteca",
      payment_request: {
        details: {
          id: "details-1",
          display_items: [{ label: "Rioja Reserva 2021", amount: { currency: "EUR", value: 18 } }],
          total: { label: "Total", amount: { currency: "EUR", value: 18 } },
        },
      },
      ...(contentsOverride as Record<string, unknown> | undefined),
    },
  };
}

describe("reading mandates", () => {
  it("reads an intent mandate", () => {
    const mandate = readIntentMandate(intent({ skus: ["wine-rioja-2021"], requires_refundability: true }));
    expect(mandate.merchants).toEqual(["Vinoteca"]);
    expect(mandate.skus).toEqual(["wine-rioja-2021"]);
    expect(mandate.requires_refundability).toBe(true);
  });

  it("refuses an intent mandate with no description or no expiry", () => {
    expect(() => readIntentMandate(intent({ natural_language_description: "" }))).toThrow(MandateError);
    expect(() => readIntentMandate(intent({ intent_expiry: undefined }))).toThrow(/intent_expiry/);
    expect(() => readIntentMandate(intent({ intent_expiry: "soon" }))).toThrow(/not a date/);
  });

  it("refuses a merchants list that is not strings", () => {
    expect(() => readIntentMandate(intent({ merchants: [1, 2] }))).toThrow(/list of strings/);
  });

  it("reads a cart mandate, with and without a merchant signature", () => {
    const unsigned = readCartMandate(cart());
    expect(unsigned.merchant_authorization).toBeUndefined();
    expect(unsigned.contents.payment_request.details.total.amount.value).toBe(18);

    const signed = readCartMandate(cart({ merchant_authorization: "a.b.c" }));
    expect(signed.merchant_authorization).toBe("a.b.c");
  });

  it("refuses a cart with a non-numeric total", () => {
    expect(() =>
      readCartMandate(
        cart({
          contents: {
            payment_request: {
              details: { id: "d", display_items: [], total: { label: "Total", amount: { currency: "EUR", value: "18" } } },
            },
          },
        }),
      ),
    ).toThrow(/not a number/);
  });

  it("finds a mandate in an A2A data part, by AP2's own key", () => {
    const parts = [
      { text: "hello" },
      { data: { [INTENT_MANDATE_KEY]: intent() } },
      { data: { [CART_MANDATE_KEY]: cart() } },
    ];
    expect(findMandate(parts, INTENT_MANDATE_KEY)).toBeDefined();
    expect(findMandate(parts, "ap2.mandates.Nope")).toBeUndefined();
    expect(findMandate("not a list", INTENT_MANDATE_KEY)).toBeUndefined();
  });
});

describe("toBaseUnits", () => {
  it("converts ordinary money exactly", () => {
    expect(toBaseUnits(18, 2)).toBe(1_800n);
    expect(toBaseUnits(0.01, 2)).toBe(1n);
    expect(toBaseUnits(60, 2)).toBe(6_000n);
    expect(toBaseUnits(0, 2)).toBe(0n);
  });

  it("gets the float traps right rather than multiplying", () => {
    // 1.1 * 100 is 110.00000000000001 in IEEE 754.
    expect(toBaseUnits(1.1, 2)).toBe(110n);
    // 2.675 * 100 is 267.49999999999994, which rounds the wrong way.
    expect(toBaseUnits(2.675, 3)).toBe(2_675n);
    expect(toBaseUnits(0.07, 2)).toBe(7n);
    expect(toBaseUnits(8.165, 3)).toBe(8_165n);
  });

  it("refuses more precision than the asset has, rather than picking a direction", () => {
    expect(() => toBaseUnits(2.675, 2)).toThrow(/refusing to round money/);
    expect(() => toBaseUnits(0.001, 2)).toThrow(MandateError);
    // Trailing zeros are not precision.
    expect(toBaseUnits(2.5, 2)).toBe(250n);
  });

  it("handles exponent notation, which String() produces for small numbers", () => {
    expect(decimalText(1e-7)).toBe("0.0000001");
    expect(decimalText(1.5e3)).toBe("1500");
    expect(decimalText(-1e-3)).toBe("-0.001");
    expect(toBaseUnits(1e-6, 6)).toBe(1n);
    expect(toBaseUnits(1.5e3, 2)).toBe(150_000n);
  });

  it("refuses a negative or non-finite amount", () => {
    expect(() => toBaseUnits(-1, 2)).toThrow(/negative/);
    expect(() => toBaseUnits(Number.NaN, 2)).toThrow(MandateError);
    expect(() => toBaseUnits(Number.POSITIVE_INFINITY, 2)).toThrow(MandateError);
  });

  it("round-trips through fromBaseUnits", () => {
    expect(fromBaseUnits(6_000n, 2)).toBe("60.00");
    expect(fromBaseUnits(1n, 6)).toBe("0.000001");
    expect(fromBaseUnits(0n, 2)).toBe("0.00");
    expect(fromBaseUnits(42n, 0)).toBe("42");
  });
});

describe("importIntent", () => {
  it("produces terms that pass Coin's own validation", () => {
    const imported = importIntent(readIntentMandate(intent()), bridge());
    expect(() => assertValidTerms(imported.terms)).not.toThrow();
    expect(policyHash(imported.terms)).toMatch(/^[0-9a-f]{64}$/);
    expect(imported.terms.cap).toBe("6000");
    expect(imported.terms.shop).toEqual({ account: SHOP, domain: "vinoteca.example" });
  });

  it("always says the cap did not come from the mandate", () => {
    const imported = importIntent(readIntentMandate(intent()), bridge());
    const capNote = imported.notCarried.find((note) => note.about === "the cap");
    expect(capNote?.detail).toContain("no amount field at all");
  });

  it("keeps the user's own words in the statement, marked as unenforced", () => {
    const imported = importIntent(readIntentMandate(intent()), bridge());
    expect(imported.terms.statement).toContain("up to about 60 euros a month");
    expect(imported.terms.statement).toContain("no contract enforces");
    expect(imported.terms.statement).toContain("60.00 EURR per 30 days");
  });

  it("refuses a mandate with no merchant, and one with several", () => {
    expect(() => importIntent(readIntentMandate(intent({ merchants: undefined })), bridge())).toThrow(
      /names no merchants/,
    );
    expect(() =>
      importIntent(readIntentMandate(intent({ merchants: ["Vinoteca", "Panaderia"] })), bridge()),
    ).toThrow(/once per shop/);
  });

  it("refuses a merchant name it cannot resolve to an account", () => {
    expect(() => importIntent(readIntentMandate(intent({ merchants: ["Unknown"] })), bridge())).toThrow(
      /not an account/,
    );
  });

  it("refuses an expired mandate", () => {
    const past = new Date(Date.now() - 1000).toISOString();
    expect(() => importIntent(readIntentMandate(intent({ intent_expiry: past })), bridge())).toThrow(
      /expired/,
    );
  });

  it("shortens the lease so it cannot outlive the mandate", () => {
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const imported = importIntent(readIntentMandate(intent({ intent_expiry: soon })), bridge());
    expect(imported.terms.leaseSeconds).toBeLessThanOrEqual(2 * 60 * 60);
    expect(imported.notCarried.some((n) => n.about === "lease")).toBe(true);
  });

  it("does not shorten a lease that already fits", () => {
    const imported = importIntent(readIntentMandate(intent()), bridge({ leaseSeconds: 3600 }));
    expect(imported.terms.leaseSeconds).toBe(3600);
    expect(imported.notCarried.some((n) => n.about === "lease")).toBe(false);
  });

  it("reports refundability and per-cart confirmation as things it cannot promise", () => {
    const imported = importIntent(
      readIntentMandate(intent({ requires_refundability: true, user_cart_confirmation_required: true })),
      bridge(),
    );
    const about = imported.notCarried.map((n) => n.about);
    expect(about).toContain("requires_refundability");
    expect(about).toContain("user_cart_confirmation_required");
  });

  it("says SKUs are not in the policy unless the caller put them there", () => {
    const imported = importIntent(readIntentMandate(intent({ skus: ["a", "b"] })), bridge());
    expect(imported.carried.some((n) => n.about === "skus")).toBe(true);
    expect(imported.notCarried.some((n) => n.about === "skus")).toBe(true);
  });

  it("suggests no cap at all from an intent mandate, because there is nothing to suggest", () => {
    expect(importIntent(readIntentMandate(intent()), bridge()).suggestedCapBaseUnits).toBeNull();
  });

  it("collapses a very long description rather than letting it into a hash unbounded", () => {
    const long = "wine ".repeat(200);
    const imported = importIntent(
      readIntentMandate(intent({ natural_language_description: long })),
      bridge(),
    );
    expect(imported.terms.statement.length).toBeLessThan(600);
    expect(imported.terms.statement).toContain("...");
  });
});

describe("importCart", () => {
  it("suggests a cap from the total and applies the caller's", () => {
    const imported = importCart(readCartMandate(cart()), bridge());
    expect(imported.suggestedCapBaseUnits).toBe(1_800n);
    expect(imported.terms.cap).toBe("6000");
    const note = imported.notCarried.find((n) => n.about === "the cap");
    expect(note?.detail).toContain("one basket");
  });

  it("says it does not convert currencies", () => {
    const imported = importCart(readCartMandate(cart()), bridge());
    const note = imported.notCarried.find((n) => n.about === "currency");
    expect(note?.detail).toContain("EUR");
    expect(note?.detail).toContain("EURR");
  });

  it("flags an unsigned cart as not being consent", () => {
    const unsigned = importCart(readCartMandate(cart()), bridge());
    expect(unsigned.notCarried.some((n) => n.about === "merchant_authorization")).toBe(true);

    const signed = importCart(readCartMandate(cart({ merchant_authorization: "a.b.c" })), bridge());
    expect(signed.notCarried.some((n) => n.about === "merchant_authorization")).toBe(false);
  });

  it("refuses a total with more precision than the token", () => {
    const odd = cart({
      contents: {
        payment_request: {
          details: {
            id: "d",
            display_items: [],
            total: { label: "Total", amount: { currency: "EUR", value: 18.005 } },
          },
        },
      },
    });
    expect(() => importCart(readCartMandate(odd), bridge())).toThrow(/refusing to round money/);
  });

  it("produces terms that pass Coin's own validation", () => {
    const imported = importCart(readCartMandate(cart()), bridge());
    expect(() => assertValidTerms(imported.terms)).not.toThrow();
    expect(imported.terms.statement).toContain("cart-1");
  });
});
