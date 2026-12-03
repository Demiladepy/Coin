import { describe, expect, it } from "vitest";
import {
  CanonicalError,
  InMemoryStore,
  MAX_OFFER_SECONDS,
  type Offer,
  ReceiptBook,
  type Signed,
  b64url,
  canonicalize,
  digest as digestOf,
  generateReceiptKey,
  keyIdOf,
  receiptAnswersOffer,
  signOffer,
  signerFromPem,
  utf8,
  verifierFromJwk,
  verifyOffer,
  verifyReceipt,
} from "../src/index.js";

const SHOP = "2y57FyMyqAfY7X1SuSWJ5VMt1Z3ZgxbKt9w5mGoTwqA7YcpbXr";
const AGENT = "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE";
const OWNER = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";
const NOW = new Date("2026-12-03T12:00:00.000Z");

const key = generateReceiptKey();
const signer = signerFromPem(key.privateKeyPem);
const verifier = verifierFromJwk(key.publicKeyJwk);

let counter = 0;
/** Distinct nonces by default, so two offers in one test are two documents. */
function book(overrides: Partial<ConstructorParameters<typeof ReceiptBook>[0]> = {}): ReceiptBook {
  return new ReceiptBook({
    signer,
    shop: SHOP,
    domain: "vinoteca.example",
    store: new InMemoryStore(),
    now: () => NOW,
    nonce: () => `nonce-${(counter += 1)}`,
    ...overrides,
  });
}

function draftOffer() {
  return {
    resource: "https://vinoteca.example/orders",
    asset: "CCD",
    decimals: 6,
    amount: 18_000_000n,
    description: "Two bottles, Carignan 2021",
  };
}

describe("canonicalize", () => {
  it("sorts keys, so the same document is the same bytes", () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalize({ a: 2, b: 1 })).toBe(canonicalize({ b: 1, a: 2 }));
  });

  it("sorts nested keys too", () => {
    expect(canonicalize({ z: { y: 1, x: 2 } })).toBe('{"z":{"x":2,"y":1}}');
  });

  it("refuses a float, because a disputed amount must not be a rounding error", () => {
    expect(() => canonicalize({ amount: 0.1 })).toThrow(CanonicalError);
    expect(() => canonicalize({ amount: Number.MAX_SAFE_INTEGER + 2 })).toThrow(CanonicalError);
  });

  it("refuses undefined rather than dropping it", () => {
    expect(() => canonicalize({ a: undefined } as never)).toThrow(/omit the key/);
  });

  it("refuses a document that refers to itself", () => {
    const loop: Record<string, unknown> = {};
    loop["self"] = loop;
    expect(() => canonicalize(loop as never)).toThrow(/refers to itself/);
  });

  it("keeps array order, which is meaningful", () => {
    expect(canonicalize([3, 1, 2])).toBe("[3,1,2]");
  });
});

describe("keys", () => {
  it("derives the key id from the public key, so it cannot be chosen", () => {
    expect(signer.keyId).toBe(keyIdOf(key.publicKeyJwk));
    expect(signer.keyId).toMatch(/^[0-9a-f]{32}$/);
    expect(generateReceiptKey().keyId).not.toBe(signer.keyId);
  });

  it("refuses a key that is not Ed25519, and does not quote it", () => {
    let message = "";
    try {
      signerFromPem("-----BEGIN PRIVATE KEY-----\nnope\n-----END PRIVATE KEY-----\n");
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("not a PKCS#8 private key");
    expect(message).not.toContain("nope");
  });

  it("refuses a public key of the wrong length", () => {
    expect(() => verifierFromJwk({ kty: "OKP", crv: "Ed25519", x: b64url(new Uint8Array(16)) })).toThrow(
      /32 bytes/,
    );
  });

  it("returns false rather than throwing on a signature of the wrong length", () => {
    expect(verifier.verify(utf8("hello"), new Uint8Array(10))).toBe(false);
  });
});

describe("offers", () => {
  it("round-trips", () => {
    const { signed, offer } = book().offer(draftOffer());
    const result = verifyOffer(verifier, signed, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document).toEqual(offer);
    expect(result.digest).toBe(signed.digest);
  });

  it("caps how long an offer is good for", () => {
    const { offer } = book().offer({ ...draftOffer(), validForSeconds: 60 * 60 * 24 });
    const seconds = (new Date(offer.expiresAt).getTime() - new Date(offer.issuedAt).getTime()) / 1000;
    expect(seconds).toBe(MAX_OFFER_SECONDS);
  });

  it("refuses an expired offer at the moment it expires, not after", () => {
    const { signed, offer } = book().offer({ ...draftOffer(), validForSeconds: 300 });
    const expiry = new Date(offer.expiresAt);
    expect(verifyOffer(verifier, signed, new Date(expiry.getTime() - 1)).ok).toBe(true);
    const late = verifyOffer(verifier, signed, expiry);
    expect(late.ok).toBe(false);
    if (late.ok) return;
    expect(late.failure).toBe("expired");
  });

  it("refuses a tampered amount", () => {
    const { signed, offer } = book().offer(draftOffer());
    const forged: Offer = { ...offer, amount: "1" };
    const tampered: Signed = { ...signed, payload: b64url(utf8(canonicalize(forged as never))) };
    const result = verifyOffer(verifier, tampered, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_signature");
  });

  it("refuses a signature from another shop's key", () => {
    const other = signerFromPem(generateReceiptKey().privateKeyPem);
    const { offer } = book().offer(draftOffer());
    const signed = signOffer(other, offer);
    const result = verifyOffer(verifier, signed, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Caught by the key id before any crypto runs, which is the cheap check.
    expect(result.failure).toBe("wrong_key");
  });

  it("refuses a signature that does not match, even under the right key id", () => {
    const { signed } = book().offer(draftOffer());
    const broken: Signed = { ...signed, signature: b64url(new Uint8Array(64)) };
    const result = verifyOffer(verifier, broken, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_signature");
  });

  it("refuses a stated digest that is not the payload's digest", () => {
    const { signed } = book().offer(draftOffer());
    const result = verifyOffer(verifier, { ...signed, digest: "0".repeat(64) }, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_digest");
  });

  it("refuses a payload that is signed but not canonical", () => {
    // Signed properly, over non-canonical bytes: keys out of order. Without
    // this check the same document would have two digests, and a digest would
    // stop being a name.
    const { offer } = book().offer(draftOffer());
    const shuffled = `{"kind":"offer","v":1,${canonicalize(offer as never).slice(1)}`;
    const bytes = utf8(shuffled);
    const signed: Signed = {
      algorithm: "ed25519",
      keyId: signer.keyId,
      payload: b64url(bytes),
      signature: b64url(signer.sign(bytes)),
      digest: digestOf(bytes),
    };
    const result = verifyOffer(verifier, signed, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(["not_canonical", "malformed"]).toContain(result.failure);
  });

  it("refuses a receipt presented as an offer", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const { signed } = made.receipt(receiptDraft(digest));
    const result = verifyOffer(verifier, signed, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("wrong_kind");
  });

  it("refuses a payload that is not base64url", () => {
    const { signed } = book().offer(draftOffer());
    const result = verifyOffer(verifier, { ...signed, payload: "not base64!" }, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_encoding");
  });

  it("refuses a different algorithm", () => {
    const { signed } = book().offer(draftOffer());
    const result = verifyOffer(verifier, { ...signed, algorithm: "hs256" as never }, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("wrong_algorithm");
  });
});

function receiptDraft(offerDigest: string) {
  return {
    offerDigest,
    relationshipId: 7n,
    agent: AGENT,
    owner: OWNER,
    action: "pay",
    asset: "CCD",
    decimals: 6,
    amount: 18_000_000n,
    remaining: 42_000_000n,
    cap: 60_000_000n,
    periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    policyHash: "b".repeat(64),
    settlementTx: "a".repeat(64),
    recordTx: "c".repeat(64),
  };
}

describe("receipts", () => {
  it("round-trips and answers its offer", () => {
    const made = book();
    const { digest, offer } = made.offer(draftOffer());
    const { signed, receipt } = made.receipt(receiptDraft(digest));

    const result = verifyReceipt(verifier, signed);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document).toEqual(receipt);
    expect(receiptAnswersOffer(result.document, offer, digest)).toEqual({ ok: true });
  });

  it("does not expire, because what it records does not stop having happened", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const { signed } = made.receipt(receiptDraft(digest));
    // Years later.
    expect(verifyReceipt(verifier, signed).ok).toBe(true);
  });

  it("records an unwritten record_spend as null rather than pretending", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const { receipt, signed } = made.receipt({ ...receiptDraft(digest), recordTx: null });
    expect(receipt.recordTx).toBeNull();
    expect(verifyReceipt(verifier, signed).ok).toBe(true);
  });

  it("catches a receipt that names the right offer but disagrees with it", () => {
    const made = book();
    const { digest, offer } = made.offer(draftOffer());
    const { receipt } = made.receipt({ ...receiptDraft(digest), amount: 1n });
    const answer = receiptAnswersOffer(receipt, offer, digest);
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.message).toContain("amount");
  });

  it("catches a receipt for a different offer", () => {
    const made = book();
    const first = made.offer(draftOffer());
    const second = made.offer({ ...draftOffer(), description: "One bottle" });
    const { receipt } = made.receipt(receiptDraft(first.digest));
    const answer = receiptAnswersOffer(receipt, second.offer, second.digest);
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.message).toContain("different offer");
  });

  it("knows which offers it signed", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    expect(made.knownOffer(digest)).toBe(true);
    expect(made.knownOffer("f".repeat(64))).toBe(false);
  });

  it("keeps a history, newest first, filterable by agent", () => {
    const made = book();
    const a = made.offer(draftOffer());
    const b = made.offer(draftOffer());
    made.receipt(receiptDraft(a.digest));
    made.receipt({ ...receiptDraft(b.digest), agent: OWNER });

    expect(made.history()).toHaveLength(2);
    expect(made.history()[0]?.receipt.agent).toBe(OWNER);
    expect(made.history({ agent: AGENT })).toHaveLength(1);
    expect(made.history({ relationshipId: "7" })).toHaveLength(2);
  });

  it("publishes the key a third party needs, and nothing else", () => {
    const published = book().publicKey;
    expect(published.keyId).toBe(signer.keyId);
    expect(Object.keys(published.jwk).sort()).toEqual(["crv", "kty", "x"]);
    expect(JSON.stringify(published)).not.toContain("PRIVATE");
  });
});

describe("InMemoryStore", () => {
  it("refuses a nonsense limit", () => {
    expect(() => new InMemoryStore(0)).toThrow();
    expect(() => new InMemoryStore(1.5)).toThrow();
  });

  it("keeps only the newest receipts", () => {
    const store = new InMemoryStore(2);
    const made = book({ store });
    for (let i = 0; i < 4; i += 1) {
      const { digest } = made.offer(draftOffer());
      made.receipt({ ...receiptDraft(digest), amount: BigInt(i + 1) });
    }
    const kept = made.history();
    expect(kept).toHaveLength(2);
    expect(kept[0]?.receipt.amount).toBe("4");
  });
});
