# The escalator

Coin, from the bottom step to the top, in the order the pieces actually run.
No diagram: a diagram would let you nod at a box without asking what is inside
it. Each step says what happens, what it is in this repository, and what you
can check for yourself.

Read it once and you can answer any question a judge is likely to ask.

---

## Step 0. The thing that is wrong today

An agent pays with x402. The facilitator checks nine rules: the version, the
sender's validity, the sponsor, the destination, the exact amount, the asset
type, the expiry, the sender's signature, the payload's safety.

All nine are about the **transaction**. None of them asks whether the sender
should be spending at all. That question has to be answered somewhere, and
today it is answered inside the agent: a cap in a config file, a key with a
small balance, a session token. The agent is the one component most likely to
be prompt-injected, misconfigured, or compromised, and it is the component
holding its own leash.

**Coin moves the leash off the agent and onto a contract, and makes the shop
check it.**

---

## Step 1. A human agrees to something, and it is written down

Before anything else, an owner writes a sentence:

> EUR 60 a month at vinoteca.example, groceries and wine only.

That sentence lives in a **terms document** ([`docs/terms.json`](terms.json))
along with the owner's account, the agent's account, the shop's account and
domain, the token, the cap, the period, the lease length, and a Cedar policy
that says which actions are allowed.

The document is hashed. That hash is the **policy hash**, and it is the thing
the chain will remember.

*Check it:* `node scripts/verify-live.mjs` recomputes the hash from the
document and compares it with what the contract stores. If anyone edits one
word of the statement, they stop matching.

---

## Step 2. A verifier says the human is a real, eligible human, without saying who

The owner is identity-verified on Concordium. The verifier does not publish
who they are. It writes a **verification record** on chain with
`REGISTER_DATA`: predicate names only, no attribute values, no name, no date
of birth.

The consent document the owner signed names that record. The contract stores
the hash of the consent document, which is the **consent anchor**.

So a stranger holding nothing but a relationship id can walk:

> contract → consent document → verification record → a finalised identity
> event on chain

with no keys, no API, and nobody to ask.

*Check it:* `node scripts/check-live-consent.mjs`. It prints ACCEPTED for the
real chain, and then refuses three forgeries: a statement edited after signing,
a record naming someone else, and a consent pointing at a different anchor.

**What this is not:** a zero-knowledge session. The verifier asserts the
predicates; it does not prove them. [`docs/CLAIMS.md`](CLAIMS.md) says that in
those words, because the gap is more useful to a judge than a pretence.

---

## Step 3. The relationship goes on chain

The owner sends `create_relationship` to contract **`13270,0`** on Concordium
testnet. The shop sends `accept_relationship`. That makes **relationship 8**:

| | |
|---|---|
| owner | `4keU5xbgWdA6QdTsTBAUPV48cVgFjtmJJf8ujmJb32e2K7Xk6Y` |
| agent | `3buWsU2Sg83ouiiod9v6hhbpmnAGwUBZ7EtcMMeCHLNyJKaxwN` |
| shop | `35P5nr88KTfAhVUatdS9SNVvxcDWibDFD4vLDAbF4rJzS9qybC` |
| cap | 100 CCD per period |
| lease | expires 16 December 2026 |
| policy hash | `48bf7e…ae3100` |
| consent anchor | `4916c6…7f5cfdaf` |

Three properties of the contract matter more than anything it does:

1. **There is no admin.** No upgrade entrypoint, no privileged account, no
   migration hatch. Nobody, including us, can change a live relationship's cap.
2. **It holds no money.** It is a ledger of authority, not a wallet. There is
   nothing to drain.
3. **The agent cannot call a single entrypoint.** There is a contract test
   named `agent_key_is_rejected_on_every_entrypoint`, because that is the claim
   the whole project rests on. The agent is the subject of the relationship,
   never a party to it.

The owner can revoke. The owner, or a **renewal key** the owner names, can
extend the lease. That key can do nothing else, and the contract refuses to let
it be the agent.

*Check it:* [CCDScan, contract 13270,0](https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0).

---

## Step 4. An agent tries to buy something

An ordinary, unmodified x402 agent. It has never heard of Coin. It POSTs to
`/orders/wine-rioja-2021`, gets a 402 with the price and the account to pay,
signs a Concordium transaction, and retries with the payment attached.

Nothing about the agent changes. This is the part people miss: **Coin is on the
shop's side of the wire.** The relationship is addressed by the accounts the
payment already names, so there is nothing for the agent to send and nothing
for it to forget to send.

---

## Step 5. The shop runs the tenth rule

The shop's x402 resource server has Coin registered as an **extension**:
upstream's own extension mechanism, not a fork of x402 and not a forked
facilitator. The extension's hooks run around whichever facilitator the shop
points at. In this build that is Concordium's hosted one at
`https://x402-facilitator.testnet.concordium.com`; it can equally be the local
one [`scripts/facilitator.mjs`](../scripts/facilitator.mjs) runs, which is
upstream's implementation unchanged.

The hook asks eight questions, in this order, failing closed at the first no:

| | the question |
|---|---|
| 10.1 | is there a relationship for this (agent, shop) pair? |
| 10.2 | is it live: Active, and the lease not expired? |
| 10.3 | is the sender its agent and the recipient its shop? |
| 10.4 | is the payment in the token the cap is denominated in? |
| 10.5 | does the resource's domain match the domain the relationship was agreed for? |
| 10.6 | is the agent's CIS-8004 Agent Registry entry still telling the same story the owner signed? |
| 10.7 | does this amount plus what is already spent stay under the cap? |
| 10.8 | does the Cedar policy, the one whose hash is on chain, allow this action? |

A missing relationship, a lost terms document, an unparseable policy and an
unreachable registry all **refuse**. There is no path through this function
that allows by default.

### Two things about 10.6 that are easy to get wrong

The obvious way to use an agent registry is the wrong one. The obvious way is:
take the paying account, ask whether it belongs to a registered active agent,
accept if it does. **That check passes for anybody.** Registration is open, so
an attacker registers an agent, points it at their own account, and is now a
registered active agent paying from a registered active wallet.

So the token id is not discovered from the payment. It is named in the terms
the owner signed, and 10.6 asks whether the registry *still agrees with that*:
same owner, same wallet, still Active, right network. See
[`packages/registry/src/check.ts`](../packages/registry/src/check.ts).

And the registry is read **off chain**, before verification and again before
settlement, rather than by one contract calling another inside a transaction.
The cost is that the answer is a moment old; the watcher closes that by
subscribing to the registry's revocation events.

### It runs twice

Once at `/verify`, and again at `/settle`, immediately before the sponsor
signature. Running it twice is what bounds the revoke race: a revoke that lands
between the two makes the settlement fail.

---

## Step 6. The money moves, and the cap moves

If all ten rules pass, x402 settles the payment on Concordium. The extension's
`onAfterSettle` hook then sends `record_spend` to the contract, which debits
the cap.

Two things are deliberate here:

**Only one account may book a spend.** The shop names it at
`accept_relationship`, and the contract refuses `record_spend` from anyone
else. A correct facilitator key for the wrong account would settle every
payment and debit nothing, which is why
[`scripts/check-settlement.mjs`](../scripts/check-settlement.mjs) has a fourth
check that asks the chain who it will accept.

**If the booking fails, the shop does not fulfil.** An unrecorded spend means
the cap is wrong, and a wrong cap is the one state Coin cannot reason about.
The slogan is *authority fails closed; bookkeeping fails open*. The payment
has already settled and cannot be unmade, so it is reconciled by hand and the
goods are not shipped.

*Check it:* relationship 8 has `settled_count = 1` and `spent = 18` of 100 CCD,
and there is a **rejected** `record_spend` on CCDScan for 101 CCD against the
same cap:
[`990fe162…32fc6a`](https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=990fe1624b124a97b0085d7d79d411919f68f60cf83580a83622aaf846081051).
`OverCap`, spent counter unmoved. That is the chain saying no, not a server
saying no.

---

## Step 7. The shop signs what it sold

Before the money moves the shop signs its **offer**: these terms, this price.
Afterwards it signs a **receipt** naming that offer.

The chain says what moved. The receipt says what was bought, at a price the
shop had already committed to, and binds the shop to a story it cannot later
change. The signing key is published as a `did:web` document at the shop's own
domain, so anyone can verify a receipt without a registry, without asking us,
and without a central collector of anybody's purchase history.

*Check it:* `node scripts/check-receipt.mjs https://coin-concordium.vercel.app`.

---

## Step 8. The part a spending cap can never do

The agent now asks to change a delivery address.

It costs nothing. No cap in the world sees it. This is the realistic attack: a
compromised agent that does not overspend, because overspending is noisy, and
instead redirects the goods.

There is no payment to hang a check on, so the shop uses x402's `auth-hints`
pattern: the agent carries the short-lived **action token** the shop issued at
its last payment, and the guard **re-reads the relationship from the chain on
every request**. The token is a receipt for a lease, not an authority: a
stranger holding it is refused exactly what the agent is refused.

So the same token that just listed the orders is refused for the address
change, by the same policy whose hash is on chain. And a revoke takes away the
payments and the actions in the same instant.

---

## Step 9. Someone has to be able to read the refusals

Every decision, allowed and refused, payment and action, goes into one feed
with the rule that produced it and the relationship it was about. The shop's
own page shows it live. The owner's page shows the same relationship from the
other side, with a Stop button that is one transaction.

A refusal nobody can read is indistinguishable from a bug. That is why the
merchant's audit trail is a first-class surface and not a log file.

*Check it:* [`/coin/console`](https://coin-concordium.vercel.app/coin/console)
runs all eleven beats of this document from a browser, one HTTP request per
button, showing the path before the call and the unedited body after it.

---

## The shape of the repository

| | |
|---|---|
| `contracts/coin-relationships` | the Rust contract. `concordium-std` 11, `wasm32v1-none`, `#![no_std]`, 12 entrypoints, 29 integration tests against the real Wasm module |
| `packages/authority` | the tenth rule. Pure, no I/O, deps injected |
| `packages/policy` | the terms document, its hash, and Cedar evaluation |
| `packages/registry` | the CIS-8004 check, and why the obvious one is wrong |
| `packages/receipts` | signed offers and receipts, `did:web` |
| `packages/shop` | the x402 extension and the non-payment guard |
| `packages/contract-client` | reads and writes against the contract |
| `packages/watcher` | revokes a relationship when the registry revokes the agent |
| `packages/renewer` | the renewal key: extends a lease and can do nothing else |
| `apps/wine-shop` | the demo shop, the console, and the deployed read-only one |
| `apps/owner-app` | the owner's side, including Stop |
| `specs/extensions/coin-authority.md` | the extension written as a spec, meant to go upstream |

662 tests. The ones that matter are the ones that assert a refusal.

---

## Where testnet ends, said plainly

The loop itself is closed. On 9 December 2026 an unmodified x402 client paid
the shop, the tenth rule read relationship 8 from the contract, Concordium's
hosted facilitator settled the transfer, and the spend was booked against the
cap in the same request. `remaining` went from 100 CCD to 82 and
`settled_count` from 0 to 1. Nothing about that path is rehearsal.

Three things are still built on testnet assumptions, and each one has a named
next step rather than an open question:

1. **The watcher's registry event subscription.** A revoked agent token is
   caught on the agent's next request, because every path re-reads the
   registry. What is missing is the subscription that would catch it on the
   next *block* instead. The refusal exists and is tested; the stream does not.
2. **Receipt keys live in process memory.** Correct for a demo, wrong for a
   merchant: restart the shop and yesterday's receipts stop verifying against
   the current key. Mainnet needs custody, which is a deployment decision and
   not a code change.
3. **The consent anchor is a verifier's predicate-only assertion**, not a
   Concordium zero-knowledge session. The on-chain half is real and a stranger
   can walk it with no keys. The identity half needs Verifier Service
   onboarding, which is an application rather than a commit.
