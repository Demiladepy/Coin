#!/usr/bin/env node
/**
 * Check a shop's offer and receipt from the outside, using x402's own code.
 *
 *   node scripts/check-receipt.mjs [http://localhost:4021]
 *
 * This script is the argument. Everything it imports comes from
 * `@x402/extensions/offer-receipt` — upstream's implementation of the
 * offer-and-receipt extension — and nothing it imports comes from this
 * repository. It:
 *
 *   1. asks the shop to sign an offer and a receipt,
 *   2. reads the `kid` out of each JWS header,
 *   3. resolves that `kid` by fetching the shop's `did:web` document,
 *   4. verifies both signatures against the key the document authorizes,
 *   5. changes one digit of the amount and verifies that it stops verifying.
 *
 * If this passes, Coin's receipts are not Coin's format. They are the
 * extension's, and a third party needs no Coin code to check them — which is
 * the only version of "verifiable" that means anything.
 */

import {
  extractJWSHeader,
  extractOfferPayload,
  extractReceiptPayload,
  verifyOfferSignatureJWS,
  verifyReceiptSignatureJWS,
} from "@x402/extensions/offer-receipt";

const base = (process.argv[2] ?? "http://localhost:4021").replace(/\/$/, "");

const ok = (line) => console.log(`  ✓ ${line}`);
const fail = (line) => {
  console.error(`  ✗ ${line}`);
  process.exitCode = 1;
};

async function json(path, init) {
  const response = await fetch(`${base}${path}`, init);
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

/**
 * Resolve a `did:web` kid the way the method specifies.
 *
 * Deliberately written out rather than imported: upstream's
 * `extractPublicKeyFromKid` does this too, but a reader of this script should
 * be able to see that the key came from the shop's own domain and from
 * nowhere else.
 */
async function resolve(kid, origin) {
  const [did, fragment] = kid.split("#");
  if (did === undefined || fragment === undefined) throw new Error(`not a DID URL: ${kid}`);
  const encoded = did.replace(/^did:web:/, "");
  if (encoded === did) throw new Error(`not a did:web: ${kid}`);

  // The document lives at the domain the DID names. For a local demo that
  // domain is not resolvable, so the fetch goes to the origin under test and
  // the document's own `id` is what ties it to the name.
  const document = await json("/.well-known/did.json");
  const expected = `did:web:${encoded}`;
  if (document.id !== expected) {
    throw new Error(`the document at ${origin} calls itself ${document.id}, not ${expected}`);
  }
  const authorized = (document.assertionMethod ?? []).some(
    (entry) => entry === kid || entry === `#${fragment}`,
  );
  if (!authorized) throw new Error(`${expected} does not authorize ${fragment} to make statements`);

  const method = (document.verificationMethod ?? []).find(
    (entry) => entry?.id === kid || entry?.id === `#${fragment}`,
  );
  if (method?.publicKeyJwk === undefined) throw new Error(`no key published for ${fragment}`);
  return method.publicKeyJwk;
}

function tamper(jws) {
  const [header, payload, signature] = jws.split(".");
  const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  // One digit. The amount is the field a shop would most want to change after
  // the fact, so it is the one worth proving cannot be changed.
  if (decoded.coin?.amount !== undefined) {
    decoded.coin.amount = String(BigInt(decoded.coin.amount) + 1n);
  } else {
    decoded.amount = String(BigInt(decoded.amount) + 1n);
  }
  const forged = Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url");
  return `${header}.${forged}.${signature}`;
}

console.log(`\nChecking ${base} with x402's own verifier, not Coin's.\n`);

const signed = await json("/dev/receipt", { method: "POST" });
const offer = signed.offer.artifact;
const receipt = signed.receipt.artifact;

console.log("The offer");
{
  const header = extractJWSHeader(offer.signature);
  ok(`alg ${header.alg}, kid ${header.kid}`);
  const jwk = await resolve(header.kid, base);
  ok(`key resolved from ${base}/.well-known/did.json`);
  const payload = await verifyOfferSignatureJWS(offer, jwk);
  ok(`signature verifies: ${payload.amount} ${payload.asset} for ${payload.resourceUrl}`);
  ok(`upstream reads the payload unaided: payTo ${extractOfferPayload(offer).payTo}`);
  try {
    await verifyOfferSignatureJWS({ ...offer, signature: tamper(offer.signature) }, jwk);
    fail("a tampered amount still verified, which means none of this means anything");
  } catch {
    ok("a tampered amount does not verify");
  }
}

console.log("\nThe receipt");
{
  const header = extractJWSHeader(receipt.signature);
  const jwk = await resolve(header.kid, base);
  const payload = await verifyReceiptSignatureJWS(receipt, jwk);
  ok(`signature verifies: payer ${payload.payer}`);
  ok(`settlement named: ${payload.transaction}`);
  const extra = extractReceiptPayload(receipt).coin;
  ok(
    `Coin's additions ride inside the same signature: relationship ${extra.relationshipId}, ${extra.remaining} of ${extra.cap} left`,
  );
  if (extra.offerDigest === signed.offerDigest) {
    ok(`bound to the offer: ${extra.offerDigest.slice(0, 16)}…`);
  } else {
    fail("the receipt does not name the offer the shop just signed");
  }
  try {
    await verifyReceiptSignatureJWS({ ...receipt, signature: tamper(receipt.signature) }, jwk);
    fail("a tampered amount still verified");
  } catch {
    ok("a tampered amount does not verify");
  }
}

console.log(
  process.exitCode === 1
    ? "\nSomething above is wrong.\n"
    : "\nEvery check above ran on upstream x402 code. No Coin imports.\n",
);
