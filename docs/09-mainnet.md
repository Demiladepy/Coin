# The path to mainnet

Written 7 December 2026. This answers the submission's question — *explain how
your project would move from testnet to production* — and it answers it as a
plan with costs and blockers rather than as an intention.

The short version: **the contract is the easy part.** It is 12 entrypoints, no
upgrade path, no admin key and no money held, and moving it is a deploy and an
init. What makes a mainnet Coin real is the three things around it, and two of
them need Concordium rather than code.

---

## What is already production-shaped

These are not testnet shortcuts that would have to be undone.

| | |
|---|---|
| **No privileged account** | There is no admin key, no pause, no upgrade entrypoint. Nothing the author holds can alter or revive anyone's relationship. The cost is that a contract bug means a new deployment and a migration, which is the right trade for an authority contract and is the reason it was written this way from the first commit. |
| **No money held** | The contract moves no tokens and holds no balance. A bug cannot lose funds; it can only fail to authorise, which fails closed. |
| **Token-agnostic amounts** | Caps are `u128` base units with the token named in the signed terms. A PLT stablecoin needs no contract change — only a different `token_id` and `decimals` in the terms. |
| **No fork of x402** | The tenth rule is a resource-server extension registered against whichever facilitator the shop points at. There is no forked facilitator to keep in step with upstream. Coin runs one on testnet (`scripts/facilitator.mjs`) because x402's documentation says anyone can, and it is upstream's own implementation unchanged; a hosted facilitator is one environment variable away. |
| **The registry is not in the payment path** | The contract stores the registry pointer and never calls it. A cross-contract query per settlement would have made registry latency a payment dependency. |
| **Keyless verification** | Every claim in the README is checkable with `invokeContract` reads and the public explorer. That property does not change on mainnet. |

## The three things that have to change

### 1. Deploy verifiably, and pin the module

On testnet the module was deployed with an ordinary `cargo concordium build`.
Mainnet needs `--verifiable`, so the deployed Wasm can be checked against these
sources by anyone:

```powershell
cargo concordium build --verifiable --out concordium-out\module.wasm.v1
```

Then the module reference goes into this repository and into the shop's
configuration as a **pinned constant**, not a lookup. A shop that resolves the
contract address at runtime from anywhere mutable has moved its root of trust
into that mutable place.

Cost: a deploy fee, an hour, and a reread of the contract before signing it with
no way to patch. The last part is the real cost, and it is why the contract was
deliberately kept at 12 entrypoints.

**Open question for Concordium:** whether a verifiable build of
`concordium-std` 11 against `wasm32v1-none` reproduces byte-for-byte across
toolchains today, or whether that is still version-sensitive. Worth asking before
the deploy rather than after.

### 2. The identity half has to be proved, not asserted

This is the largest gap and it is honest about being one.

Today a verification record is written by the shop's own backend acting as
verifier — which is exactly where Verify & Access puts it, and the on-chain half
is real: a finalised `REGISTER_DATA` carrying `coin-vaa-1:<record hash>`, which a
stranger can walk back to from the contract with no keys.

What has not happened is a **Concordium zero-knowledge session**: the holder
proving `age:over_18` from their identity credential, rather than the verifier
stating it. The record format already refuses anything but predicate names — the
validator throws on `age:1990-04-02` and on `name:…` — so the shape does not
change. What changes is who vouches for the contents.

To close it:

1. Onboard the Verifier Service (a request to Concordium, plus a Reown project
   id for the wallet session).
2. Replace `verificationRecord`'s construction in `scripts/anchor-consent.mjs`
   with the session's output. The anchoring, the consent document, the contract
   write and all four verification links are unchanged.
3. Keep the predicate-only validator exactly as it is. It is the thing that makes
   the record publishable, and `docs/consent-proof.json` ships in this repository
   precisely because there is nothing in it to withhold.

This is onboarding, not engineering. It is listed first because it is the one a
reader should judge Coin on: the plumbing is built and tested against the real
chain, and what is missing is a credential nobody can self-issue.

### 3. x402 settlement has to run against the live facilitator

`POST /orders` on the deployment answers `503` and says why. That is deliberate:
a faked settlement would make every other claim in this repository worthless.

What exists: the extension, all five hooks, the tenth rule run twice, the
exactly-once `record_spend`, `AfterSettleAbortError` on an unrecorded spend,
signed offers and receipts verified with upstream's own code, and the whole flow
asserted end to end in `apps/core-gate` against the real tenth rule and the real
Cedar policy over a simulated chain.

What is missing: one facilitator API key. Then the mainnet differences are the
network id, a PLT asset instead of CCD, and the facilitator's mainnet URL.

**Also required before taking real money:** the reconciliation path has to be
owned by a human. `onReconciliationGap` currently logs loudly, and a mainnet shop
needs that routed to a person — an unrecorded spend means the cap is wrong, which
is the one state Coin cannot reason about. The policy for it is already written
(`onUnrecordedSpend: "fail-closed"`: do not fulfil, reconcile by hand); what is
missing is the human on the other end of it.

---

## What has to be built, in order

| | what | why it blocks mainnet |
|---|---|---|
| 1 | Registry event subscription in `@coin/watcher` | The refusal exists and is tested; the subscription does not. Until it runs, an agent revoked in the Agent Registry stays spendable until its lease lapses or someone notices. On testnet that is a gap; on mainnet it is the gap. |
| 2 | `setAgentWallet` on the registry entry | Agent 1829's `agentWallet` is still the owner account, so the owner/payer distinction that makes a three-role relationship meaningful is unexpressed. It is a signed permit whose message layout is unpublished and which no interface exposes — finding #28. Needs an answer from Concordium or a reverse-engineered layout, and a mainnet Coin should not ship on the latter. |
| 3 | A persistent receipt store and a stable signing key | The deployed shop generates a receipt key at boot and loses it on restart, which is correct for a demo and wrong for a shop: a `did:web` document attests to the present, so a rotated key silently invalidates old receipts. Mainnet needs key custody and a rotation story, including published historical keys. |
| 4 | The renewal service as an operated process | `@coin/renewer` is written and tested inside the owner's limits. Running it means a key on a server, which is why `renewer` is a separate contract role in the first place. |
| 5 | Owner-app wallet flows against mainnet | The dashboard reads without a wallet today, which is the useful half for a judge. Signing create / renew / revoke through Concordium's wallet is wired but has been exercised on testnet only. |

Items 1 and 3 are days of work. Item 2 is a question. Items 4 and 5 are
operations.

## What would be different about a mainnet Coin, concretely

- **Asset.** A PLT stablecoin rather than CCD, so a cap of "60 a month" means
  what the owner thought it meant. No contract change; one line of terms.
- **Lease length.** `MAX_LEASE_SECONDS` is 7 days. For a real grocery agent that
  is probably right; for a procurement agent it is probably too short and the
  renewal service becomes mandatory rather than optional.
- **Accept window.** The demo uses 24 hours. A shop integrating properly accepts
  programmatically within seconds, and the window should shrink to match.
- **The facilitator's identity.** On testnet the shop names itself as its own
  facilitator, which is legal and convenient and slightly uninteresting. On
  mainnet the facilitator is Concordium's hosted service account, which is what
  makes `only_the_named_facilitator_records_spend` worth having.
- **Policy authoring.** The owner app writes Cedar today from a small set of
  choices. A production version needs either a tighter UI or a reviewed policy
  library, because a policy the owner cannot read is a policy they did not agree
  to — and its hash is what the contract commits to.

## What would make Coin worth running at all

Said plainly, because a path to production that nobody walks is not a path.

Coin is only interesting if agents actually spend. The honest read of December
2026 is that they barely do yet — x402 is young, PLT is young, and the number of
shops accepting agent payments is small. So the near-term users are not consumers
with grocery agents; they are:

- **Developers paying for APIs with agents**, who already feel the problem and
  can integrate a resource-server extension in an afternoon.
- **Companies running procurement or ops agents**, where the cap is a control
  someone has to sign off on and "the agent's config file" is not an acceptable
  answer to an auditor.

Both of those want the same thing from Coin and neither needs a consumer wallet
flow. That is where a production push should aim, and it is also why the x402
extension — rather than the owner app — is the piece most worth opening upstream.

---

## Summary

| | state | what it needs |
|---|---|---|
| Relationship contract | **production-shaped** | a verifiable build and a mainnet deploy |
| The tenth rule and the x402 extension | **built and tested** | one facilitator API key |
| Consent anchoring, four-link verification | **built, running on chain** | a real ZK session — onboarding, not code |
| Agent Registry check | **built and binding** | `setAgentWallet`, and an event subscription |
| Receipts and `did:web` | **built, interop-verified** | key custody and rotation |
| Owner dashboard | **reads mainnet-ready today** | signing exercised beyond testnet |
| Reconciliation | **policy written, path logs** | a human on the other end |

Nothing in that table needs the contract to change. That is the claim this
document exists to make.
