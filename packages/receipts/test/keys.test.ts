/**
 * The derived receipt key.
 *
 * It exists for one reason: a serverless shop is many processes, and a key
 * generated at boot means the instance that signs a receipt and the instance
 * that serves the `did:web` document can be different ones. These tests pin
 * the property that fixes it -- same seed, same key -- and the round trip that
 * proves the derivation is not merely deterministic but correct.
 */
import { describe, expect, it } from "vitest";
import { receiptKeyFromSeed, signerFromPem, verifierFromJwk } from "../src/keys.js";

describe("receiptKeyFromSeed", () => {
  it("gives the same key for the same seed", () => {
    const a = receiptKeyFromSeed("coin-demo:vinoteca.example:13270,0");
    const b = receiptKeyFromSeed("coin-demo:vinoteca.example:13270,0");
    expect(a.keyId).toBe(b.keyId);
    expect(a.publicKeyJwk.x).toBe(b.publicKeyJwk.x);
    expect(a.privateKeyPem).toBe(b.privateKeyPem);
  });

  it("gives a different key for a different seed", () => {
    expect(receiptKeyFromSeed("one").keyId).not.toBe(receiptKeyFromSeed("two").keyId);
  });

  // The failure this exists to prevent: a serverless shop signs on one
  // instance and serves its did:web document from another. If the derived key
  // did not round-trip through sign and verify, that would show up as a
  // perfectly valid receipt that nobody can check.
  it("signs something a verifier built from its own public half accepts", () => {
    const key = receiptKeyFromSeed("round-trip");
    const signer = signerFromPem(key.privateKeyPem);
    const verifier = verifierFromJwk(key.publicKeyJwk);
    const message = new TextEncoder().encode("the cap is a ceiling");
    expect(verifier.verify(message, signer.sign(message))).toBe(true);
  });
});
