import type { PaymentOption } from "@x402/core/http";
import { ACTIONS } from "@coin/policy";

export interface Item {
  readonly sku: string;
  readonly name: string;
  /** Feeds the Cedar policy context. The owner agreed to groceries and wine. */
  readonly category: "wine" | "groceries" | "electronics";
  /** Price in base units of the shop's token. */
  readonly price: bigint;
}

/**
 * The basket from Part 1 of Concordium's own story, plus one item the owner
 * never agreed to, so the demo can show a refusal that is about *scope* rather
 * than about money.
 */
export const CATALOGUE: readonly Item[] = [
  { sku: "wine-rioja-2021", name: "Rioja Reserva 2021", category: "wine", price: 1_800n },
  { sku: "wine-chablis-2022", name: "Chablis 2022", category: "wine", price: 2_200n },
  { sku: "groc-olive-oil", name: "Olive oil, 1L", category: "groceries", price: 900n },
  { sku: "groc-coffee", name: "Coffee beans, 1kg", category: "groceries", price: 1_400n },
  // Far beyond a EUR 60 monthly cap. This is what the manipulated agent reaches
  // for at 1:15 in the demo: a real item, in an allowed category, refused only
  // because of the budget.
  { sku: "wine-cellar-lot", name: "Cellar lot, 24 bottles", category: "wine", price: 50_000n },
  // Deliberately out of scope: within the cap, but not a category the owner
  // allowed. Refused by the policy, not by the budget.
  { sku: "tech-decanter-pro", name: "Smart decanter", category: "electronics", price: 2_400n },
];

export function findItem(sku: string): Item | undefined {
  return CATALOGUE.find((i) => i.sku === sku);
}

export interface ShopIdentity {
  /** The shop's Concordium account, which receives payments. */
  readonly account: string;
  readonly domain: string;
  /** Registered PLT symbol, or `"CCD"`. */
  readonly asset: string;
  /**
   * The asset's decimals: 6 for CCD, token-dependent for a PLT.
   *
   * Carried here rather than looked up, because every price on the shop's own
   * page is rendered from it and a page should not need a chain round-trip to
   * print a number. The authoritative copy is still the relationship's terms,
   * which is what the cap is enforced against.
   */
  readonly assetDecimals: number;
  readonly network: `${string}:${string}`;
  /**
   * Multiplier from the catalogue's base units to this asset's base units.
   *
   * The catalogue is priced in cents, because that is what a wine shop's
   * prices are. Dev mode's asset is a two-decimal EURR, so the scale is 1.
   * Live mode is denominated in CCD, which has six, so a EUR 18.00 bottle has
   * to become 18_000_000 micro-CCD or every price would read as a rounding
   * error against a 100 CCD cap — and the cellar lot, the item whose whole job
   * is to exceed the cap, would sit comfortably inside it.
   *
   * Carried on the identity rather than baked into the catalogue so the same
   * item list serves both, and so the scale is visible at the one place that
   * knows which asset is being charged.
   */
  readonly priceScale?: bigint;
}

/** An item's price in the shop asset's own base units. */
export function priceOf(item: Item, shop: ShopIdentity): bigint {
  return item.price * (shop.priceScale ?? 1n);
}

/**
 * What the shop asks for, and what it tells Coin the request is.
 *
 * `maxTimeoutSeconds` is **15**, not the 60 of the spec's examples. Rule 7 caps
 * a signed payment's expiry at now + this, so it is also the width of the
 * window in which a revoke can land after the agent has signed. Fifteen seconds
 * is ample for a sponsored transfer and cuts the race to a quarter. See
 * docs/01-findings.md #7.
 */
export function buildPaymentOption(shop: ShopIdentity, item: Item): PaymentOption {
  return {
    scheme: "exact",
    network: shop.network,
    payTo: shop.account,
    // An exact amount in base units, not a fiat price: the cap on chain is
    // denominated in the same token, so converting through a rate would make
    // the budget drift against the terms the owner agreed to.
    price: { asset: shop.asset, amount: priceOf(item, shop).toString() },
    maxTimeoutSeconds: 15,
    extra: {
      // What Coin's tenth rule evaluates the policy against. Shop-asserted,
      // read by the shop's own extension.
      coin: {
        action: ACTIONS.pay,
        context: { category: item.category, sku: item.sku },
      },
    },
  };
}
