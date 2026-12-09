# Findings — loopholes, gaps and recommendations

Written 1 Dec 2026, after building the relationship contract. Ordered by how
much damage each one does if a judge finds it before you do.

Legend: **[OPEN]** needs a decision · **[CLOSED]** already handled in the
contract · **[SPIKE]** one hour of investigation, today.

---

## 1. The big one: the cap is cooperatively enforced, not protocol-enforced

**[OPEN, narrower than first written, and now watched]**

> **Built 1 Dec.** `@coin/watcher` reads two feeds — the contract's events and
> token transfers out of agent accounts — and compares them. A transfer with no
> matching `Spent` event inside the grace period is a reconciliation failure and
> auto-revokes; the join key is the settlement transaction hash, as the spike
> established. That does not make the cap protocol-enforced, but it means an
> unrecorded spend is **detected and acted on in about ninety seconds** instead
> of never. Pinned by `the reconciliation gap` in the watcher's tests.

> **Spike correction (1 Dec).** The x402 Concordium scheme uses **sponsored
> transactions**, and rule 3 requires the sponsor to match
> `PaymentRequirements.extra.feePayer`, which **the shop sets**. The agent
> account holds stablecoins and no CCD, so it cannot submit *any* transaction
> without a facilitator agreeing to pay its fees. "The agent routes around the
> facilitator" therefore requires finding another party willing to sponsor it —
> not merely choosing to. That is a real structural control and it belongs in
> the pitch. See [02-spike-x402.md](02-spike-x402.md).
>
> What stays open: the shop's own named facilitator could settle and skip
> `record_spend`, and a *different* shop with a *different* facilitator will
> sponsor freely, so the agent's float can be spent outside any relationship.

The cap only binds because the shop's facilitator chooses to call
`record_spend`. Nothing in Coin stops any of these:

| hole | effect |
|---|---|
| Agent pays the same shop through a **different facilitator** | no `record_spend`, counter never moves, cap never bites |
| The shop's facilitator **settles but skips `record_spend`** | same |
| Agent pays a **different shop entirely** | no relationship exists, so no Coin check happens at all |

The plan names the first and answers it with "only stablecoins in its account
and a small float cap the damage". That is honest, but it means the pitch line
— *"a fence around what it can do"* — currently overstates what ships. What
ships is **an authority record, a checkpoint the shop chooses to honour, and a
watcher**. The fence arrives in January with Protocol-Level Locks.

Two things to do, and they make the submission *stronger*, not weaker:

1. **Say it out loud, first, before a judge says it.** One slide / one README
   paragraph: "Coin is authority the shop checks and the owner watches. The
   chain cannot yet stop a payment; in January the payment half becomes a
   Simple Lock and it can. The authority half — actions, scope, leases,
   receipts — has no Lock equivalent on the roadmap." Pre-empting the weakness
   reads as rigour. Being caught by it reads as naivety.
2. **Make the watcher close the gap by detection.** Subscribe to PLT transfers
   out of the agent account. A transfer with no matching `Spent` event within
   N blocks is a reconciliation failure → auto-revoke → Claude explains it to
   the owner. This is the single highest-value item in Batch 5: it converts
   "the shop might not record" from an unanswered hole into a detected,
   acted-on event, and nothing on Concordium's roadmap does it.

## 2. Nothing binds a recorded spend to a real payment

**[RESOLVED — the proposed fix is ruled out; reconciliation instead]**

> **Spike result (1 Dec).** On-chain verification of the agent's payment
> signature is **not viable**, and would solve the wrong half of the problem
> anyway. Concordium deliberately separates transaction signatures from message
> signatures (the wallet prepends the account address and 8 zero bytes to
> messages precisely so they cannot be transactions), so
> `check_account_signature` cannot check a transaction signature. And a verified
> signature would prove *authorisation*, not *settlement* — while the cap has to
> count money that actually moved.
>
> Instead: `payment_ref` carries the **settlement transaction hash** from
> `SettlementResponse.transaction`, giving every `Spent` event an exact join key
> to a real on-chain transaction, and the watcher reconciles transfers against
> `Spent` events. Hours instead of days, and demonstrable on camera. Full
> reasoning in [02-spike-x402.md](02-spike-x402.md).

The original concern stands and the mitigation above is the answer to it:

`record_spend(amount, payment_ref)` takes the facilitator's word for it. A
dishonest or buggy facilitator can **under-report** (hide spending, so the cap
never bites) or **over-report** (burn the owner's budget and grief the agent).

The fix uses something Concordium has and most chains do not: since protocol 6,
`concordium-std` exposes `check_account_signature` and `account_public_keys` as
host functions. So:

> `record_spend` additionally takes the **agent's signature** over
> `(relationship_id, amount, payment_ref)` and verifies it on-chain against the
> agent account's public keys.

Over-reporting then requires the agent's cooperation, and the counter becomes
trustworthy without trusting the facilitator.

**This does not modify the agent.** The x402 client already signs the payment
payload; the facilitator forwards that signature rather than inventing one.

**Spike before committing:** does the `@x402/concordium` exact scheme produce a
signature over a payload that can be re-verified by
`check_account_signature`, with a message the contract can reconstruct? If yes,
build it — it is a genuine differentiator and it scores criterion 1 (depth of
integration) harder than anything else in the plan. If no, fall back to the
shop's facilitator signature plus the reconciliation watcher from #1.

## 3. The owner's renewal server holds a key that can also revoke — and extend

**[OPEN]** — my strongest recommendation. Cheap to fix, materially safer.

The plan has an always-online "owner service key" that "signs renewals and
top-ups". But the contract authorises by **account address**, not by key, so
*any* key on the owner's account can call `renew`, `revoke`, and `create`.
There is no way to hand the server a renew-only key.

Consequence: steal the renewal server and you can keep a compromised agent
alive in rolling 7-day windows. The plan covers the server *stopping*
("it fails closed") but not the server being *stolen*.

**Fix:** add an optional `renewer: Option<AccountAddress>` set by the owner at
`create`. The renewer may call `renew` and nothing else — it can never revoke,
never widen terms, and is still bounded by `MAX_LEASE_SECONDS`. The owner's
phone keeps `revoke`.

Then the always-online key can only extend authority inside limits the owner
already agreed to, and can never stop a revoke. That is a clean, explainable
security property and it is about 30 lines.

## 4. "Bring the agent you already run" may not survive contact with the extension field

**[RESOLVED — resolve by `(agent, shop)`; contract index added]**

> **Spike result (1 Dec).** A generic `extensions` object does exist in x402 v2,
> and `payment-identifier` documents the client echoing it. But echo behaviour
> broke and was re-specified in the x402 repo *hours* before the spike, and the
> shop cannot name a relationship id in a 402 it writes before knowing the
> agent. Meanwhile the Concordium scheme states that facilitators **MUST** treat
> `signedTransaction.header.sender` as the source of truth — so
> `(sender, payTo)` identifies the relationship with no client involvement at
> all. Option (b) chosen; the extension field is kept as an optional
> disambiguator only. "The agent is never modified" is now literally true.

Rule 1 of the tenth rule is *"the payment carries a Coin relationship ID in the
extension field."* An **unmodified** x402 client does not know to put a Coin
relationship id anywhere. Either:

- **(a)** the shop advertises the extension in its 402 response and the
  reference client echoes unknown extension fields back — needs verifying
  against the actual `@x402/concordium` client; or
- **(b)** the facilitator looks the relationship up by **(sender account,
  recipient account)** and never needs the agent to carry anything.

**(b) is strictly better for the pitch** — it makes "the agent is never
modified" literally, provably true, with no dependency on client behaviour.
Use the extension field as an optional disambiguator when an agent has several
relationships with one shop, not as a requirement.

I have therefore flagged a contract change: add an `(agent, shop) → id` lookup
so the facilitator can resolve a relationship with no help from the agent. The
contract does not have it yet.

Spike today: read the `@x402/concordium` client and confirm whether unknown
extension fields round-trip.

## 5. Hashing low-entropy terms does not make them private

**[OPEN]** — trivial fix, real hole, and it undercuts a pitch claim.

`policy_hash` commits to terms like *"€60/month, groceries and wine,
vinoteca.example"*. That document has maybe 30 bits of entropy. Anyone can
brute-force it offline. If the pitch claims the policy stays private, a
security judge will call this.

**Fix:** include a 32-byte random salt in the hashed document, held by owner and
shop. One line, and the privacy claim becomes true.

## 6. The consent anchor proved nothing, and now it has something to prove

**[CLOSED]** — `packages/consent`, 40 tests, and `scripts/check-consent.mjs`
runs the check against the real chain.

**What was wrong.** `consent_anchor` was whatever the owner's app chose to put
there. Nothing tied it to a proof, to an identity, or to a human. "How do I
know a human consented?" answered with "we hashed a string" is not an answer,
and it would have been the first thing a judge pushed on.

**What the fix had to respect.** Concordium's Verify and Access pattern has
three parts, and reading the documentation properly changed the design:

- the **VAR** is the *provider's* private record that a check happened — no
  personal data in it;
- the **VAA** is a transaction the *provider's* backend writes carrying a hash
  of the VAR, costing about €0.02;
- the audit is: hash the VAR, compare to the anchor.

The important correction is whose transaction it is. The owner does not write
the anchor; the service provider does. In Coin the provider is Coin — a person
proving they are real before authorising an agent *is* a verification flow —
so Coin keeps the record, anchors it, and names that anchor inside the consent
document the relationship contract hashes.

**The chain a stranger can now walk, with no Coin software and no node:**

```
contract.consent_anchor   == sha256(consent document)
consent.verification      -> a finalised REGISTER_DATA transaction
that transaction's data   == "coin-vaa-1:" + sha256(verification record)
the verification record   -> says this owner proved these predicates, then
```

Fourteen distinct refusals, in that order, each stopping at the first link that
does not hold. Two are worth naming because they catch things the obvious
implementation misses:

- **`anchor_wrong_sender`** — a real, finalised, correctly shaped anchor
  written by somebody else is not this consent's anchor. The live script
  demonstrates exactly this against a genuine 2021 mainnet transaction.
- **`anchored_after_consent`** — every piece genuine, assembled in the wrong
  order. A proof anchored after the consent cannot be what the human was
  shown.

**No personal data, enforced rather than intended.** The record's `statements`
must be predicate names: `age:over_18`, never a date of birth. The validator
refuses anything else, because this document's hash goes on a public chain and
cannot be withdrawn.

**What is still open.** Running a production Verify and Access tenancy needs
the self-hosted Verifier Service, a Reown project id and a funded account —
errand 8. Until then no Coin anchor exists on chain, and `CLAIMS.md` says so
rather than implying otherwise.

## 7. The residual revoke window is longer than "about one block"

**[QUANTIFIED]** — precision matters here; a judge will push.

> **Spike result (1 Dec).** The number is now exact: rule 7 of the Concordium
> scheme caps transaction `expiry` at now + `maxTimeoutSeconds`, so a signed
> payment stays spendable for **up to `maxTimeoutSeconds`** — 60 in the spec's
> examples. Our demo shop should set it to **15 seconds**, which cuts the window
> to a quarter with plenty of room for a sponsored transfer. `record_spend`
> re-checking status at settle already makes a revoke inside the window fail.

The risk table says a revoke landing between verify and settle leaves "about one
block". Two reasons it is longer:

- A shop that ships on **verify** (normal for digital goods) has already
  delivered before settle fails.
- The demo script itself allows **~10 seconds for finality**. If the
  facilitator reads status at the best block it can be rolled back; if it reads
  the finalized block it is seconds behind.

**Honest framing, which is still a good answer:** the window is seconds, and
what is at risk in it is the **shop's** money, not the owner's — because
`record_spend` fails and settlement fails with it. Then state the production
rule you actually implement: **verify against the best block (fast), settle
against the finalized block (safe).** That is a concrete, credible
path-to-production detail.

## 8. Action scope is enforced entirely shop-side, and the micro-fee trick is awkward

**[PARTLY RESOLVED — a written standard already covers the identification half]**

> **Spike result (1 Dec).** The micro-fee workaround is unnecessary.
> `specs/extensions/extension-auth-hints.md` is a Server ↔ Client extension —
> the facilitator is explicitly not involved — offering `oauth2`
> (Bearer/DPoP, with optional RFC 7591 dynamic registration) and
> `sign-in-with-x` (CAIP-122) as method types, discovered from the 402 response.
> It also states that authentication identity and payment identity are
> independent. So the shop issues a short-lived Bearer token scoped to the
> relationship and expiring with the lease — the fix suggested below, but as a
> standard rather than something we invented, and with no upstream dependency.
>
> The first half of this finding stands unchanged: the chain holds only a policy
> hash, so action scope is the shop's middleware to enforce. Say "the shop
> checks", not "Coin prevents".

The chain holds only a hash of the policy. "Change delivery address refused" is
the shop's middleware evaluating Cedar. Bypass the middleware and there is no
fence. That is inherent and fine — but say *"the shop checks"*, not *"Coin
prevents"*.

Separately: identifying the agent on non-payment routes by a **micro-fee x402
call** means paying and waiting on every "view orders" request. For a demo it is
fine; as a story it is weak.

**Better, and buildable this week:** on a successful payment the shop issues a
**short-lived bearer token** bound to the relationship id and signed by the
shop. Subsequent non-payment calls present the token — no fee, no latency, and
it expires with the lease. That is `sign-in-with-x` in spirit without waiting
for upstream, and it is a stronger answer than micro-fees.

## 9. The shop's domain is asserted, not proved

**[OPEN]** — wording only.

`shop_domain_hash` is asserted by the owner and countersigned by the shop.
Neither proves domain control. Domain Verification is correctly a
path-to-production item — so do not let the demo imply the domain is verified
today. "Named by domain, verified by Concordium Domain Verification when it
ships."

## 10. Terms are immutable after accept — make that a feature, deliberately

**[CLOSED]**, but it needs a product decision.

There is no `update_terms`. Raising a cap means revoke + create + re-accept
(two signatures again). That is friction — and it is the right call. State it as
a property:

> **Authority can only be narrowed or withdrawn, never widened, without a fresh
> two-party agreement.**

`renew` with a shorter lease is the narrowing path, and it works today.

## 11. There is no admin, no pause, no upgrade — on purpose

**[CLOSED]**, needs a line in the README.

The contract has no privileged account. Nobody — including you — can alter,
revive, or freeze a relationship. The cost is that a bug means redeploying and
stranding existing relationships. For this submission that trade is right, and
it is worth saying:

> There is no privileged account in Coin. No key we hold can alter or revive
> anyone's relationship.

## 12. `record_spend` is not idempotent, so a retry double-counts

**[FIXED 1 Dec]** — found while building the facilitator decorator, fixed the
same day, on both sides.

> `RecordSpendParams` now carries `expected_settled_count`, and the contract
> refuses a call whose count does not match the relationship's current
> `settled_count` (`Error::SettledCountMismatch`). The shop extension reads the
> count, records, and on failure retries **once** with a freshly read count —
> so it can retry and learn which of the two things happened, instead of
> guessing. Pinned by `a_retried_spend_is_refused_rather_than_double_counted`.

Settlement and spend-recording cannot be atomic (rule 9 of the Concordium
scheme: exactly one transfer operation per transaction). So the facilitator
settles, then calls `record_spend` in a second transaction. If that call times
out, the facilitator does not know whether it landed.

- Retry, and the spend may be counted twice.
- Don't retry, and the spend may not be counted at all — which is finding #1's
  reconciliation gap.

Double-counting errs in the safe direction: the agent gets *less* budget than it
should, not more. But it corrupts the counter, and it will refuse legitimate
payments later in the period — on camera, if it happens during the demo.

**Fix, which costs one `u64` and no storage growth:** `record_spend` takes an
`expected_settled_count` and refuses if it does not match the relationship's
current `settled_count`. Optimistic concurrency. A retry of a call that already
landed fails with a distinguishable error, so the facilitator learns the first
attempt succeeded and stops. Storing seen `payment_ref`s would also work but
grows without bound.

Until then, the facilitator must **not** retry `record_spend` blind: read the
status back and compare `settled_count` first. The decorator currently raises a
`ReconciliationGap` and does not retry, which is the safe half of this.

## 13. Our fixture account addresses are not real addresses

**[FIXED where it matters, 2 Dec]** — small, but it hid until something real
looked at one.

Concordium account addresses carry a checksum. The readable-looking base58
strings used as fixtures across these test suites do not pass it — and neither
do the example addresses in **x402's own Concordium scheme specification**,
which is where several of ours were copied from.

It stayed invisible because the status decoder only shape-checks an address
with a regex. The moment `parseAccount` handed one to
`AccountAddress.fromBase58`, every such test failed.

Where a real address is needed, the tests now derive one
(`AccountAddress.fromBuffer(...)`) instead of writing one down. The decoder's
regex check is left as it is on purpose: it keeps that module free of the SDK,
and the strict parse happens at the edge where addresses enter the system.

**Worth knowing before the demo:** any address typed into a config file by hand
will be rejected. Copy them from the wallet.

## 14. A fixture date that was in the future became the past

**[FIXED 3 Dec]** — and it will happen again to anyone who writes one.

`packages/shop/test/helpers.ts` pinned `LEASE_EXPIRY` to
`2026-12-02T12:00:00Z`. It was comfortably in the future when written on
1 December. On 3 December the suite started failing: the action tokens it
issues were genuinely expired, so the Express adapter answered `401` where the
test expected `403`, and nothing about the code had changed.

Only that one fixture broke, and the reason is worth knowing. The pure
`checkCoinAction` takes a `now`, so every test of it is deterministic whatever
the date. `coinGuard`, the Express adapter, has no clock to inject — in
production you always want the real one — so it is the single place where a
fixture meets the real clock. **A lease is a duration from now, so a fixture
for one has to be a duration too**, and it now is.

The absolute dates left in `@coin/authority` and `@coin/owner` tests are safe:
every one of them is paired with an explicit `now` passed to the function under
test. Worth checking that pairing before adding another.

**Relevant to the demo week:** anything date-pinned will drift under you
between now and the 9th. The core gate's rehearsal world has its own virtual
clock and is immune.

---

## 15. The demo was never blocked on a stablecoin, and I said it was

**Found:** 3 Dec, reading `@x402/concordium`'s own README while writing the
errands runbook.

For two days I reported "testnet EURR/USDR" as a blocker, because the plan
named a PLT and the PLT issuance route is a form that a human at Concordium
answers by hand. With six days left, a dependency on someone else's inbox is
the kind of thing that sinks a submission.

It was never a dependency. `@x402/concordium` supports **native CCD** as a
payment asset — `price: { amount: "10000000", asset: "CCD" }`, six decimals —
and the contract already carries the asset as `token_id: String` plus
`decimals: u8`, with CCD named in its own comment. The faucet gives 2000 CCD per
account. The entire five-step gate can run on faucet CCD today.

I had read the plan's choice of asset as a constraint rather than as a choice.

**What it costs to demo in CCD, stated rather than hidden:** finding #1's
resolution leans on the agent holding no CCD, so it cannot pay its own fees and
every payment must be sponsored. With CCD as the spending asset that is no
longer true *outside* x402 — inside the `exact` scheme it still holds, because
Concordium's scheme is sponsored-only and the client never broadcasts. A PLT
restores the structural version. So: chase the PLT, ship on CCD, and say which
one the demo used.

**Also found in the same README, and it would have cost us an account:** the
testnet faucet works **once per account, and only before that account has any
incoming transaction**. Funding the agent account by transfer first would
permanently forfeit its faucet claim. The runbook now orders account creation
around this.

### 16. The renewer's bound is not on the chain, and the service has to say so

`set_renewer` is a narrow grant and the contract enforces it narrowly: that key
may call `renew` and nothing else. But narrow is not the same as *bounded*. The
contract can say "this key may renew"; it cannot say "this key may renew nine
more times, and only until Friday". There is no counter, no deadline, and no
place to put one.

So the bound lives in the service, in the standing instruction the owner writes
down — `maxRenewals`, `until`, `pauseAboveSpentFraction`. Which means a
compromised renewer key with a cooperative process behind it can keep a
relationship alive for as long as the owner's own machinery lets it.

Three consequences, all of them now in the code:

- **The instruction must be bounded on its face.** `readStanding` refuses an
  instruction with neither a count nor a deadline, because an always-online key
  with an unbounded standing authority is the thing this is supposed to stop.
- **The count has to survive a restart.** An in-memory count is a bound on
  uptime, which anyone who can restart the process can set to zero. Hence
  `FileLedger`, and hence its refusal to read a corrupt ledger as "zero
  renewals so far" — that failure mode hands back the whole quota.
- **Revocation still wins, and that is the real answer.** The owner's revoke is
  on the chain and immediate. The renewer cannot stop it, cannot slow it, and
  takes itself off the list the first time it sees it. The honest claim is not
  "the renewer is harmless", it is "the renewer can only delay a lapse, and
  the owner can end it from their phone in one transaction".

Worth saying in the video, because a judge will ask what the always-online key
can do.

### 17. Every account in our test fixtures was an invalid address

`loadSigner` was the first code in the project to call
`AccountAddress.fromBase58`, and the first test of it failed with
`Invalid checksum`. The accounts in the fixtures — `OWNER`, `AGENT`, `SHOP`,
`SPONSOR` in `packages/shop/test/helpers.ts` and their copies — are
base58-shaped strings somebody typed, not real addresses. Nothing had ever
parsed them, so nothing had ever noticed.

That is fine where they are only compared as strings, which is most places: the
tenth rule's job is to check that two strings match, and it does not care
whether either is a real account. It is **not** fine as a habit, because the
moment a test touches real address handling it fails for a reason that has
nothing to do with the code under test, and the first instinct is to loosen the
code.

The new fixtures are generated: `AccountAddress.fromBuffer(new Uint8Array(32).fill(n))`
gives a real, checksummed, obviously-fake address. Used in
`contract-client/test/keys.test.ts` and `owner-service/src/dev.ts`.

### 18. Reputation does not need a reputation service

The obvious shape for agent reputation is a service that watches every agent
and sells a number. It is also the wrong shape three times over: it is a new
trusted party, a new thing to game, and a new database holding every agent's
purchase history in one place.

Coin already has two kinds of checkable fact and does not need a third party to
hold either:

- **Relationships on a public contract.** Anyone with the contract address and
  a pair of accounts can read whether authority exists, is live, and how much
  of its budget is gone. No permission, nothing to ask for.
- **Receipts signed by shops**, each shop publishing its own key at its own
  domain.

So `@coin/reputation` reads **standing**, not a score: the agent shows what it
chooses, and the reader verifies every signature itself, reads the chain
itself, and reaches its own conclusion. The output is facts plus named signals
plus a line of plain English per reason — never a number, because a number
hides the thing the reader needs to weigh.

Four checks in it are the interesting part, and each closes an actual attack:

- A receipt must **name the agent being assessed**, or an agent could borrow
  somebody else's history wholesale.
- A receipt's own `domain` must be the domain whose key verified it, or a shop
  nobody has heard of can be presented under a name everybody has.
- One settlement counts **once**, however many copies are shown.
- `only_my_own_receipts`: when the asking shop signed all the evidence itself,
  the standing says so. Otherwise a shop reads its own history back and mistakes
  it for corroboration.

And one deliberate restraint: a receipt with no matching relationship on chain
is a **signal**, not a rejection. A relationship can be revoked long after a
sale that really happened, so "no relationship" is not evidence of forgery.

**The route is pinned, not fetching.** `/coin/standing` is unauthenticated, and
a route that builds a URL out of a domain in the request body is a route an
outsider can aim. The shop reads keys from a pinned map; `HttpsKeyDirectory`
exists for a reader that controls its own caller, and it refuses plain HTTP —
a signing key fetched over HTTP means whoever is on the path chooses which
signatures you believe.

### 19. AP2's intent mandate has no amount field

I built the importer against AP2's own types rather than a description of them
(`google-agentic-commerce/ap2`, `samples/go/pkg/ap2/types`, commit
`61f5de49f47d`), and the field list is the finding:

```go
type IntentMandate struct {
    UserCartConfirmationRequired *bool    `json:"user_cart_confirmation_required,omitempty"`
    NaturalLanguageDescription   string   `json:"natural_language_description"`
    Merchants                    []string `json:"merchants,omitempty"`
    SKUs                         []string `json:"skus,omitempty"`
    RequiresRefundability        *bool    `json:"requires_refundability,omitempty"`
    IntentExpiry                 string   `json:"intent_expiry"`
}
```

There is no cap. No limit, no currency, no amount of any kind. A user who says
"buy me wine, up to about sixty euros a month" has that sentence stored in
`natural_language_description` — as prose, which nothing can enforce. The
spending limit in AP2's *intent* layer is a string.

This is not a criticism of AP2: its cart and payment mandates do carry amounts,
and its job is to prove a human authorised a specific transaction. But it is
precisely the gap Coin exists for, and it is now a thing I can show rather than
assert. **x402 checks nine rules about the transaction; AP2 proves the human
consented to a cart; neither carries a standing budget that a shop can check
before it accepts the next payment.**

So the importer's most important output is `notCarried`, and its first entry is
always the same sentence: the cap in these terms came from the caller, not from
the mandate. A human who sees "EUR 60 a month" in their AP2 intent and 60.00 on
their Coin relationship should know those two numbers met through a person.

### 20. AP2 carries money as a float, and converting it is where to be careful

`PaymentCurrencyAmount` is `{ currency string, value float64 }`. Coin's cap is
an integer of base units, so the importer has to convert, and that conversion
is the one place in the package where a silent mistake costs real money.

Multiplying is wrong. `1.1 * 100` is `110.00000000000001`, which rounds to the
right answer by luck; `2.675 * 100` is `267.49999999999994`, which rounds to
267 when the author meant 268. Nothing in the float tells you which case you
are in.

`toBaseUnits` therefore reads the number's **decimal text** — the shortest
string that round-trips to the same double, which is as close to "what the
author wrote" as survives JSON — and refuses a value with more decimal places
than the asset has. A human who writes 2.675 against a two-decimal token has
said something the token cannot express, and the honest answer is to say so
rather than to pick a direction. Exponent notation is expanded first, because
`String(1e-7)` is `"1e-7"` and splitting that on `"."` reads it as one whole
unit.

## 21. I rebuilt an x402 extension that already existed

**The worst finding in this document, because it was avoidable and it was
mine.**

Coin grew its own signed offers and receipts: its own envelope
(`{algorithm, keyId, payload, signature, digest}`), its own field names, its
own verifier, its own spec section. All of it worked. All of it was tested.

x402 already had `extension-offer-and-receipt`. Not a draft — a written
specification with normative requirements, and a shipped implementation in
`@x402/extensions@2.32.0` with `createOfferReceiptExtension`,
`verifyReceiptSignatureJWS`, and `did:web` key resolution. I found it by
following a link in my own spec's References section, which I had written
myself, several days after writing it.

Two envelopes for one job is strictly worse than either envelope. A receipt
whose whole value is that a stranger can check it, in a format no stranger
implements, is a receipt with no value.

**What it cost, and what it did not.** The internals were fine and survived
intact: Ed25519, canonical JSON, and a digest binding a receipt to the offer it
answers are all compatible with the upstream envelope, because none of them is
about the envelope. What had to be rewritten was the wire shape —
`algorithm: "ed25519"` became the JWS header's `alg: "EdDSA"` (the registered
JOSE name for the same primitive), `keyId` became `kid` as a DID URL, and the
`digest` member left the wire entirely because it was never signed and is
recomputable by anyone who can base64url-decode a payload.

**How the fields compose.** Upstream fixes the required payload fields and says
nothing about others, so Coin's additions — `relationshipId`, `remaining`,
`cap`, `periodEnd`, `policyHash`, `recordTx`, `offerDigest` — go in a single
`coin` member of the signed payload. A verifier that implements only
`offer-receipt` reads the top-level fields, verifies the signature over the
whole payload, and ignores a member it does not know. A Coin-aware verifier
reads `coin` as well and gets it under the same signature rather than beside
it. Nothing is signed twice.

**The check that keeps this honest.** `packages/receipts/test/interop.test.ts`
runs upstream's code over documents this repository signs: upstream's
canonicalizer must produce identical bytes, upstream's JWS verifiers must
accept the signatures, and upstream's extractors must read the payloads. And
`scripts/check-receipt.mjs` does the same thing over HTTP against a live
server, resolving the key through the served `did:web` document, importing
nothing from this repository at all. Asserting interoperability in a spec
document is free; this is what makes it a claim with a cost.

**The lesson, stated plainly so it is not just a feeling.** Before building
anything that sounds like protocol plumbing — receipts, attestations,
identifiers, discovery — read the extension index first and read it properly.
The cost of an hour spent reading is bounded. The cost of a parallel standard
is that your work is only checkable by you, which for a trust system is the
same as not working.

## 22. Upstream's JWS branch has no domain separation, and its EIP-712 branch does

Found while aligning to the above, and the only thing here that goes back
upstream as a suggestion rather than a fix.

`extension-offer-and-receipt` §3.2 gives EIP-712 signatures a domain whose
`name` is `"x402 offer"` or `"x402 receipt"`, so a signature over an offer
cannot be read as a signature over a receipt. The JWS branch (§3.3) requires
only `alg` and `kid`. Both document types are therefore a bare `{alg, kid}`
header over a JSON object, with nothing in the signed data saying which is
which.

The practical gap is narrow today, because the required field sets differ — an
offer has `scheme`, `payTo`, `amount`; a receipt has `payer`, `issuedAt` — so a
verifier that checks required fields after verifying usually rejects a swapped
document. But that defence falls out of the field lists rather than out of the
specification, and it weakens every time either payload gains an optional
field.

Coin's implementation requires `typ` in the protected header
(`application/x402-offer+json`, `application/x402-receipt+json`). It is a
registered JOSE parameter, it is inside the signature, it costs one string
comparison before any parsing, and it gives the JWS branch what the EIP-712
branch already has. The interop test confirms upstream's current verifier
ignores it, so adding it breaks nothing in that direction.

This is written up as a note to the editors at the end
of `specs/extensions/coin-authority.md`, kept separate from Coin's own
requirements so it can be taken or left on its own.

## 23. A signature is not authorization, and that is easy to ship without noticing

Upstream §4.5.1 is blunt about this and it is the requirement most likely to be
skipped, because skipping it produces a system that appears to work perfectly:

> "Verifiers MUST distinguish between signature validity and signer
> authorization."

Anyone can generate a key, sign a receipt naming someone else's `resourceUrl`,
and present it. The signature verifies. The key has nothing to do with the
shop.

Coin's first version had exactly this hole. Its key directory fetched
`https://<domain>/coin/receipt-key` and believed whatever JWK came back, which
is *an* authorization story — TLS for that domain — but an ad-hoc one that no
other implementation would follow. It now resolves `did:web`: `kid` is
`did:web:<domain>#coin-receipts-<keyId>`, which resolves to
`https://<domain>/.well-known/did.json`, and the document says which key the
domain authorizes under `assertionMethod`. Three checks make it mean something:
the document's own `id` must match the domain it was fetched from, so a
document copied from another shop authorizes nothing; the key must be listed as
an assertion method, so a key published for another purpose cannot sign
receipts; and the key id in the `kid` fragment must be the digest of the key
actually published there, so a document cannot label a key as one it is not.

The cache needed changing too, and the bug it would have caused is worth
naming: keyed by domain alone, it would answer a *new* `kid` with the *old*
key, and every receipt signed after a rotation would look like a forgery. It is
keyed by `kid` now.

What this still does not solve, and upstream says so as well: a DID document is
mutable, so it attests to the present. A receipt checked after a rotation has
weaker evidence than one checked now. For Coin the loss is bounded — the
relationship is on a chain, and the chain keeps history — but it is a property
of the mechanism, not something this code fixes.

## 24. Registration is not authorization, and the obvious use of an agent registry is the wrong one

The Concordium Agent Registry is a judged criterion, so the temptation is to
use it the quickest way: take the account that is paying, ask whether it is a
registered active agent, accept if it is.

That check passes for anybody. Registration is open and free — it is
advertised as taking minutes with a wallet. An attacker registers an agent of
their own, calls `setAgentWallet` to point it at their own account, and is now
a registered active agent paying from a registered active wallet. The shop has
learnt that *someone* vouched for this agent. It has not learnt that anyone
vouched for **this spending**, which is the only question it was asking.

This is finding #23 one layer up. A valid signature from an unauthorised key
is not authorization; an entry in a registry nobody vetted for *this
relationship* is not authority either. Both feel like checks because something
cryptographic or on-chain happened.

**What Coin does instead.** The agent's CIS-8004 token id is written into the
terms document — the one the human consents to, and whose SHA-256 the contract
stores as `policy_hash`. It is not discovered from the payment. A shop then
asks the registry whether that exact agent is still Active, still owned by the
account the terms name, and still paying from the account the terms authorise.
Nobody can swap the question afterwards without breaking the on-chain hash.

Three refusals fall out of that, and each is a real event rather than a
formality:

- the NFT was transferred, so the owner no longer matches and the wallet was
  cleared by the transfer — `wrong_owner`, `wallet_unset`;
- `setAgentWallet` moved the agent's spending somewhere else — `wrong_wallet`;
- the entry was revoked — `revoked`.

**Fails closed, like the rest.** A registry that cannot be reached is
`unreachable`, which refuses. The shop has not learnt the agent is fine; it has
learnt nothing. `packages/registry` keeps `"absent"` and `"unreachable"` apart
as separate values for exactly this reason, and never caches the second one.

The cost of doing it properly is that a relationship has to name a token id at
setup. A shop that does not insist says so (`required: false`) rather than
pretending the lookup proved something.

## 25. Two errors in the registry's own documentation, found by using it

Both found while wiring `packages/registry`, both reported-worthy, and the
second one would silently break a verifier.

**`agent_of` does not do what the page says.** The CIS-8004 reference page
lists it as *"Returns the agent associated with a given account, if any."* Its
actual input schema takes `token_id`, a u64 — there is no account form. The
account-shaped lookups are `agents_by_owner` (which needs the indexer) and
`check-badge`, which accepts either a badge or an account. A reader following
the page writes a call that cannot type-check against the schema.

**The service contradicts the docs about CAIP-2 reference length.** CAIP-2 for
Concordium uses the first 16 bytes of the genesis hash — 32 hex characters —
and that is what the Agent Card documentation shows throughout, for the token
address, the owner account and the contracts. The live service's `expected`
block in `check-badge` mixes the two: `tokenAddress_format` uses the 32-char
reference, while `owner_account_format` and `contracts` use the full 64-char
genesis hash. A badge built exactly as the documentation specifies is checked
against an expectation the documentation does not state.

It tolerates both today — a legacy badge with 32-char references still reports
`chain_matches: true` — so this is a trap rather than a break. Coin writes the
32-char CAIP-2 form, because that is the one Concordium's own
`scheme_exact_concordium.md` uses and the one the x402 network identifier
already carries.

**Also worth saying: the testnet registry address is not published.** The
documentation gives mainnet (`10082.0` and `10081.0`) and no testnet
equivalent. Testnet is `12802.0` for CIS-8004 and `12801.0` for CIS-8, read
from the service's own `contract_info` tool. Both are pinned in
`packages/registry/src/caip.ts` rather than discovered at runtime: a shop that
accepts whichever contract a service names has handed the choice of registry to
that service.

## 26. The audit Concordium's documentation describes cannot be performed from it

Found while building `packages/consent`, and reported-worthy.

The integration guide tells an auditor exactly what to do: *"an auditor will
take your local VAR, run it through a hashing algorithm, and compare that hash
to the one stored on the Concordium blockchain."* That is the whole value
proposition of the anchor, and the documentation gives none of what performing
it requires:

- **which hashing algorithm.** "A hashing algorithm" is not a specification.
- **what is hashed.** A record is an object; hashing one needs a canonical
  byte form, and none is given. Two honest implementations will disagree about
  key order and get different hashes for the same record.
- **which transaction type carries the anchor.** `RegisterData` is the obvious
  mechanism and the documentation never says so.
- **how the hash sits in the payload.** Raw bytes? Hex? With a label?

So an auditor handed a VAR and a transaction hash cannot complete the check the
page promises. Coin had to specify all four, and does: SHA-256 over the same
canonical JSON the terms use, written as a CBOR text string
`coin-vaa-1:<64 hex>` in a `RegisterData` transaction. That follows the
convention already visible on mainnet — the oldest data registrations are
`label:sha256` as CBOR text — rather than inventing a container.

**A trap inside the encoding, worth knowing about.** CBOR's text-string
headers occupy 0x60–0x7f, which are also the ASCII characters `` ` `` through
DEL. A plain-UTF-8 anchor beginning with `c` starts with byte 0x63, which
reads as a perfectly plausible CBOR header announcing a three-character
string. A decoder that branches on the first byte will silently truncate.
Comparing the declared length against the bytes actually present is the only
reliable discriminator, and it is why `readAnchorText` tries CBOR and falls
back rather than choosing up front. It cost a failing test to notice.

## 27. The shop had no cheap way to say no, and the contract was hiding the evidence

Two things found by building the accept gate, one of them a contract change.

**There was no accept-time check at all.** Every authority question Coin asked
was asked on a payment — which is the right place for the ones that can change
between payments, and the wrong place for the ones that cannot. A shop's last
cheap no is the moment before it accepts: after that it is a counterparty,
the agent can spend, the owner expects goods, and every remaining objection
has to be made in front of a customer.

The ones that belong at accept are the ones whose answers do not change:
do these terms hash to what the chain committed to, is this shop the shop
named, can it take this asset, was there a human, is the agent who the
relationship says it is. Asking the consent question on every payment would
be a network round trip per purchase to re-learn that a finalised transaction
is still finalised.

`checkAccept` is that gate: fourteen refusals, local checks before network
ones, consent before registry, stopping at the first failure. A shop that is
told its terms do not match the chain does not also need to hear what the
Cedar policy thinks.

**`StatusResponse` omitted `consent_anchor`.** The anchor was in
`CreatedEvent` and nowhere else, which meant a shop could only check a consent
document in the minutes after creation, while the event was still at hand. An
auditor arriving later, or a shop re-checking after a dispute, had nothing to
compare against — the consent would have been permanently unverifiable despite
being permanently committed.

The consent is a property of the relationship, not an event in its history, so
it now sits in the status response alongside `policy_hash`. Nothing is
deployed yet, so this cost one field, one line, a schema regeneration and a
rebuild. Found a week later with a contract on mainnet, it would have cost a
migration.

**A smaller one, worth writing down because it reads as a bug.** The dev
shop's `/dev/accept-check` refuses under the strict configuration. That is the
correct answer: dev mode has run no identity proof and registered no agent, so
a gate that accepted it would be a gate that accepts anything. The lax
configuration accepts, and the difference between the two is exactly the two
errands. The route returns both verdicts side by side so nobody has to take
that on trust.

## Schedule risks

### S1. Batch 5 cannot all happen. Decide now which parts die.

Eight days for a Rust contract, a forked facilitator, Cedar-in-WASM, shop
middleware plus a demo shop, an owner web app with wallet connect, a watcher, an
AP2 importer, an upstream spec PR, a mainnet deploy, a Remotion video and a
3-minute edit. Batches 0–4 alone are realistically 5–6 days for one person.

The plan already gates Batch 5 behind the Batch 4 core gate — good. It does not
pre-commit to *which* extras get dropped, which means deciding at 2am on the
8th. Recommendation:

- **Keep one extra: the tripwire watcher with auto-revoke** (it answers #1).
- **Reputation, AP2 importer, sign-in-with-x: slides, not code.** They are
  "ambition" items; a written spec plus a diagram scores the ambition point
  almost as well as a half-working implementation, and costs hours instead of
  days.
- **The x402 extension spec: open an issue, not a PR.** An issue with a written
  spec is a real upstream contribution and takes an hour. A PR against someone
  else's repo during a hackathon invites review latency you cannot control.

### S2. The PLT stablecoin is the only risk with no good fallback

The risk table's fallback ("demo pays in test CCD; relationship logic is
token-agnostic") protects the *code* but not criterion 1, where "payments with
a PLT stablecoin" is one of three pillars. Issuance is manual and there is no
public faucet.

**This is the highest-value errand in Batch 0 and the only one that is worse for
being done tomorrow.** Submit the form, ask in Discord, and ask whether any
hackathon-wide test issuance exists.

### S3. Cedar is a great line and a real time sink

Keep Cedar — "formally modelled and proved in Lean" is a strong sentence for a
security judge, and the `forbid`-overrides-`permit` semantics genuinely match
the product. But write **exactly one policy file** and build **no policy
editor**. The hash binding is what the chain cares about.

### S4. The two-signature accept adds a manual step to "integrates in an afternoon"

In the video you control both sides, so it is invisible. In the pitch, "the shop
countersigns on-chain with its own Concordium account" is friction worth naming
before a merchant-minded judge names it.

---

## Environment findings (already cost us time today)

- **Windows `MAX_PATH` breaks Rust builds in deep folders.** The original
  working folder produced build-artifact paths of 277 characters; `cargo` fails
  with a misleading *"could not execute process … The system cannot find the
  file specified (os error 2)"*. Keep this project at a short path. Set
  `CARGO_TARGET_DIR` to something short if a path ever gets long again.
- **`cargo install cargo-concordium` cannot work on this machine.**
  `cargo-concordium 5.0.0` depends unconditionally on `wasm-opt 0.116.1`, whose
  `wasm-opt-sys` C++ build fails to link under the `x86_64-pc-windows-gnu`
  toolchain (undefined LLVM symbols). There is no feature flag to disable it.
  *Resolved:* installed the official prebuilt MSVC binary from GitHub Releases
  (`cargo-concordium-x86_64-pc-windows-msvc.exe`, 17,434,112 bytes, SHA-256
  `4467d64260e82d4ab7a5f57f65b2c4ee0d9eccfa60f2bc0737885959f810fd88`) into
  `~/.cargo/bin`. It runs fine alongside a gnu toolchain. The install command is
  in the README.
- **`--schema-embed` is now the default** in `cargo-concordium` 5 and warns when
  passed. Older guides still show it.
- **Authorization is checked before state in every entrypoint.** Four of the
  first test run's expectations were wrong because of this, not the contract: an
  unauthorized caller is told it is not the right party, and learns nothing about
  the relationship's state. Keep that order.
- **`concordium-std` 11 changed the build target.** Contracts now target
  `wasm32v1-none` and must be `#![no_std]`; the `std` feature is gone, and the
  old `test_infrastructure` module is removed. Most tutorials still show
  `wasm32-unknown-unknown` and unit tests — those are stale. Pinned versions:
  `concordium-std 11.0.0`, `concordium-smart-contract-testing 5.0.0`,
  `cargo-concordium 5.0.0`, MSRV 1.85.

## 28. The Agent Registry cannot route payment to the agent, from its own UI

CIS-8004 separates two things on purpose: the **owner**, who is accountable,
and the **agent wallet**, which pays. Coin's whole registry check rests on that
separation — `wrong_wallet` is a refusal precisely because the account paying a
shop must be the one the registry says it is.

Registering Coin's own agent on testnet (token **1829**, 6 Dec 2026) showed two
things the documentation does not.

**The register flow has no wallet field.** `register` takes `agent_uri`,
`metadata_hash`, `external_reference` and `initial_metadata`. Nothing else. A
newly registered agent therefore has `agent_wallet == owner_account`, which is
exactly the configuration Coin refuses. Every agent on the registry starts in
the state the standard exists to distinguish.

**The UI cannot fix it.** `agent-registry.concordium.com` is register-only:
Choose Chain → Connect Wallet → Prove Ownership → Link Key, plus a revoke
button. There is no control anywhere in the application that calls
`setAgentWallet`.

**And `setAgentWallet` is not an ordinary call.** Read out of the registry's own
published schema (`agent_registry_schema.b64`, contract name `CIS-8004`):

```
setAgentWallet {
  token_id:    TokenId
  new_wallet:  AccountAddress
  deadline:    Timestamp
  signature:   [ … ]
}
```

plus a `getAgentWalletNonce(token_id) -> u64` view. So it is a permit: the owner
signs a message off chain, and anybody may relay it before the deadline. That
is a good design — it lets a sponsor pay the fee to re-point an agent's wallet
without ever holding the owner's key.

But the signed-message layout is not published, and no interface calls it. The
field that makes the owner/payer distinction meaningful is, in practice,
unreachable for anyone who registers through the official site.

**What Coin does about it.** `scripts/check-coin-agent.mjs` prints the warning
itself rather than passing quietly:

> NOTE: agentWallet is still the owner account. Until it is set to the
> agent's own account, a three-role relationship cannot satisfy this check.

The check is correct and currently unsatisfiable through the supported path.
That is worth saying out loud rather than quietly relaxing the check to make a
demo pass — the refusal is the product.

## 29. A Buffer's `.buffer` is the allocator's, not the data's

Found on 7 December 2026, deploying the shop against the real contract.

Every chain read from the deployed function failed with:

```
could not serialize the parameter for resolve:
Unable to serialize parameters, due to: Missing Schema Version
```

The schema was right there, hard-coded in `packages/contract-client/src/schema.ts`
and verified against the contract. It worked on my machine. It failed on Vercel.

The line was:

```ts
moduleSchema: Buffer.from(MODULE_SCHEMA_BASE64, "base64").buffer as ArrayBuffer
```

`Buffer.from` for a small enough payload takes a slice of Node's 8 KiB
allocation pool. `.buffer` then hands back **the whole pool**, at offset zero,
not the 6,617 bytes that were decoded. The schema parser reads the first four
bytes of whatever happened to be allocated before it, finds no version tag, and
says so. Whether pooling kicks in depends on the decoded size against
`Buffer.poolSize >>> 1`, which is why the same code was fine locally and wrong
in the deployment — the *build* changes which side of the line you land on.

The `as ArrayBuffer` cast is what let it through review. The type was already
`ArrayBuffer`; the cast was only silencing `ArrayBufferLike`, and in doing so it
silenced the one place a reader might have paused.

**The fix** is the helper the package already exported for exactly this,
`moduleSchemaBytes()`, which builds a `Uint8Array` of the right length and
returns *its* buffer. The general rule: never pass a Buffer's `.buffer` to
anything. Pass `buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)`,
or do not go through a Buffer at all.

**Why it is in here rather than just fixed.** This is the second bug in this
project of the form "valid-looking value, accepted by the type system, wrong at
the byte level, only on the deployed path" — the first was u64 as a JSON string.
Both were invisible to tests because the tests mock the chain. Neither would
have been caught by a stricter linter. The thing that caught both was running
the deployed artifact and reading the error instead of the stack trace.

## 30. A hash of a paraphrase is not a hash

Found the same afternoon, and worse than the one above.

The relationship on chain carried this as its Cedar policy:

```
permit(principal, action == Action::"pay", resource)
when { resource.category == "wine" };
```

The policy the shop actually enforces, `WINE_SHOP_POLICY`, is twenty lines: pay
for wine *or* groceries, view orders freely, forbid address changes, forbid
refunds and payment-method changes. The one-liner was written into
`scripts/anchor-consent.mjs` as a stand-in and never replaced.

Two things were wrong with it, and only the second one was visible.

It reads `resource.category`, while the guard evaluates `context.category`. So
the permit never matched anything and the relationship forbade **every** action
including the payment it was written to allow. That is the visible half, and it
showed up the moment the live shop answered `GET /orders` with
`policy_denied` — the route whose whole purpose in the demo is to be the
*allowed* one.

The invisible half is the point. `policy_hash` on chain was a correct SHA-256 of
a document nobody enforced. The hash verified. The anchor verified. The consent
named the anchor and the anchor named the record. Every link in the chain this
project exists to build held perfectly — around a policy that was not the
policy. A hash commits you to bytes, not to meaning, and there is no amount of
cryptography that notices the difference.

**The fix** is three characters of import: `anchor-consent.mjs` now pulls
`WINE_SHOP_POLICY` from `@coin/policy`, the same string the guard compiles. The
rule it implies is larger than the fix: anything that gets hashed into a
commitment must be *the* object, imported from where it lives, never a copy
typed into the script that does the hashing.

Relationship 5 carries the real one.

## 31. Nobody had ever completed a payment, and three things were broken

Everything up to this point was checked by tests, by hand against the chain, and
by reading. Settlement itself was "blocked on a facilitator key", so the one
thing the project is about — an agent pays, the cap moves — had never been run
end to end even once.

It was never blocked. x402's own documentation says anyone can run a
facilitator (docs.x402.org/dev-tools/facilitators, read 8 December 2026), and
`@x402/concordium` ships the implementation as `exact/facilitator`. It was in
`node_modules` the whole time. `scripts/facilitator.mjs` is upstream's
`x402Facilitator` and upstream's `ExactConcordiumScheme` with an HTTP shell
around them; pointing `COIN_FACILITATOR_URL` at it and at a hosted one is the
same change to the shop.

Running one payment took about ninety seconds and found three bugs that 639
passing tests did not.

**The paid route did not exist.** x402 protects one route per catalogue item,
`POST /orders/<sku>`, so each item's category can travel in the payment
requirements. The only handler was `POST /orders`, with the sku in the body. An
unpaid request got a correct 402 from the middleware; a *paid* one got 404 from
the router. Money moved, and there was no order.

**The tenth rule never ran.** x402 executes an extension's hooks for a route
only if that route declares the extension by key. `registerExtension` makes it
available; `extensions: { "coin-authority": … }` on the route makes it run. No
route declared it. So the nine rules ran, the tenth did not, the shop fulfilled,
and the cap was never debited — the precise fail-open this project exists to
prevent, in the shipped path, silently. Every test passed because the tests call
the extension directly, which is exactly the shape of test that cannot see this.

**`loadSigner` could not read any key file this repository writes.** It parsed
Concordium Wallet exports only, and `scripts\save-key.ps1` writes
`{address, network, signKey, verifyKey}`. The one place the shop holds a key
failed at the first real settlement rather than at boot, because the dev shop
never loads one.

With those fixed, the payment settled: transaction
`a0ab12f1b18b221f6a59ffc089f77f49729055594971dd42f0afb9fd657c2fa2`, 18 CCD, on
testnet, sponsored. Then the tenth rule refused it — correctly — at sub-rule
10.6, because the CIS-8004 registry still routes this agent's payments to the
owner account. See finding 28, and `scripts/set-agent-wallet.mjs`.

The lesson is not any of the three bugs. It is that a test suite written against
your own interfaces cannot tell you whether you attached to someone else's
correctly, and "blocked on someone" deserves one grep of their package before
you believe it.

## 32. CIS-8004's `setAgentWallet` message layout is published after all

Finding 28 recorded that the agent's payment wallet could not be set, because
the entrypoint needs a signed proof whose byte layout was not documented
anywhere we could find.

It is documented now, at proposals.concordium.com/CIS/cis-8004.html (read
8 December 2026): a fixed 162-byte message, signed by the **new wallet** to
prove it controls itself, sent by the **owner**, who is the only caller the
contract accepts.

```
SetAgentWalletSigningData ::= ("CIS-8004/v1/setAgentWallet": Byte²⁶)
                               (token_id: Byte⁸)        // raw LE u64, NOT the
                                                        // length-prefixed form
                               (owner: AccountAddress)
                               (new_wallet: AccountAddress)
                               (wallet_set_nonce: Byte⁸)
                               (deadline: Timestamp)
                               (contract_address: ContractAddress)
                               (genesis_hash: BlockHash)
```

Two details are worth keeping. The contract derives `contract_address` and
`genesis_hash` itself rather than taking them as parameters, so a signature made
for testnet cannot be replayed on mainnet. And `token_id` is serialized here as
a bare little-endian u64, *not* as the length-prefixed `AgentTokenId` wire form
used everywhere else in the same contract — the one place in the standard where
the same value has two encodings, and the one that a careful implementer will
get wrong first.

The schema did not have to be guessed either: it is embedded in the deployed
module, so `getEmbeddedSchema(sourceModule)` reads the real parameter layout off
the chain. `scripts/set-agent-wallet.mjs` does that rather than carrying a copy
that can go stale against a redeploy.

## 33. The tenth rule refused a real payment, and it was right to

8 December 2026. The first end-to-end x402 payment through Concordium's hosted
facilitator got all the way to rule 10.6 and was refused:
`coin_agent_not_registered`.

Nothing was broken. The nine rules passed. The facilitator had verified the
payment and was ready to settle it. The shop refused because the CIS-8004
Agent Registry routes agent 1829's payments to the owner account, while the
relationship on chain authorises the agent account. Registry and relationship
disagreed about which wallet may spend, so the shop stopped.

That is `agreesWith` in `packages/registry/src/check.ts` doing the thing it
was written for. A shop that trusted "is this a registered active agent?"
would have accepted: the agent is registered and active. The question Coin
asks is "does the registry still tell the same story the owner signed?", and
the answer was no.

### Why the registry says the wrong wallet, and why it is still saying it

`setAgentWallet` moves it, and the signed proof is published
(finding 32). Two sends, both rejected `-7212`, which the spec's error table
names `InvalidAgentWalletProof`: the signature is malformed, does not verify
against the new wallet's account credentials, or the deadline is outside the
accepted window.

The 162 bytes are right -- the layout was read off the spec and the length
assertion passes. What is not settled is what the bytes are signed *over*.
Signing the message directly: rejected. Signing
`SHA256(account_address || eight zero bytes || message)`, which is how
`check_account_signature` works and therefore how CIS-3 `permit` signs:
rejected. There is a third possibility -- that the contract wants the full
`AccountSignatures` map rather than the bare 64 bytes the module's own schema
describes as a byte list -- and it was not worth a third send on the day
before a deadline.

So the live payment path ends in a refusal rather than a settlement. The
choice was to leave it refusing or to weaken the check until it passed, and
the second one is the bug this project exists to prevent. Compare finding 31:
on 8 December the extension was registered but no route declared it, so money
moved and the cap was not debited, and every test passed. A green demo is not
evidence. A refusal that names its reason is.

### What the cap moving is evidenced by instead

Relationship 5 has `settled_count = 2` and `spent = 36` of a 60 CCD cap,
booked by `record_spend` transactions on testnet, and a rejected transaction
for 61 CCD against the same cap: `OverCap`, spent counter unmoved. The
enforcement is on chain and checkable. What is not yet on chain is one
transaction that carries an x402 settlement and the `record_spend` together,
and `docs/09-mainnet.md` says so in those words.

## 34. The renewal key, used for real

8 December 2026. The renewer role was in the contract and in 33 tests, and had
never been exercised on chain. It has now:
[`0c54ebca…28bc39`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=0c54ebca1a6af97ec2184aaf2668af0ab37eda6601a0581e59fcedabb628bc39)
moved relationship 5's lease from 14 December to 15 December, sent by the
renewal key rather than by the owner. `scripts/renew.mjs` is the script.

The role exists because a lease a human has to renew is a lease that lapses at
3am on a Saturday. Which means the renewal key lives on an always-online
server, which makes it the key most likely to be compromised. So the contract
treats it as its own role: it may replace the lease and it may do nothing
else, the owner can rotate it without revoking the relationship, and
`RenewerCannotBeAgent` stops it being quietly pointed at the agent.

Two details worth having written down.

`renew` **replaces** the lease measured from now rather than adding to it, and
the contract caps the window at `MAX_LEASE_SECONDS`. So no value a compromised
renewal key could pass grants more future authority than the owner's own
ceiling. The worst a stolen renewer can do is keep a relationship alive that
the owner wanted to lapse, and the owner's revoke still ends it instantly.

Renewing a lease that has **already** lapsed is allowed on purpose. That is
the owner's renewal service coming back after an outage, not an escalation.
Revoked and ended relationships are terminal and can never be renewed.

`scripts/renew.mjs --send --limits` also sends a `revoke` and a `set_renewer`
from the renewal key so that both refusals sit on a public explorer next to
the success. Those two are behind their own flag rather than inside `--send`,
because a script that puts the word revoke on a live relationship should say
so in its own name.

## 35. The proof was never wrong. The envelope was, twice

9 December 2026. `setAgentWallet` had been rejecting a correctly built 162-byte
message with `-7212 InvalidAgentWalletProof` for a day, and every reading of
that error points at the key. It was not the key. Piotr Wojcik at Concordium
named both faults in one message.

**The signature is over the raw bytes.** We were signing
`SHA256(account || eight zero bytes || message)`, which is the browser wallet's
`signMessage` convention and the form CIS-3 `permit` is built on. This contract
does not use it. Plain Ed25519 over the 162 bytes is what it checks. Finding 28
recorded the layout as undocumented and finding 32 recorded it as published;
neither said which of the two signing conventions applied, and both are
plausible on a Concordium contract.

**The `signature` field is a map, not a signature.** The module's own schema
renders it as a u32-length-prefixed byte list, which reads as "put the
signature here". That `Vec<u8>` is only the outer envelope. Inside it the
contract parses a serialised Concordium `AccountSignatures` map, so an ordinary
single-key account has to send 69 bytes:

```
01 00  01 00  00  || <64-byte signature>
^^     ^^     ^^
|      |      Ed25519
|      one key, at index 0
one credential, at index 0
```

Bare 64 bytes do not parse as that map, and a parse failure is reported as
`InvalidAgentWalletProof`. One error code covers "your signature does not
verify" and "your bytes are not a signatures map", and only the first of those
is what the name suggests.

The fix is nine lines:
[`b36a8156…83f87c`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=b36a8156047ac483830bd37897befa277cd5fba426be4f9f98f39498b483f87c)
finalised with no reject, and `agentWallet` for token 1829 moved from the owner
account to the agent's own. Finding 33's refusal, which was the tenth rule
correctly declining a payment the registry and the relationship disagreed
about, stopped firing the moment they agreed. Minutes later an unmodified x402
client paid the shop through Concordium's hosted facilitator and the cap moved
from 100 CCD to 82 in the same request.

Two things worth keeping from this. A single error code spanning both "wrong
proof" and "malformed container" sends every reader to the wrong half of the
problem, and the 69-byte envelope appears in no version of CIS-8004 we could
find. Both are worth raising with the spec editors rather than working around
quietly.

Also: we were one message away from this for a day and did not ask. The answer
took Piotr four minutes to write.
