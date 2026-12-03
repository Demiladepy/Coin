import { describe, expect, it } from "vitest";
import {
  type Artifact,
  CanonicalError,
  InMemoryStore,
  MAX_OFFER_SECONDS,
  ReceiptBook,
  b64url,
  canonicalize,
  claimedKid,
  didWebDocument,
  didWebKid,
  generateReceiptKey,
  keyIdOf,
  readKid,
  receiptAnswersOffer,
  resolveKid,
  signerFromPem,
  utf8,
  verifierFromJwk,
  verifyOffer,
  verifyReceipt,
} from "../src/index.js";

const SHOP = "2y57FyMyqAfY7X1SuSWJ5VMt1Z3ZgxbKt9w5mGoTwqA7YcpbXr";
const AGENT = "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE";
const OWNER = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";
const DOMAIN = "vinoteca.example";
const NETWORK = "ccd:4221332d34e1694168c2a0c0b3fd0f27";
const RESOURCE = "https://vinoteca.example/orders";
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
    domain: DOMAIN,
    network: NETWORK,
    store: new InMemoryStore(),
    now: () => NOW,
    nonce: () => `nonce-${(counter += 1)}`,
    ...overrides,
  });
}

function draftOffer() {
  return {
    resource: RESOURCE,
    asset: "CCD",
    decimals: 6,
    amount: 18_000_000n,
    description: "Two bottles, Carignan 2021",
  };
}

function receiptDraft(offerDigest: string | null) {
  return {
    offerDigest,
    relationshipId: 7n,
    agent: AGENT,
    owner: OWNER,
    resource: RESOURCE,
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

/** The three parts of a compact JWS, so a test can corrupt exactly one. */
function parts(artifact: Artifact): [string, string, string] {
  return artifact.signature.split(".") as [string, string, string];
}

function reassemble(artifact: Artifact, next: { header?: unknown; payload?: unknown }): Artifact {
  const [header, payload, signature] = parts(artifact);
  const encode = (value: unknown) => b64url(utf8(JSON.stringify(value)));
  return {
    format: "jws",
    signature: [
      next.header === undefined ? header : encode(next.header),
      next.payload === undefined ? payload : encode(next.payload),
      signature,
    ].join("."),
  };
}

function decoded(artifact: Artifact, index: 0 | 1): Record<string, unknown> {
  return JSON.parse(Buffer.from(parts(artifact)[index], "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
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
    expect(() =>
      verifierFromJwk({ kty: "OKP", crv: "Ed25519", x: b64url(new Uint8Array(16)) }),
    ).toThrow(/32 bytes/);
  });

  it("returns false rather than throwing on a signature of the wrong length", () => {
    expect(verifier.verify(utf8("hello"), new Uint8Array(10))).toBe(false);
  });
});

describe("the did:web key id", () => {
  it("names the domain and the key, and encodes a port", () => {
    expect(didWebKid(DOMAIN, signer.keyId)).toBe(
      `did:web:${DOMAIN}#coin-receipts-${signer.keyId}`,
    );
    expect(readKid(didWebKid("localhost:4021", signer.keyId))).toEqual({
      domain: "localhost:4021",
      keyId: signer.keyId,
    });
  });

  it("refuses a domain that is not one", () => {
    expect(() => didWebKid("vinoteca.example/../evil", signer.keyId)).toThrow(/not a domain/);
  });

  it("reads nothing out of a kid it cannot resolve", () => {
    expect(readKid("did:key:z6Mk")).toBeNull();
    expect(readKid(`did:web:${DOMAIN}#key-1`)).toBeNull();
    // Path segments address a document somewhere other than the well-known
    // path, which this reader does not fetch from.
    expect(readKid(`did:web:${DOMAIN}:keys#coin-receipts-${signer.keyId}`)).toBeNull();
    expect(readKid(42)).toBeNull();
  });

  it("is readable off a signed document without verifying it", () => {
    const { artifact } = book().offer(draftOffer());
    expect(claimedKid(artifact.signature)).toEqual({
      kid: didWebKid(DOMAIN, signer.keyId),
      domain: DOMAIN,
      keyId: signer.keyId,
    });
  });
});

describe("the did:web document", () => {
  const document = didWebDocument(DOMAIN, key.publicKeyJwk);
  const kid = didWebKid(DOMAIN, signer.keyId);

  it("resolves the key the shop's receipts name", () => {
    expect(resolveKid(document, kid, DOMAIN)).toEqual(key.publicKeyJwk);
  });

  it("authorizes the key for making statements, not for signing in", () => {
    expect(document.assertionMethod).toEqual([kid]);
    expect(document).not.toHaveProperty("authentication");
  });

  it("does not authorize anything when read as another domain's", () => {
    // A document copied wholesale from one shop and served at another must not
    // authorize anything: `id` is inside it and it names the first shop.
    expect(resolveKid(document, kid, "panaderia.example")).toBeNull();
  });

  it("refuses a document whose fragment does not match the key it publishes", () => {
    const other = generateReceiptKey();
    const lying = {
      ...document,
      verificationMethod: [
        { ...document.verificationMethod[0], publicKeyJwk: other.publicKeyJwk },
      ],
    };
    expect(resolveKid(lying, kid, DOMAIN)).toBeNull();
  });

  it("refuses a key that is published but not listed as an assertion method", () => {
    expect(resolveKid({ ...document, assertionMethod: [] }, kid, DOMAIN)).toBeNull();
  });

  it("refuses junk", () => {
    expect(resolveKid(null, kid, DOMAIN)).toBeNull();
    expect(resolveKid({ id: `did:web:${DOMAIN}` }, kid, DOMAIN)).toBeNull();
  });
});

describe("offers", () => {
  it("round-trips", () => {
    const { artifact, payload, digest } = book().offer(draftOffer());
    const result = verifyOffer(verifier, artifact, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual(payload);
    expect(result.digest).toBe(digest);
  });

  it("caps how long an offer is good for", () => {
    const { payload } = book().offer({ ...draftOffer(), validForSeconds: 60 * 60 * 24 });
    const seconds = payload.validUntil - Math.floor(NOW.getTime() / 1000);
    expect(seconds).toBe(MAX_OFFER_SECONDS);
  });

  it("refuses an expired offer at the moment it expires, not after", () => {
    const { artifact, payload } = book().offer({ ...draftOffer(), validForSeconds: 300 });
    const expiry = new Date(payload.validUntil * 1000);
    expect(verifyOffer(verifier, artifact, new Date(expiry.getTime() - 1)).ok).toBe(true);
    const late = verifyOffer(verifier, artifact, expiry);
    expect(late.ok).toBe(false);
    if (late.ok) return;
    expect(late.failure).toBe("expired");
  });

  it("refuses a tampered amount", () => {
    const { artifact } = book().offer(draftOffer());
    const forged = reassemble(artifact, { payload: { ...decoded(artifact, 1), amount: "1" } });
    const result = verifyOffer(verifier, forged, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_signature");
  });

  it("refuses a signature from another shop's key", () => {
    const other = signerFromPem(generateReceiptKey().privateKeyPem);
    const { artifact } = book({ signer: other }).offer(draftOffer());
    const result = verifyOffer(verifier, artifact, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Caught by the key id in the header before any crypto runs.
    expect(result.failure).toBe("wrong_key");
  });

  it("refuses a signature that does not match, even under the right key id", () => {
    const { artifact } = book().offer(draftOffer());
    const [header, payload] = parts(artifact);
    const broken: Artifact = {
      format: "jws",
      signature: `${header}.${payload}.${b64url(new Uint8Array(64))}`,
    };
    const result = verifyOffer(verifier, broken, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_signature");
  });

  it("refuses a payload that is signed but not canonical", () => {
    // Signed properly, over non-canonical bytes: keys out of order. Without
    // this check the same document would have two digests, and a digest would
    // stop being a name — which is all `offerDigest` is.
    const { artifact, payload } = book().offer(draftOffer());
    const shuffled = `{"version":1,${canonicalize(payload as never).slice(1)}`;
    const [header] = parts(artifact);
    const bytes = utf8(shuffled);
    const signingInput = utf8(`${header}.${b64url(bytes)}`);
    const resigned: Artifact = {
      format: "jws",
      signature: `${header}.${b64url(bytes)}.${b64url(signer.sign(signingInput))}`,
    };
    const result = verifyOffer(verifier, resigned, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(["not_canonical", "malformed"]).toContain(result.failure);
  });

  it("refuses a receipt presented as an offer", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const { artifact } = made.receipt(receiptDraft(digest));
    const result = verifyOffer(verifier, artifact, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // `typ` is inside the protected header, so this is a rejection on signed
    // data rather than on a guess from the field names.
    expect(result.failure).toBe("wrong_kind");
  });

  it("refuses a payload that is not base64url", () => {
    const { artifact } = book().offer(draftOffer());
    const [header, , signature] = parts(artifact);
    const result = verifyOffer(
      verifier,
      { format: "jws", signature: `${header}.not base64!.${signature}` },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("bad_encoding");
  });

  it("refuses a different algorithm", () => {
    const { artifact } = book().offer(draftOffer());
    const forged = reassemble(artifact, { header: { ...decoded(artifact, 0), alg: "HS256" } });
    const result = verifyOffer(verifier, forged, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("wrong_algorithm");
  });

  it("refuses a format it does not verify", () => {
    const { artifact } = book().offer(draftOffer());
    const result = verifyOffer(verifier, { ...artifact, format: "eip712" }, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure).toBe("wrong_format");
  });

  it("carries acceptIndex outside the signature, where upstream puts it", () => {
    const { artifact, payload } = book().offer({ ...draftOffer(), acceptIndex: 2 });
    expect(artifact.acceptIndex).toBe(2);
    // Not in the signed payload: upstream is explicit that it is a hint and
    // MUST NOT be relied on for binding.
    expect(canonicalize(payload as never)).not.toContain("acceptIndex");
    expect(verifyOffer(verifier, { ...artifact, acceptIndex: 99 }, NOW).ok).toBe(true);
  });
});

describe("receipts", () => {
  it("round-trips and answers its offer", () => {
    const made = book();
    const { digest, payload: offer } = made.offer(draftOffer());
    const { artifact, payload } = made.receipt(receiptDraft(digest));

    const result = verifyReceipt(verifier, artifact);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload).toEqual(payload);
    expect(receiptAnswersOffer(result.payload, offer, digest)).toEqual({ ok: true });
  });

  it("does not expire, because what it records does not stop having happened", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const { artifact } = made.receipt(receiptDraft(digest));
    // Years later.
    expect(verifyReceipt(verifier, artifact).ok).toBe(true);
  });

  it("records an unwritten record_spend as null rather than pretending", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const { payload, artifact } = made.receipt({ ...receiptDraft(digest), recordTx: null });
    expect(payload.coin.recordTx).toBeNull();
    expect(verifyReceipt(verifier, artifact).ok).toBe(true);
  });

  it("says so when a sale answered no signed offer", () => {
    const { payload } = book().receipt(receiptDraft(null));
    expect(payload.coin.offerDigest).toBeNull();
  });

  it("catches a receipt that names the right offer but disagrees with it", () => {
    const made = book();
    const { digest, payload: offer } = made.offer(draftOffer());
    const { payload } = made.receipt({ ...receiptDraft(digest), amount: 1n });
    const answer = receiptAnswersOffer(payload, offer, digest);
    expect(answer.ok).toBe(false);
    if (answer.ok) return;
    expect(answer.message).toContain("amount");
  });

  it("catches a receipt for a different offer", () => {
    const made = book();
    const first = made.offer(draftOffer());
    const second = made.offer({ ...draftOffer(), description: "One bottle" });
    const { payload } = made.receipt(receiptDraft(first.digest));
    const answer = receiptAnswersOffer(payload, second.payload, second.digest);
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

  it("finds the offer a sale answers, in its own book", () => {
    const made = book();
    const { digest } = made.offer(draftOffer());
    const found = made.offerFor({
      resource: RESOURCE,
      asset: "CCD",
      amount: "18000000",
      action: "pay",
    });
    expect(found?.digest).toBe(digest);
    expect(
      made.offerFor({ resource: RESOURCE, asset: "CCD", amount: "1", action: "pay" }),
    ).toBeNull();
  });

  it("keeps a history, newest first, filterable by agent", () => {
    const made = book();
    const a = made.offer(draftOffer());
    const b = made.offer(draftOffer());
    made.receipt(receiptDraft(a.digest));
    made.receipt({ ...receiptDraft(b.digest), agent: OWNER });

    expect(made.history()).toHaveLength(2);
    expect(made.history()[0]?.payload.payer).toBe(OWNER);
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
    expect(kept[0]?.payload.coin.amount).toBe("4");
  });
});
