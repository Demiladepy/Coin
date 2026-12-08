import { describe, expect, it } from "vitest";
import { COIN_EXTENSION_KEY } from "@coin/shop";
import { CATALOGUE } from "../src/catalogue.js";
import { buildRoutes } from "../src/payments.js";
import type { ShopIdentity } from "../src/catalogue.js";

/**
 * These two assertions are here because both were false on 8 December 2026,
 * in a build whose whole test suite passed. A real payment found them in
 * about ninety seconds.
 */
const shop: ShopIdentity = {
  account: "35P5nr88KTfAhVUatdS9SNVvxcDWibDFD4vLDAbF4rJzS9qybC",
  domain: "vinoteca.example",
  network: "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  asset: "CCD",
  assetDecimals: 6,
};

describe("the protected routes", () => {
  const routes = buildRoutes(shop);

  it("has one per catalogue item", () => {
    expect(Object.keys(routes)).toHaveLength(CATALOGUE.length);
    for (const item of CATALOGUE) {
      expect(routes[`POST /orders/${item.sku}`]).toBeDefined();
    }
  });

  // x402 runs an extension's hooks for a route only if the route declares the
  // extension by key. Registering it on the server is not enough. Without
  // this, the nine rules run, the tenth does not, and the money moves with the
  // cap untouched -- while every unit test still passes, because they call the
  // extension directly.
  it("declares the Coin extension on every one, or the tenth rule never runs", () => {
    for (const [name, route] of Object.entries(routes)) {
      expect(route.extensions, `${name} declares no extensions`).toBeDefined();
      expect(Object.keys(route.extensions ?? {}), name).toContain(COIN_EXTENSION_KEY);
    }
  });

  // Rule 10.5 checks the resource URL's host against the domain hash the
  // relationship committed to. Left to x402's default, the resource is built
  // from the request's own Host header, so the same shop passes behind its own
  // name and fails on localhost, a tunnel or a preview URL.
  it("names the shop's own domain as the resource, not whatever host it was reached on", () => {
    for (const item of CATALOGUE) {
      expect(routes[`POST /orders/${item.sku}`]?.resource).toBe(
        `https://vinoteca.example/orders/${item.sku}`,
      );
    }
  });
});
