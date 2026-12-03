import { type Canonical, b64url, canonicalize, fromB64url, utf8 } from "./canonical.js";
import { ALGORITHM, type ReceiptSigner, type ReceiptVerifier, digest } from "./keys.js";

/**
 * # Offers and receipts
 *
 * The chain records that 18.00 of something moved from an agent to a shop
 * under relationship 7. It does not record **what was bought**, and it cannot:
 * the contract stores a `payment_ref`, not a shopping basket, and putting the
 * basket on a public chain would be a privacy decision nobody asked for.
 *
 * Which leaves a gap the owner actually cares about. "Your agent spent 18 EUR
 * at vinoteca.example" is not the same sentence as "your agent bought two
 * bottles of the Carignan, having been offered them at that price, under the
 * policy you signed". The first is what the chain can say. The second is what
 * a person wants, and it needs two signed documents:
 *
 * - **The offer**, signed before payment. What the shop is charging, for what,
 *   under which policy hash, valid until when. The agent keeps it. Without it,
 *   a shop can settle and then describe the sale however it likes.
 * - **The receipt**, signed after settlement, naming the offer it answers and
 *   the on-chain transaction that paid it.
 *
 * Both are the *shop's* assertions, and nothing here pretends otherwise. A
 * receipt is not authority — authority is the relationship, and it is on the
 * chain. A receipt is evidence, which is a different and more modest thing:
 * it binds a shop to a story it cannot later change, and it is what makes
 * reputation possible without a central registry of anybody's behaviour.
 */

export const OFFER_VERSION = 1 as const;

export interface Offer {
  readonly v: typeof OFFER_VERSION;
  readonly kind: "offer";
  /** The shop's account, which is also the x402 `payTo`. */
  readonly shop: string;
  readonly domain: string;
  /** The resource being sold, as a URL. */
  readonly resource: string;
  /** The policy action this sale is judged as — `"pay"` for an ordinary purchase. */
  readonly action: string;
  readonly asset: string;
  readonly decimals: number;
  /** Base units, as a decimal string. Never a float. */
  readonly amount: string;
  /** One line, for a person: "Two bottles, Carignan 2021". */
  readonly description: string;
  /** Unique per offer, so two identical sales are two documents. */
  readonly nonce: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
}

export interface Receipt {
  readonly v: typeof OFFER_VERSION;
  readonly kind: "receipt";
  /**
   * SHA-256 over the offer's canonical bytes — the binding between the two.
   *
   * `null` when this sale was not bound to a signed offer. That happens, and
   * saying so is better than the alternatives: inventing an offer after the
   * fact would turn a pre-commitment into a post-hoc claim, and refusing to
   * issue a receipt at all would lose the record of a payment that really
   * settled. A receipt with a null offer is weaker evidence, and it looks
   * weaker, which is the point.
   */
  readonly offerDigest: string | null;
  readonly relationshipId: string;
  readonly agent: string;
  readonly owner: string;
  readonly shop: string;
  readonly domain: string;
  readonly action: string;
  readonly asset: string;
  readonly decimals: number;
  readonly amount: string;
  /** What the relationship had left after this sale, and its cap. */
  readonly remaining: string;
  readonly cap: string;
  readonly periodEnd: string;
  /** The policy the shop checked against, by hash. */
  readonly policyHash: string;
  /** The settlement transaction on Concordium. */
  readonly settlementTx: string;
  /** The `record_spend` transaction. `null` when it could not be written. */
  readonly recordTx: string | null;
  readonly settledAt: string;
}

/** A document, its signature, and enough to find the key that made it. */
export interface Signed {
  readonly algorithm: typeof ALGORITHM;
  readonly keyId: string;
  /** base64url of the canonical JSON. The signature is over these bytes. */
  readonly payload: string;
  readonly signature: string;
  /** Hex SHA-256 of the same bytes. Convenience, and checked on verify. */
  readonly digest: string;
}

export function signOffer(signer: ReceiptSigner, offer: Offer): Signed {
  return sign(signer, offer as unknown as Canonical);
}

export function signReceipt(signer: ReceiptSigner, receipt: Receipt): Signed {
  return sign(signer, receipt as unknown as Canonical);
}

function sign(signer: ReceiptSigner, document: Canonical): Signed {
  const bytes = utf8(canonicalize(document));
  return {
    algorithm: ALGORITHM,
    keyId: signer.keyId,
    payload: b64url(bytes),
    signature: b64url(signer.sign(bytes)),
    digest: digest(bytes),
  };
}

export type VerifyFailure =
  | "bad_encoding"
  | "wrong_algorithm"
  | "wrong_key"
  | "bad_signature"
  | "bad_digest"
  | "not_canonical"
  | "malformed"
  | "wrong_kind"
  | "expired";

export type Verified<T> =
  | { readonly ok: true; readonly document: T; readonly digest: string }
  | { readonly ok: false; readonly failure: VerifyFailure; readonly message: string };

export function verifyOffer(
  verifier: ReceiptVerifier,
  signed: Signed,
  now = new Date(),
): Verified<Offer> {
  const opened = open(verifier, signed, "offer");
  if (!opened.ok) return opened;
  const offer = opened.document as unknown as Offer;

  for (const field of ["shop", "domain", "resource", "action", "asset", "amount", "description", "nonce", "issuedAt", "expiresAt"] as const) {
    if (typeof offer[field] !== "string" || offer[field] === "") {
      return no("malformed", `an offer needs a ${field}`);
    }
  }
  if (!Number.isInteger(offer.decimals) || offer.decimals < 0 || offer.decimals > 30) {
    return no("malformed", "an offer needs a whole number of decimals");
  }
  if (!/^\d+$/.test(offer.amount)) {
    return no("malformed", "an offer's amount is base units as a decimal string");
  }

  const expiresAt = new Date(offer.expiresAt);
  if (Number.isNaN(expiresAt.getTime())) return no("malformed", "that expiry is not a date");
  if (now.getTime() >= expiresAt.getTime()) {
    return no("expired", `this offer expired at ${offer.expiresAt}`);
  }

  return { ok: true, document: offer, digest: opened.digest };
}

export function verifyReceipt(verifier: ReceiptVerifier, signed: Signed): Verified<Receipt> {
  const opened = open(verifier, signed, "receipt");
  if (!opened.ok) return opened;
  const receipt = opened.document as unknown as Receipt;

  for (const field of ["relationshipId", "agent", "owner", "shop", "domain", "action", "asset", "amount", "remaining", "cap", "periodEnd", "policyHash", "settlementTx", "settledAt"] as const) {
    if (typeof receipt[field] !== "string" || receipt[field] === "") {
      return no("malformed", `a receipt needs a ${field}`);
    }
  }
  if (receipt.recordTx !== null && typeof receipt.recordTx !== "string") {
    return no("malformed", "recordTx is a transaction hash or null");
  }
  for (const field of ["amount", "remaining", "cap"] as const) {
    if (!/^\d+$/.test(receipt[field])) {
      return no("malformed", `a receipt's ${field} is base units as a decimal string`);
    }
  }
  if (receipt.offerDigest !== null && !/^[0-9a-f]{64}$/.test(receipt.offerDigest)) {
    return no("malformed", "offerDigest is a hex SHA-256, or null");
  }
  if (!Number.isInteger(receipt.decimals) || receipt.decimals < 0 || receipt.decimals > 30) {
    return no("malformed", "a receipt needs a whole number of decimals");
  }
  if (Number.isNaN(new Date(receipt.settledAt).getTime())) {
    return no("malformed", "that settlement time is not a date");
  }

  // A receipt does not expire. It is a record of something that happened, and
  // the thing it records does not stop having happened.
  return { ok: true, document: receipt, digest: opened.digest };
}

/**
 * Does this receipt answer this offer?
 *
 * The digest match is the binding, but it is not the whole check: a shop could
 * sign a receipt that names the right offer and then disagree with it about
 * the amount. Everything the two documents both claim has to agree.
 */
export function receiptAnswersOffer(
  receipt: Receipt,
  offer: Offer,
  offerDigest: string,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  if (receipt.offerDigest === null) {
    return { ok: false, message: "this receipt is not bound to a signed offer" };
  }
  if (receipt.offerDigest !== offerDigest) {
    return { ok: false, message: "this receipt names a different offer" };
  }
  for (const field of ["shop", "domain", "action", "asset", "amount"] as const) {
    if (receipt[field] !== offer[field]) {
      return {
        ok: false,
        message: `the receipt says ${field} is "${receipt[field]}" and the offer says "${offer[field]}"`,
      };
    }
  }
  if (receipt.decimals !== offer.decimals) {
    return { ok: false, message: "the receipt and the offer disagree about the asset's decimals" };
  }
  return { ok: true };
}

function open(
  verifier: ReceiptVerifier,
  signed: Signed,
  kind: "offer" | "receipt",
): Verified<Record<string, unknown>> {
  if (signed.algorithm !== ALGORITHM) {
    return no("wrong_algorithm", `receipts are ${ALGORITHM}, not "${String(signed.algorithm)}"`);
  }
  if (signed.keyId !== verifier.keyId) {
    return no("wrong_key", `this was signed by ${signed.keyId}, and we hold ${verifier.keyId}`);
  }

  let bytes: Uint8Array;
  let signature: Uint8Array;
  try {
    bytes = fromB64url(signed.payload);
    signature = fromB64url(signed.signature);
  } catch {
    return no("bad_encoding", "the payload or the signature is not base64url");
  }
  if (bytes.length === 0) return no("bad_encoding", "there is no payload");

  // Signature first. Nothing below this line looks at the contents of an
  // unauthenticated document, which is the only ordering that makes the
  // parsing below safe to do at all.
  if (!verifier.verify(bytes, signature)) {
    return no("bad_signature", "that signature does not match this payload");
  }
  if (digest(bytes) !== signed.digest) {
    return no("bad_digest", "the stated digest is not the digest of this payload");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    return no("malformed", "the payload is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return no("malformed", "the payload is not an object");
  }

  // The payload must already be canonical. Otherwise two encodings of the same
  // document have two different digests, and a digest stops being a name.
  let recanonical: string;
  try {
    recanonical = canonicalize(parsed as Canonical);
  } catch {
    return no("not_canonical", "this payload cannot be canonicalized");
  }
  if (recanonical !== Buffer.from(bytes).toString("utf8")) {
    return no("not_canonical", "this payload is signed but not in canonical form");
  }

  const document = parsed as Record<string, unknown>;
  if (document["v"] !== OFFER_VERSION) {
    return no("malformed", `this is version ${String(document["v"])}, and we read version ${OFFER_VERSION}`);
  }
  if (document["kind"] !== kind) {
    return no("wrong_kind", `this is a ${String(document["kind"])}, not ${kind === "offer" ? "an offer" : "a receipt"}`);
  }

  return { ok: true, document, digest: signed.digest };
}

function no(failure: VerifyFailure, message: string): { ok: false; failure: VerifyFailure; message: string } {
  return { ok: false, failure, message };
}
