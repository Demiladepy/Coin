# Plan updates

`00-original-plan.txt` is kept as written on 1 Dec 2026. This file records what
has changed since, and why. Where the two disagree, this file wins.

---

## 1. Architecture: we do not run a facilitator

**Was:** *"Coin facilitator — Our server, forked from `@x402/concordium` — the
nine x402 rules plus the tenth rule, at verify and again at settle."*

**Now:** **Concordium's hosted facilitator + a Coin x402 extension on the shop's
server.**

`@x402/core` has a first-class resource-server extension interface, and its
hooks run around whichever facilitator the shop uses:

| hook | what Coin does |
|---|---|
| `enrichPaymentRequiredResponse` | advertise Coin in the 402 |
| `onBeforeVerify` | the tenth rule → `{ abort: true, reason }` |
| `onBeforeSettle` | the tenth rule again → this is what bounds the revoke race |
| `onAfterSettle` | `record_spend`, with a safe retry |
| `enrichSettlementResponse` | the receipt: what was allowed, what is left |

Better on four counts:

- **Depth of integration.** Coin runs on Concordium's official x402
  infrastructure rather than a fork of it.
- **Less to build and secure.** No sponsor account to fund for payments; their
  facilitator pays those fees.
- **The extension spec writes itself.** It *is* x402's own extension interface,
  so the upstream PR or issue is natural rather than a stretch.
- **The pitch line holds exactly.** "x402 checks nine rules; Coin adds the
  tenth" — now as a first-class x402 extension.

Also confirmed while reading the source, and not in the earlier note:

- **`AfterSettleAbortError`** exists for precisely the case where funds moved but
  the server could not persist the outcome. It fails the settle closed while
  keeping the transaction hash. Coin throws it when `record_spend` cannot be
  written, because an unrecorded spend means the cap is wrong. See
  [01-findings.md](01-findings.md) #1 and #12.
- **`dynamicInfoFields`** must list the fields that change per response
  (remaining budget, lease expiry), or strict client-echo validation fails on
  them.
- A facilitator **`settle()` timeout is an indeterminate outcome** — the
  facilitator may still have completed it. One more reason the watcher's
  reconciliation is not optional.

### Keys and money, revised

| account | was | now |
|---|---|---|
| Facilitator sponsor | ours, holds CCD for payment fees | **Concordium's.** Not ours to fund. |
| Spend recorder | not in the plan | **ours.** Pays ~EUR 0.01 per `record_spend`. |
| Owner's main / treasury / agent | unchanged | unchanged |
| Owner service key | an owner key in all but name | now a **`renewer`** role on the contract: may renew, nothing else |

## 2. Batch 0

- ~~"Fork x402-foundation/x402, build `@x402/concordium`, stand up our own
  facilitator with a CCD-funded sponsor account"~~
- **Connect to the hosted testnet facilitator with the API key.** The npm
  packages are published; no fork is needed for code. See
  [UPSTREAM.md](UPSTREAM.md).
- **New:** fund the spend-recorder account with CCD.

## 3. Batch 2

- ~~"Coin facilitator: the tenth rule at verify and settle, then record_spend"~~
- **Coin `ResourceServerExtension`:** `onBeforeVerify` + `onBeforeSettle` abort,
  `onAfterSettle` records the spend. Done — `@coin/shop`.
- **Non-payment routes:** ~~micro-fee x402 call~~ → short-lived shop-issued
  Bearer token, the `auth-hints` pattern. Done — `coinGuard`.

## 4. Libraries

Add: `@x402/core` resource-server extension hooks (`ResourceServerExtension`,
`AfterSettleAbortError`), `@x402/express` (`paymentMiddleware`,
`x402ResourceServer.registerExtension`), `@x402/concordium/exact/server`.

Remove: the facilitator fork, and `@x402/concordium/exact/facilitator` for
testnet. It stays a fallback for mainnet if no hosted mainnet facilitator
exists — the tenth rule does not care which facilitator it wraps.

## 5. Proof bank — new rows

| claim | source |
|---|---|
| Human Consent Request is an identity proof with consent wording attached, anchored on-chain with the same audit-anchor pattern as Verify & Access | Piotr, Dec 2026 |
| The consent wording "is defined by the use-case, and is not visible on chain" | Piotr, Dec 2026 |
| A facilitator `settle()` timeout is an indeterminate outcome: it may still have completed | `@x402/core` `FacilitatorConfig` docs |
| x402 provides `AfterSettleAbortError` to fail a settle closed after funds moved but the outcome could not be persisted | `@x402/core` `AfterSettleHook` docs |

---

## What Piotr's answer changes about the pitch

He confirmed two things, and both help.

1. **Human Consent Request is the same shape as our setup step.** An identity
   proof with consent wording attached, anchored on-chain using the Verify &
   Access audit-anchor pattern. So today's setup — a Verify & Access proof plus
   a consent hash — swaps for a real Human Consent Request with almost no
   change, and the relationship can point at its audit anchor. That also closes
   [01-findings.md](01-findings.md) #6, where the consent anchor currently proves
   nothing: anchor the VAA transaction and it points at a real identity event.

2. **"Time-bound consent" is only wording.** In his words the specific wording
   *"is defined by the use-case, and is not visible on chain."* The chain anchors
   it in time and makes it tamper-proof. Nothing on-chain enforces the expiry,
   counts spending against it, or lets you withdraw it.

Which gives the sharpest version of the pitch so far:

> **Concordium lets a use case ask for time-bound consent. Coin makes
> "time-bound" true.**
>
> Their consent record says what was agreed. Our relationship enforces it:
> lease expiry, cap, revoke, and the shop's check.

That is deeper integration with their newest feature, not competition with it.

### Follow-up worth asking while he is responsive

1. Is Human Consent Request usable on **testnet before 9 December**, and is
   there an SDK or API to trigger a request from a backend and read the
   resulting audit anchor? If yes, setup moves onto the real thing instead of
   our imitation of it — a large gain on depth of integration.
2. Is there a **hosted mainnet facilitator**, or should mainnet deployments run
   their own from `@x402/concordium`? If not, we run the package's own
   facilitator for the mainnet demo only.
3. Which service is the API key for — the hosted facilitator, Agent IDP on
   DevNet, the registry, or the ID app? It changes which batch it belongs to,
   and a facilitator key is not interchangeable with a chain key.
