import { describe, expect, it } from "vitest";
import request from "supertest";
import type { CoinAuthorityDeps, RelationshipStatus } from "@coin/authority";
import type { CoinTerms } from "@coin/policy";
import { WINE_SHOP_POLICY, domainHash, policyHash } from "@coin/policy";
import {
  InMemoryStore,
  ReceiptBook,
  claimedKid,
  generateReceiptKey,
  resolveKid,
  signerFromPem,
  verifierFromJwk,
  verifyOffer,
  verifyReceipt,
} from "@coin/receipts";
import { issueActionToken } from "@coin/shop";
import { createApp } from "../src/app.js";
import { termsReloader } from "../src/live.js";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATALOGUE, buildPaymentOption, findItem } from "../src/catalogue.js";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const SECRET = "a-shop-secret-at-least-32-characters-long";
const DOMAIN = "vinoteca.example";
const CAP = 6_000n;
const LEASE_EXPIRY = new Date(Date.now() + 3_600_000);

const shop = {
  account: SHOP,
  domain: DOMAIN,
  asset: "EURR",
  assetDecimals: 2,
  network: "ccd:4221332d34e1694168c2a0c0b3fd0f27" as const,
};

function terms(): CoinTerms {
  return {
    version: 1,
    salt: "c".repeat(64),
    statement: "EUR 60 a month at vinoteca.example, groceries and wine only.",
    owner: OWNER,
    agent: AGENT,
    shop: { account: SHOP, domain: DOMAIN },
    token: { id: "EURR", decimals: 2 },
    cap: CAP.toString(),
    periodSeconds: 30 * 24 * 60 * 60,
    leaseSeconds: 24 * 60 * 60,
    cedarPolicy: WINE_SHOP_POLICY,
  };
}

function status(overrides: Partial<RelationshipStatus> = {}): RelationshipStatus {
  return {
    id: 7n,
    live: true,
    reason: "Live",
    state: "Active",
    owner: OWNER,
    renewer: null,
    agent: AGENT,
    shop: SHOP,
    facilitator: null,
    shopDomainHash: domainHash(DOMAIN),
    policyHash: policyHash(terms()),
    consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    tokenId: "EURR",
    decimals: 2,
    cap: CAP,
    spentThisPeriod: 1_800n,
    remaining: 4_200n,
    periodStart: new Date("2026-11-20T00:00:00Z"),
    periodEnd: new Date("2026-12-20T00:00:00Z"),
    leaseExpiry: LEASE_EXPIRY,
    now: new Date(),
    settledCount: 1n,
    totalSettled: 1_800n,
    ...overrides,
  };
}

function deps(initial: RelationshipStatus | null = status()): CoinAuthorityDeps & {
  set(next: RelationshipStatus | null): void;
} {
  let current = initial;
  return {
    set(next) {
      current = next;
    },
    async resolve() {
      return current;
    },
    async isAgentActive() {
      return true;
    },
    async loadTerms() {
      return terms();
    },
  };
}

function app(over: Partial<Parameters<typeof createApp>[0]> = {}) {
  return createApp({ shop, deps: deps(), secret: SECRET, ...over });
}

const token = () =>
  issueActionToken(SECRET, { relationshipId: 7n, agent: AGENT, shop: SHOP, leaseExpiry: LEASE_EXPIRY });

describe("the free routes", () => {
  it("serves the catalogue with each item's category", async () => {
    const res = await request(app()).get("/wine").expect(200);
    expect(res.body.items).toHaveLength(CATALOGUE.length);
    expect(res.body.items.map((i: { sku: string }) => i.sku)).toContain("wine-rioja-2021");
    // Prices are strings, so a PLT with many decimals cannot lose precision.
    expect(typeof res.body.items[0].price).toBe("string");
  });

  it("quotes an item with the Coin extra the policy will be judged on", async () => {
    const res = await request(app()).get("/quote/wine-rioja-2021").expect(200);
    // An exact amount in base units, not a fiat price: the on-chain cap is in
    // the same token, so converting through a rate would let the budget drift.
    expect(res.body.price).toEqual({ asset: "EURR", amount: "1800" });
    expect(res.body.payTo).toBe(SHOP);
    // Rule 7's window, deliberately a quarter of the spec's example.
    expect(res.body.maxTimeoutSeconds).toBe(15);
    expect(res.body.extra.coin.action).toBe("pay");
    expect(res.body.extra.coin.context.category).toBe("wine");
  });

  it("404s an unknown item", async () => {
    await request(app()).get("/quote/nope").expect(404);
  });
});

describe("the paid route", () => {
  it("says plainly that it cannot take money without a facilitator", async () => {
    // Better than pretending: this shop is not wired to x402 yet.
    const res = await request(app()).post("/orders").send({ sku: "wine-rioja-2021" }).expect(503);
    expect(res.body.error).toContain("COIN_FACILITATOR_API_KEY");
  });

  it("names every setting it needs, not the two a reader would guess", async () => {
    const res = await request(app()).post("/orders").send({ sku: "wine-rioja-2021" }).expect(503);
    // The recorder is the half nobody thinks of, and the half that makes a
    // cap meaningless if it is missing while money is moving.
    expect(res.body.error).toContain("COIN_SPEND_RECORDER_KEY_FILE");
    expect(res.body.error).toContain("COIN_SPEND_RECORDER_ACCOUNT");
    expect(res.body.checkYourself).toContain("/coin/settlement");
  });

  it("uses the shop's own sentence when it was given one", async () => {
    const res = await request(app({ settlementNote: "the key expired on Tuesday" }))
      .post("/orders")
      .send({ sku: "wine-rioja-2021" })
      .expect(503);
    expect(res.body.error).toBe("the key expired on Tuesday");
  });

  // The route x402 protects is `POST /orders/<sku>`, one per catalogue item,
  // so the item's category can travel in the payment requirements. Until
  // 8 December 2026 the only handler was `POST /orders` with the sku in the
  // body: an unpaid request got a correct 402 from the middleware, and a paid
  // one got 404 from the router. The payment succeeded and the order did not
  // exist. Nothing caught it, because no test ever completed a settlement.
  describe("the route the middleware actually protects", () => {
    const paid = () => app({ paymentMiddleware: (_req, _res, next) => next() });

    it("fulfils POST /orders/<sku>", async () => {
      const res = await request(paid()).post("/orders/wine-rioja-2021").send({}).expect(201);
      expect(res.body.ordered).toBe("wine-rioja-2021");
      expect(res.body.name).toBe("Rioja Reserva 2021");
    });

    it("still fulfils POST /orders with the sku in the body", async () => {
      const res = await request(paid()).post("/orders").send({ sku: "groc-coffee" }).expect(201);
      expect(res.body.ordered).toBe("groc-coffee");
    });

    it("answers 503 on the path form too when settlement is not configured", async () => {
      const res = await request(app()).post("/orders/wine-rioja-2021").send({}).expect(503);
      expect(res.body.checkYourself).toContain("/coin/settlement");
    });

    it("refuses an item that is not in the catalogue", async () => {
      await request(paid()).post("/orders/wine-not-a-thing").send({}).expect(400);
    });
  });
});

describe("non-payment routes — the 1:15 beat", () => {
  it("allows viewing orders, and shows what is left", async () => {
    const res = await request(app()).get("/orders").set("Authorization", `Bearer ${token()}`).expect(200);
    expect(res.body.orders).toHaveLength(1);
    expect(res.body.allowance.left).toBe("42.00 EURR");
    expect(res.body.allowance.of).toBe("60.00 EURR");
  });

  it("refuses changing the delivery address, before the handler runs", async () => {
    const res = await request(app())
      .post("/orders/ord_1/address")
      .set("Authorization", `Bearer ${token()}`)
      .send({ address: "somewhere else" })
      .expect(403);
    expect(res.body.refusal).toBe("policy_denied");
    expect(res.body.action).toBe("changeAddress");
    // The handler would have returned 500; the guard got there first.
    expect(res.body.error).toContain("changeAddress");
  });

  it("refuses a refund the same way", async () => {
    const res = await request(app())
      .post("/orders/ord_1/refund")
      .set("Authorization", `Bearer ${token()}`)
      .expect(403);
    expect(res.body.refusal).toBe("policy_denied");
  });

  it("asks for authentication when there is no token", async () => {
    const res = await request(app()).get("/orders").expect(401);
    expect(res.headers["www-authenticate"]).toContain("Bearer");
    expect(res.body.refusal).toBe("no_token");
  });

  it("refuses a token the shop did not sign", async () => {
    const forged = issueActionToken("a-different-secret-also-32-characters-long", {
      relationshipId: 7n,
      agent: AGENT,
      shop: SHOP,
      leaseExpiry: LEASE_EXPIRY,
    });
    const res = await request(app()).get("/orders").set("Authorization", `Bearer ${forged}`).expect(401);
    expect(res.body.refusal).toBe("bad_token");
  });

  it("stops honouring a token the moment the owner revokes — the 1:40 beat", async () => {
    const d = deps();
    const server = app({ deps: d });
    const t = token();

    await request(server).get("/orders").set("Authorization", `Bearer ${t}`).expect(200);

    // The owner taps Stop. The token is still unexpired.
    d.set(status({ live: false, reason: "RevokedByOwner", state: "Revoked" }));

    const res = await request(server).get("/orders").set("Authorization", `Bearer ${t}`).expect(403);
    expect(res.body.refusal).toBe("not_live");
    expect(res.body.error).toContain("withdrawn");
  });

  it("refuses once the lease lapses, with nobody acting — the 2:05 beat", async () => {
    const d = deps(status({ live: false, reason: "LeaseExpired" }));
    const res = await request(app({ deps: d })).get("/orders").set("Authorization", `Bearer ${token()}`).expect(403);
    expect(res.body.refusal).toBe("not_live");
    expect(res.body.error).toContain("lapsed");
  });
});

describe("the shop-side view of the coin", () => {
  it("reports what the shop believes about an agent's authority", async () => {
    const res = await request(app()).get(`/coin/relationship?agent=${AGENT}`).expect(200);
    expect(res.body.live).toBe(true);
    expect(res.body.spent).toBe("18.00 EURR");
    expect(res.body.left).toBe("42.00 EURR");
    expect(res.body.cap).toBe("60.00 EURR");
    expect(res.body.policyHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("404s an agent with no relationship", async () => {
    const res = await request(app({ deps: deps(null) })).get(`/coin/relationship?agent=${AGENT}`).expect(404);
    expect(res.body.error).toContain("no Coin relationship");
  });

  it("asks for an agent", async () => {
    await request(app()).get("/coin/relationship").expect(400);
  });

  it("never leaks configuration in a refusal", async () => {
    const res = await request(app()).get("/orders").expect(401);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });
});

describe("the out-of-scope item", () => {
  it("is inside the cap but not in an allowed category", () => {
    // So the demo can show a refusal that is about scope, not about money.
    const item = findItem("tech-decanter-pro");
    expect(item).toBeDefined();
    if (item === undefined) return;
    expect(item.price).toBeLessThan(CAP);
    const requirements = buildPaymentOption(shop, item);
    expect((requirements.extra as { coin: { context: { category: string } } }).coin.context.category).toBe(
      "electronics",
    );
  });
});

describe("the receipt routes", () => {
  const key = generateReceiptKey();
  const signer = signerFromPem(key.privateKeyPem);
  const verifier = verifierFromJwk(key.publicKeyJwk);

  function withReceipts(ephemeral: boolean) {
    const receipts = new ReceiptBook({
      signer,
      shop: shop.account,
      domain: shop.domain,
      network: shop.network,
      store: new InMemoryStore(10),
    });
    const app = createApp({
      shop,
      deps: deps(),
      secret: SECRET,
      receipts,
      ephemeralReceiptKey: ephemeral,
    });
    return { app, receipts };
  }

  it("publishes the public key and nothing more", async () => {
    const { app, receipts } = withReceipts(false);
    const response = await request(app).get("/coin/receipt-key").expect(200);
    expect(response.body.keyId).toBe(receipts.keyId);
    expect(response.body.algorithm).toBe("EdDSA");
    expect(response.body.publicKey).toEqual(key.publicKeyJwk);
    expect(response.body.ephemeral).toBe(false);
    expect(JSON.stringify(response.body)).not.toContain("PRIVATE");
  });

  it("says when its key dies with the process, rather than letting it be a mystery", async () => {
    const { app } = withReceipts(true);
    const response = await request(app).get("/coin/receipt-key").expect(200);
    expect(response.body.ephemeral).toBe(true);
    expect(response.body.note).toContain("WINE_SHOP_RECEIPT_KEY");
  });

  it("serves receipts that verify against the published key", async () => {
    const { app, receipts } = withReceipts(false);
    const offer = receipts.offer({
      resource: `https://${shop.domain}/orders`,
      asset: "EURR",
      decimals: 2,
      amount: 1_800n,
      description: "Rioja Reserva 2021",
    });
    receipts.receipt({
      offerDigest: offer.digest,
      relationshipId: 7n,
      agent: AGENT,
      owner: OWNER,
      resource: `https://${shop.domain}/orders`,
      action: "pay",
      asset: "EURR",
      decimals: 2,
      amount: 1_800n,
      remaining: 4_200n,
      cap: 6_000n,
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
      policyHash: "b".repeat(64),
      settlementTx: "a".repeat(64),
      recordTx: null,
    });

    const response = await request(app).get("/coin/receipts").expect(200);
    expect(response.body.count).toBe(1);
    const result = verifyReceipt(verifier, response.body.receipts[0].artifact);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.coin.offerDigest).toBe(offer.digest);
  });

  it("filters by agent, so one agent's history is not another's", async () => {
    const { app, receipts } = withReceipts(false);
    for (const agent of [AGENT, OWNER]) {
      const offer = receipts.offer({
        resource: `https://${shop.domain}/orders`,
        asset: "EURR",
        decimals: 2,
        amount: 900n,
        description: "Olive oil",
      });
      receipts.receipt({
        offerDigest: offer.digest,
        relationshipId: 7n,
        agent,
        owner: OWNER,
        resource: `https://${shop.domain}/orders`,
        action: "pay",
        asset: "EURR",
        decimals: 2,
        amount: 900n,
        remaining: 5_100n,
        cap: 6_000n,
        periodEnd: new Date("2026-12-31T00:00:00.000Z"),
        policyHash: "b".repeat(64),
        settlementTx: "a".repeat(64),
        recordTx: null,
      });
    }
    const all = await request(app).get("/coin/receipts").expect(200);
    expect(all.body.count).toBe(2);
    const mine = await request(app).get(`/coin/receipts?agent=${AGENT}`).expect(200);
    expect(mine.body.count).toBe(1);
    expect(mine.body.receipts[0].payload.payer).toBe(AGENT);
  });

  it("serves a did:web document a stranger can resolve the key from", async () => {
    // The reason this path and not a Coin-specific one: upstream's extension
    // names did:web as a signer-authorization mechanism, and did:web resolves
    // here. A verifier that has never heard of Coin can check these receipts.
    const { app, receipts } = withReceipts(false);
    const response = await request(app).get("/.well-known/did.json").expect(200);

    expect(response.body.id).toBe(`did:web:${shop.domain}`);
    const kid = `did:web:${shop.domain}#coin-receipts-${receipts.keyId}`;
    expect(response.body.assertionMethod).toEqual([kid]);
    expect(resolveKid(response.body, kid, shop.domain)).toEqual(receipts.publicKey.jwk);
    expect(JSON.stringify(response.body)).not.toContain("PRIVATE");
  });

  it("names the same key in the document and in the receipts it signs", async () => {
    const { app, receipts } = withReceipts(false);
    const document = (await request(app).get("/.well-known/did.json").expect(200)).body;
    const offer = receipts.offer({
      resource: `https://${shop.domain}/orders`,
      asset: "EURR",
      decimals: 2,
      amount: 1_800n,
      description: "Rioja Reserva 2021",
    });

    const claimed = claimedKid(offer.artifact.signature);
    expect(claimed).not.toBeNull();
    if (claimed === null) return;
    // Resolved out of the served document, then used to verify. This is the
    // whole chain a third party walks, with no Coin-specific knowledge beyond
    // which domain to ask.
    const jwk = resolveKid(document, claimed.kid, claimed.domain);
    expect(jwk).not.toBeNull();
    if (jwk === null) return;
    expect(verifyOffer(verifierFromJwk(jwk), offer.artifact).ok).toBe(true);
  });

  it("serves no receipt route when the shop signs nothing", async () => {
    const app = createApp({ shop, deps: deps(), secret: SECRET });
    await request(app).get("/coin/receipt-key").expect(404);
    await request(app).get("/coin/receipts").expect(404);
    await request(app).get("/.well-known/did.json").expect(404);
  });
});

describe("the standing route", () => {
  const mine = generateReceiptKey();
  const other = generateReceiptKey();

  function build() {
    const receipts = new ReceiptBook({
      signer: signerFromPem(mine.privateKeyPem),
      shop: shop.account,
      domain: shop.domain,
      network: shop.network,
      store: new InMemoryStore(10),
    });
    const theirs = new ReceiptBook({
      signer: signerFromPem(other.privateKeyPem),
      shop: "panaderia-account",
      domain: "panaderia.example",
      network: shop.network,
      store: new InMemoryStore(10),
    });
    const app = createApp({
      shop,
      deps: deps(),
      secret: SECRET,
      receipts,
      knownShopKeys: new Map([["panaderia.example", other.publicKeyJwk]]),
    });
    return { app, receipts, theirs };
  }

  function receiptFrom(book: ReceiptBook, at: Date, tx: string) {
    const offer = book.offer({
      resource: "https://example/orders",
      asset: "EURR",
      decimals: 2,
      amount: 900n,
      description: "Olive oil",
    });
    return book.receipt({
      offerDigest: offer.digest,
      relationshipId: 7n,
      agent: AGENT,
      owner: OWNER,
      resource: `https://${shop.domain}/orders`,
      action: "pay",
      asset: "EURR",
      decimals: 2,
      amount: 900n,
      remaining: 5_100n,
      cap: 6_000n,
      periodEnd: new Date("2026-12-31T00:00:00.000Z"),
      policyHash: "b".repeat(64),
      settlementTx: tx,
      recordTx: null,
      issuedAt: at,
    });
  }

  it("asks for the agent before anything else", async () => {
    const { app } = build();
    await request(app).post("/coin/standing").send({ receipts: [] }).expect(400);
  });

  it("reads an agent that shows nothing as unknown", async () => {
    const { app } = build();
    const response = await request(app).post("/coin/standing").send({ agent: AGENT }).expect(200);
    expect(response.body.reading).toBe("unknown");
    expect(response.body.signals).toContain("no_evidence");
  });

  it("tells the shop when the only evidence is its own", async () => {
    const { app, receipts } = build();
    const a = receiptFrom(receipts, new Date("2026-12-01T09:00:00Z"), "tx-1");
    const b = receiptFrom(receipts, new Date("2026-12-05T09:00:00Z"), "tx-2");
    const response = await request(app)
      .post("/coin/standing")
      .send({
        agent: AGENT,
        receipts: [
          { artifact: a.artifact, domain: shop.domain },
          { artifact: b.artifact, domain: shop.domain },
        ],
      })
      .expect(200);

    expect(response.body.verified).toBe(2);
    expect(response.body.signals).toContain("only_my_own_receipts");
    expect(response.body.reading).toBe("thin");
  });

  it("reads two shops over time as established", async () => {
    const { app, receipts, theirs } = build();
    const a = receiptFrom(receipts, new Date("2026-12-01T09:00:00Z"), "tx-1");
    const b = receiptFrom(theirs, new Date("2026-12-05T09:00:00Z"), "tx-2");
    const response = await request(app)
      .post("/coin/standing")
      .send({
        agent: AGENT,
        receipts: [
          { artifact: a.artifact, domain: shop.domain },
          { artifact: b.artifact, domain: "panaderia.example" },
        ],
      })
      .expect(200);

    expect(response.body.verified).toBe(2);
    expect(response.body.reading).toBe("established");
    expect(response.body.settled).toEqual({ EURR: "1800" });
  });

  it("discards a receipt from a shop whose key it does not hold", async () => {
    const stranger = new ReceiptBook({
      signer: signerFromPem(generateReceiptKey().privateKeyPem),
      shop: "stranger-account",
      domain: "stranger.example",
      network: shop.network,
      store: new InMemoryStore(10),
    });
    const { app } = build();
    const a = receiptFrom(stranger, new Date("2026-12-01T09:00:00Z"), "tx-9");
    const response = await request(app)
      .post("/coin/standing")
      .send({ agent: AGENT, receipts: [{ artifact: a.artifact, domain: "stranger.example" }] })
      .expect(200);

    expect(response.body.verified).toBe(0);
    expect(response.body.rejected[0].reason).toBe("no_key_for_domain");
  });

  it("ignores junk in the receipts array instead of failing the request", async () => {
    const { app } = build();
    const response = await request(app)
      .post("/coin/standing")
      .send({ agent: AGENT, receipts: [null, 7, "x", {}, { domain: "a.example" }] })
      .expect(200);
    expect(response.body.verified).toBe(0);
    expect(response.body.reading).toBe("unknown");
  });

  it("is not served at all by a shop that signs nothing", async () => {
    const app = createApp({ shop, deps: deps(), secret: SECRET });
    await request(app).post("/coin/standing").send({ agent: AGENT }).expect(404);
  });
});

/**
 * The demo console, and the endpoint it is built on.
 *
 * These exist because the console is the thing a judge will actually press,
 * and a demo surface that quietly disagrees with the payment path is worse
 * than no demo surface. Finding 31 was exactly that: a second copy of the
 * wiring that nobody ran.
 */
describe("the demo console", () => {
  const AGENT_Q = `?agent=${AGENT}`;

  it("serves a page naming the contract, the relationship and the agent", async () => {
    const res = await request(
      app({ contractAddress: "13270,0", relationshipId: "5", demoAgent: AGENT }),
    ).get("/coin/console");
    expect(res.status).toBe(200);
    expect(res.text).toContain("13270,0");
    expect(res.text).toContain("Press them in order.");
    // The agent is what makes every beat a button rather than a URL to assemble.
    expect(res.text).toContain("/coin/would-you-allow/");
  });

  it("allows an order inside the cap and inside the policy", async () => {
    const res = await request(app()).get(`/coin/would-you-allow/wine-rioja-2021${AGENT_Q}`);
    expect(res.status).toBe(200);
    expect(res.body.verdict.allowed).toBe(true);
    expect(res.body.reads.cap.wouldFit).toBe(true);
    expect(res.body.reads.policy.allowed).toBe(true);
  });

  it("names rule 10.7 when the order is over the cap", async () => {
    const res = await request(app()).get(`/coin/would-you-allow/wine-cellar-lot${AGENT_Q}`);
    expect(res.body.verdict.allowed).toBe(false);
    expect(res.body.verdict.rule).toBe("10.7");
    expect(res.body.reads.cap.wouldFit).toBe(false);
  });

  it("names rule 10.9 when the category is outside the policy", async () => {
    const res = await request(app()).get(`/coin/would-you-allow/tech-decanter-pro${AGENT_Q}`);
    expect(res.body.verdict.allowed).toBe(false);
    expect(res.body.verdict.rule).toBe("10.9");
    expect(res.body.reads.policy.allowed).toBe(false);
    // The cap is reported even though the policy is what refused, so a viewer
    // can see that money was never the question.
    expect(res.body.reads.cap.wouldFit).toBe(true);
  });

  it("still reports what the other rules read when an earlier rule refuses", async () => {
    // The registry disagreeing is rule 10.6, which short-circuits before the
    // cap and the policy are consulted. Their facts must survive it, or three
    // different orders all read as the same refusal.
    const d = deps();
    const over = createApp({
      shop,
      secret: SECRET,
      deps: { ...d, isAgentActive: async () => false },
    });
    const res = await request(over).get(`/coin/would-you-allow/wine-cellar-lot${AGENT_Q}`);
    expect(res.body.verdict.rule).toBe("10.6");
    expect(res.body.reads.cap.wouldFit).toBe(false);
    expect(res.body.reads.policy.allowed).toBe(true);
    expect(res.body.reads.registry).toMatch(/does not agree/);
  });

  it("asks for an agent rather than guessing one", async () => {
    const res = await request(app()).get("/coin/would-you-allow/wine-rioja-2021");
    expect(res.status).toBe(400);
  });

  it("404s an item that does not exist", async () => {
    const res = await request(app()).get(`/coin/would-you-allow/not-a-thing${AGENT_Q}`);
    expect(res.status).toBe(404);
  });
});

/**
 * The landing page.
 *
 * `/` used to be the merchant's dashboard, which answered none of a stranger's
 * questions. These assert the three things that must be true of a front door:
 * it names the project, it routes to all three surfaces, and it does not link
 * to an explorer transaction it does not have.
 */
describe("the landing page", () => {
  it("names the project rather than the demo shop", async () => {
    const res = await request(app()).get("/");
    expect(res.status).toBe(200);
    expect(res.text).toContain("Coin");
    expect(res.text).toContain("Let the agent spend.");
  });

  it("routes to all three surfaces", async () => {
    const res = await request(app()).get("/");
    for (const href of ['href="/coin/console"', 'href="/shop"', 'href="/owner"']) {
      expect(res.text).toContain(href);
    }
  });

  it("links no explorer transaction when it has no hashes", async () => {
    const res = await request(app()).get("/");
    expect(res.text).not.toContain("ccdscan.io/transactions");
  });

  it("links one explorer transaction per hash it is given", async () => {
    const hash = "a".repeat(64);
    const res = await request(app({ tx: { overCapRefusal: hash } })).get("/");
    expect(res.text).toContain(`dhash=${hash}`);
  });

  it("still serves the merchant dashboard, at /shop", async () => {
    const res = await request(app({ contractAddress: "13270,0" })).get("/shop");
    expect(res.status).toBe(200);
    expect(res.text).toContain("This shop checks the tenth rule.");
  });
});

/**
 * `/deck`.
 *
 * A link that goes in a submission form has to work on the first click from a
 * stranger, so these check the two ways out of the page rather than its prose.
 */
describe("the deck page", () => {
  it("offers the deck to read now and to keep", async () => {
    const res = await request(app()).get("/deck");
    expect(res.status).toBe(200);
    expect(res.text).toContain("view.officeapps.live.com");
    expect(res.text).toContain("/raw/main/deck/Coin-deck.pptx");
  });

  it("points the viewer at the public copy, url-encoded", async () => {
    const res = await request(app()).get("/deck");
    expect(res.text).toContain(
      encodeURIComponent("https://github.com/Demiladepy/Coin/raw/main/deck/Coin-deck.pptx"),
    );
  });
});

describe("the one button that spends money", () => {
  // The public deployment holds no key, so it cannot settle. Offering a button
  // that always fails would be worse than offering none: a judge pressing it
  // learns that the project is broken rather than that this copy is read-only.
  it("offers no payment button to a shop that cannot sign", async () => {
    const res = await request(app()).get("/coin/console").expect(200);
    expect(res.text).not.toContain("/coin/demo-pay");
  });

  it("offers one to a shop that can, and mounts the route it names", async () => {
    const payHandler = (_req: unknown, res: { json(body: unknown): unknown }) => {
      res.json({ ran: true });
    };
    const shopWithKey = app({ payHandler: payHandler as never });

    const page = await request(shopWithKey).get("/coin/console").expect(200);
    expect(page.text).toContain("/coin/demo-pay");

    const ran = await request(shopWithKey).post("/coin/demo-pay").expect(200);
    expect(ran.body).toEqual({ ran: true });
  });
});

describe("the terms document, while the process is running", () => {
  // The recording this test exists for. The shop was started, then
  // `scripts/anchor-consent.mjs` replaced the relationship and rewrote
  // docs/terms.json, and the running process went on reproducing a policy
  // hash the chain had stopped committing to. Every beat refused with
  // `policy_hash_mismatch`, correctly, which is the worst way to be right.
  it("is re-read when the file under it changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "coin-terms-"));
    const path = join(dir, "terms.json");
    writeFileSync(path, JSON.stringify({ shop: { domain: "first.example" } }));
    const current = termsReloader(path);
    expect((current() as unknown as { shop: { domain: string } }).shop.domain).toBe("first.example");
    expect((current() as unknown as { shop: { domain: string } }).shop.domain).toBe("first.example");

    writeFileSync(path, JSON.stringify({ shop: { domain: "second.example" } }));
    // mtime resolution is coarse enough on some filesystems to make a write
    // inside the same second invisible. Move it by hand rather than racing.
    const later = new Date(Date.now() + 4000);
    utimesSync(path, later, later);
    expect((current() as unknown as { shop: { domain: string } }).shop.domain).toBe("second.example");
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("the owner's dashboard, from a shop running on a laptop", () => {
  // Vercel rewrites /owner to the built single-page app. A shop started with
  // `node dist/live-main.js` has no such rewrite, so the footer link that
  // works in production answered "no such route" in a demo recording.
  it("sends the reader to the deployed one rather than nowhere", async () => {
    const res = await request(app()).get("/owner").expect(302);
    expect(res.headers["location"]).toBe("https://coin-concordium.vercel.app/owner");
  });
});

