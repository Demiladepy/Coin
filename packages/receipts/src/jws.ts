import { CanonicalError, b64url, fromB64url, utf8 } from "./canonical.js";
import type { ReceiptSigner, ReceiptVerifier } from "./keys.js";

/**
 * # JWS compact serialization, as the upstream extension asks for it
 *
 * This file exists because of something found late and worth saying plainly:
 * x402 already has an offer-and-receipt extension. `extension-offer-and-receipt`
 * specifies signed offers and receipts, and specifies the envelope they travel
 * in — `{ format, payload?, signature, acceptIndex? }`, where `format` is
 * `"eip712"` or `"jws"`. Coin had grown its own envelope, with its own field
 * names, over the same idea.
 *
 * Two envelopes for one job is worse than either envelope. So Coin's is gone
 * and this is the upstream one. The internals that were actually load-bearing
 * survive — Ed25519, canonical JSON, a digest that binds a receipt to the
 * offer it answers — because none of them conflict with the wire shape. What
 * changed is the shape itself:
 *
 * - `algorithm: "ed25519"` became the JWS header's `alg: "EdDSA"`, which is
 *   the registered JOSE name for the same primitive (RFC 8037).
 * - `keyId` became the header's `kid`, which upstream requires to be a DID URL.
 * - the `digest` member is gone from the wire, because it was never a
 *   signature over anything: it is recomputable from the payload, and anybody
 *   who can base64url-decode a JWS can compute it.
 *
 * ## `typ`, and why it is here
 *
 * Upstream's EIP-712 branch separates the two document types by signing domain
 * — `name: "x402 offer"` against `name: "x402 receipt"` — so a signature over
 * an offer cannot be read as a signature over a receipt. The JWS branch has no
 * equivalent: both are a bare `{alg, kid}` header over a JSON object.
 *
 * In practice the required field sets differ enough that a swap fails the
 * field checks, which is a defence by accident rather than by design. JOSE has
 * the intended mechanism already, so this uses it: `typ` states which document
 * is being signed, it is inside the protected header and therefore inside the
 * signature, and a verifier that asked for a receipt rejects an offer before
 * it looks at a single field. That is the one place where this implementation
 * adds a requirement to the upstream JWS branch rather than following it, and
 * it is written up as such in the extension spec.
 */

export const JWS_ALGORITHM = "EdDSA" as const;

export const OFFER_TYP = "application/x402-offer+json" as const;
export const RECEIPT_TYP = "application/x402-receipt+json" as const;

export type DocumentTyp = typeof OFFER_TYP | typeof RECEIPT_TYP;

export interface JwsHeader {
  readonly alg: typeof JWS_ALGORITHM;
  readonly kid: string;
  readonly typ: DocumentTyp;
}

export interface ParsedJws {
  readonly header: JwsHeader;
  /** The base64url-decoded payload. The digest is taken over exactly these bytes. */
  readonly payload: Uint8Array;
  readonly signature: Uint8Array;
}

/**
 * The `kid` for a shop's receipt key, as a `did:web` URL.
 *
 * Upstream requires `kid` to be a DID URL and names `did:web` as one of the
 * authorization mechanisms a verifier may use: the signing key is published in
 * a DID document at the resource's own domain, and a verifier resolves `kid`
 * to confirm the key is allowed to sign for that domain. `did:web:<domain>`
 * resolves to `https://<domain>/.well-known/did.json`, which the shop serves.
 *
 * The fragment is the key id — a digest of the public key — so a rotation
 * produces a different `kid` and cannot be made to look like the old one.
 */
export function didWebKid(domain: string, keyId: string): string {
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(domain)) {
    throw new CanonicalError(`"${domain}" is not a domain a did:web can be built from`);
  }
  if (!/^[0-9a-f]{8,64}$/.test(keyId)) {
    throw new CanonicalError("a receipt key id is lowercase hex");
  }
  // did:web encodes a port as %3A. Nothing else in a plain hostname needs
  // escaping, and a hostname that needed more would have failed the test above.
  return `did:web:${domain.replace(":", "%3A")}#${FRAGMENT_PREFIX}${keyId}`;
}

const FRAGMENT_PREFIX = "coin-receipts-";

export interface KidParts {
  readonly domain: string;
  readonly keyId: string;
}

/** The domain and key id a `kid` names, or null if it does not name them. */
export function readKid(kid: unknown): KidParts | null {
  if (typeof kid !== "string") return null;
  const match = /^did:web:([^#/?]+)#(.+)$/.exec(kid);
  if (match === null) return null;
  const [, encoded, fragment] = match;
  if (encoded === undefined || fragment === undefined) return null;
  if (!fragment.startsWith(FRAGMENT_PREFIX)) return null;
  const keyId = fragment.slice(FRAGMENT_PREFIX.length);
  if (!/^[0-9a-f]{8,64}$/.test(keyId)) return null;
  // A did:web with path segments addresses a document somewhere other than
  // `/.well-known/did.json`. Coin publishes at the well-known path only, so a
  // kid with extra segments is one this reader cannot resolve — and saying so
  // is better than resolving it somewhere it did not ask for.
  if (encoded.includes(":") && !/^[^:]+%3A\d+$/i.test(encoded)) return null;
  return { domain: encoded.replace(/%3A/i, ":"), keyId };
}

/** `header.payload.signature`, with the signature over ASCII `header.payload`. */
export function compact(signer: ReceiptSigner, header: JwsHeader, payload: Uint8Array): string {
  const encodedHeader = b64url(utf8(headerJson(header)));
  const encodedPayload = b64url(payload);
  const signingInput = utf8(`${encodedHeader}.${encodedPayload}`);
  return `${encodedHeader}.${encodedPayload}.${b64url(signer.sign(signingInput))}`;
}

/**
 * Parse and check the signature. Returns null for anything that does not
 * verify, because a caller that cannot tell "malformed" from "forged" is a
 * caller that will eventually treat one as the other.
 */
export type JwsFailure =
  | "bad_encoding"
  | "wrong_algorithm"
  | "wrong_key"
  | "wrong_kind"
  | "bad_signature";

export type JwsResult =
  | { readonly ok: true; readonly jws: ParsedJws }
  | { readonly ok: false; readonly failure: JwsFailure; readonly message: string };

export function openCompact(
  verifier: ReceiptVerifier,
  token: unknown,
  typ: DocumentTyp,
): JwsResult {
  if (typeof token !== "string" || token === "") {
    return bad("bad_encoding", "a JWS is a compact serialization string");
  }
  const parts = token.split(".");
  if (parts.length !== 3) {
    return bad("bad_encoding", `a JWS compact serialization has three parts, not ${parts.length}`);
  }
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];

  let headerBytes: Uint8Array;
  let payload: Uint8Array;
  let signature: Uint8Array;
  try {
    headerBytes = fromB64url(encodedHeader);
    payload = fromB64url(encodedPayload);
    signature = fromB64url(encodedSignature);
  } catch {
    return bad("bad_encoding", "a JWS part is not base64url");
  }
  if (payload.length === 0) return bad("bad_encoding", "there is no payload");

  let header: unknown;
  try {
    header = JSON.parse(Buffer.from(headerBytes).toString("utf8"));
  } catch {
    return bad("bad_encoding", "the JWS header is not JSON");
  }
  if (typeof header !== "object" || header === null || Array.isArray(header)) {
    return bad("bad_encoding", "the JWS header is not an object");
  }
  const fields = header as Record<string, unknown>;

  if (fields["alg"] !== JWS_ALGORITHM) {
    return bad(
      "wrong_algorithm",
      `these are signed with ${JWS_ALGORITHM}, not "${String(fields["alg"])}"`,
    );
  }
  // Before the signature, because `typ` and `kid` are inside the protected
  // header: rejecting on them is rejecting on signed data, and it tells the
  // caller it was handed the wrong document rather than a broken one.
  if (fields["typ"] !== typ) {
    return bad("wrong_kind", `this is typed "${String(fields["typ"])}", and we asked for "${typ}"`);
  }
  const kid = readKid(fields["kid"]);
  if (kid === null) {
    return bad("wrong_key", "the JWS header has no did:web key id this reader can resolve");
  }
  if (kid.keyId !== verifier.keyId) {
    return bad("wrong_key", `this was signed by ${kid.keyId}, and we hold ${verifier.keyId}`);
  }

  const signingInput = utf8(`${encodedHeader}.${encodedPayload}`);
  if (!verifier.verify(signingInput, signature)) {
    return bad("bad_signature", "that signature does not match this header and payload");
  }

  return {
    ok: true,
    jws: { header: { alg: JWS_ALGORITHM, kid: fields["kid"] as string, typ }, payload, signature },
  };
}

export interface ClaimedKid extends KidParts {
  readonly kid: string;
}

/**
 * The key a signed document claims, read out of its header without verifying
 * anything.
 *
 * Needed because of an ordering that cannot be avoided: to check a signature
 * you need the key, and to find the key you need the `kid`, which is inside
 * the thing you have not checked yet. So this is unauthenticated by
 * necessity. What makes it safe is everything downstream — the fetched DID
 * document must be the one at that domain, it must list this exact `kid`, the
 * key it publishes must hash to the key id in the fragment, and the verified
 * payload's own domain must then agree. A lie here only sends the reader to
 * look somewhere that will not confirm it.
 */
export function claimedKid(token: unknown): ClaimedKid | null {
  if (typeof token !== "string") return null;
  const encodedHeader = token.split(".")[0];
  if (encodedHeader === undefined || encodedHeader === "") return null;
  try {
    const header = JSON.parse(Buffer.from(fromB64url(encodedHeader)).toString("utf8")) as unknown;
    if (typeof header !== "object" || header === null) return null;
    const kid = (header as Record<string, unknown>)["kid"];
    const parts = readKid(kid);
    if (parts === null) return null;
    return { kid: kid as string, ...parts };
  } catch {
    return null;
  }
}

/**
 * The header, as deterministic JSON.
 *
 * Not `canonicalize` — that is for payloads, where the digest has to be a
 * name. A header is three known string fields and writing them in a fixed
 * order here keeps this file from depending on the payload rules.
 */
function headerJson(header: JwsHeader): string {
  return JSON.stringify({ alg: header.alg, kid: header.kid, typ: header.typ });
}

function bad(failure: JwsFailure, message: string): JwsResult {
  return { ok: false, failure, message };
}
