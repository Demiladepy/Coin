import { describe, expect, it } from "vitest";
import {
  canonicalize as upstreamCanonicalize,
  extractJWSHeader,
  extractOfferPayload,
  extractReceiptPayload,
  verifyOfferSignatureJWS,
  verifyReceiptSignatureJWS,
} from "@x402/extensions/offer-receipt";
import {
  InMemoryStore,
  ReceiptBook,
  canonicalize,
  generateReceiptKey,
  signerFromPem,
} from "../src/index.js";

/**
 * # Interop, checked rather than claimed
 *
 * Coin's offers and receipts are not Coin's format. They are
 * `extension-offer-and-receipt`, which x402 already specified and already
 * ships an implementation of in `@x402/extensions`. Saying so in a spec
 * document is cheap. These tests make upstream's own verifier say it.
 *
 * Every assertion here runs upstream code over documents this repository
 * signed: their canonicalizer over our payloads, their JWS verifier over our
 * signatures, their payload extractors over our bytes. If Coin drifts from the
 * extension, this file is where it fails.
 */

const SHOP = "2y57FyMyqAfY7X1SuSWJ5VMt1Z3ZgxbKt9w5mGoTwqA7YcpbXr";
const AGENT = "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE";
const OWNER = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";
const DOMAIN = "vinoteca.example";
const NETWORK = "ccd:4221332d34e1694168c2a0c0b3fd0f27";
const RESOURCE = `https://${DOMAIN}/orders`;

const key = generateReceiptKey();
const signer = signerFromPem(key.privateKeyPem);

function book(): ReceiptBook {
  return new ReceiptBook({
    signer,
    shop: SHOP,
    domain: DOMAIN,
    network: NETWORK,
    store: new InMemoryStore(),
  });
}

function anOffer() {
  return book().offer({
    resource: RESOURCE,
    asset: "EURR",
    decimals: 2,
    amount: 1800n,
    description: "Two bottles, Carignan 2021",
  });
}

function aReceipt(offerDigest: string | null) {
  return book().receipt({
    offerDigest,
    relationshipId: 7n,
    agent: AGENT,
    owner: OWNER,
    resource: RESOURCE,
    action: "pay",
    asset: "EURR",
    decimals: 2,
    amount: 1800n,
    remaining: 4200n,
    cap: 6000n,
    periodEnd: new Date("2026-12-20T00:00:00.000Z"),
    policyHash: "b".repeat(64),
    settlementTx: "a".repeat(64),
    recordTx: "c".repeat(64),
  });
}

describe("the canonicalization is the same canonicalization", () => {
  // JCS, RFC 8785. Two independent implementations of a canonical form that
  // disagree would mean a digest is not a name, which is the one thing
  // `offerDigest` depends on.
  it("agrees with upstream's JCS on an offer payload", () => {
    const { payload } = anOffer();
    expect(canonicalize(payload as never)).toBe(upstreamCanonicalize(payload));
  });

  it("agrees with upstream's JCS on a receipt payload, nested member and all", () => {
    const { payload } = aReceipt(null);
    expect(canonicalize(payload as never)).toBe(upstreamCanonicalize(payload));
  });
});

describe("upstream's verifier accepts what this repository signs", () => {
  it("verifies our offer and reads its own fields out of it", async () => {
    const { artifact, payload } = anOffer();

    const verified = await verifyOfferSignatureJWS(
      artifact as never,
      key.publicKeyJwk as never,
    );

    // Upstream's own required fields (§4.2), read by upstream's own code.
    expect(verified.version).toBe(1);
    expect(verified.resourceUrl).toBe(RESOURCE);
    expect(verified.scheme).toBe("exact");
    expect(verified.network).toBe(NETWORK);
    expect(verified.asset).toBe("EURR");
    expect(verified.payTo).toBe(SHOP);
    expect(verified.amount).toBe("1800");
    expect(verified.validUntil).toBe(payload.validUntil);
  });

  it("verifies our receipt and reads its own fields out of it", async () => {
    const { artifact } = aReceipt("d".repeat(64));

    const verified = await verifyReceiptSignatureJWS(
      artifact as never,
      key.publicKeyJwk as never,
    );

    expect(verified.version).toBe(1);
    expect(verified.network).toBe(NETWORK);
    expect(verified.resourceUrl).toBe(RESOURCE);
    expect(verified.payer).toBe(AGENT);
    expect(verified.transaction).toBe("a".repeat(64));
    expect(Number.isInteger(verified.issuedAt)).toBe(true);
  });

  it("rejects a receipt whose amount was changed after signing", async () => {
    const { artifact } = aReceipt(null);
    const [header, payload, signature] = artifact.signature.split(".") as [string, string, string];
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      coin: { amount: string };
    };
    decoded.coin.amount = "1801";
    const tampered = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url");

    await expect(
      verifyReceiptSignatureJWS(
        { format: "jws", signature: `${header}.${tampered}.${signature}` } as never,
        key.publicKeyJwk as never,
      ),
    ).rejects.toThrow();
  });
});

describe("an upstream-only reader gets everything the extension promises", () => {
  it("extracts the offer payload without any Coin code", () => {
    const { artifact } = anOffer();
    const payload = extractOfferPayload(artifact as never);
    expect(payload.amount).toBe("1800");
    expect(payload.payTo).toBe(SHOP);
  });

  it("extracts the receipt payload without any Coin code", () => {
    const { artifact } = aReceipt(null);
    const payload = extractReceiptPayload(artifact as never);
    expect(payload.payer).toBe(AGENT);
    expect(payload.resourceUrl).toBe(RESOURCE);
  });

  it("carries Coin's additions where an upstream reader will ignore them", () => {
    const { artifact } = aReceipt(null);
    // The nested member is the whole reason this composes: upstream's type for
    // the payload does not mention it, upstream's extractor returns it
    // untouched inside the object, and nothing upstream does is affected by it.
    const payload = extractReceiptPayload(artifact as never) as unknown as {
      coin?: { relationshipId?: string };
    };
    expect(payload.coin?.relationshipId).toBe("7");
  });
});

describe("the header", () => {
  it("states the algorithm and a did:web kid upstream can resolve", () => {
    const { artifact } = anOffer();
    const header = extractJWSHeader(artifact.signature);
    expect(header.alg).toBe("EdDSA");
    expect(header.kid).toBe(`did:web:${DOMAIN}#coin-receipts-${signer.keyId}`);
  });

  it("adds typ, which upstream's reader passes over", () => {
    // Upstream writes `{alg, kid}` and nothing stops a third field; this is the
    // one place Coin asks for more than the JWS branch requires, and it is
    // here so that a signature over an offer cannot be read as a signature
    // over a receipt. Upstream's EIP-712 branch gets that separation from its
    // signing domain and its JWS branch gets it from nowhere at all.
    const offer = anOffer();
    const receipt = aReceipt(null);
    const headerOf = (token: string) =>
      JSON.parse(Buffer.from(token.split(".")[0] as string, "base64url").toString("utf8")) as {
        typ?: string;
      };

    expect(headerOf(offer.artifact.signature).typ).toBe("application/x402-offer+json");
    expect(headerOf(receipt.artifact.signature).typ).toBe("application/x402-receipt+json");
    // And upstream still reads the fields it cares about.
    expect(extractJWSHeader(offer.artifact.signature).alg).toBe("EdDSA");
  });
});
