import { HTTPFacilitatorClient } from "@x402/core/server";
import type { RouteConfig } from "@x402/core/http";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactConcordiumScheme } from "@x402/concordium/exact/server";
import type { CoinAuthorityDeps, ReconciliationGap, SpendRecorder } from "@coin/authority";
import { createCoinExtension, issueActionToken } from "@coin/shop";
import { createApp } from "./app.js";
import type { ShopIdentity } from "./catalogue.js";
import { CATALOGUE, buildPaymentOption } from "./catalogue.js";

/**
 * The demo wine shop, wired to Concordium's **hosted** x402 facilitator.
 *
 * Coin does not run a facilitator. The tenth rule is an x402 resource-server
 * extension, registered on the shop's own server, whose hooks run around
 * whichever facilitator the shop uses. That means Coin rides on Concordium's
 * official x402 infrastructure rather than a fork of it, and there is no
 * sponsor account to fund for payments — their facilitator pays those fees.
 *
 * The one fee that is ours is `record_spend`, roughly EUR 0.01 per payment,
 * paid by `COIN_SPEND_RECORDER_ACCOUNT`.
 */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

export interface BuildOptions {
  readonly deps: CoinAuthorityDeps;
  readonly recorder: SpendRecorder;
}

export function buildServer(options: BuildOptions) {
  const shop: ShopIdentity = {
    account: required("WINE_SHOP_ACCOUNT"),
    domain: process.env["WINE_SHOP_DOMAIN"] ?? "vinoteca.example",
    asset: process.env["WINE_SHOP_ASSET"] ?? "EURR",
    network: (process.env["COIN_NETWORK"] ?? "ccd:4221332d34e1694168c2a0c0b3fd0f27") as `${string}:${string}`,
  };
  const secret = required("WINE_SHOP_TOKEN_SECRET");
  const contractAddress = required("COIN_CONTRACT");

  // Concordium's hosted facilitator. The API key never leaves the environment.
  const facilitator = new HTTPFacilitatorClient({
    url: required("COIN_FACILITATOR_URL"),
    createAuthHeaders: async () => {
      const headers = { Authorization: `Bearer ${required("COIN_FACILITATOR_API_KEY")}` };
      return { verify: headers, settle: headers, supported: headers };
    },
  });

  const gaps: ReconciliationGap[] = [];
  const coin = createCoinExtension({
    deps: options.deps,
    recorder: options.recorder,
    contractAddress,
    // Coin's thesis is failing closed. An unrecorded spend means the cap is
    // wrong, so the shop does not fulfil and the payment is reconciled by hand.
    onUnrecordedSpend: "fail-closed",
    onReconciliationGap: (gap) => {
      gaps.push(gap);
      // Loud on purpose: this is the hole in docs/01-findings.md #1 happening.
      console.error(
        `[coin] UNRECORDED SPEND relationship=${gap.relationshipId} amount=${gap.amount} tx=${gap.paymentRef} failedClosed=${gap.failedClosed}: ${gap.error}`,
      );
    },
    issueActionToken: ({ relationshipId, leaseExpiry }) =>
      issueActionToken(secret, {
        relationshipId,
        // The token names the pair, so a non-payment route can re-resolve the
        // relationship from the chain without trusting the token for anything.
        agent: "",
        shop: shop.account,
        leaseExpiry,
      }),
  });

  const server = new x402ResourceServer(facilitator)
    .register(shop.network, new ExactConcordiumScheme())
    .registerExtension(coin);

  // One protected route. Each item's category travels in `extra.coin` so the
  // Cedar policy can judge *what* is being bought, not only how much.
  const routes: Record<string, RouteConfig> = {};
  for (const item of CATALOGUE) {
    routes[`POST /orders/${item.sku}`] = {
      accepts: [buildPaymentOption(shop, item)],
      description: item.name,
      mimeType: "application/json",
    };
  }

  const app = createApp({
    shop,
    deps: options.deps,
    secret,
    paymentMiddleware: paymentMiddleware(routes, server),
  });

  return { app, shop, gaps };
}

export function main(options: BuildOptions): void {
  const { app, shop } = buildServer(options);
  const port = Number(process.env["WINE_SHOP_PORT"] ?? 4021);
  app.listen(port, () => {
    console.log(`[coin] wine shop for ${shop.domain} listening on ${port}`);
    console.log(`[coin] the tenth rule is registered as an x402 extension`);
  });
}
