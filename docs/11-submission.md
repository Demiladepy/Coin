# The submission, as text to paste

Everything the submission form asks for, written out. Copy from here rather than
composing in a text box at midnight.

---

## One-line pitch

> x402 checks nine rules. Coin adds the tenth: *is this agent allowed to be
> spending at all?*

## Short description (about 60 words)

> Coin gives every AI agent a standing, scoped, revocable relationship with each
> shop it deals with — set up with a verified human's consent, enforced by a
> contract on Concordium, and checked by the shop before it accepts a payment or
> an action. The agent never holds, reads or extends its own authority, so a
> compromised agent key cannot widen what it may spend.

## Long description

> Every answer to *"what stops the AI agent spending my money?"* currently puts
> the limit inside the agent: a spending cap in its config, a key with a small
> balance, a session token. That is the one component most likely to be
> compromised, prompt-injected, or simply wrong.
>
> x402 solved paying. Concordium's facilitator checks nine MUST rules, and all
> nine are about the transaction — amount, asset, signature, expiry, destination.
> None of them asks whether the sender should be spending at all.
>
> Coin is that question. A relationship on Concordium says: *this agent, at this
> shop, may do these actions, up to this much per period, until this lease ends.*
> Only the owner can revoke it, and only the owner or a renewal key the owner
> names may extend the lease — that key can do nothing else, and the contract
> refuses to let it be the agent. The agent cannot call a single
> entrypoint — there is a contract test named
> `agent_key_is_rejected_on_every_entrypoint` because that is the claim the whole
> project rests on.
>
> The shop enforces it as a first-class **x402 resource-server extension** —
> Coin does not fork x402 and does not run a facilitator. The tenth rule's eight
> checks run inside the extension's hooks around whichever x402 facilitator the
> shop points at,
> twice: before verification and again before settlement, because a revoke
> landing between the two has to make the settlement fail. Non-payment actions —
> viewing orders, changing a delivery address — carry no payment to hang a check
> on, so they use x402's `auth-hints` pattern and re-read the relationship from
> chain on every request. That is how Coin catches the attack a spending cap
> never could: a compromised agent that does not overspend, but redirects the
> goods.
>
> It starts with consent. A verifier anchors a predicate-only verification record
> on chain with `REGISTER_DATA`; the consent document the human signed names that
> anchor; the contract stores the consent hash. A stranger holding only the
> relationship id can walk contract → consent → record → a finalised identity
> event, with no keys — and the same check refuses a statement edited after
> signing, a record naming someone else, and a consent pointing at another
> anchor.
>
> Everything is live on Concordium testnet: contract `13270,0`, relationship 5,
> a real consent anchor, real payments, and a `record_spend` the contract
> **refused** with `OverCap` where everything about the call was correct except
> the amount. The deployed shop reads that contract on every request and holds no
> key. Every claim in the README has a transaction hash or a command beside it,
> and the three things that are not finished are listed in the README rather than
> buried.

## Which Concordium components does your product use?

Tick, and the sentence for each:

- [x] **Smart contracts** — the relationship contract is the product.
      `concordium-std` 11, `wasm32v1-none`, `#![no_std]`, 12 entrypoints, 29
      integration tests against the real Wasm module. Deployed at `13270,0`.
- [x] **x402 payments** — the tenth rule is an x402 resource-server extension
      registered around whichever x402 facilitator the shop points at, not a
      fork of one. Spec
      written to be opened upstream: `specs/extensions/coin-authority.md`.
- [x] **Agent Registry (CIS-8004)** — check 10.6 reads the live registry, and the
      token id is inside the signed terms so an impostor with a perfectly valid
      entry is still refused. Coin's own agent is token **1829**.
- [x] **Concordium ID / Verify & Access** — the consent anchor: a verifier writes
      a predicate-only verification record with `REGISTER_DATA`, the consent names
      it, the contract stores the hash, and a stranger can walk all four links
      with no keys.
- [x] **Sponsored transactions** — the shop names the facilitator at accept, and
      only that account may book spends, so the party paying the fee is never the
      party being metered.

**Do not tick:**

- **PLT.** The contract is token-agnostic `u128` and would take a PLT stablecoin
  with no change, but this demo settles in CCD. Claiming it would be claiming an
  integration that was not done.
- **A2A.** Not used.
- **Registry MCP.** The registry is read over its hosted API, not through MCP.

Five ticked, three deliberately left. The three left are worth more than a
sixth tick: a judge who finds one ticked box that is not real re-reads every
other one, and the five above all survive that reading.

## Path to mainnet

Full version: [`docs/09-mainnet.md`](09-mainnet.md). The paste-sized version:

> The contract is already production-shaped: no admin key, no upgrade entrypoint,
> no privileged account, no money held, token-agnostic amounts, and no fork of
> x402 to keep in step with upstream. Moving it is a `--verifiable` build, a
> deploy, and pinning the module reference as a constant rather than a lookup.
>
> What production needs beyond that is three things, and two of them are not
> code. **A facilitator API key**, so x402 settlement runs against the live
> facilitator instead of in rehearsal. **Verifier Service onboarding**, so the
> identity predicates are proved by a zero-knowledge session rather than asserted
> by the verifier — the on-chain half is already real and checkable, and the
> record format already refuses anything but predicate names. And **a human on
> the end of the reconciliation path**, because an unrecorded spend means the cap
> is wrong, which is the one state Coin cannot reason about; the policy is
> written (do not fulfil, reconcile by hand) and what is missing is the person.
>
> Then two things to build: a registry event subscription in the watcher, so an
> agent revoked in the Agent Registry is revoked here rather than waiting for its
> lease to lapse; and persistent receipt-key custody with a published rotation
> history, because a `did:web` document attests only to the present.
>
> Nothing in that path requires the contract to change. That is the claim.

## What is left to build?

> A registry event subscription in the watcher — the refusal exists and is
> tested, the subscription does not. Persistent receipt-key custody. And the two
> blockers that are requests rather than code: a facilitator API key, and
> Verifier Service onboarding for a real zero-knowledge session.

## Who would use it, and how?

> **Owners** — anyone who lets an agent spend: a person with a grocery agent, a
> company with a procurement agent, a developer paying for APIs. They get a cap
> they did not have to trust the agent to respect, a Stop button that is one
> transaction, and a ledger of what was allowed and what was refused.
>
> **Shops** — the party that today has no way to tell an authorised agent from a
> compromised one. Coin gives them a cheap refusal *before* they become a
> counterparty, and a signed receipt afterwards that binds them to a story they
> cannot later change. It costs one contract read per payment.
>
> **Agent builders** do nothing, which is the point. An unmodified x402 client is
> governed, because the relationship is addressed by the accounts the payment
> already names.
>
> Realistically, the first users are not consumers with grocery agents — they are
> developers paying for APIs with agents, and companies running procurement
> agents where the cap is a control an auditor has to accept and "it's in the
> agent's config" is not an answer.

## Links to put on the form

| | |
|---|---|
| Live | https://coin-concordium.vercel.app |
| Repository | https://github.com/Demiladepy/Coin |
| Contract | https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0 |
| The refused spend | https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=09505fad1c6dc341b63ef9e2cdc90a668d053b401873a941e7eaddb84c32fc6a |
| The consent anchor | https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=575c4c655c4d867b0f6a27c8d9138ea9c67ca7b5fd088fd63cf4d610e07052aa |
| Claims ledger | https://github.com/Demiladepy/Coin/blob/main/docs/CLAIMS.md |
| Path to mainnet | https://github.com/Demiladepy/Coin/blob/main/docs/09-mainnet.md |
| Demo video | *fill in* |
| Deck | *fill in* |

## Questions worth asking Concordium before submitting

Short, specific, and each one unblocks something. Send them together.

1. **`setAgentWallet`.** The CIS-8004 schema shows it takes a signed permit —
   `{ token_id, new_wallet, deadline, signature }` with a
   `getAgentWalletNonce(token_id)` view — but the signed-message layout is not
   published and the registry UI has no control for it. What is the byte layout
   of the message to sign? Without it, `agentWallet` cannot be moved off the
   owner account by anyone who registered through the official site, and the
   owner/payer distinction the field exists for is unreachable.
2. **Facilitator API key.** What is the process for a testnet x402 facilitator
   key? This is the one thing standing between a rehearsed settlement and a live
   one.
3. **Verifier Service.** What does onboarding need for a testnet Verify & Access
   flow — is a Reown project id plus a funded account the whole list?
4. **`did:ccd`.** The marketing pages promise one; the normative pages define
   CAIP-19 and CAIP-10 instead, and there is no resolution method to point at. Is
   `did:ccd` a real method with a spec, or should an integrator write the CAIP-19
   name and stop?
5. **Verifiable builds.** Does a `--verifiable` build of `concordium-std` 11
   against `wasm32v1-none` reproduce byte-for-byte across toolchains today, or is
   it still version-sensitive? Worth knowing before a mainnet deploy rather than
   after.

## The pre-submit checklist

- [ ] Demo video recorded, uploaded, link on the form and in the README
- [ ] Deck exported, link on the form and in the README
- [ ] `node scripts/verify-live.mjs` passes, and the relationship has budget left
- [ ] `node scripts/check-live-consent.mjs` prints ACCEPTED and three refusals
- [ ] `node scripts/check-coin-agent.mjs` accepts and refuses three ways
- [ ] `node scripts/check-receipt.mjs https://coin-concordium.vercel.app` all green
- [ ] `node scripts/facilitator.mjs` running, then
      `node scripts/check-settlement.mjs` — zero failures
- [ ] `node scripts/set-agent-wallet.mjs` — says the agent's own account, not
      the owner's. Until it does, rule 10.6 refuses every payment
- [ ] `node scripts/live-pay.mjs wine-rioja-2021 http://localhost:4021` — money
      moves **and** the cap moves, in the same run
- [ ] `/`, `/owner` and `/coin/live` all load from a browser with no cache
- [ ] The burned facilitator API key is rotated *(it was pasted into a chat once;
      it must not be the key in `.env`)*
- [ ] `git log` shows nothing with a key in it, and GitHub secret scanning is on
- [ ] Repository is public
- [ ] Component checklist on the form matches this file — five ticked, and PLT,
      A2A and Registry MCP deliberately left
