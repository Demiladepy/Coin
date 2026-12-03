import { type Canonical, canonicalize, utf8 } from "./canonical.js";
import {
  type DocumentTyp,
  type JwsFailure,
  OFFER_TYP,
  RECEIPT_TYP,
  compact,
  didWebKid,
  openCompact,
} from "./jws.js";
import { type ReceiptSigner, type ReceiptVerifier, digest } from "./keys.js";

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
 *   valid until when. The agent keeps it. Without it, a shop can settle and
 *   then describe the sale however it likes.
 * - **The receipt**, signed after settlement, naming the offer it answers and
 *   the on-chain transaction that paid it.
 *
 * Both are the *shop's* assertions, and nothing here pretends otherwise. A
 * receipt is not authority — authority is the relationship, and it is on the
 * chain. A receipt is evidence, which is a different and more modest thing:
 * it binds a shop to a story it cannot later change, and it is what makes
 * reputation possible without a central registry of anybody's behaviour.
 *
 * ## This is upstream's extension, not Coin's
 *
 * x402 already has `extension-offer-and-receipt`, and it specifies all of the
 * above. Coin had reinvented it. The payloads below are now upstream's — the
 * field names, the types, the `version` integer, the JWS envelope — and the
 * fields Coin needs that upstream does not define live inside a single `coin`
 * member of the signed payload.
 *
 * That nesting is the whole trick, and it is why this composes instead of
 * forking. A verifier that implements only `offer-receipt` reads the top-level
 * fields, verifies the signature over the whole payload, and ignores a member
 * it does not recognise. A Coin-aware verifier reads `coin` too, and gets it
 * under the same signature rather than alongside it. Nothing had to be signed
 * twice and nothing is asserted outside the signature.
 */

export const PAYLOAD_VERSION = 1 as const;

/** The extension's name, as it appears in `extensions` on the wire. */
export const EXTENSION_NAME = "offer-receipt" as const;

/**
 * What Coin adds to an offer.
 *
 * `action` and `decimals` are here because an offer in Coin is judged by a
 * policy, and a policy needs to know which action is being attempted and what
 * the amount means. `description` is here because the whole reason the offer
 * exists is to pin the sentence a person will read later.
 */
export interface OfferExtras {
  readonly v: typeof PAYLOAD_VERSION;
  readonly domain: string;
  /** The policy action this sale is judged as — `"pay"` for an ordinary purchase. */
  readonly action: string;
  readonly decimals: number;
  /** One line, for a person: "Two bottles, Carignan 2021". */
  readonly description: string;
  /** Unique per offer, so two identical sales are two documents. */
  readonly nonce: string;
  readonly issuedAt: string;
}

/** Upstream's offer payload (§4.2), with Coin's additions nested. */
export interface OfferPayload {
  readonly version: typeof PAYLOAD_VERSION;
  readonly resourceUrl: string;
  readonly scheme: string;
  readonly network: string;
  readonly asset: string;
  /** The shop's account. Upstream's name for it; Coin's `shop` is the same thing. */
  readonly payTo: string;
  /** Base units, as a decimal string. Never a float. */
  readonly amount: string;
  /** Unix seconds. Upstream's `validUntil`, and upstream treats 0 as absent. */
  readonly validUntil: number;
  readonly coin: OfferExtras;
}

export interface ReceiptExtras {
  readonly v: typeof PAYLOAD_VERSION;
  /**
   * SHA-256 over the offer's signed payload bytes — the binding between the two.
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
  /** The `record_spend` transaction. `null` when it could not be written. */
  readonly recordTx: string | null;
}

/**
 * Upstream's receipt payload (§5.2), with Coin's additions nested.
 *
 * Upstream makes `transaction` optional and privacy-minimal by default, on the
 * grounds that naming the settlement invites correlation. Coin always includes
 * it, and the reasoning does not transfer: the relationship this sale happened
 * under is already a public object on a public chain, and `record_spend`
 * already wrote this spend against it. There is no correlation left to
 * withhold, and withholding it would only make the receipt harder to check.
 */
export interface ReceiptPayload {
  readonly version: typeof PAYLOAD_VERSION;
  readonly network: string;
  readonly resourceUrl: string;
  /** The agent that paid. Upstream's name for it. */
  readonly payer: string;
  /** Unix seconds, when the receipt was issued. */
  readonly issuedAt: number;
  /** The settlement transaction on Concordium. */
  readonly transaction: string;
  readonly coin: ReceiptExtras;
}

/**
 * The envelope, exactly as upstream specifies it (§3.1).
 *
 * `payload` is absent: upstream omits it for JWS, because the payload is
 * already inside the compact serialization and carrying it twice invites the
 * two copies to disagree.
 */
export interface Artifact {
  readonly format: "jws";
  readonly signature: string;
  /**
   * Which `accepts[]` entry this offer is for.
   *
   * Upstream is emphatic that this is a convenience and not a binding: it is
   * outside the signature, and a client MUST match on the payload's fields
   * instead. Receipts do not carry it.
   */
  readonly acceptIndex?: number;
}

export function signOffer(
  signer: ReceiptSigner,
  payload: OfferPayload,
  options: { readonly acceptIndex?: number } = {},
): { readonly artifact: Artifact; readonly digest: string } {
  const { signature, digest: bound } = sign(signer, payload as unknown as Canonical, OFFER_TYP, payload.coin.domain);
  return {
    artifact:
      options.acceptIndex === undefined
        ? { format: "jws", signature }
        : { format: "jws", signature, acceptIndex: options.acceptIndex },
    digest: bound,
  };
}

export function signReceipt(
  signer: ReceiptSigner,
  payload: ReceiptPayload,
): { readonly artifact: Artifact; readonly digest: string } {
  const { signature, digest: bound } = sign(
    signer,
    payload as unknown as Canonical,
    RECEIPT_TYP,
    payload.coin.domain,
  );
  return { artifact: { format: "jws", signature }, digest: bound };
}

function sign(
  signer: ReceiptSigner,
  document: Canonical,
  typ: DocumentTyp,
  domain: string,
): { readonly signature: string; readonly digest: string } {
  const bytes = utf8(canonicalize(document));
  const kid = didWebKid(domain, signer.keyId);
  return {
    signature: compact(signer, { alg: "EdDSA", kid, typ }, bytes),
    digest: digest(bytes),
  };
}

export type VerifyFailure = JwsFailure | "wrong_format" | "not_canonical" | "malformed" | "expired";

export type Verified<T> =
  | { readonly ok: true; readonly payload: T; readonly digest: string }
  | { readonly ok: false; readonly failure: VerifyFailure; readonly message: string };

export function verifyOffer(
  verifier: ReceiptVerifier,
  artifact: unknown,
  now = new Date(),
): Verified<OfferPayload> {
  const opened = open(verifier, artifact, OFFER_TYP);
  if (!opened.ok) return opened;
  const payload = opened.payload as unknown as OfferPayload;

  for (const field of ["resourceUrl", "scheme", "network", "asset", "payTo", "amount"] as const) {
    if (typeof payload[field] !== "string" || payload[field] === "") {
      return no("malformed", `an offer needs a ${field}`);
    }
  }
  if (!/^\d+$/.test(payload.amount)) {
    return no("malformed", "an offer's amount is base units as a decimal string");
  }
  if (!Number.isInteger(payload.validUntil) || payload.validUntil < 0) {
    return no("malformed", "validUntil is unix seconds, as a whole number");
  }

  const extras = readExtras(payload.coin);
  if (extras === null) return no("malformed", "an offer needs a coin member this reader can read");
  for (const field of ["domain", "action", "description", "nonce", "issuedAt"] as const) {
    if (typeof extras[field] !== "string" || extras[field] === "") {
      return no("malformed", `an offer needs coin.${field}`);
    }
  }
  if (!wholeDecimals(extras["decimals"])) {
    return no("malformed", "an offer needs a whole number of decimals");
  }

  // Upstream treats a zero `validUntil` as absence, and absence means the
  // server has not committed to a window. Coin always writes one, so a zero
  // here is somebody else's offer and it is not this reader's place to decide
  // it never expires.
  if (payload.validUntil === 0) return no("malformed", "this offer states no expiry");
  if (now.getTime() >= payload.validUntil * 1000) {
    return no("expired", `this offer expired at ${new Date(payload.validUntil * 1000).toISOString()}`);
  }

  return { ok: true, payload, digest: opened.digest };
}

export function verifyReceipt(
  verifier: ReceiptVerifier,
  artifact: unknown,
): Verified<ReceiptPayload> {
  const opened = open(verifier, artifact, RECEIPT_TYP);
  if (!opened.ok) return opened;
  const payload = opened.payload as unknown as ReceiptPayload;

  for (const field of ["network", "resourceUrl", "payer", "transaction"] as const) {
    if (typeof payload[field] !== "string" || payload[field] === "") {
      return no("malformed", `a receipt needs a ${field}`);
    }
  }
  if (!Number.isInteger(payload.issuedAt) || payload.issuedAt <= 0) {
    return no("malformed", "issuedAt is unix seconds, as a whole number");
  }

  const extras = readExtras(payload.coin);
  if (extras === null) return no("malformed", "a receipt needs a coin member this reader can read");
  for (const field of [
    "relationshipId",
    "owner",
    "shop",
    "domain",
    "action",
    "asset",
    "amount",
    "remaining",
    "cap",
    "periodEnd",
    "policyHash",
  ] as const) {
    if (typeof extras[field] !== "string" || extras[field] === "") {
      return no("malformed", `a receipt needs coin.${field}`);
    }
  }
  if (extras["recordTx"] !== null && typeof extras["recordTx"] !== "string") {
    return no("malformed", "coin.recordTx is a transaction hash or null");
  }
  for (const field of ["amount", "remaining", "cap"] as const) {
    if (!/^\d+$/.test(extras[field] as string)) {
      return no("malformed", `a receipt's coin.${field} is base units as a decimal string`);
    }
  }
  const offerDigest = extras["offerDigest"];
  if (offerDigest !== null && (typeof offerDigest !== "string" || !/^[0-9a-f]{64}$/.test(offerDigest))) {
    return no("malformed", "coin.offerDigest is a hex SHA-256, or null");
  }
  if (!wholeDecimals(extras["decimals"])) {
    return no("malformed", "a receipt needs a whole number of decimals");
  }
  if (Number.isNaN(new Date(extras["periodEnd"] as string).getTime())) {
    return no("malformed", "that period end is not a date");
  }

  // A receipt does not expire. It is a record of something that happened, and
  // the thing it records does not stop having happened.
  return { ok: true, payload, digest: opened.digest };
}

/**
 * Does this receipt answer this offer?
 *
 * The digest match is the binding, but it is not the whole check: a shop could
 * sign a receipt that names the right offer and then disagree with it about
 * the amount. Everything the two documents both claim has to agree.
 */
export function receiptAnswersOffer(
  receipt: ReceiptPayload,
  offer: OfferPayload,
  offerDigest: string,
): { readonly ok: true } | { readonly ok: false; readonly message: string } {
  if (receipt.coin.offerDigest === null) {
    return { ok: false, message: "this receipt is not bound to a signed offer" };
  }
  if (receipt.coin.offerDigest !== offerDigest) {
    return { ok: false, message: "this receipt names a different offer" };
  }
  const pairs: readonly (readonly [string, string, string])[] = [
    ["shop", receipt.coin.shop, offer.payTo],
    ["domain", receipt.coin.domain, offer.coin.domain],
    ["action", receipt.coin.action, offer.coin.action],
    ["asset", receipt.coin.asset, offer.asset],
    ["amount", receipt.coin.amount, offer.amount],
    ["network", receipt.network, offer.network],
    ["resource", receipt.resourceUrl, offer.resourceUrl],
  ];
  for (const [name, mine, theirs] of pairs) {
    if (mine !== theirs) {
      return { ok: false, message: `the receipt says ${name} is "${mine}" and the offer says "${theirs}"` };
    }
  }
  if (receipt.coin.decimals !== offer.coin.decimals) {
    return { ok: false, message: "the receipt and the offer disagree about the asset's decimals" };
  }
  return { ok: true };
}

function open(
  verifier: ReceiptVerifier,
  artifact: unknown,
  typ: DocumentTyp,
): Verified<Record<string, unknown>> {
  if (typeof artifact !== "object" || artifact === null || Array.isArray(artifact)) {
    return no("wrong_format", "an offer or receipt is an object");
  }
  const envelope = artifact as Record<string, unknown>;
  if (envelope["format"] !== "jws") {
    return no(
      "wrong_format",
      `this reader verifies the "jws" format, not "${String(envelope["format"])}"`,
    );
  }

  const opened = openCompact(verifier, envelope["signature"], typ);
  if (!opened.ok) return no(opened.failure, opened.message);
  const bytes = opened.jws.payload;

  // Nothing below this line looked at the contents of an unauthenticated
  // document, which is the only ordering that makes the parsing below safe to
  // do at all.
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    return no("malformed", "the payload is not JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return no("malformed", "the payload is not an object");
  }

  // The payload must already be canonical. Upstream does not require this —
  // for EIP-712 the schema makes it moot, and for JWS the signature is over
  // the bytes as sent. Coin requires it because `offerDigest` names an offer
  // by the digest of those bytes, and two encodings of one document would be
  // two names for it.
  let recanonical: string;
  try {
    recanonical = canonicalize(parsed as Canonical);
  } catch {
    return no("not_canonical", "this payload cannot be canonicalized");
  }
  if (recanonical !== Buffer.from(bytes).toString("utf8")) {
    return no("not_canonical", "this payload is signed but not in canonical form");
  }

  const payload = parsed as Record<string, unknown>;
  if (payload["version"] !== PAYLOAD_VERSION) {
    return no(
      "malformed",
      `this is version ${String(payload["version"])}, and we read version ${PAYLOAD_VERSION}`,
    );
  }

  return { ok: true, payload, digest: digest(bytes) };
}

function readExtras(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const extras = value as Record<string, unknown>;
  if (extras["v"] !== PAYLOAD_VERSION) return null;
  return extras;
}

function wholeDecimals(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 30;
}

function no(
  failure: VerifyFailure,
  message: string,
): { ok: false; failure: VerifyFailure; message: string } {
  return { ok: false, failure, message };
}
