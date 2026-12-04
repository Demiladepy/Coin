import type { RelationshipStatus } from "@coin/authority";
import {
  InMemoryStore,
  type PublicKeyJwk,
  ReceiptBook,
  didWebDocument,
  didWebKid,
  generateReceiptKey,
  signerFromPem,
} from "@coin/receipts";
import { describe, expect, it } from "vitest";
import {
  HttpsKeyDirectory,
  PinnedKeyDirectory,
  type PresentedReceipt,
  assess,
  isPlausibleDomain,
} from "../src/index.js";

const AGENT = "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE";
const OTHER_AGENT = "2yWkbp92JL9LYVmxgP1QfTDsJs9sMLAWJBYMy8md3SQz5ErzEd";
const OWNER = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";
const NOW = new Date("2026-12-10T12:00:00.000Z");
const NETWORK = "ccd:4221332d34e1694168c2a0c0b3fd0f27";

interface Shop {
  readonly domain: string;
  readonly account: string;
  readonly jwk: PublicKeyJwk;
  readonly book: ReceiptBook;
}

let accountSeed = 0;
function shop(domain: string): Shop {
  const key = generateReceiptKey();
  accountSeed += 1;
  const account = `account-${accountSeed}-${domain}`;
  return {
    domain,
    account,
    jwk: key.publicKeyJwk,
    book: new ReceiptBook({
      signer: signerFromPem(key.privateKeyPem),
      shop: account,
      domain,
      network: NETWORK,
      store: new InMemoryStore(),
    }),
  };
}

function sale(
  s: Shop,
  options: { at: Date; amount?: bigint; agent?: string; settlementTx?: string; asset?: string },
): PresentedReceipt {
  const offer = s.book.offer({
    resource: `https://${s.domain}/orders`,
    asset: options.asset ?? "CCD",
    decimals: 6,
    amount: options.amount ?? 18_000_000n,
    description: "A purchase",
  });
  const { artifact } = s.book.receipt({
    offerDigest: offer.digest,
    relationshipId: 7n,
    agent: options.agent ?? AGENT,
    owner: OWNER,
    resource: `https://${s.domain}/orders`,
    action: "pay",
    asset: options.asset ?? "CCD",
    decimals: 6,
    amount: options.amount ?? 18_000_000n,
    remaining: 42_000_000n,
    cap: 60_000_000n,
    periodEnd: new Date("2027-01-01T00:00:00.000Z"),
    policyHash: "b".repeat(64),
    settlementTx: options.settlementTx ?? `${s.domain}-${options.at.toISOString()}`,
    recordTx: null,
    issuedAt: options.at,
  });
  return { artifact, domain: s.domain };
}

function directory(...shops: Shop[]): PinnedKeyDirectory {
  return new PinnedKeyDirectory(new Map(shops.map((s) => [s.domain, s.jwk])));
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
    shop: "shop",
    facilitator: null,
    shopDomainHash: "a".repeat(64),
    policyHash: "b".repeat(64),
    consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    tokenId: "CCD",
    decimals: 6,
    cap: 60_000_000n,
    spentThisPeriod: 18_000_000n,
    remaining: 42_000_000n,
    periodStart: NOW,
    periodEnd: new Date("2027-01-01T00:00:00.000Z"),
    leaseExpiry: new Date(NOW.getTime() + 86_400_000),
    now: NOW,
    settledCount: 1n,
    totalSettled: 18_000_000n,
    ...overrides,
  };
}

describe("assess", () => {
  it("knows nothing about an agent that shows nothing", async () => {
    const standing = await assess({ agent: AGENT, presented: [], keys: directory(), now: NOW });
    expect(standing.reading).toBe("unknown");
    expect(standing.verified).toBe(0);
    expect(standing.signals).toContain("no_evidence");
    expect(standing.because[0]).toContain("nothing to go on");
  });

  it("counts a verified receipt and totals by asset", async () => {
    const vinoteca = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [
        sale(vinoteca, { at: new Date("2026-12-01T10:00:00Z"), amount: 18_000_000n }),
        sale(vinoteca, { at: new Date("2026-12-02T10:00:00Z"), amount: 2_000_000n }),
      ],
      keys: directory(vinoteca),
      now: NOW,
    });

    expect(standing.verified).toBe(2);
    expect(standing.settled).toEqual({ CCD: "20000000" });
    expect(standing.shops).toHaveLength(1);
    expect(standing.shops[0]?.receipts).toBe(2);
    expect(standing.first).toBe("2026-12-01T10:00:00.000Z");
    expect(standing.last).toBe("2026-12-02T10:00:00.000Z");
  });

  it("keeps two assets apart rather than adding them", async () => {
    const s = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [
        sale(s, { at: new Date("2026-12-01T10:00:00Z"), amount: 1_000n, asset: "EURR" }),
        sale(s, { at: new Date("2026-12-02T10:00:00Z"), amount: 5n, asset: "CCD" }),
      ],
      keys: directory(s),
      now: NOW,
    });
    expect(standing.settled).toEqual({ CCD: "5", EURR: "1000" });
  });

  it("is established only with more than one shop over more than a day", async () => {
    const a = shop("vinoteca.example");
    const b = shop("panaderia.example");

    const sameDay = await assess({
      agent: AGENT,
      presented: [
        sale(a, { at: new Date("2026-12-01T09:00:00Z") }),
        sale(b, { at: new Date("2026-12-01T18:00:00Z") }),
      ],
      keys: directory(a, b),
      now: NOW,
    });
    expect(sameDay.reading).toBe("thin");
    expect(sameDay.signals).toContain("all_within_a_day");

    const overTime = await assess({
      agent: AGENT,
      presented: [
        sale(a, { at: new Date("2026-12-01T09:00:00Z") }),
        sale(b, { at: new Date("2026-12-05T18:00:00Z") }),
      ],
      keys: directory(a, b),
      now: NOW,
    });
    expect(overTime.reading).toBe("established");
    expect(overTime.signals).not.toContain("single_shop");
  });

  it("stays thin on one shop, however many receipts", async () => {
    const a = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [1, 2, 3, 4, 5, 6].map((day) =>
        sale(a, { at: new Date(`2026-12-0${day}T09:00:00Z`) }),
      ),
      keys: directory(a),
      now: NOW,
    });
    expect(standing.verified).toBe(6);
    expect(standing.reading).toBe("thin");
    expect(standing.signals).toContain("single_shop");
  });

  it("tells a shop when the only evidence is its own", async () => {
    const mine = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [
        sale(mine, { at: new Date("2026-12-01T09:00:00Z") }),
        sale(mine, { at: new Date("2026-12-05T09:00:00Z") }),
      ],
      keys: directory(mine),
      askingDomain: "vinoteca.example",
      now: NOW,
    });
    expect(standing.signals).toContain("only_my_own_receipts");
    expect(standing.because.join(" ")).toContain("did not already know");
  });

  it("discards a receipt it has no key for", async () => {
    const unknown = shop("nobody.example");
    const standing = await assess({
      agent: AGENT,
      presented: [sale(unknown, { at: NOW })],
      keys: directory(),
      now: NOW,
    });
    expect(standing.verified).toBe(0);
    expect(standing.rejected[0]?.reason).toBe("no_key_for_domain");
    expect(standing.signals).toContain("unverifiable_claims");
  });

  it("discards a receipt signed by the wrong key", async () => {
    const real = shop("vinoteca.example");
    const impostor = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [sale(impostor, { at: NOW })],
      // The directory holds the real shop's key under that domain.
      keys: new PinnedKeyDirectory(new Map([["vinoteca.example", real.jwk]])),
      now: NOW,
    });
    expect(standing.verified).toBe(0);
    expect(standing.rejected[0]?.reason).toBe("bad_signature");
  });

  it("discards another agent's history", async () => {
    const a = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [sale(a, { at: NOW, agent: OTHER_AGENT })],
      keys: directory(a),
      now: NOW,
    });
    expect(standing.verified).toBe(0);
    expect(standing.rejected[0]?.reason).toBe("wrong_agent");
  });

  it("discards a receipt presented under a domain it does not claim", async () => {
    const a = shop("vinoteca.example");
    const presented = sale(a, { at: NOW });
    const standing = await assess({
      agent: AGENT,
      // Same key, different claimed domain. The document still says vinoteca.
      presented: [{ artifact: presented.artifact, domain: "famous.example" }],
      keys: new PinnedKeyDirectory(new Map([["famous.example", a.jwk]])),
      now: NOW,
    });
    expect(standing.verified).toBe(0);
    expect(standing.rejected[0]?.reason).toBe("domain_mismatch");
  });

  it("counts one settlement once, however many copies are shown", async () => {
    const a = shop("vinoteca.example");
    const one = sale(a, { at: NOW, settlementTx: "tx-1" });
    const standing = await assess({
      agent: AGENT,
      presented: [one, one, { artifact: { ...one.artifact }, domain: a.domain }],
      keys: directory(a),
      now: NOW,
    });
    expect(standing.verified).toBe(1);
    expect(standing.rejected).toHaveLength(2);
    expect(standing.rejected.every((r) => r.reason === "duplicate")).toBe(true);
  });

  it("drops a disputed settlement and stays thin because of it", async () => {
    const a = shop("vinoteca.example");
    const b = shop("panaderia.example");
    const standing = await assess({
      agent: AGENT,
      presented: [
        sale(a, { at: new Date("2026-12-01T09:00:00Z"), settlementTx: "tx-good" }),
        sale(b, { at: new Date("2026-12-05T09:00:00Z"), settlementTx: "tx-bad" }),
      ],
      keys: directory(a, b),
      disputed: new Set(["tx-bad"]),
      now: NOW,
    });
    expect(standing.verified).toBe(1);
    expect(standing.signals).toContain("disputed_receipts");
    expect(standing.reading).toBe("thin");
  });

  it("reads the chain itself and reports what it found", async () => {
    const a = shop("vinoteca.example");
    const asked: string[] = [];
    const standing = await assess({
      agent: AGENT,
      presented: [sale(a, { at: NOW })],
      keys: directory(a),
      resolve: async (agent, shopAccount) => {
        asked.push(`${agent}|${shopAccount}`);
        return status({ shop: shopAccount });
      },
      now: NOW,
    });
    expect(asked).toEqual([`${AGENT}|${a.account}`]);
    expect(standing.shops[0]?.relationship).toEqual({ id: "7", state: "Active", live: true });
    expect(standing.signals).not.toContain("no_live_relationship");
  });

  it("treats a missing relationship as a signal, not as a forgery", async () => {
    const a = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [sale(a, { at: NOW })],
      keys: directory(a),
      resolve: async () => null,
      now: NOW,
    });
    expect(standing.verified).toBe(1);
    expect(standing.signals).toContain("receipt_without_relationship");
    expect(standing.because.join(" ")).toContain("revoked");
  });

  it("says when nothing is live, even where receipts verified", async () => {
    const a = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [sale(a, { at: NOW })],
      keys: directory(a),
      resolve: async (_agent, shopAccount) =>
        status({ shop: shopAccount, live: false, state: "Revoked", reason: "RevokedByOwner" }),
      now: NOW,
    });
    expect(standing.signals).toContain("no_live_relationship");
    expect(standing.shops[0]?.relationship?.state).toBe("Revoked");
  });

  it("survives a directory that throws and a node that throws", async () => {
    const a = shop("vinoteca.example");
    const standing = await assess({
      agent: AGENT,
      presented: [sale(a, { at: NOW })],
      keys: {
        async resolve() {
          throw new Error("DNS on fire");
        },
      },
      resolve: async () => {
        throw new Error("node unreachable");
      },
      now: NOW,
    });
    expect(standing.reading).toBe("unknown");
    expect(standing.rejected[0]?.reason).toBe("no_key_for_domain");
  });

  it("dates its reading, because a cached standing should show its age", async () => {
    const standing = await assess({ agent: AGENT, presented: [], keys: directory(), now: NOW });
    expect(standing.because[standing.because.length - 1]).toBe(`Read at ${NOW.toISOString()}.`);
  });
});

describe("isPlausibleDomain", () => {
  it("accepts ordinary domains", () => {
    expect(isPlausibleDomain("vinoteca.example")).toBe(true);
    expect(isPlausibleDomain("shop.co.uk")).toBe(true);
  });

  it("refuses anything that could escape a URL", () => {
    for (const bad of [
      "evil.test/../..",
      "user@evil.test",
      "evil.test:8080",
      "localhost",
      "",
      "-evil.test",
      "evil.test/path",
      "http://evil.test",
      "Evil.Test",
    ]) {
      expect(isPlausibleDomain(bad)).toBe(false);
    }
  });
});

describe("HttpsKeyDirectory", () => {
  const key = generateReceiptKey();
  const jwk: PublicKeyJwk = key.publicKeyJwk;
  const DOMAIN = "vinoteca.example";
  const kid = didWebKid(DOMAIN, key.keyId);
  const document = didWebDocument(DOMAIN, jwk);

  it("resolves a shop's did:web at the well-known path", async () => {
    const calls: string[] = [];
    const directory = new HttpsKeyDirectory({
      fetch: async (url) => {
        calls.push(String(url));
        return new Response(JSON.stringify(document), { status: 200 });
      },
    });
    expect(await directory.resolve(DOMAIN, kid)).toEqual(jwk);
    expect(calls).toEqual([`https://${DOMAIN}/.well-known/did.json`]);
  });

  it("caches an answer rather than asking per receipt", async () => {
    let calls = 0;
    const directory = new HttpsKeyDirectory({
      fetch: async () => {
        calls += 1;
        return new Response(JSON.stringify(document), { status: 200 });
      },
    });
    await directory.resolve(DOMAIN, kid);
    await directory.resolve(DOMAIN, kid);
    expect(calls).toBe(1);
  });

  it("asks again for a key id it has not seen, so a rotation is not a forgery", async () => {
    // Keyed by domain alone, the cache would answer for the new kid with the
    // old key, and every receipt signed by the new one would look forged.
    let calls = 0;
    const rotated = generateReceiptKey();
    const directory = new HttpsKeyDirectory({
      fetch: async () => {
        calls += 1;
        return new Response(JSON.stringify(didWebDocument(DOMAIN, rotated.publicKeyJwk)), {
          status: 200,
        });
      },
    });
    await directory.resolve(DOMAIN, kid);
    expect(await directory.resolve(DOMAIN, didWebKid(DOMAIN, rotated.keyId))).toEqual(
      rotated.publicKeyJwk,
    );
    expect(calls).toBe(2);
  });

  it("never fetches a domain that could escape the URL", async () => {
    let calls = 0;
    const directory = new HttpsKeyDirectory({
      fetch: async () => {
        calls += 1;
        return new Response("{}", { status: 200 });
      },
    });
    expect(await directory.resolve("evil.test/../../admin", kid)).toBeNull();
    expect(calls).toBe(0);
  });

  it("returns null on a bad status, bad JSON, or a document that authorizes nothing", async () => {
    const bad = [
      new Response("{}", { status: 404 }),
      new Response("not json", { status: 200 }),
      // A document for another domain, served here.
      new Response(JSON.stringify(didWebDocument("panaderia.example", jwk)), { status: 200 }),
      // The key published, but not authorized to make statements.
      new Response(JSON.stringify({ ...document, assertionMethod: [] }), { status: 200 }),
    ];
    for (const response of bad) {
      const directory = new HttpsKeyDirectory({ fetch: async () => response });
      expect(await directory.resolve(DOMAIN, kid)).toBeNull();
    }
  });

  it("returns null when the fetch itself fails", async () => {
    const directory = new HttpsKeyDirectory({
      fetch: async () => {
        throw new Error("network down");
      },
    });
    expect(await directory.resolve(DOMAIN, kid)).toBeNull();
  });
});
