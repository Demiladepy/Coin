# Claims ledger

Every public claim Coin makes, and the artifact that backs it. A claim with no
evidence column filled in is **not yet true** and is listed anyway, because the
empty rows are the work that is left.

Reproduce anything in the Evidence column from a clean checkout:

```powershell
pnpm install; pnpm -r build; pnpm -r test
```

```powershell
cd contracts/coin-relationships; cargo test --test tests
```

Last verified: **7 Dec 2026**, on Concordium testnet contract `13270,0`,
relationship **5**. 653 TypeScript tests across 16 projects, 29 contract tests,
0 failures.

---

## Proven

| Claim | Evidence |
|---|---|
| The contract enforces authority, not the shop's goodwill | 29 integration tests, `contracts/coin-relationships/tests/tests.rs` — `cargo test --test tests` → `29 passed` |
| A revoke takes effect immediately and cannot be undone | test `revoke_is_immediate_and_terminal` |
| A revoked relationship still answers `resolve`, so a shop learns *why* it was refused | test `resolve_still_answers_after_revoke` |
| A relationship needs two signatures to begin — the owner's and the shop's | test `two_signature_accept` |
| A stranger cannot spend against someone else's relationship | test `stranger_is_rejected` |
| Owner, agent and shop must be three different accounts | test `roles_must_differ` |
| A recorded spend is bound to the exact policy the shop checked against | test `spend_is_bound_to_the_policy_hash` |
| The renewal key can renew and nothing else — it cannot revoke, widen, or extend past the maximum lease | test `renewer_may_only_renew`, plus `packages/renewer` (33 tests) |
| No renewal can grant more than the 7-day maximum lease, however often it runs | `renew` replaces the lease rather than extending it — `contracts/coin-relationships/src/lib.rs`, and `packages/renewer/test` |
| The tenth rule refuses a payment that is revoked, lapsed, over cap, or out of policy scope — before settlement and again before it | `packages/authority` (39 tests), `packages/shop` (68 tests) |
| Authority fails closed; bookkeeping fails open | `packages/shop/test/extension.test.ts` — a failed `record_spend` can fail the settle closed or fulfil-and-flag; a failed receipt signature never fails a payment |
| Coin's offers and receipts are x402's `offer-receipt` format, not a private one | `packages/receipts/test/interop.test.ts` — verified with upstream's `verifyOfferSignatureJWS` / `verifyReceiptSignatureJWS`, read with upstream's `extractOfferPayload` / `extractReceiptPayload`, and upstream's canonicalizer produces byte-identical output |
| A stranger can check a Coin receipt with no Coin code | `node scripts/check-receipt.mjs http://localhost:4021` against a running shop — imports only `@x402/extensions/offer-receipt` |
| A shop's signing key is authorized by its own domain, not merely valid | `did:web` resolved from the shop's served `/.well-known/did.json`; the document's `id`, its `assertionMethod` list and the key-id digest are all checked — `packages/receipts/src/did.ts`, `apps/wine-shop/test/app.test.ts` |
| Changing one digit of a receipt's amount makes it stop verifying | `scripts/check-receipt.mjs` asserts this, and fails if it ever verifies |
| The whole workspace typechecks under `strict` + `exactOptionalPropertyTypes` | `pnpm -r typecheck` → no errors |
| 653 TypeScript tests across 16 projects, plus 29 contract tests | `pnpm -r test`; `cargo test --test tests` |
| The shop reads the live CIS-8004 Agent Registry on Concordium | `node scripts/check-registry.mjs` — reads a real agent off mainnet through Concordium's hosted service, prints its status, owner, payment wallet and Agent Card anchor |
| Registration alone does not satisfy Coin's check | Same script: an impostor whose registry entry is perfectly valid is refused `wrong_owner`, because the token id is named in the signed terms rather than discovered from the payment — finding #24 |
| The registry binding is inside the on-chain policy hash | `agentRegistry.tokenId` is a member of `CoinTerms`, which `policyHash` hashes — `packages/policy/src/terms.ts`, and `packages/policy/test/terms.test.ts` |
| A registry that cannot be reached refuses rather than allows | `packages/registry` (47 tests) — `unreachable` is a distinct value from `absent` and is never cached |
| A shop refuses a relationship before accepting it, not after | `checkAccept` in `packages/shop` (28 tests) — the gate runs in the end-to-end rehearsal before the shop signs |
| The terms a shop is handed must hash to the ones the chain committed to | `terms_mismatch`, checked before any field is read out of them |
| A consent document that does not hash to the chain's anchor is refused however lax the shop | `consent_consent_mismatch` — not a matter of policy; the document is simply not the one the owner signed |
| The gate makes no network call for a relationship addressed to another shop | Asserted with a counting reader: local checks first, chain reads last |
| The consent anchor is readable from the contract at any time, not only from the creation event | `StatusResponse.consent_anchor` — contract change, 29 Rust tests, schema regenerated |
| A consent anchor can be walked back to an identity event, by a stranger | `node scripts/check-consent.mjs` — reads the real chain through the public explorer API, no node, no account, no keys |
| The consent check refuses a real, finalised, correctly shaped anchor that is not this consent's | Same script, against a genuine 2021 mainnet `REGISTER_DATA`: `anchor_wrong_sender` |
| A consent assembled later out of genuine parts is caught | `anchored_after_consent` — `packages/consent` (40 tests) |
| A verification record cannot carry personal data | The validator refuses anything but predicate names: `age:over_18` is accepted, `age:1990-04-02` and `name:…` throw — `packages/consent/src/record.ts` |
| A broken explorer is reported as unreachable, never as a missing anchor | `readTransaction` throws on a malformed answer and returns null only for "no such transaction" |
| Coin's anchor format matches the convention already on Concordium mainnet | A real 2021 `label:sha256` CBOR anchor is decoded by Coin's own reader, in the test suite |
| Coin's own agent is registered on Concordium testnet, and the check is binding | `node scripts/check-coin-agent.mjs` — reads agent **1829** (`JyP9UavkBYpLv6tjwdVxr`, registered 6 Dec 2026) through Coin's own client, accepts the real claim and refuses three near misses: `wrong_owner`, `wrong_network`, `wrong_wallet` |
| The contract is deployed on Concordium testnet | [`13270,0`](https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0) — deployed 6 Dec 2026 with `node scripts/deploy.mjs` |
| A relationship was created, accepted, paid and booked on the real chain | Relationship **5**: create [`9719cec2…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=9719cec2ffd14dab81df64784466bb617b6ab21cb3d5641a97c43c6ea433c8fd), accept [`f5526f47…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=f5526f4775c6e6362652bd00c5d5a02bf32aacf0ef1abad173b8f5e86891fe1c), both finalised. Every hash in [`docs/LIVE.json`](LIVE.json), written by the scripts that sent them |
| The agent made a real payment | [`df0a317d…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=df0a317db5bba403fd77de00d606b40226a86fb6bbae696ada8c76ef825c26b7) — 18 CCD, agent to shop, finalised, against relationship 5. **A direct transfer, not an x402 settlement**: the x402 path is rehearsal-only until there is a facilitator key, and that row is in the unproven table below |
| The spend is bound on chain to the exact policy the shop checked | [`a13e811a…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=a13e811a264b1f17b2fac2583b8d48f77e25d4b533202c048d8d6a39ba7a260b) — `record_spend` carrying that payment hash and relationship 5's policy hash, sent by the facilitator account the shop named at accept |
| **A spend the contract refused** | [`09505fad…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=09505fad1c6dc341b63ef9e2cdc90a668d053b401873a941e7eaddb84c32fc6a) — 61 CCD against a 60 CCD cap, rejected `OverCap`. Right facilitator, right policy hash, right settled count; the only thing wrong with the call was the amount, and the spent counter did not move |
| A revoke is immediate and terminal, on the real chain and not only in tests | [`7e017907…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=7e01790703d034ff72dcf48a790d3b24184dcfbeed6156d82c37ba8cdb4fca38) — relationship 4 revoked before 5 could be created, because the contract allows one live relationship per pair |
| Anyone can read the live relationship back with no keys | `node scripts/verify-live.mjs` → `live: true`, cap 60 CCD, `spent_this_period` 36, `remaining` 24, `settled_count` 2 — the same numbers `/coin/live` and `/owner` show |
| No `concordium-client` is needed to reproduce any of it | Both scripts drive the chain through `@concordium/web-sdk`; a judge needs node and nothing else |
| A verified human consented to **this** relationship, and here is the anchor | [`575c4c65…`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=575c4c655c4d867b0f6a27c8d9138ea9c67ca7b5fd088fd63cf4d610e07052aa) — a finalised `REGISTER_DATA` carrying `coin-vaa-1:<record hash>` as 77 bytes of CBOR, written by the verifier |
| A stranger can walk contract → consent → record → identity event, with no keys | `node scripts/check-live-consent.mjs` → **ACCEPTED**, then refuses three near misses: `consent_mismatch`, `wrong_subject`, `record_mismatch` |
| The verification record carries no personal data | [`docs/consent-proof.json`](consent-proof.json) ships in the repository because there is nothing in it to withhold — `age:over_18`, `residence:eu`, `sanctions:clear` |
| The deployed shop enforces against the live contract, not a fixture | `curl https://coin-concordium.vercel.app/coin/live` — read from contract `13270,0` on that request. The function holds no key: every chain call is an `invokeContract` read, so what a judge runs is what a shop would run |
| The same chain state drives the shop and the dashboard | `/coin/live` and `/owner` both print relationship **5**'s state, cap, remaining, policy hash and consent anchor. Two independent readers of one row, so a disagreement would be visible |
| ⚠ `/coin/action-token` is a stand-in, not the mechanism | A shop issues an action token at the agent's **last payment**. There is no payment to hang one on while `POST /orders` answers 503, so the deployed shop hands one to anyone who asks, and the route's own answer says so. It grants nothing: the guard re-reads the relationship from the contract on every request and asks the policy, so a stranger holding the token is refused exactly what the agent is refused, and a revoke refuses them both. |
| A non-payment action the owner allowed is allowed, live | `curl -H "authorization: Bearer $(curl -s .../coin/action-token \| jq -r .token)" .../orders` → `200`, with the remaining balance read from chain |
| A non-payment action the owner forbade is refused, live | Same token against `POST /orders/ord_1/address` → `403 policy_denied`. The guard re-reads the chain on every request, so a revoke bites while the token is still unexpired |
| The policy hashed on chain is the policy the shop compiles | `scripts/anchor-consent.mjs` imports `WINE_SHOP_POLICY` from `@coin/policy` — the same string the guard evaluates. It did not, for one afternoon, and finding #30 is what that cost |
| There is a live URL a judge can open | **https://coin-concordium.vercel.app** — the shop at `/`, the dashboard reading contract `13270,0` at `/owner` |
| The dashboard needs no wallet to show real chain data | Open `/owner`: it reads the live contract read-only and says so. Signing needs a wallet; reading does not |
| The owner app loads no chain code until you connect a wallet | Vite build output: main bundle 257.87 kB / 81.05 kB gzipped, `runtime` chunk 1,114.05 kB loaded on connect only |
| Hashing stays out of the browser | `@coin/owner/browser` and `@coin/authority/browser` exclude `node:crypto` and Cedar's WASM — see their entry points |

## Not yet proven — the work that is left

| Claim we want to make | What is missing |
|---|---|
| The predicates were proved by a Concordium zero-knowledge session | They are **asserted by the verifier**, not proved by the holder. The on-chain half is real; the identity half needs errand 8 — the Verifier Service, a Reown project id and a funded account. |
| The registry entry routes payment to the agent's own account | Agent 1829 is registered, but its `agentWallet` is still the owner account — the agent account does not exist yet. One `setAgentWallet` call fixes it. `check-coin-agent.mjs` prints the warning itself. |
| The agent is identified by a `did:ccd` | Concordium's marketing promises one; the normative pages define CAIP-19 and CAIP-10 instead, and there is no resolution method to point at. Coin writes the CAIP-19 name. See finding #25. |
| The watcher revokes a relationship when the registry revokes its agent | The refusal exists; the event subscription does not. |
| The x402 gate has run against the real facilitator | Rehearsal only. `COIN_FACILITATOR_URL` is read but never exercised live. |
| An unmodified x402 agent pays through the gate end to end | The gate works in rehearsal; it has never run against a real facilitator. `POST /orders` on the deployment answers 503 and says so. This is the largest single gap in the submission and it is one API key wide. |
| Payment authority has been refused *by the tenth rule at settlement*, live | The refusal shown on chain is the **contract's** (`OverCap` on `record_spend`), which is the deeper check. The extension's own refusal at `/verify` and `/settle` is exercised in rehearsal only, for the same reason as the row above. |

## Claims we deliberately do not make

Listed because a reader should know where the limits are, and because each of
these is somewhere a similar project might overclaim.

| Not claimed | Why |
|---|---|
| Coin stops a compromised agent from spending its own money | It governs what a *shop* will accept. An agent holding its own keys can always send its own funds somewhere else. |
| A receipt is authority | Authority is the relationship, on chain. A receipt is evidence — a shop bound to a story it cannot later change. |
| Reputation tells you an agent is trustworthy | It says an agent has been trusted before, by whom, for how much, over how long — and names every way the evidence is thin. There is no score. |
| The consent wording is on chain | Per Concordium's own answer, the wording is defined by the use case and is *not* visible on chain. Coin anchors a hash, and says so. |
| A consent anchor proves a human is honest | It proves a verified person was shown these words and agreed to them, at a time the chain witnesses. It cannot prove they meant it, and nothing can. |
| Coin has run a production Verify & Access flow | It implements the provider side of the pattern and verifies the on-chain half against the real chain. The zero-knowledge session itself needs Concordium onboarding — errand 8. |
| AP2 mandates carry a spending limit | They do not. AP2's `IntentMandate` has no amount field at all — finding #19. Coin suggests a cap from a cart total and never silently applies one. |
| The dev-mode shop demonstrates authority | It demonstrates the policy, the terms hash and the refusals. The relationship is a variable, and the server says so on every boot. |
| A receipt proves anything after the shop rotates its key | A `did:web` document attests to the present. Upstream says so too; Coin does not fix it. |
