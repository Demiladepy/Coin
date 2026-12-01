# Spike: how Coin attaches to x402 on Concordium

Run 1 Dec 2026 against `x402-foundation/x402@main` (the repo is moving — the
`builder_code` extension spec changed four hours before this was written).

Sources read:
- `specs/schemes/exact/scheme_exact_concordium.md` — the Concordium `exact`
  scheme, including the nine MUST verification rules
- `specs/extensions/payment_identifier.md` — the extension echo convention
- `specs/extensions/extension-auth-hints.md` — authentication for non-payment routes
- Concordium's sponsored-transactions tutorial, on `check_account_signature`

Note the protocol version: the Concordium scheme is **x402 v2**
(`"x402Version": 2`), and the core spec is `specs/x402-specification-v2.md`.

---

## Q1. Can a Coin relationship id ride in an extension field with an unmodified agent?

**Yes, the mechanism exists — but we should not depend on it. Resolve by
`(agent, shop)` instead.**

There *is* a generic top-level `extensions` object on both `PaymentRequired`
(server → client) and `PaymentPayload` (client → server → facilitator), shaped
as:

```json
"extensions": { "<name>": { "info": { ... }, "schema": { ... } } }
```

and `payment-identifier` documents the round trip in as many words: *"Client
echoes the extension and appends an `id`."* Facilitators consume
`PaymentPayload`, so a tenth rule can read `extensions`.

Three reasons not to build the headline claim on it:

1. **Echo behaviour is live and churning.** The most recent commit to
   `builder_code.md` exists because *"facilitators dropped `a` and `s` when the
   client echoed builder-code without an `info` object"*. The fix tightened the
   spec to require `info`. Betting "bring the agent you already run" on a
   convention that broke this week is a bad trade for a demo.
2. **The shop does not know the agent when it writes the 402.** The 402 goes
   out before any payment arrives, so the shop cannot name a relationship id in
   it — unless the agent authenticates first, which is a different extension.
3. **We do not need the client's help.** The Concordium scheme says
   *"Facilitators MUST treat `signedTransaction.header.sender` as the source of
   truth"*, and `payTo` is already in the requirements. So **(sender, payTo) =
   (agent account, shop account)** identifies the relationship with zero client
   involvement.

### Decision

Resolve the relationship by **`(agent, shop)`**. Treat
`extensions["coin-authority"].info.relationshipId` as an *optional
disambiguator* for the case where one agent holds several relationships with one
shop, and never as a requirement.

**Consequence for the contract:** it needs an `(agent, shop) → id` lookup, which
it did not have. Implemented in this phase.

**Consequence for the pitch:** "the agent is never modified" is now literally
and provably true, with no dependency on client behaviour. That is a stronger
claim than the plan's original rule 1, which required the agent to carry a Coin
id it has no reason to know about.

---

## Q2. Can the agent's payment signature be re-verified on-chain?

**No — and the reason it can't also shows why it would solve the wrong problem.**

The client signs a **V1 sponsored transaction**. Concordium deliberately
separates transaction signatures from message signatures. From Concordium's own
sponsored-transactions tutorial:

> The Concordium Wallet for Web prepends the message with the account address
> and 8 zero bytes before signing it. This ensures that signed messages
> (prepended with 8 zero bytes and the account address) can be distinguished
> from transactions (prepended with the account nonce and the account address).

`check_account_signature(address, signatures, data)` verifies signatures over
whatever `data` the contract supplies, and the domain separation exists exactly
so that a transaction signature is not a valid message signature. A contract
could in principle reconstruct a transaction's sign-hash pre-image and verify
against that — but re-implementing Concordium's transaction serialisation inside
a Wasm contract, correctly, in a week, is not a sane bet. The node exposes
`GetTransactionSignHash` precisely because it is not trivial.

**And it would still be the wrong half of the problem.** A verified agent
signature proves *authorisation*, not *settlement*. What the cap has to count is
money that actually moved. A signed-but-never-settled transaction must not
consume budget, and a settled one must, so a signature proves neither direction.

### Decision

Drop on-chain signature verification. Instead:

- `record_spend`'s `payment_ref` carries the **settlement transaction hash**,
  which the facilitator gets back in `SettlementResponse.transaction`. That gives
  every `Spent` event an exact, checkable join key to a real on-chain
  transaction.
- The **watcher** reconciles: for each PLT transfer out of the agent account, find
  the matching `Spent` event by transaction hash. No match within N blocks is a
  reconciliation failure → auto-revoke → Claude explains it to the owner.

This is finding #1's mitigation, now with a precise join key instead of a vague
one. It costs hours instead of days and it is demonstrable on camera.

---

## Q3 (not asked, found anyway). Non-payment routes do not need micro-fee payments

The plan identifies the agent on non-payment routes (*"view orders"*) with a
**micro-fee x402 call**, and lists `sign-in-with-x` support as a stretch goal.

**`specs/extensions/extension-auth-hints.md` already solves this**, and it is a
**Server ↔ Client** extension — *"The Facilitator is not involved in
authentication"* — which fits Coin's shop-side scope checking exactly. It
supports two method types:

- `oauth2` with `Bearer` or `DPoP` tokens, discovered via the 402 response, with
  optional RFC 7591 dynamic client registration; and
- `sign-in-with-x` (CAIP-122), where the auth-hint is just a pointer to the
  `sign-in-with-x` extension on the same response.

It also states plainly that *"authentication identity and payment identity are
independent"*, so a token-identified agent and a paying account need not match.

### Decision

Replace micro-fee identification with `auth-hints` + a short-lived
shop-issued `oauth2` Bearer token, scoped to the relationship and expiring with
the lease. No fee, no latency, no upstream dependency — and it is a written
standard rather than something we invented. Concordium `sign-in-with-x` support
stays a stretch/ambition item, now correctly framed as *the second method type
auth-hints already points at*.

---

## What the nine rules mean for the tenth

The nine MUST rules are all about the **transaction**: version, sender address
validity, sponsor match, destination, exact amount, asset type, expiry,
sender signature, and payload safety. None asks whether the sender is allowed to
be spending at all. The tenth rule slots in cleanly alongside them.

Three further things the rules settle:

### The agent cannot pay without a sponsor — a stronger control than the plan claims

Every payment is a **sponsored** transaction, and rule 3 says the sponsor MUST
match `PaymentRequirements.extra.feePayer`, which **the shop sets**. Combined
with the plan's key design — the agent account holds stablecoins and no CCD — the
agent cannot submit *any* transaction without some facilitator agreeing to pay
its fees, and the shop names which facilitator it will accept.

So finding #1 is narrower than written. See the correction in
[01-findings.md](01-findings.md).

### The residual revoke window is bounded by `maxTimeoutSeconds`, not by a block

Rule 7: `expiry` MUST NOT exceed now + `maxTimeoutSeconds`, which the examples
set to 60. So a signed payment stays spendable for up to that long, and the
honest number for the revoke race is **up to `maxTimeoutSeconds` seconds**.

Two mitigations, both ours to make:
- The demo shop sets `maxTimeoutSeconds` low — 15 seconds is plenty for a
  sponsored transfer and cuts the window to a quarter.
- `record_spend` re-checks status on-chain at settle, so a revoke inside the
  window makes settlement fail. Already implemented and tested.

### Settlement and spend-recording cannot be atomic

Rule 9: *"The transaction MUST contain exactly one transfer operation (no bundled
or unexpected operations)."* So `record_spend` cannot ride along with the
payment; it is necessarily a second transaction. That is why the counter is
written after settlement rather than with it, and why reconciliation matters.

### A side benefit worth saying out loud

Each Coin-governed payment costs the facilitator **two** CCD fees — one to
sponsor the payment, one to record the spend — on top of create, accept, renew
and revoke. The plan's prepared answer to *"does this take CCD out of the
picture?"* can be sharper than "no": Coin roughly **doubles** the CCD fee
footprint of every agent payment, and businesses pay it, which is how Concordium
designed it.

---

## Net effect on the build

| item | before the spike | after |
|---|---|---|
| Relationship lookup | by id in an extension field the agent must carry | by `(agent, shop)`, agent uninvolved — **contract change** |
| On-chain signature check | promising, worth a day | ruled out; reconciliation instead |
| `payment_ref` | "opaque reference" | the settlement transaction hash |
| Non-payment routes | micro-fee x402 call per request | `auth-hints` + short-lived Bearer token |
| Revoke window | "about one block" | up to `maxTimeoutSeconds`; set it to 15s |
| Extension spec to publish | "the Coin authority extension and the tenth rule" | same, now written in the real v2 `{info, schema}` shape |
