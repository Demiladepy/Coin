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

---

## References

- [Exact Payment Scheme for Concordium](../schemes/exact/scheme_exact_concordium.md) — the nine MUST rules this extends
- [Extension: `payment_identifier`](payment_identifier.md) — the echo convention this deliberately does not require
- [Extension: `extension-offer-and-receipt`](extension-offer-and-receipt.md) — signed receipts, which pair naturally with a recorded spend
- [Extension: `extension-auth-hints`](extension-auth-hints.md) — identifying a payer on routes that carry no payment
