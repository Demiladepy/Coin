# Status: what is finished, and what is not

Written 7 December 2026, one day before the deadline. Updated by hand, not
generated.

The rule for this file: something is in **Done** only if a stranger can check it
without me present, and I have watched it pass. Everything else is in **Not
done** or **Partly done**, however close it feels. "Nearly" is not a state.

Counts: 664 TypeScript tests across 16 projects and 29 contract tests, green on
[CI](https://github.com/Demiladepy/Coin/actions/workflows/ci.yml), which is how
you check that line without taking my word for it.

---

## Done — and checkable by a stranger

| # | Thing | How you check it |
|---|---|---|
| 1 | The relationship contract exists and is deployed | [`13270,0`](https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0) on Concordium testnet, 12 entrypoints, embedded schema |
| 2 | The agent cannot call any entrypoint | `cargo test --test tests` → `agent_key_is_rejected_on_every_entrypoint` |
| 3 | 29 contract properties, one test each | The CI job named "29 contract tests" |
| 4 | 664 TypeScript tests, 16 projects, 0 failures | The CI job named "664 TypeScript tests", counts in its log |
| 5 | The whole workspace typechecks under `strict` + `exactOptionalPropertyTypes` | Same CI run, `pnpm -r typecheck` step |
| 6 | A consent anchor written on chain by a verifier | [`46b90fec…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=46b90fec2a07469d14df2edadeb45df559f92511eac8f9e53b8c05a5b6456732) — `REGISTER_DATA`, 77 bytes of CBOR |
| 7 | A relationship created and accepted on chain, by two parties | Relationship 8: create [`e3c1bea2…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=e3c1bea2513129dd4e10d63dd7003a0b3a94c097b99e8373e7d74839adef3521), accept [`2631d1b7…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=2631d1b741a8d5bf21d20118d6a27e1e483b231154ef0fe63a5839d91be760f1) |
| 8 | Real CCD moved from the agent to the shop | [`29819718…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=29819718371b8d27c60e9c5d65cb1130d2f6b43dc0c2915f69dd40a32a499f8e) — 18 CCD. A **direct transfer**, not an x402 settlement; see Not done #1 |
| 9 | The spend booked against the cap, bound to the policy hash | [`8fb013a5…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=8fb013a591d2382ddd45eb68209a602ab9d0618329b4d6391dcd68214baafdf0) |
| 10 | **The contract refusing a spend over the cap** | [`990fe162…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=990fe1624b124a97b0085d7d79d411919f68f60cf83580a83622aaf846081051) — `OverCap`, and the counter did not move |
| 11 | A revoke, immediate and terminal, on chain | [`7e017907…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=7e01790703d034ff72dcf48a790d3b24184dcfbeed6156d82c37ba8cdb4fca38) |
| 12 | A deployed shop that reads the contract on every request, holding no key | `curl https://coin-concordium.vercel.app/coin/live` |
| 13 | A non-payment action the owner allowed, allowed live | `GET /orders` with a token → `200` and the remaining balance from chain |
| 14 | A non-payment action the owner forbade, refused live | `POST /orders/ord_1/address`, same token, same second → `403 policy_denied` |
| 15 | A dashboard that reads the live contract with no wallet | https://coin-concordium.vercel.app/owner |
| 16 | Four consent links walkable by a stranger with no keys, and three near misses refused | `node scripts/check-live-consent.mjs` |
| 17 | Coin's agent registered in the live CIS-8004 registry, with a binding check | `node scripts/check-coin-agent.mjs` — token 1829, accepts the real claim, refuses `wrong_owner` / `wrong_network` / `wrong_wallet` |
| 18 | Receipts in x402's own `offer-receipt` format, checkable with no Coin code | `node scripts/check-receipt.mjs https://coin-concordium.vercel.app` |
| 19 | A shop's signing key authorised by its own domain | `did:web` resolved from the served `/.well-known/did.json`, checked in the script above |
| 20 | The relationship readable back with no keys, no node, no account | `node scripts/verify-live.mjs` |
| 21 | No `concordium-client` needed for any of it | Every script above drives the chain through `@concordium/web-sdk` |
| 22 | The x402 extension spec, written to be opened upstream | [`specs/extensions/coin-authority.md`](../specs/extensions/coin-authority.md) |
| 23 | 32 findings written up, including two that changed the contract | [`docs/01-findings.md`](01-findings.md) |
| 24 | A claims ledger that lists what is *not* proven | [`docs/CLAIMS.md`](CLAIMS.md) |

That is the honest Done list. Twenty-four items, every one of them with a link
or a command.

---

## Not done

Ordered by how much each one costs the submission.

### 1. x402 settlement: run for real, and now blocked one step further on

**State: a payment settled; the cap did not move, and the reason is correct.**

On 8 December 2026 a real x402 payment went through for the first time: 18 CCD
on relationship 8, settled on Concordium testnet, transaction
[`a0ab12f1...`](https://ccdexplorer.io/testnet/transaction/a0ab12f1b18b221f6a59ffc089f77f49729055594971dd42f0afb9fd657c2fa2).

It was never blocked on a key. x402's own documentation says anyone can run a
facilitator, and `@x402/concordium` ships the implementation as
`exact/facilitator`. [`scripts/facilitator.mjs`](../scripts/facilitator.mjs) is
upstream's `x402Facilitator` and upstream's `ExactConcordiumScheme` with an HTTP
shell and a bearer check -- not a fork, and one environment variable away from a
hosted facilitator whenever one exists.

Running it found three things no test could ([finding 31](01-findings.md)):

| what | effect |
|---|---|
| `POST /orders/<sku>` had no handler | an unpaid request got a correct 402; a **paid** one got 404 |
| no route declared the Coin extension | the nine rules ran, **the tenth did not**, and the cap was never debited |
| `loadSigner` could not read this repo's own key files | the one place the shop holds a key failed at the first settlement |

All three are fixed, with tests that would have caught them
([`apps/wine-shop/test/payments.test.ts`](../apps/wine-shop/test/payments.test.ts)).

**Where it stands now: closed.** For a day the tenth rule refused the payment
at sub-rule 10.6, because the CIS-8004 registry routed this agent's payments to
the *owner* account rather than the agent's. That was the check working, and
the fix was one owner-signed `setAgentWallet` whose proof the contract kept
rejecting with `-7212`.

The proof was never wrong. The envelope was, in two ways at once
([finding 35](01-findings.md)): the signature is plain Ed25519 over the raw 162
bytes rather than over `SHA256(address || zeros || message)`, and the contract
parses the `signature` field as a serialised `AccountSignatures` map rather
than a bare signature, so a single-key account has to send 69 bytes —
`01 00 01 00 00` and then the 64. Both corrections came from Piotr Wojcik at
Concordium on 9 December 2026.

With that sent
([`b36a8156…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=b36a8156047ac483830bd37897befa277cd5fba426be4f9f98f39498b483f87c)),
`agentWallet` for token 1829 is the agent account and the whole loop runs:

```powershell
node scripts/live-pay.mjs
#   relationship 8 before   remaining 100.000000   settled_count 0
#   402 -- 18000000 CCD to the shop
#   200 -- {"ordered":"wine-rioja-2021", ...}
#   relationship 8 after    remaining  82.000000   settled_count 1
#   Money moved, and the contract knows it did.
```

[`scripts/set-agent-wallet.mjs`](../scripts/set-agent-wallet.mjs) builds the
proof and documents the layout:

```powershell
node scripts/set-agent-wallet.mjs           # dry run, prints what it would send
node scripts/set-agent-wallet.mjs --send
```

Everything else is in place and checkable:

- `GET /coin/settlement` names every setting settlement needs and which are
  missing. It contacts nothing; it reports what the shop was configured with.
- `node scripts/check-settlement.mjs` runs four checks in the order they fail:
  the settings, the facilitator accepting the key, `exact` on this network, and
  **the chain agreeing the configured account may book a spend**. With the local
  facilitator running it reports zero failures.
- `node scripts/live-pay.mjs <sku> <shop-url>` is the whole thing end to end:
  read the cap, 402, sign, pay, read the cap again. It exits non-zero if money
  moved and the cap did not, which is the only outcome worse than a refusal.
- The shop refuses to enable settlement on a facilitator key alone. A shop that
  can take money but cannot book it has a cap that is never debited, so
  `planSettlement` requires a spend-recorder key too and the 503 says so.
- The x402 wiring is in one place (`apps/wine-shop/src/payments.ts`), shared by
  the local server and the deployment, so the path nobody runs locally cannot
  drift from the path that is tested.

### 2. No demo video

**State: not done.** Script written ([`docs/10-demo-script.md`](10-demo-script.md)),
nothing shot.

### 3. No deck

**State: not done.**

### 4. Not on mainnet

**State: not done.** No mainnet deploy, no mainnet transaction, and the testnet
module was **not** built with `--verifiable`, so the deployed Wasm cannot be
checked against these sources.

[`docs/09-mainnet.md`](09-mainnet.md) is a plan, and a plan is not a deploy. A
judge comparing against an entry with a mainnet hash will see the difference.

### 5. The identity predicates are asserted, not proved

**State: not done, and honestly so.**

The verification record is written by the shop's backend acting as verifier —
which is where Verify & Access puts it — and the on-chain half is real and
walkable. What has never run is a Concordium zero-knowledge session producing
`age:over_18` from a holder's credential.

**Blocked on:** Verifier Service onboarding. A request, not a build.

### 6. Creating a relationship from the owner app does not work on chain

**State: not done.** The setup flow runs and produces a real terms document and
a real Cedar policy, and then refuses to submit, with this on screen:

> Creating on chain is not wired yet: the relationship commits a consent anchor,
> and setup has no Verify & Access proof to anchor.

Every relationship on chain was created by `scripts/anchor-consent.mjs`, which
does have an anchor to commit. The app's path is blocked behind item 5.

This matters more than its size suggests, because **"Set up a new relationship"
is the most prominent button on the dashboard** and it leads somewhere that
cannot finish.

### 7. Revoke and renew from the owner app are wired but unexercised

**State: partly done, and unverified.**

`revoke` and `renew` are implemented against the wallet, typechecked, and
covered by unit tests over the decoding. Neither has been run against the
deployed site with a wallet connected, so I cannot claim the button works —
only that it exists and the code path is tested.

Every revoke that is on chain was sent by a script, not by the app.

### 8. `setAgentWallet` is unset on the registry entry

**State: not done, and may be impossible through the supported path.**

Agent 1829's `agentWallet` is still the owner account, so the owner/payer
distinction the field exists for is unexpressed. It is a signed permit whose
message layout is unpublished and which no interface exposes — finding #28.
`check-coin-agent.mjs` prints the warning itself rather than relaxing the check.

### 9. The watcher does not subscribe to registry events

**State: not done.** The refusal exists and is tested; the subscription does not.
An agent revoked in the Agent Registry stays spendable until its lease lapses or
a human notices.

### 10. The renewal service is written but not operated

**State: partly done.** `@coin/renewer` is built and has 33 tests. Nothing runs
it. Running it means a key on a server, which is why `renewer` is a separate
contract role at all.

### 11. Receipt keys are derived from a public seed

**State: deliberately not done.** The deployed shop derives its receipt key from
a seed that ships in the public bundle, so every serverless instance signs with
the same key and old receipts keep verifying. A receipt therefore proves the
shop's *statement* and nothing about the shop's *identity*. `/coin/receipt-key`
says so. Real custody and a published rotation history are mainnet work.

### 12. Reputation is built but barely surfaced

**State: partly done.** `@coin/reputation` has 25 tests and a `/coin/standing`
route on the shop. It appears nowhere in either UI, so a judge will not find it.

### 13. `/coin/action-token` is a stand-in

**State: deliberate, and a weakness.** A shop issues an action token when the
agent pays; with settlement unconfigured there is no payment, so the deployed
shop hands one to anybody and the route says so. It is not a bypass — the guard
re-reads the contract and asks the policy on every request — but it is a demo
shortcut standing where a mechanism should be, and it disappears the moment
item 1 is fixed.

### 14. PLT and A2A are not used

**State: not done, and not claimed.** The contract is token-agnostic `u128` and
would take a PLT stablecoin with no change, but this demo settles in CCD. A2A is
not used at all. Neither box gets ticked.

### 15. The UI is better than it was, and is not finished

**State: partly done.** What was wrong on 7 December, and what is now true:

| was | now |
|---|---|
| The live relationship was not on the shop's page at all | A proof strip leads the page: contract, relationship, state, lease, spend against the cap, policy hash, consent anchor, and a CCDScan link |
| The dashboard was a 34rem column stranded in a desktop window | Wide on the list route, with a matching band above it |
| The two pages did not link to each other | Both link both ways |
| The loudest control on the dashboard was a dead end | Moved to a rail and says, before the click, that setup stops for want of a consent anchor |
| Six near-identical rows, five of them ended | Standing and ended split, with the reason the ended ones are kept |
| The two pages disagreed about the lease (7 days / 6 days) | Both floor, so both say 6 |
| Ended rows showed a spendable-looking balance | They say "none", and keep the cap they had |

**Still not done:** reputation appears in neither UI (item 12), there is no dark
mode, and nothing has been tested with a screen reader. Both pages have been
checked at 1440px and at 375px — measured, not eyeballed, because a sideways
scroll reads as a crop in a screenshot — and nowhere in between. On a phone the
list row truncates the shop domain and the relationship id.

---

## What the scores actually were, and why

A hostile judge pass was run on 7 December against **this** build — it saw
relationship 8, the live `/coin/live`, the self-check feed and the current
README. Not an earlier one.

| criterion | score | moved since? |
|---|---|---|
| Use of Concordium components | 7/10 | no — gated on items 1, 5, 8 |
| Technical execution | 6/10 | no — gated on item 1 |
| Originality | 7/10 | unchanged |
| Path to mainnet | 4/10 | **no** — gated on item 4, and a plan does not move it |
| Completeness | 3/10 | **no** — gated on items 2 and 3 |

Fixes made after that pass were to **accuracy**, not capability: a stale claims
ledger, four overclaims, the unlabelled feed, the bare "Stopped" rows, and CI so
the test counts are checkable. Those stop a judge catching the entry in a
contradiction, which is worth real points on a second read — but none of them
puts a payment through a facilitator, shoots a video, or deploys to mainnet.

**So: 3/10 and 4/10 are current.** They move when items 1 to 4 move, and three of
those four are not mine to do.
