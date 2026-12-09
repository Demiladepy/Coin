# The demo video

Three minutes. One browser window. Nothing typed on camera.

Everything in this script happens at
**`https://coin-concordium.vercel.app/coin/console`** (or
`http://localhost:4021/coin/console` if you are recording against the local
shop, which is the same page served by the same code). Each beat is one button.
You press it, it answers, you say one sentence.

The rules this script is written to:

- **Show the problem before the product.** Nobody cares what you built until
  they feel what is broken.
- **One idea per beat.** If a sentence needs an "and", it is two beats.
- **Never narrate the UI.** Do not say "now I'm clicking". Say what it means.
- **Let the screen make the claim.** The strongest moments here are the ones
  where you stop talking and the page prints a refusal.
- **No setup monologue.** The architecture is in
  [`docs/14-architecture.md`](14-architecture.md) and in the deck. The video
  shows it working.
- **End on the sentence you want repeated**, not on a thank-you.

---

## Before you hit record

- Browser at 1280 wide, zoom 100%, one tab, no bookmarks bar.
- Decide which shop. The deployed link is the one to record: it is what a
  judge will open, and it holds no key, which is a claim worth showing rather
  than asserting. The local shop is the only one that produces a 402.
- Open the console page and press **Clear**, so every beat starts empty.
- Have a second tab on CCDScan, contract 13270,0, already loaded.
- Check the clock: the lease on relationship 7 expires 16 December 2026. If you
  are recording after that, extend it first with the renewer.

---

## 0:00 to 0:20  The problem

**On screen:** the console page, untouched. Do not scroll.

> "This is a wine shop that takes payments from AI agents over x402.
>
> When an agent pays, the x402 facilitator checks nine rules. The amount. The
> asset. The signature. The expiry. The destination. All nine are about the
> transaction.
>
> Not one of them asks whether the agent was allowed to be spending here at
> all. Today that question is answered inside the agent: a cap in its config,
> a key with a small balance. The component most likely to be compromised is
> the one holding its own leash."

---

## 0:20 to 0:40  Where the leash actually is

**Press beat 1.** `GET /coin/live`.

Let the JSON land. Point at three numbers.

> "One hundred CCD a month. Thirty-six spent. Sixty-four left. A lease that expires
> on the sixteenth.
>
> That is not this server's opinion. It was read from a contract on Concordium
> on this request. The shop holds no key and cannot change any of it."

*Optional, two seconds:* flick to the CCDScan tab, flick back. Do not linger.

---

## 0:40 to 1:00  The agent is ordinary

**Press beat 3.** `POST /orders/wine-rioja-2021`.

What you say depends on which shop you are recording against, and the page
tells you which: the chip at the top right says either "Taking payments" or
"No facilitator configured".

**On the deployed link** (no facilitator, no key), you get a 503:

> "It will not even take the money.
>
> This server holds no key that can debit the cap on chain. So rather than
> accept a payment it could not account for, it refuses. Authority fails
> closed, and bookkeeping fails open: a cap it cannot update is a cap it
> cannot trust, so it does not trade."

**On the local shop** (`http://localhost:4021/coin/console`), you get a 402
and the decoded `PAYMENT-REQUIRED` header underneath it:

> "An agent orders a bottle. It gets a 402 with the price and the account to
> pay. Exactly what x402 does for a shop that has never heard of this project.
>
> That matters: the agent is unmodified. There is no SDK to adopt and nothing
> for it to send. Coin lives on the shop's side of the wire."

Record against the deployed link. The 503 is the better beat, it is the link a
judge will open, and the sentence about being unmodified still belongs
somewhere: say it over beat 2.

---

## 1:00 to 1:20  The cap says no

**Press beat 8.** The cellar lot.

Stop talking. Let them read `wouldFit: false`.

> "Five hundred CCD against sixty-four left. Refused.
>
> And the refusal is not a rule this server invented. The contract has already
> rejected a transaction for exactly this. Correct sender, correct asset,
> correct signature, one number too big."

---

## 1:20 to 1:40  The policy says no, and money was never the question

**Press beat 9.** The smart decanter.

> "This one is well inside the cap. It is refused because the owner agreed to
> groceries and wine, and this is electronics.
>
> A spending limit would have let this through. The limit is not the
> interesting part. The *scope* is."

---

## 1:40 to 2:20  The beat that is actually new

This is the one to slow down for. It is the only thing in the video nobody else
in the field has.

**Press beat 4**, briefly. One sentence:

> "The agent takes a token for the lease the chain granted it."

**Press beat 5.** `GET /orders`.

> "It lists its orders. Allowed, and the answer carries what is left of the
> allowance."

**Press beat 6.** `POST /orders/ord_1/address`.

Pause.

> "Same token. Same second. Changing the delivery address: refused.
>
> This costs nothing. No spending cap in the world sees it. And this is the
> realistic attack: a compromised agent does not overspend, because
> overspending is noisy. It redirects the goods.
>
> The relationship says what the agent may *do*, not only what it may spend."

---

## 2:20 to 2:40  What a merchant is left holding

**Press beat 10.** `GET /coin/decisions`.

> "Every decision this shop made, allowed and refused, with the rule that
> produced each one.
>
> A refusal nobody can read is indistinguishable from a bug. So the merchant's
> audit trail is a page, not a log file."

---

## 2:40 to 3:00  The close

**On screen:** scroll back to the top of the console. Nothing else.

> "Everyone building here has put a seatbelt on the payer. Coin puts one on the
> shop, enforced by a contract rather than by whoever runs the server, and
> covering what the agent may do, not only what it may spend.
>
> x402 checks nine rules. Coin adds the tenth."

Stop recording. Do not add a thank-you slide.

---

## If you have thirty seconds more

Two optional beats, in order of value:

1. **Revoke on camera.** Open `/owner` in the second tab, press Stop, come back
   and press beat 5 again. It is now refused. The gap between the two is one
   transaction, and nothing was restarted. This is the single most convincing
   thing in the build.
2. **Beat 11**, `/coin/settlement`. "A correct facilitator key for the wrong
   account would settle every payment and debit nothing. So the shop asks the
   chain who it will accept, before it takes money."

---

## The honest beat, if a judge asks

Do not put this in the video. Have it ready.

**"Has a real x402 payment moved the cap?"**

> Not in one transaction, no. The cap has been debited twice by `record_spend`
> on testnet, and a 101 CCD spend was refused on chain with `OverCap`. The live
> x402 path currently stops at rule 10.6: Concordium's Agent Registry routes
> our agent's payments to the owner account, our relationship authorises the
> agent account, and the shop refuses when those two disagree. `setAgentWallet`
> moves it and our signed proof is being rejected. Finding 33 in the repo says
> exactly what we tried.
>
> We could have made the demo green by relaxing that check. On 8 December we
> found a bug where the tenth rule was registered but never ran against a real
> payment: money moved, the cap did not, and all six hundred tests passed. That
> is the failure this project exists to prevent, so the refusal stays and it is
> written down.

That answer is worth more than a green checkmark. It is the only one in the
field that admits a gap and shows the receipts for it.

---

## Judge Q&A, rapid fire

**"Isn't this just a spending limit?"**
A spending limit lives where the agent can reach it, only sees money, and
nobody can check it. This is in a contract with no admin key, covers actions
that cost nothing, and there is a rejected transaction on a public explorer.

**"Why not put the cap in the agent's wallet?"**
Then the agent is holding its own leash, and a compromised agent widens it.
Also, a wallet cannot refuse a delivery-address change.

**"Did you fork x402?"**
No. It is a resource-server extension using upstream's own extension
mechanism, written up as a spec meant to go upstream. The hooks run around
whichever facilitator the shop points at: Concordium's hosted one here, and a
local one in development. There is nothing of x402's to keep in step.

**"What if the registry is down?"**
Refuse. Every path through the tenth rule fails closed: no relationship, no
terms, unparseable policy, unreachable registry.

**"What stops the shop lying about the cap?"**
Nothing the shop does matters: the cap is read from the contract on every
request, and the owner's page reads the same contract independently. If they
disagreed, you would see it.

**"What is left to build?"**
A registry event subscription in the watcher, persistent receipt-key custody,
and Verifier Service onboarding so the consent anchor is a zero-knowledge
session rather than a verifier's assertion. All three are in the README.
