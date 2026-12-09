# The submission form, field by field

Leaving the form page clears the boxes, so nothing below lives only in a
browser tab. Every field the form asks for is here in the order it asks, with
the text ready to paste. No field says "see the other document".

Last checked against the deployed site on 9 December 2026.

---

## 1. Project name

```
Coin
```

## 2. Project description (the short one, if the form keeps the earlier field)

```
Standing, scoped, revocable authority for AI agents, enforced by a contract on
Concordium. x402 checks nine rules before a payment and every one of them is
about the transaction. None asks whether the agent was allowed to be spending
at all. Coin is that tenth question.
```

## 3. Project image (JPG, PNG or GIF, up to 10 MB)

Upload **`deck/cover.png`** from the repository: 2400 by 1260, 454 KB, which is
the 1200 by 630 card rendered at 2x so it stays sharp on a retina screen.

Direct link, if the form takes a URL instead of a file:

```
https://github.com/Demiladepy/Coin/raw/main/deck/cover.png
```

## 4. Submission details

> *Describe what you built, how it works and how it uses Concordium. Include
> anything the judges need to run or understand your demo.*

```
Every answer to "what stops the AI agent spending my money?" puts the limit
inside the agent: a cap in its config, a key with a small balance, a session
token. That is the component most likely to be compromised, prompt-injected,
or simply wrong.

x402 solved paying. Concordium's facilitator checks nine MUST rules, and all
nine are about the transaction: amount, asset, signature, expiry, destination.
None asks whether the sender should be spending at all.

Coin is that question. A relationship on Concordium says: this agent, at this
shop, may do these actions, up to this much per period, until this lease ends.
Only the owner can revoke it; only the owner or a renewal key the owner names
may extend the lease, and that key can do nothing else. The agent cannot call
a single entrypoint. There is a contract test named
agent_key_is_rejected_on_every_entrypoint because that is the claim the
project rests on.

The shop enforces it as a first-class x402 resource-server extension. Coin
does not fork x402 and does not run a facilitator. The tenth rule's eight
checks run inside upstream's own hooks, around whichever facilitator the shop
points at, twice: before verification and again before settlement, because a
revoke landing between the two has to make the settlement fail. Non-payment
actions carry no payment to hang a check on, so they use x402's auth-hints
pattern and re-read the relationship from chain on every request. That catches
the attack a spending cap never could: a compromised agent that does not
overspend, but redirects the goods.

It starts with consent. A verifier anchors a predicate-only verification
record on chain with REGISTER_DATA; the consent document the human signed
names that anchor; the contract stores the consent hash. A stranger holding
only the relationship id can walk contract to consent to record to a finalised
identity event with no keys, and the same check refuses a statement edited
after signing, a record naming someone else, and a consent pointing at another
anchor.

Concordium components used: a Wasm smart contract with no admin key
(13270,0), the CIS-8004 Agent Registry read live on every payment,
REGISTER_DATA for the consent anchor, Concordium's hosted x402 facilitator for
settlement, and protocol-level account identity, which is what makes "the
owner is a verified human" checkable rather than asserted.

The loop is closed and on chain. An unmodified x402 client pays, the hosted
facilitator settles, and the spend is booked against the cap in the same
request: remaining 100 to 82 CCD, settled_count 0 to 1, read back from the
contract. The opposite case is on chain too: a record_spend the contract
refused with OverCap, where everything about the call was correct except the
amount.

To run the demo: open https://coin-concordium.vercel.app and press the buttons
on /coin/console. Each is one HTTP request with the unedited response
underneath, and the numbers come from the contract on that request. That
deployment deliberately holds no key, which is why its numbers are worth
reading and why ordering from it answers 503. To watch money move, clone the
repository, put five testnet keys in .env, run the shop and press "Pay for
real, and watch the cap move". docs/CLAIMS.md lists every public claim with
the hash or command behind it, and the three unfinished things are in the
README rather than buried.
```

## 5. Link to code

```
https://github.com/Demiladepy/Coin
```

## 6. Link to demo video (public, up to 3 minutes)

```
fill in once the upload finishes
```

Upload unlisted or public on YouTube. The cut is 2 minutes 57 seconds, which
YouTube displays as 2:57 and a judge with a three-minute rule reads as inside
it. Title and description, ready to paste:

```
Coin: x402 checks nine rules. Coin adds the tenth.
```

```
Standing, scoped, revocable authority for AI agents, enforced by a smart
contract on Concordium testnet. An unmodified x402 client pays, Concordium's
hosted facilitator settles, and the shop books the spend against a cap the
agent cannot reach, in the same request.

Press the buttons yourself: https://coin-concordium.vercel.app/coin/console
Contract 13270,0 on Concordium testnet.
Source: https://github.com/Demiladepy/Coin
Built for the Concordium Trusted Agents Hackathon, December 2026.
```

## 7. Testnet link (CCDScan or CCDExplorer)

```
https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0
```

If the form takes only one and you would rather it be a transaction than a
contract, use the payment that moved the cap:

```
https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=29819718371b8d27c60e9c5d65cb1130d2f6b43dc0c2915f69dd40a32a499f8e
```

## 8. Which Concordium components does your product use?

Tick five. Leave three. A judge who finds one ticked box that is not real
re-reads every other one, and these five survive that reading.

- [x] **Smart contracts.** The relationship contract is the product.
      `concordium-std` 11, `wasm32v1-none`, `#![no_std]`, 12 entrypoints, 29
      integration tests against the real Wasm module. Deployed at `13270,0`.
- [x] **x402 payments.** The tenth rule is an x402 resource-server extension
      registered around whichever facilitator the shop points at, not a fork
      of one. Spec written to be opened upstream:
      `specs/extensions/coin-authority.md`.
- [x] **Agent Registry (CIS-8004).** Check 10.6 reads the live registry, and
      the token id is inside the signed terms, so an impostor with a perfectly
      valid entry is still refused. Coin's agent is token **1829**.
- [x] **Concordium ID / Verify & Access.** The consent anchor: a verifier
      writes a predicate-only verification record with `REGISTER_DATA`, the
      consent names it, the contract stores the hash, and a stranger can walk
      all four links with no keys.
- [x] **Sponsored transactions.** The shop names the facilitator at accept,
      and only that account may book spends, so the party paying the fee is
      never the party being metered.

Not ticked, on purpose:

- **PLT.** The contract takes token-agnostic `u128` amounts and would accept a
  PLT stablecoin with no change, but this demo settles in CCD.
- **A2A.** Not used.
- **Registry MCP.** The registry is read over its hosted API, not through MCP.

## 9. Your path to mainnet

```
The contract is already production-shaped: no admin key, no upgrade
entrypoint, no privileged account, no money held, token-agnostic amounts, and
no fork of x402 to keep in step with upstream. Moving it is a --verifiable
build, a deploy, and pinning the module reference as a constant rather than a
lookup. Nothing on the path requires the contract to change, and that is the
claim.

Weeks 1 to 3, the three things testnet cannot prove. A registry event
subscription in the watcher, so an agent revoked in the Agent Registry is
revoked here on the next block rather than when its lease lapses: written and
tested against a fake, never held open against the real stream for a week.
Receipt-key custody, because the signing key currently lives in process memory
and dies with the process, which is right for a demo and wrong for a merchant.
And Verifier Service onboarding, so the consent anchor is a zero-knowledge
session rather than a predicate-only assertion we write as the demo's own
verifier; the on-chain half is already real and the record format already
refuses anything but predicate names.

Weeks 3 to 8, an external audit and then mainnet. The contract is one state
map and six entrypoints with no upgrade key, which is an audit measured in
days rather than months. Mainnet deployment follows it, with the same
relationship shape and real CCD, and a stable-value asset for the cap so that
a limit means the same thing next month.

Month 2 to 4, the first ten shops. Coin is a resource-server extension, so a
shop adopts it by adding a middleware to an x402 endpoint it already runs.
That is the whole integration, and it is where the first users come from:
agent platforms and API sellers already taking x402, who are the only people
who feel this problem today. Then a hosted verifier, so an owner proves they
are a real human once rather than once per shop.

Also needed, and not code: a human on the end of the reconciliation path. An
unrecorded spend means the cap is wrong, which is the one state Coin cannot
reason about. The policy is written (do not fulfil, reconcile by hand); what
is missing is the person.
```

Longer version, if a judge follows it:
<https://github.com/Demiladepy/Coin/blob/main/docs/09-mainnet.md>
and the roadmap as a page:
<https://coin-concordium.vercel.app/roadmap>

## 10. Link to presentation

```
https://coin-concordium.vercel.app/deck
```

Sixteen slides. That page offers the deck two ways, because a judge on a phone will not
download a PowerPoint and a judge who wants to keep it will not want a viewer.
The file itself, if the form wants a direct link:

```
https://github.com/Demiladepy/Coin/raw/main/deck/Coin-deck.pptx
```

## 11. Link to demo (the live site)

```
https://coin-concordium.vercel.app
```

Point a judge at `/coin/console` if the form takes only one link and you want
them to land on the thing that moves:

```
https://coin-concordium.vercel.app/coin/console
```

## 11b. If the form asks why now, or for traction

Nothing here is ours, which is the point. Each line is published outside this
project and links to its source.

- Concordium's own October update draws the line in two: a spending limit says
  what an agent may spend, the Verified badge says who stands behind it.
  Neither asks what the agent may do, at which shop, or who can stop it
  mid-flight. <https://www.concordium.com/article/agent-registry-update-october-2026>
- The same update names agent-assisted Verify & Pay, an agent proving it is
  authorised and settling in one step, as work still to come, alongside
  Protocol-Level Locks targeted for 27 January 2027. Coin is the first of
  those, built today as an extension rather than a protocol change.
  <https://www.concordium.com/roadmap>
- 3,828 agents registered on mainnet as of 20 October 2026, up from 1,131 in
  July, against 614,472 agent transactions, with six platforms reading the
  registry before they trust an agent.
- 8.13M x402 payments settled through verified facilitators in November 2026,
  up 94 per cent on October, and 98 per cent of them under ten cents.
  <https://paymentscan.xyz/agentic/x402>
- `@x402/concordium` merged into the official x402 repository on 26 June 2026.
  Coin is built against that package rather than around it.
  <https://github.com/x402-foundation/x402/pull/2390>

## 12. Team and contact

Yours to type. Nothing in this repository carries an email address, and it
should stay that way.

---

## Everything else that might be asked

| | |
|---|---|
| One line | x402 checks nine rules. Coin adds the tenth: is this agent allowed to be spending at all? |
| Category / track | Trusted agents, agent payments, agent identity |
| Built during the hackathon | Yes, entirely. First commit and last commit are both inside the window |
| Team size | One |
| Open source | Yes, public repository, MIT |
| Network | Concordium testnet, contract `13270,0`, relationship 8, agent token 1829 |
| Tests | 664 TypeScript tests across 16 projects, plus 29 contract integration tests |

### Other links, in case a field asks

| | |
|---|---|
| The demo, as buttons | <https://coin-concordium.vercel.app/coin/console> |
| The roadmap | <https://coin-concordium.vercel.app/roadmap> |
| The owner's dashboard | <https://coin-concordium.vercel.app/owner> |
| The relationship, as JSON | <https://coin-concordium.vercel.app/coin/live> |
| The x402 payment that moved the cap | <https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=29819718371b8d27c60e9c5d65cb1130d2f6b43dc0c2915f69dd40a32a499f8e> |
| The spend the contract refused | <https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=990fe1624b124a97b0085d7d79d411919f68f60cf83580a83622aaf846081051> |
| The consent anchor | <https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=46b90fec2a07469d14df2edadeb45df559f92511eac8f9e53b8c05a5b6456732> |
| The agent's wallet proof | <https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=b36a8156047ac483830bd37897befa277cd5fba426be4f9f98f39498b483f87c> |
| Claims ledger | <https://github.com/Demiladepy/Coin/blob/main/docs/CLAIMS.md> |
| How it works, end to end | <https://github.com/Demiladepy/Coin/blob/main/docs/14-architecture.md> |
