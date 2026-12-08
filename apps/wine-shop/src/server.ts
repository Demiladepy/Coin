import { readFileSync } from "node:fs";
import type { CoinAuthorityDeps, ReconciliationGap, SpendRecorder } from "@coin/authority";
import { InMemoryStore, ReceiptBook, generateReceiptKey, signerFromPem } from "@coin/receipts";
import { DecisionLog } from "@coin/shop";
import { createApp } from "./app.js";
import type { ShopIdentity } from "./catalogue.js";
import { buildPaymentMiddleware } from "./payments.js";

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

  // The x402 wiring lives in settlement.ts, shared with the deployment. Two
  // copies of it meant the one nobody runs locally could drift from the one
  // that is tested, and the one nobody runs locally is the deployed one.
  const middleware = buildPaymentMiddleware({
    shop,
    deps: options.deps,
    recorder: options.recorder,
    contractAddress,
    decisions,
    receipts,
    secret,
    facilitatorUrl: required("COIN_FACILITATOR_URL"),
    facilitatorApiKey: () => required("COIN_FACILITATOR_API_KEY"),
    onReconciliationGap: (gap) => {
      gaps.push(gap);
      console.error(
        `[coin] UNRECORDED SPEND relationship=${gap.relationshipId} amount=${gap.amount} tx=${gap.paymentRef} failedClosed=${gap.failedClosed}: ${gap.error}`,
      );
    },
  });

  const app = createApp({
    shop,
    deps: options.deps,
    secret,
    decisions,
    contractAddress,
    receipts,
    ephemeralReceiptKey: ephemeralKey,
    paymentMiddleware: middleware,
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
