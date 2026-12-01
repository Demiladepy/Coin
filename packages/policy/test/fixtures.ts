import type { CoinTerms } from "../src/index.js";
import { WINE_SHOP_POLICY } from "../src/index.js";

export const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
export const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
export const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";

/** The relationship from the demo: EUR 60 a month at the wine shop. */
export function wineShopTerms(overrides: Partial<CoinTerms> = {}): CoinTerms {
  return {
    version: 1,
    salt: "a".repeat(64),
    statement:
      "EUR 60 a month at vinoteca.example, groceries and wine only. May view orders. May not change the delivery address.",
    owner: OWNER,
    agent: AGENT,
    shop: { account: SHOP, domain: "vinoteca.example" },
    token: { id: "EURR", decimals: 2 },
    cap: "6000",
    periodSeconds: 30 * 24 * 60 * 60,
    leaseSeconds: 24 * 60 * 60,
    cedarPolicy: WINE_SHOP_POLICY,
    ...overrides,
  };
}
