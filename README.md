<h1>Coin</h1>

**x402 checks nine rules. Coin adds the tenth: *is this agent allowed to be spending at all?***

Standing, scoped, revocable relationships between an AI agent and a shop — set up
with a verified human's consent, enforced on Concordium, and checked by the shop
before it accepts a payment or an action. The agent never holds, sees, or touches
its own authority.

> A relationship is: **this agent**, at **this shop**, may do **these actions**,
> up to **this much per period**, until **this lease** ends. Only the owner can
> renew or revoke.

Built for the **Concordium Trusted Agents Hackathon**, December 2026.

| | |
|---|---|
| **Live** | **https://coin-concordium.vercel.app** : the front door at `/`, the shop at [`/shop`](https://coin-concordium.vercel.app/shop), the owner's dashboard at [`/owner`](https://coin-concordium.vercel.app/owner), the relationship as JSON at [`/coin/live`](https://coin-concordium.vercel.app/coin/live) |
| **Demo** | **[The whole demo, as eleven buttons](https://coin-concordium.vercel.app/coin/console)** . One HTTP request per button, from your own browser, with the unedited response underneath |
| **Contract** | [`13270,0`](https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0) on Concordium testnet |
| **Agent** | [CIS-8004 token **1829**](https://agent-registry.concordium.com) — `JyP9UavkBYpLv6tjwdVxr` |
| **Tests** | [![tests](https://github.com/Demiladepy/Coin/actions/workflows/ci.yml/badge.svg)](https://github.com/Demiladepy/Coin/actions/workflows/ci.yml) 658 TypeScript across 16 projects · 29 against the real Wasm module · 0 failures |
| **Demo video** | _link here_ |
| **Deck** | [`deck/Coin-deck.pptx`](deck/Coin-deck.pptx), rebuilt from [`deck/build-deck.py`](deck/build-deck.py) so its numbers cannot drift from the repository's |

---

## Thirty seconds: catch it lying

Everything below runs against the live deployment and the live contract. No
clone, no keys, no node, no account.

```powershell
curl https://coin-concordium.vercel.app/coin/live
```

That is read out of contract `13270,0` on that request — no cached copy, no
fixture. It will tell you relationship **5** is Active, its cap is 60 CCD, and
36 CCD of it is spent.

Now make the shop allow something, and refuse something, using the same
authority. The token route is a stand-in — a shop issues one at the agent's last
payment, and there is no payment to hang it on while settlement is unconfigured,
so this shop hands one to anybody. It grants nothing: the guard re-reads the
contract on every request, so you are refused exactly what the agent is refused.

```powershell
$t = (curl -s https://coin-concordium.vercel.app/coin/action-token | ConvertFrom-Json).token
curl -H "authorization: Bearer $t" https://coin-concordium.vercel.app/orders
curl -X POST -H "authorization: Bearer $t" https://coin-concordium.vercel.app/orders/ord_1/address
```

The first is `200` with the remaining balance read from chain. The second is
`403 policy_denied`, with the same token, in the same second. The difference is
not in the token — the shop re-reads the relationship from the contract on every
request and asks the policy the owner hashed into it.

Then open [`/owner`](https://coin-concordium.vercel.app/owner), which reads the
same row of the same contract with a separately written client — a browser one
over gRPC-web, against the server's node client. Both ultimately make an
`invokeContract` read, so this buys consistency rather than independence: it
catches a stale cache or a decoding bug, not a lying contract. For *that*, the
hashes below go to CCDScan, which is nobody's code here.

---

## The problem

Concordium's own framing: an AI agent books a holiday, buys groceries, pays for
an API. The agent has a wallet. The question everyone asks second is *"what
stops it?"*

Today the answer is: the agent's own code. Which is the component most likely to
be compromised, prompt-injected, or simply wrong. Every existing answer —
spending limits in the agent's config, a key with a balance, a session token —
puts the limit **inside the thing being limited**.

x402 solves payment. The Concordium facilitator checks nine MUST rules, and all
nine are about the transaction: version, sender validity, sponsor match,
destination, exact amount, asset type, expiry, signature, payload safety.

**None of them asks whether the sender should be spending at all.**

Coin is that question, and the answer lives on chain where the agent cannot
reach it.

## The tenth rule

Eight checks, run at `/verify` and again at `/settle`:

| # | check | refuses with |
|---|---|---|
| 10.1 | a relationship exists for `(agent, shop)` | `coin_no_relationship` |
| 10.2 | it is live — Active, lease not expired | `coin_not_live` |
| 10.3 | sender is its agent, recipient is its shop | `coin_wrong_agent` / `coin_wrong_shop` |
| 10.4 | the payment's asset is the relationship's token | `coin_wrong_token` |
| 10.5 | the resource's domain is the shop's | `coin_domain_mismatch` |
| 10.6 | the agent's Agent Registry entry is active | `coin_agent_not_registered` |
| 10.7 | amount plus spend this period stays under the cap | `coin_over_cap` |
| 10.8 | the action is allowed by the policy hashed on chain | `coin_policy_denied` |

Running it **twice** is what bounds the revoke race. A revoke landing between
verify and settle makes settlement fail, and the contract's `record_spend` would
refuse the booking too.

The agent carries no Coin identifier and needs to know nothing about Coin. Every
x402 payment on Concordium already names both parties — the scheme makes
`signedTransaction.header.sender` authoritative and `payTo` is in the payment
requirements — so `resolve(agent, shop)` finds the relationship without the
agent's help. **An unmodified x402 agent is governed without being asked to
cooperate.** That is the design's whole point — and it is a design claim: the
extension and all eight checks are exercised in rehearsal against the real code,
and have not yet run against the live facilitator. The one API key that would
close that is the first row of "what is not finished" below.

### Coin does not fork x402, and does not run a facilitator

The tenth rule is a first-class **x402 resource-server extension**, registered on
the shop's own server, whose hooks run around **whichever x402 facilitator the shop points at**:

| hook | what Coin does |
|---|---|
| `enrichPaymentRequiredResponse` | advertise Coin in the 402 |
| `onBeforeVerify` | the tenth rule → `{ abort: true, reason }` |
| `onBeforeSettle` | the tenth rule again — this is what bounds the revoke race |
| `onAfterSettle` | `record_spend`, made exactly-once by `expectedSettledCount` |
| `enrichSettlementResponse` | the receipt: what was allowed, what is left |

So there is no fork to maintain, no sponsor account to fund, and the upstream
spec writes itself, because this *is* x402's extension interface:
[`specs/extensions/coin-authority.md`](specs/extensions/coin-authority.md).

**Non-payment actions** — view orders, change address — carry no payment, so
there is no x402 exchange to hang a check on. They use a short-lived shop-issued
Bearer token (x402's `auth-hints` pattern) and re-read the relationship from the
chain on every request, so a revoke bites while the token is still unexpired.

Every path fails closed: a missing relationship, a lost terms document, an
unparseable policy and an unreachable registry all refuse. The one thing that
fails *open* is bookkeeping, and only in one direction —

> **Authority fails closed; bookkeeping fails open.**

A shop that cannot reach the chain refuses the payment. A shop that already
allowed a payment and then cannot book it does not un-allow it; it flags the gap
loudly and reconciles by hand. Conflating those two is how a safety system
becomes an outage.

---

## What is on chain, and provable right now

Every hash below is a finalised transaction on Concordium testnet, and all of
them belong to **relationship 5** — the one `/coin/live` and `/owner` are showing
right now. Click any of them.

| what | transaction |
|---|---|
| The contract, deployed | [`13270,0`](https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0) · module [`5e7cf3c8…`](https://testnet.ccdscan.io/modules?dcount=1&dentity=module&dmoduleReference=5e7cf3c89e8aff2cf40eaeb4f610634d37d5f388cbf25a99be5678200786cb1b) |
| A verifier anchored a verification record | [`575c4c65…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=575c4c655c4d867b0f6a27c8d9138ea9c67ca7b5fd088fd63cf4d610e07052aa) — `REGISTER_DATA`, 77 bytes of CBOR, `coin-vaa-1:<record hash>` |
| The owner created the relationship, naming that consent | [`9719cec2…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=9719cec2ffd14dab81df64784466bb617b6ab21cb3d5641a97c43c6ea433c8fd) |
| The shop accepted — the second signature | [`f5526f47…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=f5526f4775c6e6362652bd00c5d5a02bf32aacf0ef1abad173b8f5e86891fe1c) |
| The agent paid the shop 18 CCD | [`df0a317d…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=df0a317db5bba403fd77de00d606b40226a86fb6bbae696ada8c76ef825c26b7) — a direct transfer, **not** an x402 settlement; see "what is not finished" |
| The named facilitator booked it against the cap | [`a13e811a…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=a13e811a264b1f17b2fac2583b8d48f77e25d4b533202c048d8d6a39ba7a260b) |
| **A spend the contract refused — `OverCap`** | [`09505fad…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=09505fad1c6dc341b63ef9e2cdc90a668d053b401873a941e7eaddb84c32fc6a) |
| A revoke, immediate and terminal | [`7e017907…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=7e01790703d034ff72dcf48a790d3b24184dcfbeed6156d82c37ba8cdb4fca38) |

The refusal is the one to look at. Everything about that call was correct —
right facilitator, right policy hash, right settled count — and the contract
rejected it because the amount would have taken the period past the cap. The
spent counter did not move. A cap enforced by the party that benefits from
ignoring it is a suggestion; this one is not.

### Verify it yourself, from a clean clone

Each of these needs node and nothing else. No `concordium-client`. No keys. No
funded account. They read the public chain.

```powershell
pnpm install; pnpm -r build
```

```powershell
node scripts/verify-live.mjs
```
Reads relationship 5 back out of the contract: live, its cap, what is spent,
what is left, how many spends were settled.

```powershell
node scripts/check-live-consent.mjs
```
Walks all four links a stranger would have to walk — contract → consent document
→ verification record → the identity event finalised on chain — prints
**ACCEPTED**, and then refuses three near misses: a consent whose statement was
edited after signing, a record naming a different person, and a consent pointing
at someone else's anchor.

```powershell
node scripts/check-coin-agent.mjs
```
Reads Coin's own agent, token **1829**, out of the live CIS-8004 Agent Registry,
accepts the real claim, and refuses `wrong_owner`, `wrong_network` and
`wrong_wallet`.

```powershell
node scripts/check-receipt.mjs https://coin-concordium.vercel.app
```
Verifies one of the shop's signed receipts using **only upstream x402 code**
(`@x402/extensions/offer-receipt`), resolves the signing key from the shop's own
`did:web` document, then changes one digit of the amount and asserts it stops
verifying.

```powershell
node scripts/check-settlement.mjs
```
Says whether x402 settlement would work on the next deploy, in the order things
fail: the settings, whether the facilitator accepts the key, whether it supports
`exact` on this network, and whether the **chain** agrees the configured account
may book a spend against relationship 5. The same answer without a shell:
`curl https://coin-concordium.vercel.app/coin/settlement`.

```powershell
node scripts/facilitator.mjs
```
Runs an x402 facilitator for Concordium testnet on this machine — upstream's own
`x402Facilitator` and `@x402/concordium`'s own `exact/facilitator`, not a fork.
Coin does not need a facilitator operator's permission to exist: x402's
documentation says anyone can run one, and pointing `COIN_FACILITATOR_URL` at
this or at a hosted one is the same change to the shop.

```powershell
node scripts/live-pay.mjs wine-rioja-2021 http://localhost:4021
```
The whole claim, end to end, against the real chain: read the cap, take the 402,
sign a sponsored transfer, pay, read the cap again. It prints the transaction
hash and **exits non-zero if money moved and the cap did not** — the one outcome
worse than a refusal. First real run: transaction
[`a0ab12f1…`](https://ccdexplorer.io/testnet/transaction/a0ab12f1b18b221f6a59ffc089f77f49729055594971dd42f0afb9fd657c2fa2),
which found three bugs in ninety seconds that 639 tests had not
([finding 31](docs/01-findings.md)).

```powershell
pnpm -r test
cd contracts/coin-relationships; cargo test --test tests
```

Or do not take my word for the count: the badge above links to
[the workflow](https://github.com/Demiladepy/Coin/actions/workflows/ci.yml),
which runs `pnpm -r typecheck`, `pnpm -r build`, `pnpm -r test` and the contract
tests on every push. The counts are in its log.

---

## Which Concordium components Coin uses

| component | how, and where in this repository |
|---|---|
| **Smart contracts** (`concordium-std` 11, `wasm32v1-none`, `no_std`) | The relationship contract itself — authority lives here and nowhere else. [`contracts/coin-relationships/src/lib.rs`](contracts/coin-relationships/src/lib.rs) |
| **x402 payments** | The tenth rule as a resource-server extension around whichever facilitator the shop points at. [`packages/shop/src/extension.ts`](packages/shop/src/extension.ts), [`specs/extensions/coin-authority.md`](specs/extensions/coin-authority.md). **Run for real** on 8 Dec 2026: 18 CCD settled on testnet through `scripts/facilitator.mjs`, upstream's own implementation. It then refused at rule 10.6, because the registry still routes this agent's payments to the owner — see [finding 31](docs/01-findings.md) |
| **Sponsored transactions** | The shop names the facilitator at accept, and only that account may book spends — so the party paying the fee is never the party being metered. [`contracts/coin-relationships/src/lib.rs`](contracts/coin-relationships/src/lib.rs), test `only_the_named_facilitator_records_spend`. The role separation is enforced on chain and the spends above were booked by it; a *sponsored* x402 transfer awaits the same facilitator key |
| **CIS-8004 Agent Registry** | Check 10.6 reads the live registry, and the token id is inside the signed terms so an impostor with a valid entry is still refused. [`packages/registry`](packages/registry) (47 tests), `scripts/check-coin-agent.mjs` |
| **Concordium ID / Verify & Access** | A verifier anchors a predicate-only verification record with `REGISTER_DATA`; the consent document names that anchor; the contract stores the consent hash. A stranger walks the whole chain with no keys. [`packages/consent`](packages/consent) (40 tests), `scripts/check-live-consent.mjs`. The anchoring and all four links are live; the **predicates are asserted by the verifier**, not proved by a zero-knowledge session |
| **CCDScan / public node** | Every verification script reads the chain through the public gRPC node or the public explorer, with no account. [`packages/contract-client`](packages/contract-client) |

**Not claimed:** PLT (the contract is token-agnostic `u128` and would take a PLT
stablecoin unchanged, but this demo settles in CCD), and A2A. See
[the claims ledger](docs/CLAIMS.md) for the full list of what is proven, what is
not, and what Coin deliberately refuses to claim.

---

## The relationship contract

One deployed instance holds every relationship. It holds no money, moves no
tokens, and trusts no agent.

| role | may call |
|---|---|
| owner | `create`, `renew`, `revoke`, `set_renewer` |
| renewer *(optional, named by the owner)* | `renew` — and nothing else |
| shop | `accept`, `end` |
| facilitator *(named by the shop at accept)* | `record_spend` |
| **agent** | **nothing** |

Views are free and keyless: `resolve`, `status`, `get`, `count`, `view_ids`.

A compromised agent key cannot create, extend, accept, close or meter its own
authority. **Survivability does not depend on the component that was
compromised** — which is the one property every config-file spending limit lacks.

### Properties the tests pin down

Each test in [`contracts/coin-relationships/tests/tests.rs`](contracts/coin-relationships/tests/tests.rs)
states one property, so a failure there is a failure of a claim in the pitch.

- `agent_key_is_rejected_on_every_entrypoint` — the claim the whole pitch rests on
- `two_signature_accept` — authority needs what each party permitted
- `accept_binds_both_sides_to_one_policy` — both signatures cover the same terms
- `agent_cannot_be_its_own_facilitator` — the agent can never meter itself
- `only_the_named_facilitator_records_spend` — not the owner, not even the shop
- `cap_is_a_hard_ceiling` — refused payments change nothing
- `period_rolls_and_refills` — by whole periods, never a fraction
- `spend_is_bound_to_the_policy_hash` — a stale policy cannot book a spend
- `revoke_is_immediate_and_terminal` — and no renewal brings it back
- `lease_expiry_stops_the_agent_with_nobody_acting` — it fails closed
- `renew_replaces_the_lease_and_is_capped` — never more than 7 days of future authority
- `renewer_may_only_renew` — stealing the renewal server cannot stop a revoke
- `resolve_finds_the_relationship_without_the_agents_help` — the headline claim
- `one_live_relationship_per_pair` — a second relationship cannot double the cap
- `a_retried_spend_is_refused_rather_than_double_counted` — exactly-once booking
- `contracts_cannot_hold_roles` — accounts only

### Design decisions worth knowing

- **The shop names its own facilitator**, because the shop is the party out of
  pocket if the spend counter is wrong. The contract refuses a facilitator equal
  to the agent account.
- **The renewal key is its own role.** An automatic renewal service has to keep a
  key on a server. Without a separate role that key would be an *owner* key —
  able to revoke and to create — so stealing the server would let an attacker
  keep a compromised agent alive in rolling 7-day windows. A `renewer` may only
  extend authority inside limits the owner already agreed to, and the owner can
  rotate or remove it without revoking.
- **At most one live relationship per `(agent, shop)` pair.** This is what makes
  `resolve` unambiguous, and it stops a second relationship quietly doubling the
  cap. Replacing authority means revoking first, which leaves an audit trail.
  Index entries survive the end of a relationship, so a shop looking up a revoked
  pair learns *why* rather than "not found".
- **`record_spend` re-checks everything on chain** — status, lease, cap, period,
  policy hash — even though the facilitator already checked off chain. A buggy or
  dishonest facilitator cannot write a spend that breaks the terms.
- **`renew` replaces the lease measured from now** rather than adding to it, so
  no renewal can grant more than `MAX_LEASE_SECONDS` of future authority. An
  owner can also renew *shorter*, to tighten without revoking.
- **Terms are immutable after accept.** Authority can only be narrowed or
  withdrawn, never widened, without a fresh two-party agreement.
- **There is no privileged account.** No key the author holds can alter or revive
  anyone's relationship. The cost of that is that a bug means redeploying.
- **Amounts are token-agnostic `u128` base units** with the token named in the
  terms, so the same contract works for a PLT stablecoin or for test CCD.
- **The contract never calls the Agent Registry.** It stores the pointer. A
  cross-contract query on every settlement would put the registry in the payment
  path; the facilitator reads it off chain and the watcher subscribes to its
  events.

---

## Repository layout

```
contracts/coin-relationships/   the relationship contract (Rust, concordium-std 11)

packages/policy/                terms document, salted hash, Cedar evaluation
packages/authority/             the tenth rule
packages/shop/                  the x402 extension, and the guard for non-payment routes
packages/owner/                 relationship setup, and the coin status model
packages/consent/               consent documents, verification records, anchor reading
packages/registry/              CIS-8004 Agent Registry reads, and the liveness check
packages/receipts/              x402 offer-receipt signing, did:web resolution
packages/reputation/            standing from other shops' receipts — evidence, not a score
packages/renewer/               the renewal service, inside the owner's limits
packages/watcher/               tripwires, reconciliation, auto-revoke
packages/ap2/                   AP2 mandate mapping, and what AP2 does not carry
packages/contract-client/       reading and writing the contract (Concordium SDK)

apps/wine-shop/                 the demo shop — dev mode, and live against 13270,0
apps/owner-app/                 the owner's dashboard: the coin, the ledger, the Stop button
apps/owner-service/             the owner's backend
apps/core-gate/                 the whole flow, asserted end to end

specs/extensions/               the x402 coin-authority extension, to open upstream
api/                            the deployed shop, as a Vercel function
scripts/                        deploy, the live demos, and the keyless verification scripts

docs/CLAIMS.md                  every claim, and the artifact that backs it  <- start here
docs/01-findings.md             33 loopholes, gaps and design questions found while building
docs/09-mainnet.md              the path from testnet to production
docs/10-demo-script.md          the demo video, beat by beat, driven from /coin/console
docs/14-architecture.md         how it works, bottom step to top, with what to check at each
docs/15-deck-script.md          the pitch deck, slide by slide
docs/11-submission.md           the submission form, written out, and the checklist
docs/12-status.md               what is finished and what is not, item by item
docs/LIVE.json                  every transaction hash, written by the scripts that sent them
```

### Documentation worth reading, in order

1. [`docs/12-status.md`](docs/12-status.md) — 24 finished things with a link or
   a command beside each, and 15 unfinished ones in the order they cost the
   project. Written so that "nearly" is not a state.
2. [`docs/CLAIMS.md`](docs/CLAIMS.md) — every public claim with the command or
   transaction that backs it, plus two sections a reader should check first: what
   is **not yet proven**, and what Coin **deliberately does not claim**.
3. [`docs/01-findings.md`](docs/01-findings.md) — thirty findings, including
   several that changed the contract. #29 and #30 are the most useful: a schema
   that was 8 KiB of someone else's memory, and a `policy_hash` that correctly
   hashed a policy nobody enforced.
4. [`docs/09-mainnet.md`](docs/09-mainnet.md) — what moving to production costs,
   what it needs from Concordium, and what is still missing.
5. [`specs/extensions/coin-authority.md`](specs/extensions/coin-authority.md) —
   the extension, written to be opened upstream rather than to be read here.
6. [`docs/10-demo-script.md`](docs/10-demo-script.md) — the demo, beat by beat,
   including the questions a judge is most likely to ask and the honest answers.

---

## Build and run it locally

Needs node 22+, pnpm, and for the contract Rust 1.85+ with `wasm32v1-none` plus
`cargo-concordium` 5.

```powershell
pnpm install; pnpm -r build; pnpm -r test
```

The shop against the real contract, with no keys:

```powershell
pnpm --filter @coin/wine-shop start:live
```

The shop with no chain at all — for a fresh clone with nothing set up. It says
dev mode on every page and on every boot, because its relationship is a variable:

```powershell
pnpm --filter @coin/wine-shop dev
```

The whole flow asserted end to end, against a simulated chain, running the real
tenth rule and the real Cedar policy:

```powershell
pnpm --filter @coin/core-gate rehearse
```

The contract:

```powershell
rustup target add wasm32v1-none
cd contracts\coin-relationships
cargo concordium build --out concordium-out\module.wasm.v1
cargo test --test tests
```

### Environment traps that cost real hours

- Keep this repository at a **short path**. Rust artifact paths overrun Windows'
  260-character `MAX_PATH` in deep folders and fail with a misleading
  *"could not execute process … (os error 2)"*. Set `CARGO_TARGET_DIR` short if
  you hit it.
- `cargo install --locked cargo-concordium` **fails on the `windows-gnu`
  toolchain** — its mandatory `wasm-opt` cannot link without MSVC. Use the
  official prebuilt MSVC binary; it runs fine beside a gnu toolchain.
- `concordium-std` 11 targets `wasm32v1-none` and requires `#![no_std]`. Most
  tutorials still say `wasm32-unknown-unknown`. They are stale.
- Schema embedding is the **default** in `cargo-concordium` 5. The
  `--schema-embed` flag older guides show is gone.
- **`u64` in a module schema wants a JSON number, not a decimal string.** A
  string is valid JSON and fails inside the serializer at runtime, which looks
  like a node problem for an hour. `u128` stays a string.

---

## Who uses this, and why they would

**The owner** is anyone who lets an agent spend: a person with a grocery agent, a
company with a procurement agent, a developer paying for APIs. They get a cap
they did not have to trust the agent to respect, a Stop button that works in one
transaction, and a ledger of what was allowed and what was refused.

**The shop** is the party that currently has no way to tell an authorised agent
from a compromised one. Coin gives it a cheap no *before* it becomes a
counterparty, and a signed receipt afterwards that binds it to a story it cannot
later change. It costs the shop one contract read per payment and nothing else.

**The agent builder** does nothing. That is the point. An unmodified x402 client
is governed because the relationship is addressed by the accounts the payment
already names.

**Why on Concordium specifically:** the consent is not a checkbox in a database.
A verified human's agreement is anchored on a chain whose identity layer is the
reason the chain exists, and the shop can check that anchor without asking anyone
for permission or being able to learn anything about the person beyond the
predicates they agreed to publish.

## Honestly, what is not finished

Listed here rather than buried, because a reader will find it anyway and the
finding is worse than the telling.

| | |
|---|---|
| **x402 settlement has not run against the live facilitator** | The largest gap in the submission, and it is one API key wide. `POST /orders` on the deployment answers `503` and says why, because a faked settlement would make everything else here worthless. What exists and is tested: the extension, all five hooks, the tenth rule run twice, the exactly-once `record_spend`, `AfterSettleAbortError` on an unrecorded spend, and signed receipts verified with upstream's own code. The refusal shown on chain above is the **contract's** `OverCap`, which is the deeper of the two checks; the extension's own refusal at `/verify` is rehearsal. |
| **`/coin/action-token` is a stand-in for a payment** | A shop issues an action token when the agent pays. With settlement unconfigured there is no payment, so the deployed shop hands one to anyone who asks, and the route says so in its own answer. It is not a bypass: the guard re-reads the relationship from the contract on every request and asks the policy, so a stranger holding the token is refused exactly what the agent is refused, and a revoke refuses them both. |
| **The identity predicates are asserted, not proved** | The verification record is written by the shop's backend acting as verifier, which is exactly where Verify & Access puts it, and the on-chain half is real and checkable. What has not run is a Concordium zero-knowledge session producing `age:over_18` from a holder's credential. That needs Verifier Service onboarding — a request, not a build. |
| **The registry entry does not route payment to the agent yet** | Agent 1829's `agentWallet` is still the owner account. `setAgentWallet` is a signed permit whose message layout is unpublished and which no interface exposes — finding #28. `check-coin-agent.mjs` prints the warning itself rather than relaxing the check to make a demo pass. |
| **The watcher does not subscribe to registry events yet** | The refusal exists and is tested; the subscription does not. |

The refusals are the product. Where a check cannot pass yet, Coin says so out
loud instead of quietly loosening it.

---

<sub>Coin — Concordium Trusted Agents Hackathon, December 2026.
[Claims ledger](docs/CLAIMS.md) · [Findings](docs/01-findings.md) · [Path to mainnet](docs/09-mainnet.md)</sub>
