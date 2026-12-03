# Extension: `coin-authority`

## Summary

The `coin-authority` extension lets a resource server declare that it checks
**whether a payer is authorised to be spending at all**, and lets it report the
outcome of that check back to the payer in a machine-readable form.

Every `exact` scheme today answers *"is this transaction well-formed and will it
settle?"* The Concordium scheme makes that explicit with nine MUST rules:
transaction version, sender identity, sponsor identity, transfer destination,
exact amount, asset type, expiry, sender signature, and payload safety. All nine
are properties of the transaction. **None of them asks whether the account
sending it is still allowed to send it** — whether a human ever agreed to this
spending, whether that agreement has been withdrawn, whether it has expired, or
whether this particular purchase is inside its scope.

For a payer that is a person, that question is answered by the person being
there. For a payer that is an autonomous agent, nobody is there, and the only
limit is the balance of the account the agent holds.

This extension adds the missing question as a tenth check, and standardises how
a server advertises it and how it reports a refusal.

It is deliberately **not** a payment scheme and not a replacement for any of the
nine rules. It composes with `exact` on any chain, and with
[`extension-offer-and-receipt`](extension-offer-and-receipt.md) and
[`extension-auth-hints`](extension-auth-hints.md).

---

## Design note: why the client is not asked for anything

The obvious design is for the resource server to hand the payer an authority
identifier and have the payer echo it back, as
[`payment_identifier`](payment_identifier.md) does. This extension deliberately
does **not** require that, for three reasons:

1. **The server does not know the payer yet.** A `402` is written before any
   payment arrives, so a server cannot name a payer-specific authority record in
   it.
2. **The payer already identifies itself.** Every payment carries a sender. On
   Concordium the `exact` scheme states that facilitators MUST treat
   `signedTransaction.header.sender` as the source of truth; on EVM and SVM the
   signer is likewise recoverable. The recipient is in
   `PaymentRequirements.payTo`. The pair `(sender, payTo)` is therefore always
   available without the payer doing anything.
3. **An unmodified client must work.** The value of an authority layer is that
   it governs agents nobody has modified. Requiring an echo would make
   conformance a property of the client library, not of the server.

So: **resolution is by `(sender, payTo)`**, and
`extensions["coin-authority"].info.id` in the `PaymentPayload` is an **optional
disambiguator** for the case where one payer holds several distinct authority
records with one recipient. A server MUST NOT require it.

---

## `PaymentRequired`

A resource server advertises that it enforces an authority check:

```json
{
  "x402Version": 2,
  "resource": { "url": "https://vinoteca.example/orders" },
  "accepts": [
    {
      "scheme": "exact",
      "network": "ccd:4221332d34e1694168c2a0c0b3fd0f27",
      "amount": "1800",
      "asset": "EURR",
      "payTo": "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW",
      "maxTimeoutSeconds": 15
    }
  ],
  "extensions": {
    "coin-authority": {
      "info": {
        "version": 1,
        "authority": "ccd:4221332d34e1694168c2a0c0b3fd0f27/contract/9001,0",
        "resolvesBy": "sender-recipient",
        "required": true
      },
      "schema": {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
          "version": { "type": "integer", "const": 1 },
          "authority": { "type": "string" },
          "resolvesBy": { "type": "string", "enum": ["sender-recipient", "id"] },
          "required": { "type": "boolean" },
          "id": { "type": "string", "minLength": 1, "maxLength": 128 }
        },
        "required": ["version", "authority", "resolvesBy", "required"]
      }
    }
  }
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `version` | integer | Yes | Extension version. `1`. |
| `authority` | string | Yes | Where the authority record lives, so a payer can verify the server's claim independently. A CAIP-2 network identifier, then a locator. |
| `resolvesBy` | string | Yes | `sender-recipient` (default, no payer involvement) or `id` (the payer must echo an `id`). |
| `required` | boolean | Yes | Whether the server refuses payers with no authority record. `false` means the check is advisory and a payment without one still settles. |
| `id` | string | No | Present only when `resolvesBy` is `id`. |
| `receiptKeyId` | string | No | See *Composing with `offer-receipt`*. |
| `receiptKid` | string | No | The `did:web` URL a signed artifact's `kid` names. |
| `receiptKey` | object | No | The same key inline, as a JWK. A convenience: it saves a fetch for a client that trusts this response, and proves nothing to one that does not. |
| `offers` | array | No | Signed offers, in `offer-receipt`'s shape, for a server that implements only this extension. |
| `offerDigest` | string | No | Hex SHA-256 over the offer's signed payload bytes. |

**`maxTimeoutSeconds` matters more under this extension than without it.** It
bounds how long a signed payment stays spendable, and therefore the window in
which a withdrawal of authority can land after the payer has signed but before
settlement. Servers enforcing authority SHOULD set it as low as their settlement
path allows.

---

## `PaymentPayload`

A payer that has nothing to add sends nothing. The extension still applies.

A payer disambiguating between several authority records echoes the extension
with an `id`:

```json
{
  "extensions": {
    "coin-authority": {
      "info": { "version": 1, "id": "7" },
      "schema": { "...": "as advertised" }
    }
  }
}
```

A server MUST NOT treat an absent echo as a failure when `resolvesBy` is
`sender-recipient`, and MUST NOT trust an echoed `id` that resolves to a record
whose payer is not the transaction's sender.

---

## `VerifyResponse` and `SettleResponse`

The outcome is reported in `extensionResponses["coin-authority"]`, on both
`/verify` and `/settle`.

On a refusal, `isValid` is `false` and `invalidReason` is `coin_` followed by
the refusal code:

```json
{
  "isValid": false,
  "invalidReason": "coin_over_cap",
  "invalidMessage": "500.00 EURR would exceed what is left this period (42.00 EURR of 60.00 EURR)",
  "extensionResponses": {
    "coin-authority": {
      "allowed": false,
      "refusal": "over_cap",
      "message": "500.00 EURR would exceed what is left this period (42.00 EURR of 60.00 EURR)"
    }
  }
}
```

On success:

```json
{
  "isValid": true,
  "extensionResponses": {
    "coin-authority": {
      "allowed": true,
      "amount": "1800",
      "remaining": "4200",
      "cap": "6000",
      "periodEnd": "2026-12-20T00:00:00.000Z",
      "expiresAt": "2026-12-02T12:00:00.000Z"
    }
  }
}
```

Amounts are **decimal strings in the asset's base units**, never JSON numbers:
an authority limit denominated in a token with 18 decimals exceeds the range of
an IEEE-754 double, and a cap that silently rounds is not a cap.

### Refusal codes

| Code | Meaning |
|---|---|
| `no_authority` | No authority record exists for this payer and recipient. |
| `not_live` | A record exists but is withdrawn, closed, expired, or not yet in force. |
| `wrong_payer` | The record's payer is not the transaction's sender. |
| `wrong_recipient` | The record's recipient is not `payTo`. |
| `wrong_asset` | The payment's asset is not the one the limit is denominated in. |
| `domain_mismatch` | The resource's domain is not the one the record was agreed for. |
| `payer_not_registered` | The payer's entry in an agent registry is not active. |
| `over_cap` | Amount plus spend in the current period would exceed the limit. |
| `policy_unavailable` | The server cannot read the terms this record commits to. |
| `policy_mismatch` | The server's copy of the terms does not match the committed hash. |
| `policy_denied` | The terms do not allow this action. |

`wrong_asset` deserves its own code rather than being folded into `not_live`:
without it a payer could settle in a different asset and be metered against the
wrong limit, or against none.

---

## Composing with `offer-receipt`

Everything above concerns **authority**: whether a payer is allowed to be
spending. A server that enforces authority usually also wants to answer a
second question later — *what was this payment for?* — and the chain cannot
answer it. A settlement records that an amount moved between two accounts. It
does not record the basket, and most servers would not want it to.

x402 already answers that question. [`extension-offer-and-receipt`](extension-offer-and-receipt.md)
specifies signed offers and receipts, their payloads, their JWS and EIP-712
envelopes, and — the part most easily skipped — the requirement that a verifier
confirm the signing key is *authorized* for the resource, not merely that the
signature is valid.

**This extension does not redefine any of that.** An earlier draft of this
document did, with its own envelope and its own field names, and that was a
mistake: two envelopes for one job are worse than either envelope. What follows
is only the part `offer-receipt` leaves open, which is what an authority-aware
server has to add to a receipt for the receipt to be worth keeping.

A server MAY implement `coin-authority` without `offer-receipt`, and the
reverse. A server that implements both SHOULD do what this section describes.

### What an authority server adds to the payload

`offer-receipt` fixes the required payload fields and says nothing about
others. A `coin-authority` server that signs artifacts puts its additions in a
single `coin` member of the **signed payload**:

```json
{
  "version": 1,
  "network": "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  "resourceUrl": "https://vinoteca.example/orders",
  "payer": "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN",
  "issuedAt": 1796340000,
  "transaction": "a1b2c3…",
  "coin": {
    "v": 1,
    "offerDigest": "1f0c…e4",
    "relationshipId": "7",
    "owner": "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3",
    "shop": "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW",
    "domain": "vinoteca.example",
    "action": "pay",
    "asset": "EURR",
    "decimals": 2,
    "amount": "1800",
    "remaining": "4200",
    "cap": "6000",
    "periodEnd": "2026-12-20T00:00:00Z",
    "policyHash": "b3f1…",
    "recordTx": "c9d0…"
  }
}
```

The nesting is what makes this compose rather than fork. A verifier that
implements only `offer-receipt` reads the top-level fields, verifies the
signature over the whole payload, and ignores a member it does not recognise. A
verifier that knows `coin-authority` reads `coin` as well, and gets it **under
the same signature** rather than alongside it. Nothing is signed twice and
nothing load-bearing sits outside the signature.

An offer's `coin` member carries `domain`, `action`, `decimals`, `description`
and `nonce` on the same basis: an offer in an authority system is judged by a
policy, and a policy needs to know which action is being attempted and what
the amount means.

### Where the artifacts go

Per `offer-receipt`, offers belong in `extensions["offer-receipt"].info.offers[]`
and the receipt in `extensions["offer-receipt"].info.receipt`. A server
implementing both extensions SHOULD place them there and nowhere else.

A server implementing only `coin-authority` MAY place the same artifacts, in
the same shape, under its own `info` — `offers[]`, `offerDigest`, and
`receipt` — because an extension can only write its own `info`. The bytes are
identical either way, which is the point: the location is a deployment detail
and the artifact is not.

### Requirements on an implementation

- **`format: "jws"` with `alg: "EdDSA"`** is what this document's reference
  implementation signs, over Ed25519. `offer-receipt` permits it; this
  extension requires nothing further of the algorithm.
- **The signed payload MUST be canonical JSON** (JCS, RFC 8785). `offer-receipt`
  does not require this of the JWS branch, where the signature is over the
  bytes as sent. `coin-authority` does, because `coin.offerDigest` names an
  offer by the SHA-256 of its signed payload bytes, and two encodings of one
  document would be two names for it. A verifier SHOULD re-encode the parsed
  payload and reject a mismatch.
- **The JWS protected header MUST include `typ`**: `application/x402-offer+json`
  for an offer, `application/x402-receipt+json` for a receipt. This is the one
  place where this extension asks for more than `offer-receipt`'s JWS branch,
  and the reason is a gap in that branch rather than a preference. The EIP-712
  branch separates the two document types by signing domain (`name: "x402
  offer"` against `"x402 receipt"`), so a signature over an offer cannot be
  read as a signature over a receipt. The JWS branch has no equivalent: both
  are a bare `{alg, kid}` header over a JSON object, and the only thing
  preventing confusion is that the required field sets happen to differ — a
  defence by accident. `typ` is JOSE's mechanism for exactly this, it is inside
  the protected header and therefore inside the signature, and a verifier that
  asked for a receipt can reject an offer before reading a single field.
  *This requirement is proposed upstream; see the note at the end of this
  document.*
- **Signer authorization MUST be checked, by `did:web`.** `offer-receipt`
  requires authorization to be verified and mandates no mechanism. This
  extension picks `did:web`, because it needs no registry, no chain write and
  no DNS access: `kid` is `did:web:<domain>#<fragment>`, which resolves to
  `https://<domain>/.well-known/did.json`, and the document says which key the
  domain authorizes under `assertionMethod`. A verifier MUST confirm the
  document's own `id` matches the domain it was fetched from, and MUST reject a
  key that is published but not listed as an assertion method.
  The authority is the domain, which is also what the authority record on chain
  is scoped to (`shopDomainHash`), so a receipt and an authority record are
  anchored to the same name. As `offer-receipt` notes, a DID document is
  mutable and therefore attests to the present; a verifier checking a receipt
  after a key rotation has weaker evidence, and this extension does not fix
  that.
- **Verification order is normative.** Resolve the key, verify the signature,
  and only then read a field of the payload. Nothing may act on the contents
  of an unverified document.
- **`coin.offerDigest` MAY be `null`.** A server that cannot find the offer a
  settlement answers MUST say so rather than signing a reconstructed one,
  which would turn a pre-commitment into a claim made after the fact.
- **`coin.recordTx` MAY be `null`**, for the same reason: the spend record is a
  separate transaction and it can fail after settlement has succeeded.
- **Signing MUST NOT be able to fail a payment.** A server that cannot sign
  still settles and still returns a valid `SettleResponse`, without a receipt.
  Authority fails closed; bookkeeping fails open.
- **`transaction` SHOULD be included.** `offer-receipt` makes it optional and
  privacy-minimal by default, on the grounds that naming the settlement invites
  correlation. The reasoning does not transfer here: the authority record this
  payment happened under is already a public object on a public chain, and the
  spend has already been written against it. There is no correlation left to
  withhold, and withholding it would only make the receipt harder to check.

---

## Where the check runs

The extension does not require a particular component to perform it. Two
placements are useful, and they are not exclusive:

- **In the resource server**, as a resource-server extension whose
  `onBeforeVerify` / `onBeforeSettle` hooks abort and whose `onAfterSettle` hook
  records the spend. This composes with **any** facilitator, including a hosted
  one the server does not operate, and is the recommended placement.
- **In the facilitator**, as part of its verification, for a facilitator that
  wants to offer the check as a service.

Servers SHOULD run the check **twice**: once at `/verify`, and again
immediately before settlement. Authority can be withdrawn between the two, and
re-checking is what bounds that race to `maxTimeoutSeconds`.

---

## Recording spend

A limit that counts spending needs settled payments written back to the
authority record. This cannot be atomic with settlement on chains whose scheme
permits only one transfer operation per transaction — the Concordium `exact`
scheme states this explicitly — so the write is necessarily a second operation
after settlement.

Two consequences implementers MUST handle:

1. **The write can fail after the money has moved.** The outcome is then a
   settled payment that no limit counted. Servers SHOULD fail the settlement
   closed in this case rather than fulfil, and SHOULD reconcile independently by
   matching on-chain transfers against recorded spends.
2. **A timed-out write is indeterminate.** Retrying blind double-counts.
   Authority records SHOULD therefore accept an expected sequence number and
   reject a write that does not match, so a retry is safe and tells the caller
   which of the two outcomes occurred.

The settlement transaction hash is the natural join key between a transfer and
the spend recorded for it, and SHOULD be stored with the record.

---

## Security considerations

- **An authority check is not a spending limit.** It is enforced by the parties
  who choose to run it. A payer with a funded account can pay a recipient that
  does not check. Implementers should be plain about this: the check bounds what
  a *cooperating* recipient will accept, and independent reconciliation is what
  detects the rest.
- **Terms kept off-chain and committed by hash must be salted.** The terms of a
  spending authority are low-entropy — an amount, a period, a category, a
  domain — and a bare hash of them is brute-forceable. Commit to a document
  containing a random salt.
- **Do not let the payer choose which record governs it.** An echoed `id` is a
  hint. Resolve it, then verify the record's payer against the transaction's
  sender before honouring it.
- **The advertised `authority` locator is the server's claim.** A payer that
  wants assurance should read the record itself; this extension exists partly so
  that it can.
- **Refusal messages are read by automated payers.** Keep them free of
  configuration, keys, and internal identifiers.

---

## Reference implementation

Coin implements this extension for Concordium: a relationship contract holding
the authority records, a resource-server extension carrying the tenth rule, and
a watcher that reconciles on-chain transfers against recorded spends.

<https://github.com/Demiladepy/Coin>

Its offers and receipts are checked against **`@x402/extensions/offer-receipt`**
— upstream's own implementation — rather than against its own verifier, so the
claim that it composes rather than forks is tested rather than asserted. That
test covers three things: that the two canonicalizers produce identical bytes
for the same payload, that `verifyOfferSignatureJWS` and
`verifyReceiptSignatureJWS` accept artifacts this implementation signed, and
that `extractOfferPayload` and `extractReceiptPayload` read them with no
knowledge of `coin-authority` at all.

A runnable version of the same check is `scripts/check-receipt.mjs`, which asks
a live server for an offer and a receipt, resolves the `kid` through the served
`did:web` document, and verifies both with upstream code only.

---

## Note to the editors: `typ` in the JWS branch

One requirement in this document is not an extension of `offer-receipt` but a
suggested correction to it, and it is separated out here so it can be taken or
left on its own.

`offer-receipt` §3.2 gives the EIP-712 branch domain separation between the two
document types, through the domain `name` — `"x402 offer"` against
`"x402 receipt"` — and says so explicitly. The JWS branch (§3.3) requires only
`alg` and `kid`. A signed offer and a signed receipt are therefore both a bare
`{alg, kid}` header over a JSON object, with nothing in the signed data saying
which one it is.

The practical gap is narrow, because the required field sets differ: an offer
has `scheme`, `asset`, `payTo` and `amount`; a receipt has `payer` and
`issuedAt`. A verifier that checks required fields after verifying will usually
reject a swapped document. But that is a defence that falls out of the field
lists rather than one the specification provides, and it weakens as either
payload gains optional fields.

The suggested fix is one line in §3.3: require the protected header to include
`typ`, with values `application/x402-offer+json` and
`application/x402-receipt+json`. It is a registered JOSE header parameter, it is
inside the protected header and therefore inside the signature, it costs a
verifier one string comparison before it parses anything, and it gives the JWS
branch the separation the EIP-712 branch already has.

It is backward-compatible in the direction that matters: a verifier that
ignores `typ` is unaffected, which this implementation confirmed by checking
its own `typ`-bearing artifacts with upstream's current verifier. It is not
backward-compatible for a verifier that *requires* `typ` reading older
artifacts, so it would want the usual treatment for a new MUST — which, given
that §1 already marks wire shape and field placement as unstable while
behavioural requirements are stable, is a question for the editors rather than
for this document.

---

## References

- [Exact Payment Scheme for Concordium](../schemes/exact/scheme_exact_concordium.md) — the nine MUST rules this extends
- [Extension: `payment_identifier`](payment_identifier.md) — the echo convention this deliberately does not require
- [Extension: `extension-offer-and-receipt`](extension-offer-and-receipt.md) — signed receipts, which pair naturally with a recorded spend
- [Extension: `extension-auth-hints`](extension-auth-hints.md) — identifying a payer on routes that carry no payment
