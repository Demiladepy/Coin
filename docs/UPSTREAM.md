# Upstream pins

The x402 repository moves fast — a spec file in `specs/extensions/` changed
hours before our spike on 1 Dec 2026. Everything we depend on is pinned.

| what | pin | why |
|---|---|---|
| `x402-foundation/x402` | commit `35c770fee699683378a9ec437a72ef86650f4fbd` (HEAD on 1 Dec 2026) | the spec text our extension and the tenth rule are written against |
| `@x402/core`, `@x402/concordium`, `@x402/express` | `2.32.0`, exact | the nine rules and Concordium settlement |
| `@x402/extensions` | `2.32.0`, exact, dev only | upstream's `offer-receipt` implementation, used as the *verifier* in our interop tests |
| `@concordium/web-sdk` | `12.1.0`, exact | contract calls and account handling |
| `@cedar-policy/cedar-wasm` | `4.15.0`, exact | policy evaluation |

## We do not fork the x402 code

The project plan said to fork `x402-foundation/x402` and build
`@x402/concordium` from source. That is unnecessary: the packages are
**published on npm**. Coin therefore depends on them as exact versions and adds
the tenth rule as a layer in front, which is better in three ways:

1. "x402 checks nine rules; Coin adds the tenth" becomes literally true in the
   code, and a judge can read the delta in one small file instead of a diff
   against a monorepo.
2. No drift. A fork taken this week would rot under us during the final week.
3. The same layer works in front of our own facilitator *or* Concordium's
   hosted one.

A fork is still needed for exactly one thing: opening the **extension spec** in
`specs/extensions/`. That is a docs-only fork of the pinned commit.

## We do not reimplement `offer-receipt` either, and we did at first

Coin signs offers and receipts, and for several days it signed them in a format
of its own invention. x402 already had `extension-offer-and-receipt`, specified
and shipped. That is written up as finding #21, and the correction is the
reason `@x402/extensions` is in the table above.

It is a **dev dependency on purpose**. Coin does not call upstream's issuer to
produce artifacts — it signs them itself, because the authority fields have to
go inside the same signature and upstream's issuer builds the payload from a
fixed input. What upstream's package is used for is the other direction:

- `packages/receipts/test/interop.test.ts` verifies Coin's artifacts with
  `verifyOfferSignatureJWS` and `verifyReceiptSignatureJWS`, reads them with
  `extractOfferPayload` and `extractReceiptPayload`, and asserts that
  upstream's canonicalizer produces byte-identical output to ours.
- `scripts/check-receipt.mjs` does the same over HTTP against a running shop,
  resolving the key through the served `did:web` document, with no imports from
  this repository.

If Coin ever drifts from the extension, those fail. A dependency used as a
judge rather than as a library is the cheapest way to keep "we compose with
upstream" from becoming something we merely say.
