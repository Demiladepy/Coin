import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as nodeSign,
  verify as nodeVerify,
  type KeyObject,
} from "node:crypto";
import { CanonicalError, b64url, fromB64url } from "./canonical.js";

/**
 * # The shop's receipt key
 *
 * Ed25519, and asymmetric on purpose.
 *
 * The shop already signs something — the action token — with an HMAC, and that
 * is right, because the only party who ever verifies an action token is the
 * shop that issued it. A receipt is the opposite: its whole value is that
 * somebody who is *not* the shop can check it. The owner reading their agent's
 * history, another shop weighing an agent's reputation, a judge checking a
 * claim in a demo. A shared secret cannot do that without being shared, and a
 * secret shared with a verifier is a secret that can forge.
 *
 * So the shop publishes the public half — `publicKeyJwk`, servable at a
 * well-known path — and signs with the private half. The key id is a digest of
 * the public key, so a receipt names the key that signed it and a rotation
 * cannot be made to look like the old key.
 */
export const ALGORITHM = "ed25519" as const;

export interface ReceiptSigner {
  readonly keyId: string;
  sign(bytes: Uint8Array): Uint8Array;
  readonly publicKeyJwk: PublicKeyJwk;
}

export interface ReceiptVerifier {
  readonly keyId: string;
  verify(bytes: Uint8Array, signature: Uint8Array): boolean;
}

/** The public half, as a JWK — what a shop serves so receipts can be checked. */
export interface PublicKeyJwk {
  readonly kty: "OKP";
  readonly crv: "Ed25519";
  /** base64url of the 32 raw public key bytes. */
  readonly x: string;
}

export interface GeneratedKey {
  /** PKCS#8 PEM. Treat it like any other private key: outside the repository. */
  readonly privateKeyPem: string;
  readonly publicKeyJwk: PublicKeyJwk;
  readonly keyId: string;
}

/** A fresh receipt key. The private half is returned once and never stored here. */
export function generateReceiptKey(): GeneratedKey {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const jwk = readJwk(publicKey);
  return {
    privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicKeyJwk: jwk,
    keyId: keyIdOf(jwk),
  };
}

/**
 * A receipt key derived from a seed, so every instance of a shop has the same one.
 *
 * Needed because a serverless shop is many processes. A key generated at boot
 * means the instance that signs a receipt and the instance that serves the
 * `did:web` document can be different ones, and the signature then fails to
 * verify against a document that is perfectly valid — which looks exactly like
 * a forged receipt. That is the worst possible failure mode for a project whose
 * argument is that its evidence can be checked.
 *
 * **This is not key custody.** A seed that lives in a public bundle is public,
 * so a receipt signed under a derived key proves the *format* and the shop's
 * *statement* — that these were the terms, this was the cap, this is what was
 * left — and proves nothing about who the shop is. A production shop holds a
 * real key and publishes rotations; see `docs/09-mainnet.md`. Anything built on
 * this should say so where a reader will see it, as the deployed shop does.
 */
export function receiptKeyFromSeed(seed: string): GeneratedKey {
  // Ed25519's private key *is* 32 bytes, so a PKCS#8 wrapper around a hashed
  // seed is the whole derivation. The prefix is the fixed DER header for an
  // Ed25519 PrivateKeyInfo; Node has no "import a raw seed" API for it.
  const raw = createHash("sha256").update(seed, "utf8").digest();
  const der = Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    raw,
  ]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const publicKey = createPublicKey(privateKey);
  const jwk = readJwk(publicKey);
  return {
    privateKeyPem: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicKeyJwk: jwk,
    keyId: keyIdOf(jwk),
  };
}

/** A signer from a PKCS#8 PEM private key. */
export function signerFromPem(pem: string): ReceiptSigner {
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    // No cause attached: a key parse error can quote the key.
    throw new CanonicalError("that is not a PKCS#8 private key");
  }
  if (key.asymmetricKeyType !== "ed25519") {
    throw new CanonicalError(`receipts are signed with ed25519, not ${String(key.asymmetricKeyType)}`);
  }
  const jwk = readJwk(createPublicKey(key));
  return {
    keyId: keyIdOf(jwk),
    publicKeyJwk: jwk,
    sign(bytes) {
      return new Uint8Array(nodeSign(null, bytes, key));
    },
  };
}

/** A verifier from a published JWK. This is all a third party needs. */
export function verifierFromJwk(jwk: PublicKeyJwk): ReceiptVerifier {
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") {
    throw new CanonicalError("that is not an Ed25519 public key JWK");
  }
  const raw = fromB64url(jwk.x);
  if (raw.length !== 32) {
    throw new CanonicalError(`an Ed25519 public key is 32 bytes, not ${raw.length}`);
  }
  let key: KeyObject;
  try {
    key = createPublicKey({ key: jwk as unknown as import("node:crypto").JsonWebKey, format: "jwk" });
  } catch {
    throw new CanonicalError("that Ed25519 public key JWK is not usable");
  }
  return {
    keyId: keyIdOf(jwk),
    verify(bytes, signature) {
      // A wrong-length signature makes `verify` throw rather than return
      // false, and a verifier that throws on bad input is a verifier that
      // fails open the first time someone wraps it in a try.
      if (signature.length !== 64) return false;
      try {
        return nodeVerify(null, bytes, key, signature);
      } catch {
        return false;
      }
    },
  };
}

/**
 * The key id: the first 128 bits of SHA-256 over the raw public key.
 *
 * Derived rather than chosen, so two shops cannot collide on a label and a
 * rotated key cannot claim to be the old one.
 */
export function keyIdOf(jwk: PublicKeyJwk): string {
  const raw = fromB64url(jwk.x);
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

export function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function readJwk(publicKey: KeyObject): PublicKeyJwk {
  const exported = publicKey.export({ format: "jwk" }) as { kty?: string; crv?: string; x?: string };
  if (exported.kty !== "OKP" || exported.crv !== "Ed25519" || typeof exported.x !== "string") {
    throw new CanonicalError("this key is not Ed25519");
  }
  return { kty: "OKP", crv: "Ed25519", x: exported.x };
}

export { b64url, fromB64url };
