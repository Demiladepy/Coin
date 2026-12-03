import { CanonicalError, fromB64url } from "./canonical.js";
import { type PublicKeyJwk, keyIdOf } from "./keys.js";

/**
 * # `did:web`, so that signer authorization is a check and not a hope
 *
 * The upstream extension is unusually direct about this, and it is the part
 * most easily skipped: **a valid signature is not authorization**. Anyone can
 * generate a key, sign a receipt naming someone else's `resourceUrl`, and
 * present it. The signature verifies. The key has nothing to do with the shop.
 *
 * > "Verifiers MUST confirm that the signing key is authorized to act on
 * > behalf of the service identified by `resourceUrl`."
 *
 * Upstream lists the mechanisms and mandates none. Coin uses `did:web`,
 * because it is the one that needs no registry, no chain write and no DNS
 * access: the shop publishes a DID document at its own domain, over HTTPS, at
 * `/.well-known/did.json`, and a verifier resolves the `kid` against it. The
 * authority is the domain, which is also the thing the relationship on chain
 * is scoped to — `shopDomainHash` — so a receipt and a relationship are
 * anchored to the same name.
 *
 * What this does not solve, and the extension says so too: a DID document is
 * mutable, so it attests to the present. A receipt checked after a rotation
 * needs evidence of what was authorized at issuance, and nothing here
 * provides that. For Coin the loss is bounded — the relationship is on chain
 * and the chain does keep history — but a receipt verified long after the fact
 * is weaker evidence than one verified now, and that is a property of the
 * mechanism rather than of this code.
 */

export const DID_PATH = "/.well-known/did.json" as const;

export interface VerificationMethod {
  readonly id: string;
  readonly type: "JsonWebKey2020";
  readonly controller: string;
  readonly publicKeyJwk: PublicKeyJwk;
}

export interface DidDocument {
  readonly "@context": readonly string[];
  readonly id: string;
  readonly verificationMethod: readonly VerificationMethod[];
  readonly assertionMethod: readonly string[];
}

/** `did:web:<domain>`, with a port encoded the way the method spec asks. */
export function didWeb(domain: string): string {
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(domain)) {
    throw new CanonicalError(`"${domain}" is not a domain a did:web can be built from`);
  }
  return `did:web:${domain.replace(":", "%3A")}`;
}

/**
 * The document a shop serves so its receipts can be checked by a stranger.
 *
 * `assertionMethod` rather than `authentication`: the key makes statements —
 * this was the price, this was the sale — and it never signs a challenge to
 * prove the shop is present. Listing it under `authentication` would be
 * claiming a capability it is not used for.
 */
export function didWebDocument(domain: string, jwk: PublicKeyJwk): DidDocument {
  const id = didWeb(domain);
  const method = `${id}#coin-receipts-${keyIdOf(jwk)}`;
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/suites/jws-2020/v1"],
    id,
    verificationMethod: [
      { id: method, type: "JsonWebKey2020", controller: id, publicKeyJwk: jwk },
    ],
    assertionMethod: [method],
  };
}

/**
 * The key a `kid` resolves to in a served DID document, or null.
 *
 * Strict on purpose, and every rejection here is a rejection of somebody
 * else's JSON:
 *
 * - the document's `id` must be the `did:web` for the domain it was fetched
 *   from, so a document copied from another shop does not authorize anything;
 * - the method must be listed in `assertionMethod`, so a key published for
 *   some other purpose cannot sign receipts;
 * - the key id in the fragment must be the digest of the key that is actually
 *   published there, so a document cannot label a key as one it is not.
 */
export function resolveKid(document: unknown, kid: string, domain: string): PublicKeyJwk | null {
  if (typeof document !== "object" || document === null || Array.isArray(document)) return null;
  const fields = document as Record<string, unknown>;

  let expectedId: string;
  try {
    expectedId = didWeb(domain);
  } catch {
    return null;
  }
  if (fields["id"] !== expectedId) return null;
  if (!kid.startsWith(`${expectedId}#`)) return null;

  const assertion = fields["assertionMethod"];
  if (!Array.isArray(assertion)) return null;
  // A relative reference ("#coin-receipts-…") is legal in a DID document and
  // means the same method. Accept both spellings rather than only the one we
  // happen to write ourselves.
  const fragment = kid.slice(expectedId.length);
  if (!assertion.some((entry) => entry === kid || entry === fragment)) return null;

  const methods = fields["verificationMethod"];
  if (!Array.isArray(methods)) return null;
  for (const entry of methods) {
    if (typeof entry !== "object" || entry === null) continue;
    const method = entry as Record<string, unknown>;
    if (method["id"] !== kid && method["id"] !== fragment) continue;
    const jwk = method["publicKeyJwk"];
    if (typeof jwk !== "object" || jwk === null) return null;
    const key = jwk as Record<string, unknown>;
    if (key["kty"] !== "OKP" || key["crv"] !== "Ed25519" || typeof key["x"] !== "string") {
      return null;
    }
    const candidate: PublicKeyJwk = { kty: "OKP", crv: "Ed25519", x: key["x"] };
    try {
      if (fromB64url(candidate.x).length !== 32) return null;
      if (fragment !== `#coin-receipts-${keyIdOf(candidate)}`) return null;
    } catch {
      return null;
    }
    return candidate;
  }
  return null;
}
