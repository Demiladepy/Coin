/**
 * # Attaching the tenth rule to x402, once
 *
 * Split from `settlement.ts` so that the question "is settlement configured?"
 * can be asked by anything — the 503, a route, a page — without dragging the
 * x402 server, the Concordium scheme and the extension into the import graph
 * behind it. `settlement.ts` is a pure function over an environment. This file
 * is the wiring it decides whether to build.
 */
import { HTTPFacilitatorClient } from "@x402/core/server";
import type { RouteConfig } from "@x402/core/http";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactConcordiumScheme } from "@x402/concordium/exact/server";
import type { RequestHandler } from "express";
import type { CoinAuthorityDeps, ReconciliationGap, SpendRecorder } from "@coin/authority";
import type { ReceiptBook } from "@coin/receipts";
import { COIN_EXTENSION_KEY, DecisionLog, createCoinExtension, issueActionToken } from "@coin/shop";
import type { ShopIdentity } from "./catalogue.js";
import { CATALOGUE, buildPaymentOption, findItem } from "./catalogue.js";


/**
 * The x402 middleware, built once and used by both entrypoints.
 *
 * `server.ts` (a shop with its own keys) and `live.ts` (the deployment, which
 * holds none until a recorder key is given to it) used to be able to drift:
 * the tenth rule could be registered one way in one and another way in the
 * other, and the one that matters is the one nobody runs locally. Both call
 * this now, so there is a single description of how Coin attaches to x402.
 *
 * Coin does not fork a facilitator. The extension's hooks run around whichever
 * facilitator the shop points at -- a hosted one, or the one
 * `scripts/facilitator.mjs` runs, which is upstream's own implementation
 * unchanged. Either way there is nothing of x402's to keep in step with
 * upstream, and the shop's code does not know which it got.
 */
export interface MiddlewareParts {
  readonly shop: ShopIdentity;
  readonly deps: CoinAuthorityDeps;
  readonly recorder: SpendRecorder;
  readonly contractAddress: string;
  readonly decisions: DecisionLog;
  readonly receipts: ReceiptBook;
  /** HMAC secret for the action token the extension issues after a payment. */
  readonly secret: string;
  readonly facilitatorUrl: string;
  /** Read at call time, so it is never captured into a closure or logged. */
  readonly facilitatorApiKey: () => string;
  readonly onReconciliationGap?: (gap: ReconciliationGap) => void;
}

export function buildPaymentMiddleware(parts: MiddlewareParts): RequestHandler {
  const { shop } = parts;
  const facilitator = new HTTPFacilitatorClient({
    url: parts.facilitatorUrl,
    createAuthHeaders: async () => {
      const key = parts.facilitatorApiKey();
      // Concordium's hosted facilitator authenticates with `x-api-key`, not
      // `Authorization: Bearer`. It answers 401 to a bearer, with no hint that
      // the header is the problem, so a correct key reads exactly like a wrong
      // one. Both are sent: the hosted one reads x-api-key and ignores the
      // other, and a facilitator that wants a bearer gets one. One shop
      // configuration works against either without a code path for it.
      const headers = { "x-api-key": key, Authorization: `Bearer ${key}` };
      return { verify: headers, settle: headers, supported: headers };
    },
  });

  const coin = createCoinExtension({
    deps: parts.deps,
    recorder: parts.recorder,
    contractAddress: parts.contractAddress,
    onDecision: parts.decisions.observer,
    // The shop signs its price before the money moves and signs a receipt
    // naming that offer afterwards. The chain says what moved; this says what
    // was bought, at a price the shop had already committed to.
    receipts: parts.receipts,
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
    onReconciliationGap:
      parts.onReconciliationGap ??
      ((gap) => {
        // Loud on purpose: this is docs/01-findings.md #1 happening.
        console.error(
          `[coin] UNRECORDED SPEND relationship=${gap.relationshipId} amount=${gap.amount} tx=${gap.paymentRef} failedClosed=${gap.failedClosed}: ${gap.error}`,
        );
      }),
    issueActionToken: ({ relationshipId, leaseExpiry }) =>
      issueActionToken(parts.secret, {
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

  // One protected route per item. Each item's category travels in `extra.coin`
  // so the Cedar policy can judge *what* is being bought, not only how much.
  //
  // `extensions` is not decoration. x402 runs an extension's hooks for a route
  // only if that route declares the extension by key: registering it on the
  // server makes it available, declaring it here makes it run. Until
  // 8 December 2026 no route declared it, so every hook in the table above was
  // dead code against a real payment -- the nine rules ran, the tenth did not,
  // the money moved and the cap was never debited. It passed every test,
  // because the tests drive the extension directly.
  return paymentMiddleware(buildRoutes(shop), server);
}

/**
 * The protected routes, as a value, so a test can read what was declared
 * rather than infer it from a running server.
 */
export function buildRoutes(shop: ShopIdentity): Record<string, RouteConfig> {
  const routes: Record<string, RouteConfig> = {};
  for (const item of CATALOGUE) {
    routes[`POST /orders/${item.sku}`] = {
      accepts: [buildPaymentOption(shop, item)],
      // The shop's canonical resource, not the interface it happened to be
      // reached on. The relationship on chain committed to a hash of this
      // shop's domain, and the tenth rule checks the resource URL against it
      // (10.5: a shop account may not be reused to charge under a different
      // domain). Left to x402's default, the resource would be whatever Host
      // header the request arrived with -- so the same shop would pass behind
      // its own name and fail on localhost, a tunnel, or a preview URL.
      resource: `https://${shop.domain}/orders/${item.sku}`,
      description: item.name,
      mimeType: "application/json",
      extensions: { [COIN_EXTENSION_KEY]: { version: 1, rule: "tenth" } },
    };
  }
  return routes;
}
