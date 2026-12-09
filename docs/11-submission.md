# The submission, as text to paste

Everything the submission form asks for, written out. Copy from here rather than
composing in a text box at midnight.

---

## Fill these in

Three blanks, and only one of them is work. Everything else below is ready to
paste.

| Blank | Where it goes | Status |
|---|---|---|
| **Demo video link** | the form, the README's links table, and the Links section below | not recorded yet. The script is [`docs/10-demo-script.md`](10-demo-script.md) |
| **Team and contact** | whatever the form asks: name, email, Discord handle, country | yours to type. Nothing in this repository should carry an email address |
| **Anything the form asks that is not here** | add it to this file first, then paste | so the next edit has one home rather than two |

Everything with a link below has been checked against the deployed site, not
against what it ought to be.

---

## One-line pitch

> x402 checks nine rules. Coin adds the tenth: *is this agent allowed to be
> spending at all?*

## Short description (about 60 words)

> Coin gives every AI agent a standing, scoped, revocable relationship with each
> shop it deals with: set up with a verified human's consent, enforced by a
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
> nine are about the transaction: amount, asset, signature, expiry, destination.
> None of them asks whether the sender should be spending at all.
>
> Coin is that question. A relationship on Concordium says: *this agent, at this
> shop, may do these actions, up to this much per period, until this lease ends.*
> Only the owner can revoke it, and only the owner or a renewal key the owner
> names may extend the lease. That key can do nothing else, and the contract
> refuses to let it be the agent. The agent cannot call a single
> entrypoint. There is a contract test named
> `agent_key_is_rejected_on_every_entrypoint` because that is the claim the whole
> project rests on.
>
> The shop enforces it as a first-class **x402 resource-server extension**.
> Coin does not fork x402 and does not run a facilitator. The tenth rule's eight
> checks run inside the extension's hooks around whichever x402 facilitator the
> shop points at,
> twice: before verification and again before settlement, because a revoke
> landing between the two has to make the settlement fail. Non-payment actions,
> such as viewing orders or changing a delivery address, carry no payment to hang a check
> on, so they use x402's `auth-hints` pattern and re-read the relationship from
> chain on every request. That is how Coin catches the attack a spending cap
> never could: a compromised agent that does not overspend, but redirects the
> goods.
>
> It starts with consent. A verifier anchors a predicate-only verification record
> on chain with `REGISTER_DATA`; the consent document the human signed names that
> anchor; the contract stores the consent hash. A stranger holding only the
> relationship id can walk contract → consent → record → a finalised identity
> event, with no keys, and the same check refuses a statement edited after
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

- [x] **Smart contracts.** the relationship contract is the product.
      `concordium-std` 11, `wasm32v1-none`, `#![no_std]`, 12 entrypoints, 29
      integration tests against the real Wasm module. Deployed at `13270,0`.
- [x] **x402 payments.** the tenth rule is an x402 resource-server extension
      registered around whichever x402 facilitator the shop points at, not a
      fork of one. Spec
      written to be opened upstream: `specs/extensions/coin-authority.md`.
- [x] **Agent Registry (CIS-8004).** check 10.6 reads the live registry, and the
      token id is inside the signed terms so an impostor with a perfectly valid
      entry is still refused. Coin's own agent is token **1829**.
- [x] **Concordium ID / Verify & Access.** the consent anchor: a verifier writes
      a predicate-only verification record with `REGISTER_DATA`, the consent names
      it, the contract stores the hash, and a stranger can walk all four links
      with no keys.
- [x] **Sponsored transactions.** the shop names the facilitator at accept, and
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
> code. **An Agent Registry entry whose `agentWallet` is the agent's own
> account**, because the shop refuses when the registry and the relationship
> disagree about which wallet may spend, and today they do. **Verifier Service
> onboarding**, so the identity predicates are proved by a zero-knowledge
> session rather than asserted by the verifier. The on-chain half is already
> real and checkable, and the record format already refuses anything but
> predicate names. And **a human on the end of the reconciliation path**,
> because an unrecorded spend means the cap is wrong, which is the one state
> Coin cannot reason about; the policy is written (do not fulfil, reconcile by
> hand) and what is missing is the person.
>
> Then two things to build: a registry event subscription in the watcher, so an
> agent revoked in the Agent Registry is revoked here rather than waiting for its
> lease to lapse; and persistent receipt-key custody with a published rotation
> history, because a `did:web` document attests only to the present.
>
> Nothing in that path requires the contract to change. That is the claim.

## What is left to build?

> Three things. One x402 settlement and a `record_spend` in the same
> transaction. The cap has been debited on chain and an over-cap spend refused
> on chain, but the live path stops at rule 10.6 while the Agent Registry and
> the relationship disagree about the agent's wallet. A registry event
> subscription in the watcher, so a revoked agent is revoked here rather than
> waiting for its lease to lapse. And Verifier Service onboarding, so the
> consent anchor is a zero-knowledge session rather than a verifier's
> assertion.

## Who would use it, and how?

> **Owners.** Anyone who lets an agent spend: a person with a grocery agent, a
> company with a procurement agent, a developer paying for APIs. They get a cap
> they did not have to trust the agent to respect, a Stop button that is one
> transaction, and a ledger of what was allowed and what was refused.
>
> **Shops.** The party that today has no way to tell an authorised agent from a
> compromised one. Coin gives them a cheap refusal *before* they become a
> counterparty, and a signed receipt afterwards that binds them to a story they
> cannot later change. It costs one contract read per payment.
>
> **Agent builders** do nothing, which is the point. An unmodified x402 client is
> governed, because the relationship is addressed by the accounts the payment
> already names.
>
> Realistically, the first users are not consumers with grocery agents. They are
> developers paying for APIs with agents, and companies running procurement
> agents where the cap is a control an auditor has to accept and "it's in the
> agent's config" is not an answer.

## Links to put on the form

| | |
|---|---|
| Live, the front door | https://coin-concordium.vercel.app |
| **The demo, as buttons** | https://coin-concordium.vercel.app/coin/console |
| **The deck** | https://coin-concordium.vercel.app/deck |
| The deck, direct download | https://github.com/Demiladepy/Coin/raw/main/deck/Coin-deck.pptx |
| The shop's door | https://coin-concordium.vercel.app/shop |
| The owner's dashboard | https://coin-concordium.vercel.app/owner |
| The relationship, as JSON | https://coin-concordium.vercel.app/coin/live |
| Repository | https://github.com/Demiladepy/Coin |
| Contract | https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0 |
| The refused spend | https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=09505fad1c6dc341b63ef9e2cdc90a668d053b401873a941e7eaddb84c32fc6a |
| The consent anchor | https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=575c4c655c4d867b0f6a27c8d9138ea9c67ca7b5fd088fd63cf4d610e07052aa |
| Claims ledger | https://github.com/Demiladepy/Coin/blob/main/docs/CLAIMS.md |
| Path to mainnet | https://github.com/Demiladepy/Coin/blob/main/docs/09-mainnet.md |
| How it works, end to end | https://github.com/Demiladepy/Coin/blob/main/docs/14-architecture.md |
| Demo video | *fill in* |

## Questions worth asking Concordium before submitting

Short, specific, and each one unblocks something. Send them together.

1. **`setAgentWallet`.** The 162-byte layout is published and we build it
   exactly as specified, with the nonce read from `getAgentWalletNonce` and a
   deadline ten minutes out. Both the raw message and
   `SHA256(account || eight zero bytes || message)`, the `check_account_signature`
   form CIS-3 `permit` uses, are rejected with `-7212`
   `InvalidAgentWalletProof`. What exactly is the signature over, and does the
   `signature` field want the bare 64 bytes the module's own schema describes
   or a full `AccountSignatures` map? Until this works, `agentWallet` cannot be
   moved off the owner account by anyone who registered through the official
   site, and the owner/payer distinction the field exists for is unreachable.
2. **Verifier Service.** What does onboarding need for a testnet Verify & Access
   flow: is a Reown project id plus a funded account the whole list?
3. **`did:ccd`.** The marketing pages promise one; the normative pages define
   CAIP-19 and CAIP-10 instead, and there is no resolution method to point at. Is
   `did:ccd` a real method with a spec, or should an integrator write the CAIP-19
   name and stop?
4. **Verifiable builds.** Does a `--verifiable` build of `concordium-std` 11
   against `wasm32v1-none` reproduce byte-for-byte across toolchains today, or is
   it still version-sensitive? Worth knowing before a mainnet deploy rather than
   after.

## The pre-submit checklist

- [ ] Demo video recorded, uploaded, link on the form and in the README
- [x] Deck built and linked: `/deck` on the site, and the .pptx in the repository at `deck/Coin-deck.pptx`
- [ ] `node scripts/verify-live.mjs` passes, and the relationship has budget left
- [ ] `node scripts/check-live-consent.mjs` prints ACCEPTED and three refusals
- [ ] `node scripts/check-coin-agent.mjs` accepts and refuses three ways
- [ ] `node scripts/check-receipt.mjs https://coin-concordium.vercel.app` all green
- [ ] `node scripts/check-settlement.mjs` against
      `https://x402-facilitator.testnet.concordium.com`, zero failures
- [ ] `/`, `/shop`, `/owner`, `/deck`, `/coin/live` and `/coin/console` all load
      from a browser with no cache
- [ ] Press **Run all** on `/coin/console` once, start to finish, and read every
      verdict. That is the demo; if a beat says something the script does not,
      the script is wrong
- [ ] `git log` shows nothing with a key in it, and GitHub secret scanning is on
- [ ] Repository is public
- [ ] Component checklist on the form matches this file: five ticked, and PLT,
      A2A and Registry MCP deliberately left
