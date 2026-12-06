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
docs/00-original-plan.txt       the project plan this build follows
docs/01-findings.md             loopholes, gaps and recommendations  <- read this
scripts/                        build and deploy helpers
```

## The relationship contract

One deployed instance holds every relationship. It holds no money, moves no
tokens, and trusts no agent.

| role | may call |
|---|---|
| owner | `create`, `renew`, `revoke` |
| shop | `accept`, `end` |
| facilitator (named by the shop at accept) | `record_spend` |
| **agent** | **nothing** |

Views are free: `status`, `get`, `count`, `view_ids`.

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
- `contracts_cannot_hold_roles` — accounts only

### Design decisions worth knowing

- **The shop names its own facilitator**, because the shop is the party out of
  pocket if the spend counter is wrong. The contract refuses a facilitator equal
  to the agent account.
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
cargo concordium build --out concordium-out\module.wasm.v1 --schema-embed
cargo test
```

### Known environment traps on Windows

- Keep this repository at a **short path**. Rust build-artifact paths overrun
  Windows' 260-character `MAX_PATH` in deep folders and fail with a misleading
  *"could not execute process … (os error 2)"*. If a path gets long, set
  `CARGO_TARGET_DIR` to something short.
- `cargo install --locked cargo-concordium` **fails on the `windows-gnu`
  toolchain**: its mandatory `wasm-opt` dependency cannot link without MSVC. Use
  the official prebuilt binary from
  [concordium-smart-contract-tools releases](https://github.com/Concordium/concordium-smart-contract-tools/releases),
  or build inside Docker.
- `concordium-std` 11 targets `wasm32v1-none` and requires `#![no_std]`. Most
  tutorials still show `wasm32-unknown-unknown` — stale.

## Status

| part | state |
|---|---|
| Relationship contract | written, type-checks clean against `wasm32v1-none` |
| Contract integration tests | 21 tests, compile clean; need `cargo-concordium` to produce `module.wasm.v1` before they can run |
| Coin facilitator (x402 fork) | not started |
| Shop middleware + demo wine shop | not started |
| Owner app | not started |
| Watcher | not started |

See [docs/01-findings.md](docs/01-findings.md) for the open design questions,
including three that change the contract.
