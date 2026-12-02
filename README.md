# Coin

**Concordium can prove you said yes. Coin lets you say stop.**

Coin gives every AI agent a standing, scoped, revocable relationship with each
shop it deals with: set up with a verified human's consent, enforced outside the
agent, and checked by the shop before it accepts a payment or an action.

A relationship is: **this agent**, at **this shop**, may do **these actions**, up
to **this much per period**, until **this lease** ends. Only the owner can renew
or revoke. The agent never sees or touches it.

Built for the Concordium Trusted Agents Hackathon. Deadline 9 December 2026.

---

## Repository layout

```
contracts/coin-relationships/   the relationship contract (Rust, concordium-std 11)
packages/policy/                terms document, salted hash, Cedar evaluation
packages/authority/             the tenth rule
packages/shop/                  the x402 extension + the guard for non-payment routes
packages/owner/                 relationship setup, and the coin status model
packages/watcher/               tripwires, reconciliation, auto-revoke
apps/owner-app/                 the owner app: the coin, the ledger, the Stop button
apps/core-gate/                 the Batch 4 gate: the whole flow, asserted
specs/extensions/               the x402 coin-authority extension, to open upstream
packages/contract-client/       reading the contract's answers (Concordium SDK)
apps/wine-shop/                 the demo shop: buy, view orders, change address
docs/00-original-plan.txt       the project plan, as first written
docs/01-findings.md             loopholes, gaps and recommendations  <- read this
docs/02-spike-x402.md           how Coin attaches to x402, and what the spike ruled out
docs/03-plan-updates.md         what has changed since the plan, and why
docs/04-design.md               the owner app's reference lock and decision ledger
docs/UPSTREAM.md                pinned versions, and why we do not fork x402
docs/SECRETS.md                 the repo is public; read before the first commit
scripts/                        build and deploy helpers
```

## The tenth rule

The x402 Concordium facilitator checks nine MUST rules, all about the
transaction: version, sender validity, sponsor match, destination, exact amount,
asset type, expiry, sender signature, payload safety. **None asks whether the
sender is allowed to be spending at all.**

Coin adds that question, in eight parts, run at `/verify` and again at `/settle`:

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

Running it twice is what bounds the revoke race: a revoke landing between the two
makes settlement fail, and the contract's `record_spend` would refuse it too.

**Coin does not run a facilitator.** The tenth rule is a first-class
[x402 resource-server extension](docs/03-plan-updates.md), registered on the
shop's own server, whose hooks run around **Concordium's hosted facilitator**:

| hook | what Coin does |
|---|---|
| `enrichPaymentRequiredResponse` | advertise Coin in the 402 |
| `onBeforeVerify` | the tenth rule → `{ abort: true, reason }` |
| `onBeforeSettle` | the tenth rule again — this is what bounds the revoke race |
| `onAfterSettle` | `record_spend`, with a retry made safe by `expectedSettledCount` |
| `enrichSettlementResponse` | the receipt: what was allowed, what is left |

So Coin rides on Concordium's official x402 infrastructure rather than a fork of
it, there is no sponsor account to fund for payments, and the upstream extension
spec writes itself because this *is* x402's extension interface. See
[docs/UPSTREAM.md](docs/UPSTREAM.md) for pins.

When `record_spend` cannot be written after money has moved, Coin throws x402's
own `AfterSettleAbortError`, which fails the settle closed while keeping the
transaction hash — so the shop does not fulfil on a payment the cap never saw.

**Non-payment routes** (`view orders`, `change address`) carry no payment, so
there is nothing to hang an x402 check on. They use a short-lived shop-issued
Bearer token — the `auth-hints` pattern — and re-read the relationship from the
chain on every request, so a revoke bites while the token is still unexpired.

Every path fails closed: a missing relationship, a lost terms document, an
unparseable policy and an unreachable registry all refuse.

## The relationship contract

One deployed instance holds every relationship. It holds no money, moves no
tokens, and trusts no agent.

| role | may call |
|---|---|
| owner | `create`, `renew`, `revoke`, `set_renewer` |
| renewer (optional, named by the owner) | `renew` — and nothing else |
| shop | `accept`, `end` |
| facilitator (named by the shop at accept) | `record_spend` |
| **agent** | **nothing** |

Views are free: `resolve`, `status`, `get`, `count`, `view_ids`.

`resolve(agent, shop)` is the one the facilitator calls. Every x402 payment on
Concordium already carries both addresses — the scheme makes
`signedTransaction.header.sender` authoritative and `payTo` is in the payment
requirements — so the agent carries no Coin identifier and needs to know nothing
about Coin.

A compromised agent key cannot create, extend, accept, close or meter its own
authority. Survivability does not depend on the component that was compromised.

### Properties the tests pin down

Each test in `contracts/coin-relationships/tests/tests.rs` states one property,
so a failure there is a failure of a claim in the pitch:

- `agent_key_is_rejected_on_every_entrypoint` — the claim the whole pitch rests on
- `two_signature_accept` — authority needs what each party permitted
- `accept_binds_both_sides_to_one_policy` — both signatures cover the same terms
- `agent_cannot_be_its_own_facilitator` — the agent can never meter itself
- `only_the_named_facilitator_records_spend` — not the owner, not even the shop
- `cap_is_a_hard_ceiling` — refused payments change nothing
- `period_rolls_and_refills` — rolls by whole periods, never a fraction
- `spend_is_bound_to_the_policy_hash` — a stale policy cannot book a spend
- `revoke_is_immediate_and_terminal` — and no renewal brings it back
- `lease_expiry_stops_the_agent_with_nobody_acting` — it fails closed
- `renew_replaces_the_lease_and_is_capped` — never more than 7 days of future authority
- `renewer_may_only_renew` — stealing the renewal server cannot stop a revoke
- `renewer_cannot_be_the_agent` — at create and at rotation
- `resolve_finds_the_relationship_without_the_agents_help` — the headline claim
- `one_live_relationship_per_pair` — a second relationship cannot double the cap
- `a_retried_spend_is_refused_rather_than_double_counted` — exactly-once spend recording
- `contracts_cannot_hold_roles` — accounts only

### Design decisions worth knowing

- **The shop names its own facilitator**, because the shop is the party out of
  pocket if the spend counter is wrong. The contract refuses a facilitator equal
  to the agent account.
- **The renewal key is its own role.** An owner's automatic renewal service has
  to keep a key on a server. Without a separate role that key would be an owner
  key — able to revoke and to create — so stealing the server would let an
  attacker keep a compromised agent alive in rolling 7-day windows. A `renewer`
  may only extend authority inside limits the owner already agreed to. The owner
  can rotate or remove it without revoking.
- **At most one live relationship per `(agent, shop)` pair.** This is what makes
  `resolve` unambiguous, and it stops a second relationship quietly doubling the
  cap. Replacing authority means revoking first, which is the honest action and
  leaves an audit trail. Index entries are kept after a relationship ends, so a
  shop looking up a revoked pair learns *why* instead of "not found".
- **`record_spend` re-checks everything on-chain** — status, lease, cap, period,
  policy hash — even though the facilitator already checked off-chain. A buggy
  or dishonest facilitator cannot write a spend that breaks the terms, and a
  revoke landing between verify and settle makes settlement fail.
- **`renew` replaces the lease measured from now** rather than adding to it, so
  no renewal can grant more than `MAX_LEASE_SECONDS` of future authority. An
  owner can also renew *shorter* to tighten without revoking.
- **Terms are immutable after accept.** Authority can only be narrowed or
  withdrawn, never widened, without a fresh two-party agreement.
- **There is no privileged account.** No key we hold can alter or revive
  anyone's relationship. The cost is that a bug means redeploying.
- **Amounts are token-agnostic** `u128` base units with the token named in the
  terms, so the contract works for a PLT stablecoin or for test CCD.
- **The contract never calls the Agent Registry.** It stores the pointer; a
  cross-contract query on every settlement would put the registry in the payment
  path. The facilitator reads registry status off-chain; the watcher subscribes
  to registry events.

## Build and test

Requires Rust 1.85+ with the `wasm32v1-none` target, and `cargo-concordium` 5.

```powershell
rustup target add wasm32v1-none
cd contracts\coin-relationships
cargo concordium build --out concordium-out\module.wasm.v1
cargo test
```

Schema embedding is the default in `cargo-concordium` 5 — the `--schema-embed`
flag that older guides show is no longer needed. Before deploying to mainnet,
rebuild with `--verifiable` so the sources can be checked against the deployed
module.

### Known environment traps on Windows

- Keep this repository at a **short path**. Rust build-artifact paths overrun
  Windows' 260-character `MAX_PATH` in deep folders and fail with a misleading
  *"could not execute process … (os error 2)"*. If a path gets long, set
  `CARGO_TARGET_DIR` to something short.
- `cargo install --locked cargo-concordium` **fails on the `windows-gnu`
  toolchain**: its mandatory `wasm-opt` dependency cannot link without MSVC.
  Install the official prebuilt MSVC binary instead — it runs fine next to a
  gnu toolchain:

  ```powershell
  $url = 'https://github.com/Concordium/concordium-smart-contract-tools/releases/download/releases/cargo-concordium/5.0.0/cargo-concordium-x86_64-pc-windows-msvc.exe'
  Invoke-WebRequest $url -OutFile "$env:USERPROFILE\.cargo\bin\cargo-concordium.exe"
  ```
- `concordium-std` 11 targets `wasm32v1-none` and requires `#![no_std]`. Most
  tutorials still show `wasm32-unknown-unknown` — stale.

## Status

| part | state |
|---|---|
| Relationship contract | **done** — 12 entrypoints with an embedded schema |
| Contract integration tests | **done** — 29 tests, all passing |
| x402 attachment spike | **done** — see [docs/02-spike-x402.md](docs/02-spike-x402.md) |
| `@coin/policy` — terms, salted hash, Cedar | **done** — 31 tests |
| `@coin/authority` — the tenth rule | **done** — 39 tests |
| `@coin/shop` — x402 extension + route guard | **done** — 39 tests |
| `@coin/owner` — setup and the coin model | **done** — 25 tests |
| `apps/wine-shop` — the demo shop | **done** — 16 tests |
| `apps/owner-app` — the coin, the ledger, Stop | **done** — runs; wallet and chain not wired |
| `@coin/watcher` — tripwires + reconciliation | **done** — 29 tests |
| `@coin/contract-client` — chain transport | **written** — 26 tests; decoding tested, transport unverified until a node exists |
| x402 `coin-authority` extension spec | **done** — `specs/extensions/coin-authority.md` |
| `apps/core-gate` — the Batch 4 gate | **done** — 16 tests; passes in rehearsal, live world unverified |
| Testnet deployment | blocked on a funded testnet account |

**253 tests pass: 29 against the real Wasm module, 224 in TypeScript.**

The Batch 4 core gate runs the whole demo flow — setup, a payment inside the
cap, an over-cap refusal, an out-of-scope refusal, an allowed read, a refused
address change, a revoke, and a lease lapsing with nobody acting — and asserts
every step. In rehearsal it runs the **real** tenth rule and the real Cedar
policy over a simulated chain, so a green rehearsal proves the logic and leaves
only the transport unproven.

```powershell
pnpm --filter @coin/core-gate rehearse
```

```powershell
pnpm install
pnpm -r test
```
| Coin facilitator (x402 fork) | not started |
| Shop middleware + demo wine shop | not started |
| Owner app | not started |

See [docs/01-findings.md](docs/01-findings.md) for the open design questions,
including three that change the contract.
