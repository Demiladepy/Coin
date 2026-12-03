import { describe, expect, it } from "vitest";
import { AfterSettleAbortError } from "@x402/core/server";
import type { PaymentRequirements } from "@x402/core/types";
import type { ReconciliationGap } from "@coin/authority";
import {
  InMemoryStore,
  ReceiptBook,
  generateReceiptKey,
  receiptAnswersOffer,
  signerFromPem,
  verifierFromJwk,
  verifyOffer,
  verifyReceipt,
} from "@coin/receipts";
import { COIN_EXTENSION_KEY, createCoinExtension } from "../src/index.js";
import {
  AGENT,
  CAP,
  DOMAIN,
  LEASE_EXPIRY,
  SETTLEMENT_TX,
  SHOP,
  TESTNET,
  SPONSOR,
  fakeDeps,
  fakeRecorder,
  requirements,
  settleResultContext,
  status,
  verifyContext,
} from "./helpers.js";

const CONTRACT = "9001,0";

function build(
  overrides: Partial<Parameters<typeof createCoinExtension>[0]> = {},
  deps = fakeDeps(),
  recorder = fakeRecorder(),
) {
  const extension = createCoinExtension({
    deps,
    recorder,
    contractAddress: CONTRACT,
    ...overrides,
  });
  return { extension, deps, recorder };
}

describe("the extension's shape", () => {
  it("registers under the Coin key and marks the live numbers as dynamic", () => {
    const { extension } = build();
    expect(extension.key).toBe(COIN_EXTENSION_KEY);
    // Budget and lease change on every 402, so they must not take part in the
    // strict client-echo check.
    expect(extension.dynamicInfoFields).toContain("relationship");
    expect(extension.dynamicInfoFields).toContain("checkedAt");
  });

  it("advertises Coin in the 402 so an agent knows the shop checks authority", async () => {
    const { extension } = build();
    const info = (await extension.enrichPaymentRequiredResponse?.(undefined, {
      requirements: [requirements()],
      resourceInfo: { url: "https://vinoteca.example/wine" },
      paymentRequiredResponse: { x402Version: 2, resource: { url: "x" }, accepts: [] },
    } as never)) as { info: Record<string, unknown> };

    expect(info.info["contract"]).toBe(CONTRACT);
    expect(info.info["rule"]).toBe("tenth");
    expect(info.info["payTo"]).toBe(SHOP);
    expect(info.info["asset"]).toBe("EURR");
  });
});

describe("onBeforeVerify — authority before the transaction", () => {
  it("lets a good payment through", async () => {
    const { extension } = build();
    const result = await extension.hooks?.onBeforeVerify?.(undefined, verifyContext());
    expect(result).toBeUndefined();
  });

  it("aborts a revoked relationship with the reason in plain language", async () => {
    const deps = fakeDeps({ initial: status({ live: false, reason: "RevokedByOwner", state: "Revoked" }) });
    const { extension } = build({}, deps);
    const result = await extension.hooks?.onBeforeVerify?.(undefined, verifyContext());
    expect(result).toEqual({
      abort: true,
      reason: "coin_not_live",
      message: "the owner has withdrawn this agent's authority",
    });
  });

  it("aborts an over-cap payment — the 1:15 beat", async () => {
    const { extension } = build();
    const context = { ...(verifyContext() as object), requirements: requirements({ amount: "50000" }) };
    const result = await extension.hooks?.onBeforeVerify?.(undefined, context as never);
    expect(result).toMatchObject({ abort: true, reason: "coin_over_cap" });
  });

  it("aborts a refused action", async () => {
    const { extension } = build();
    const context = {
      ...(verifyContext() as object),
      requirements: requirements({ extra: { coin: { action: "changeAddress" } } }),
    };
    const result = await extension.hooks?.onBeforeVerify?.(undefined, context as never);
    expect(result).toMatchObject({ abort: true, reason: "coin_policy_denied" });
  });
});

describe("onBeforeSettle — the revoke race", () => {
  it("aborts when a revoke lands between verify and settle", async () => {
    const deps = fakeDeps();
    const { extension, recorder } = build({}, deps);

    // Verify passes.
    expect(await extension.hooks?.onBeforeVerify?.(undefined, verifyContext())).toBeUndefined();

    // The owner taps Stop in the gap.
    deps.setStatus(status({ live: false, reason: "RevokedByOwner", state: "Revoked" }));

    const result = await extension.hooks?.onBeforeSettle?.(undefined, verifyContext());
    expect(result).toMatchObject({ abort: true, reason: "coin_not_live" });
    expect(recorder.records).toHaveLength(0);
  });

  it("aborts when the budget was consumed in the gap", async () => {
    const deps = fakeDeps();
    const { extension } = build({}, deps);
    expect(await extension.hooks?.onBeforeVerify?.(undefined, verifyContext())).toBeUndefined();
    deps.setStatus(status({ spentThisPeriod: CAP, remaining: 0n }));
    const result = await extension.hooks?.onBeforeSettle?.(undefined, verifyContext());
    expect(result).toMatchObject({ abort: true, reason: "coin_over_cap" });
  });
});

describe("onAfterSettle — booking the spend", () => {
  it("records the spend against the settlement transaction hash", async () => {
    const { extension, recorder } = build();
    await extension.hooks?.onAfterSettle?.(undefined, settleResultContext());

    expect(recorder.records).toEqual([
      {
        relationshipId: 7n,
        amount: 1_800n,
        policyHash: status().policyHash,
        paymentRef: SETTLEMENT_TX,
        // Optimistic concurrency, so a retry cannot double-count.
        expectedSettledCount: 3n,
      },
    ]);
  });

  it("retries once, and the retry carries the count so it cannot double-count", async () => {
    const recorder = fakeRecorder({ failTimes: 1 });
    const { extension } = build({}, fakeDeps(), recorder);

    await extension.hooks?.onAfterSettle?.(undefined, settleResultContext());

    expect(recorder.records).toHaveLength(2);
    expect(recorder.records[1]?.expectedSettledCount).toBe(3n);
  });

  it("does not retry when the first attempt turns out to have landed", async () => {
    // The count moved on, so the record is already there. Retrying would be
    // refused by the contract anyway; not retrying is cleaner.
    const deps = fakeDeps();
    const recorder = fakeRecorder({ failTimes: 1, error: "timeout" });
    const { extension } = build({}, deps, recorder);

    const original = deps.resolve.bind(deps);
    let calls = 0;
    deps.resolve = async (a: string, s: string) => {
      calls += 1;
      if (calls > 1) return status({ settledCount: 4n });
      return original(a, s);
    };

    await extension.hooks?.onAfterSettle?.(undefined, settleResultContext());
    expect(recorder.records).toHaveLength(1);
  });

  it("fails the settle closed when the spend cannot be recorded at all", async () => {
    // x402 provides AfterSettleAbortError for exactly this: funds moved but the
    // server could not persist the outcome. Coin's thesis is failing closed, and
    // an unrecorded spend means the cap is wrong.
    const gaps: ReconciliationGap[] = [];
    const { extension } = build(
      { onReconciliationGap: (g) => gaps.push(g) },
      fakeDeps(),
      fakeRecorder({ failTimes: 5, error: "node unreachable" }),
    );

    await expect(
      extension.hooks?.onAfterSettle?.(undefined, settleResultContext()),
    ).rejects.toThrow(AfterSettleAbortError);

    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.paymentRef).toBe(SETTLEMENT_TX);
    expect(gaps[0]?.failedClosed).toBe(true);
    expect(gaps[0]?.error).toContain("node unreachable");
  });

  it("can instead fulfil and flag, for a shop that prefers to reconcile later", async () => {
    const gaps: ReconciliationGap[] = [];
    const { extension } = build(
      { onUnrecordedSpend: "fulfil-and-flag", onReconciliationGap: (g) => gaps.push(g) },
      fakeDeps(),
      fakeRecorder({ failTimes: 5 }),
    );

    await expect(
      extension.hooks?.onAfterSettle?.(undefined, settleResultContext()),
    ).resolves.toBeUndefined();

    expect(gaps).toHaveLength(1);
    expect(gaps[0]?.failedClosed).toBe(false);
  });
});

describe("enrichSettlementResponse — the receipt", () => {
  it("reports what was allowed and what is left", async () => {
    const { extension } = build();
    const receipt = (await extension.enrichSettlementResponse?.(
      undefined,
      settleResultContext(),
    )) as Record<string, unknown>;

    expect(receipt["allowed"]).toBe(true);
    expect(receipt["relationshipId"]).toBe("7");
    expect(receipt["action"]).toBe("pay");
    expect(receipt["amount"]).toBe("1800");
    expect(receipt["remaining"]).toBe(CAP.toString());
    expect(receipt["token"]).toBe("EURR");
    expect(receipt["leaseExpiry"]).toBe(LEASE_EXPIRY.toISOString());
    expect(receipt["policyHash"]).toBe(status().policyHash);
    // No token unless the shop asked for one.
    expect(receipt["actionToken"]).toBeUndefined();
  });

  it("includes an action token when the shop issues them", async () => {
    const seen: Array<{ relationshipId: bigint; leaseExpiry: Date }> = [];
    const { extension } = build({
      issueActionToken: (r) => {
        seen.push(r);
        return "token-for-non-payment-routes";
      },
    });

    const receipt = (await extension.enrichSettlementResponse?.(
      undefined,
      settleResultContext(),
    )) as Record<string, unknown>;

    expect(receipt["actionToken"]).toBe("token-for-non-payment-routes");
    expect(seen).toEqual([{ relationshipId: 7n, leaseExpiry: LEASE_EXPIRY }]);
  });

  it("reports the refusal when authority has gone since settlement", async () => {
    const deps = fakeDeps({ initial: status({ live: false, reason: "LeaseExpired" }) });
    const { extension } = build({}, deps);
    const receipt = (await extension.enrichSettlementResponse?.(
      undefined,
      settleResultContext(),
    )) as Record<string, unknown>;
    expect(receipt["allowed"]).toBe(false);
    expect(receipt["refusal"]).toBe("not_live");
  });
});

describe("amounts over the JSON boundary", () => {
  it("are strings, never numbers", async () => {
    const huge = 10n ** 30n;
    const deps = fakeDeps({ initial: status({ cap: huge, remaining: huge, decimals: 18 }) });
    const { extension } = build({}, deps);
    const receipt = (await extension.enrichSettlementResponse?.(
      undefined,
      settleResultContext(),
    )) as Record<string, unknown>;
    expect(receipt["cap"]).toBe(huge.toString());
    expect(typeof receipt["remaining"]).toBe("string");
  });

  it("names the agent consistently with the payload's sender", async () => {
    const { extension } = build();
    const result = await extension.hooks?.onBeforeVerify?.(undefined, verifyContext());
    expect(result).toBeUndefined();
    expect(status().agent).toBe(AGENT);
  });
});

describe("signed receipts", () => {
  const key = generateReceiptKey();
  const signer = signerFromPem(key.privateKeyPem);
  const verifier = verifierFromJwk(key.publicKeyJwk);

  function makeBook(): ReceiptBook {
    return new ReceiptBook({ signer, shop: SHOP, domain: DOMAIN, network: TESTNET, store: new InMemoryStore() });
  }

  function offerFor(book: ReceiptBook) {
    return book.offer({
      resource: `https://${DOMAIN}/orders`,
      asset: "EURR",
      decimals: 2,
      amount: 1_800n,
      description: "Two bottles, Carignan 2021",
    });
  }

  it("advertises the key a receipt can be checked with, on the 402", async () => {
    const book = makeBook();
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "9001,0",
      receipts: book,
    });
    const enriched = await extension.enrichPaymentRequiredResponse?.(
      {} as never,
      {
        requirements: [requirements()],
        resourceInfo: { url: `https://${DOMAIN}/orders` },
        paymentRequiredResponse: { x402Version: 2, resource: { url: "x" }, accepts: [] },
      } as never,
    );
    const info = (enriched as { info: Record<string, unknown> }).info;
    expect(info["receiptKid"]).toBe(`did:web:${DOMAIN}#coin-receipts-${book.keyId}`);
    // The key itself is not inlined: it is derivable by resolving the kid, and
    // two encodings of one fact is one too many.
    expect(info["receiptKey"]).toBeUndefined();
  });

  it("signs a receipt that names the offer it answers", async () => {
    const book = makeBook();
    const offer = offerFor(book);
    const recorder = fakeRecorder();
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder,
      contractAddress: "9001,0",
      receipts: book,
    });

    const context = settleResultContext();
    await extension.hooks?.onAfterSettle?.({} as never, context);
    const enriched = (await extension.enrichSettlementResponse?.({} as never, context)) as Record<
      string,
      unknown
    >;

    const signed = enriched["receipt"] as Parameters<typeof verifyReceipt>[1];
    expect(signed).toBeDefined();
    const result = verifyReceipt(verifier, signed);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.payload.coin.offerDigest).toBe(offer.digest);
    expect(result.payload.coin.amount).toBe("1800");
    expect(result.payload.transaction).toBe(SETTLEMENT_TX);
    // The record_spend hash the recorder returned, carried across the hooks.
    expect(result.payload.coin.recordTx).toBe("record-tx");
    expect(receiptAnswersOffer(result.payload, offer.payload, offer.digest)).toEqual({ ok: true });
  });

  it("prefers the offer digest the shop declared in the requirements", async () => {
    const book = makeBook();
    const decoy = offerFor(book);
    const declared = book.offer({
      resource: `https://${DOMAIN}/orders`,
      asset: "EURR",
      decimals: 2,
      amount: 1_800n,
      description: "A different basket at the same price",
    });
    expect(declared.digest).not.toBe(decoy.digest);

    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "9001,0",
      receipts: book,
    });
    const context = settleResultContext();
    (context as { requirements: PaymentRequirements }).requirements = requirements({
      extra: {
        feePayer: SPONSOR,
        coin: { action: "pay", context: { category: "wine" }, offerDigest: declared.digest },
      },
    });

    await extension.hooks?.onAfterSettle?.({} as never, context);
    const enriched = (await extension.enrichSettlementResponse?.({} as never, context)) as Record<
      string,
      unknown
    >;
    const result = verifyReceipt(verifier, enriched["receipt"] as Parameters<typeof verifyReceipt>[1]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.coin.offerDigest).toBe(declared.digest);
  });

  it("ignores a declared digest this shop never signed, and falls back to its book", async () => {
    const book = makeBook();
    const offer = offerFor(book);
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "9001,0",
      receipts: book,
    });
    const context = settleResultContext();
    (context as { requirements: PaymentRequirements }).requirements = requirements({
      extra: {
        feePayer: SPONSOR,
        coin: { action: "pay", context: { category: "wine" }, offerDigest: "f".repeat(64) },
      },
    });

    await extension.hooks?.onAfterSettle?.({} as never, context);
    const enriched = (await extension.enrichSettlementResponse?.({} as never, context)) as Record<
      string,
      unknown
    >;
    const result = verifyReceipt(verifier, enriched["receipt"] as Parameters<typeof verifyReceipt>[1]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.coin.offerDigest).toBe(offer.digest);
  });

  it("says offerDigest is null when there was no offer, rather than inventing one", async () => {
    const book = makeBook();
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "9001,0",
      receipts: book,
    });
    const context = settleResultContext();
    await extension.hooks?.onAfterSettle?.({} as never, context);
    const enriched = (await extension.enrichSettlementResponse?.({} as never, context)) as Record<
      string,
      unknown
    >;
    const result = verifyReceipt(verifier, enriched["receipt"] as Parameters<typeof verifyReceipt>[1]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.coin.offerDigest).toBeNull();
  });

  it("issues no receipt at all when the shop signs none", async () => {
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "9001,0",
    });
    const context = settleResultContext();
    const enriched = (await extension.enrichSettlementResponse?.({} as never, context)) as Record<
      string,
      unknown
    >;
    expect(enriched["receipt"]).toBeUndefined();
  });

  it("does not undo a settled payment because signing a receipt failed", async () => {
    const book = makeBook();
    offerFor(book);
    // A book that throws on `receipt` stands in for a broken signer or a full
    // disk. The payment has already settled; the receipt is bookkeeping.
    const broken = Object.create(book) as ReceiptBook;
    Object.defineProperty(broken, "receipt", {
      value: () => {
        throw new Error("signer unavailable");
      },
    });

    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: "9001,0",
      receipts: broken,
    });
    const context = settleResultContext();
    await extension.hooks?.onAfterSettle?.({} as never, context);
    const enriched = (await extension.enrichSettlementResponse?.({} as never, context)) as Record<
      string,
      unknown
    >;
    expect(enriched["allowed"]).toBe(true);
    expect(enriched["receipt"]).toBeUndefined();
  });
});

/**
 * The first offer on a 402.
 *
 * `offers`, plural, is upstream's shape: one entry per `accepts[]` entry. Coin
 * prices one, so there is one — but the array is the contract, not the single
 * value, and the tests read it the way a client would.
 */
function firstOffer(info: Record<string, unknown>): unknown {
  const offers = info["offers"];
  return Array.isArray(offers) ? offers[0] : undefined;
}

describe("the signed offer on the 402", () => {
  const key = generateReceiptKey();
  const signer = signerFromPem(key.privateKeyPem);
  const verifier = verifierFromJwk(key.publicKeyJwk);

  function build402(extra: Partial<Parameters<typeof createCoinExtension>[0]> = {}) {
    const book = new ReceiptBook({ signer, shop: SHOP, domain: DOMAIN, network: TESTNET, store: new InMemoryStore() });
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: CONTRACT,
      receipts: book,
      offerDecimals: 2,
      ...extra,
    });
    const context = {
      requirements: [requirements()],
      resourceInfo: { url: `https://${DOMAIN}/orders` },
      paymentRequiredResponse: { x402Version: 2, resource: { url: "x" }, accepts: [] },
    } as never;
    return { book, extension, context };
  }

  it("signs the price before the money moves", async () => {
    const { extension, context } = build402({
      describeOffer: () => "Two bottles, Carignan 2021",
    });
    const enriched = (await extension.enrichPaymentRequiredResponse?.(undefined, context)) as {
      info: Record<string, unknown>;
    };

    const result = verifyOffer(verifier, firstOffer(enriched.info) as never);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.amount).toBe("1800");
    expect(result.payload.asset).toBe("EURR");
    expect(result.payload.coin.action).toBe("pay");
    expect(result.payload.coin.description).toBe("Two bottles, Carignan 2021");
    expect(result.payload.resourceUrl).toBe(`https://${DOMAIN}/orders`);
    expect(enriched.info["offerDigest"]).toBe(result.digest);
  });

  it("falls back to the resource when the shop describes nothing", async () => {
    const { extension, context } = build402();
    const enriched = (await extension.enrichPaymentRequiredResponse?.(undefined, context)) as {
      info: Record<string, unknown>;
    };
    const result = verifyOffer(verifier, firstOffer(enriched.info) as never);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.coin.description).toBe(`https://${DOMAIN}/orders`);
  });

  it("signs no offer when the shop has not said what its decimals mean", async () => {
    const book = new ReceiptBook({ signer, shop: SHOP, domain: DOMAIN, network: TESTNET, store: new InMemoryStore() });
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: CONTRACT,
      receipts: book,
    });
    const enriched = (await extension.enrichPaymentRequiredResponse?.(undefined, {
      requirements: [requirements()],
      resourceInfo: { url: `https://${DOMAIN}/orders` },
      paymentRequiredResponse: { x402Version: 2, resource: { url: "x" }, accepts: [] },
    } as never)) as { info: Record<string, unknown> };

    expect(enriched.info["offers"]).toBeUndefined();
    // The key is still advertised: a receipt is coming, it just will not be
    // bound to a signed price.
    expect(enriched.info["receiptKid"]).toContain(book.keyId);
  });

  it("still serves the 402 when signing the offer fails", async () => {
    const book = new ReceiptBook({ signer, shop: SHOP, domain: DOMAIN, network: TESTNET, store: new InMemoryStore() });
    const broken = Object.create(book) as ReceiptBook;
    Object.defineProperty(broken, "offer", {
      value: () => {
        throw new Error("signer unavailable");
      },
    });
    const extension = createCoinExtension({
      deps: fakeDeps(),
      recorder: fakeRecorder(),
      contractAddress: CONTRACT,
      receipts: broken,
      offerDecimals: 2,
    });
    const enriched = (await extension.enrichPaymentRequiredResponse?.(undefined, {
      requirements: [requirements()],
      resourceInfo: { url: `https://${DOMAIN}/orders` },
      paymentRequiredResponse: { x402Version: 2, resource: { url: "x" }, accepts: [] },
    } as never)) as { info: Record<string, unknown> };

    expect(enriched.info["rule"]).toBe("tenth");
    expect(enriched.info["offers"]).toBeUndefined();
  });

  it("binds the receipt to the offer the 402 carried, end to end", async () => {
    const { extension, context } = build402({ describeOffer: () => "Two bottles, Carignan 2021" });
    const enriched = (await extension.enrichPaymentRequiredResponse?.(undefined, context)) as {
      info: Record<string, unknown>;
    };
    const offered = verifyOffer(verifier, firstOffer(enriched.info) as never);
    expect(offered.ok).toBe(true);
    if (!offered.ok) return;

    const settle = settleResultContext();
    await extension.hooks?.onAfterSettle?.({} as never, settle);
    const response = (await extension.enrichSettlementResponse?.({} as never, settle)) as Record<
      string,
      unknown
    >;
    const got = verifyReceipt(verifier, response["receipt"] as never);
    expect(got.ok).toBe(true);
    if (!got.ok) return;

    // The whole point: what the shop promised and what it charged are the same
    // document, and a third party with only the public key can check it.
    expect(receiptAnswersOffer(got.payload, offered.payload, offered.digest)).toEqual({ ok: true });
    expect(got.payload.coin.offerDigest).toBe(enriched.info["offerDigest"]);
  });
});
