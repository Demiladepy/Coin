import { readFileSync } from "node:fs";
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { RouteConfig } from "@x402/core/http";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactConcordiumScheme } from "@x402/concordium/exact/server";
import type { CoinAuthorityDeps, ReconciliationGap, SpendRecorder } from "@coin/authority";
import { InMemoryStore, ReceiptBook, generateReceiptKey, signerFromPem } from "@coin/receipts";
import { DecisionLog, createCoinExtension, issueActionToken } from "@coin/shop";
import { createApp } from "./app.js";
import type { ShopIdentity } from "./catalogue.js";
import { CATALOGUE, buildPaymentOption, findItem } from "./catalogue.js";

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
    asset: process.env["COIN_ASSET"] ?? process.env["WINE_SHOP_ASSET"] ?? "EURR",
    // 6 for native CCD, token-dependent for a PLT. The demo's terms use 2.
    assetDecimals: Number(process.env["COIN_ASSET_DECIMALS"] ?? 2),
    network: (process.env["COIN_NETWORK"] ?? "ccd:4221332d34e1694168c2a0c0b3fd0f27") as `${string}:${string}`,
  };
  if (!Number.isInteger(shop.assetDecimals) || shop.assetDecimals < 0 || shop.assetDecimals > 30) {
    throw new Error(`COIN_ASSET_DECIMALS must be an integer 0-30, got ${String(shop.assetDecimals)}`);
  }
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

  // The shop's receipt key.
  //
  // From a file when the shop has one, so receipts stay checkable across
  // restarts. Otherwise a fresh key per boot, which is right for a demo and
  // said out loud rather than implied: receipts signed by yesterday's process
  // cannot be verified against today's key, and a shop that cared would not
  // want that.
  const keyPath = process.env["WINE_SHOP_RECEIPT_KEY"];
  const signer =
    keyPath === undefined || keyPath.trim() === ""
      ? signerFromPem(generateReceiptKey().privateKeyPem)
      : signerFromPem(readFileSync(keyPath.trim(), "utf8"));
  const receipts = new ReceiptBook({
    signer,
    shop: shop.account,
    domain: shop.domain,
    network: shop.network,
    store: new InMemoryStore(200),
  });
  const ephemeralKey = keyPath === undefined || keyPath.trim() === "";

  const gaps: ReconciliationGap[] = [];
  // One log, two surfaces. The page shows a refused payment and a refused
  // action in the same feed because to a merchant they are the same event:
  // this shop said no, and here is why.
  const decisions = new DecisionLog(60);
  const coin = createCoinExtension({
    deps: options.deps,
    recorder: options.recorder,
    contractAddress,
    onDecision: decisions.observer,
    // The shop signs its price before the money moves, and signs a receipt
    // naming that offer afterwards. The chain says what moved; this says what
    // was bought, at a price the shop had already committed to.
    receipts,
    offerDecimals: shop.assetDecimals,
    describeOffer: (requirements) => {
      const extra = requirements.extra as { coin?: { context?: { sku?: unknown } } } | undefined;
      const sku = extra?.coin?.context?.sku;
      const item = typeof sku === "string" ? findItem(sku) : undefined;
      return item === undefined ? `A purchase at ${shop.domain}` : `${item.name} (${item.sku})`;
    },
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
    decisions,
    contractAddress,
    receipts,
    ephemeralReceiptKey: ephemeralKey,
    paymentMiddleware: paymentMiddleware(routes, server),
  });

  return { app, shop, gaps, decisions, receipts };
}

export function main(options: BuildOptions): void {
  const { app, shop, receipts } = buildServer(options);
  const port = Number(process.env["WINE_SHOP_PORT"] ?? 4021);
  app.listen(port, () => {
    console.log(`[coin] wine shop for ${shop.domain} listening on ${port}`);
    console.log(`[coin] the tenth rule is registered as an x402 extension`);
    console.log(`[coin] the shop's own view of what it allowed: http://localhost:${port}/`);
    console.log(`[coin] receipts are signed by ${receipts.keyId}; the key is at /coin/receipt-key`);
  });
}
