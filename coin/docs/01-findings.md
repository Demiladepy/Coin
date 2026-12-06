# Findings — loopholes, gaps and recommendations

Written 1 Dec 2026, after building the relationship contract. Ordered by how
much damage each one does if a judge finds it before you do.

Legend: **[OPEN]** needs a decision · **[CLOSED]** already handled in the
contract · **[SPIKE]** one hour of investigation, today.

---

## 1. The big one: the cap is cooperatively enforced, not protocol-enforced

**[OPEN]**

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

**[OPEN]** **[SPIKE]** — same root cause as #1, but with a sharp fix.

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

**[OPEN]** **[SPIKE]** — this one threatens the headline claim.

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

## 6. The consent anchor currently proves nothing

**[OPEN]**

`consent_anchor` is whatever the owner's app chooses to put there. Nothing ties
it to a Verify & Access proof, to the owner's identity, or to a human at all.
"How do I know a human consented?" → "we hashed a string" is a bad answer.

**Fix:** have the consent document include the **Verification Audit Anchor
transaction hash** that Verify & Access writes on-chain, and show that link in
the owner app and the video. The anchor then points at a real on-chain identity
event, which is exactly the "depth of integration" the first criterion asks for.

## 7. The residual revoke window is longer than "about one block"

**[OPEN]** — precision matters here; a judge will push.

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

**[OPEN]**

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

---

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
  Use the official prebuilt MSVC binary from GitHub Releases, or build in Docker.
- **`concordium-std` 11 changed the build target.** Contracts now target
  `wasm32v1-none` and must be `#![no_std]`; the `std` feature is gone, and the
  old `test_infrastructure` module is removed. Most tutorials still show
  `wasm32-unknown-unknown` and unit tests — those are stale. Pinned versions:
  `concordium-std 11.0.0`, `concordium-smart-contract-testing 5.0.0`,
  `cargo-concordium 5.0.0`, MSRV 1.85.
