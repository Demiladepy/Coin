# The demo video

Three minutes. One browser window. Nothing typed on camera.

Every beat below is one button on the console page. You press it, it answers,
you say one sentence. There is no terminal in this video.

The rules this script is written to:

- **Show the problem before the product.** Nobody cares what you built until
  they feel what is broken.
- **One idea per beat.** If a sentence needs an "and", it is two beats.
- **Never narrate the UI.** Do not say "now I'm clicking". Say what it means.
- **Let the screen make the claim.** The strongest moments are the ones where
  you stop talking and the page prints a number.
- **No setup monologue.** The architecture is on the landing page and in the
  deck. The video shows it working.
- **End on the sentence you want repeated**, not on a thank-you.

---

## Which shop to record

Record against **`http://localhost:4021/coin/console`**.

That is the shop that holds a key, and it is the only one that can take money.
It is the same page, served by the same code, as the public link.

Open **`https://coin-concordium.vercel.app`** once at the very start, for four
seconds, so a viewer sees the thing is public. Then switch to localhost and
stay there. If anyone asks why: the public copy holds no key on purpose, which
is why the numbers it prints are worth reading, and settlement happens where a
merchant's key would actually live.

### Before you hit record

**Order matters, and getting it wrong costs a take.** `anchor-consent.mjs`
replaces the relationship and rewrites `docs/terms.json`. A shop started
*before* that still holds the old document, cannot reproduce the policy hash
the chain now commits to, and refuses every beat with `policy_hash_mismatch` -
correctly, which is the most confusing way to fail. So: top up first, start the
shop second. The shop now also re-reads the file and prints a loud `STOP` at
boot if the two disagree, but do not rely on noticing it.

**1. Check what is left in the cap.**

```powershell
curl http://localhost:4021/coin/live
```

`remaining` must be at least **40 CCD**: each press of the pay button spends
18, and you want room for a rehearsal and a take. If it is lower, or the shop
is not running, open <https://coin-concordium.vercel.app/coin/live> instead and
read it from there.

**2. If it is low, top it up, and only then start the shop.**

```powershell
node scripts/anchor-consent.mjs
```

It revokes the old relationship, writes a fresh consent anchor, and creates a
new one with the full 100 CCD cap. Every page follows it automatically.

**3. Start the shop.**

```powershell
cd C:\Users\User\Desktop\coin\apps\wine-shop
node dist/live-main.js
```

Wait for the line that says **`Settlement is ON`**. If it says "No key, no
funded account", the shop cannot pay and the payment beat will fail. If it
prints `STOP. docs/terms.json does not hash to the policy on chain`, go back to
step 2 and then restart this process.

**4. Prove it before you record, with the one request that proves the rest.**

```powershell
curl http://localhost:4021/coin/would-you-allow/wine-rioja-2021?agent=3buWsU2Sg83ouiiod9v6hhbpmnAGwUBZ7EtcMMeCHLNyJKaxwN
```

`"allowed": true` and `"message": "all ten rules passed"` means the shop and
the chain agree and every beat will behave. Anything mentioning
`policy_hash_mismatch` means they do not, and nothing below is worth recording
until that line reads true.

Then:

- Browser at 1280 wide, zoom 100%, one tab, no bookmarks bar.
- Open the console page and press **Clear**, so every beat starts empty.
- Have a second tab on CCDScan, contract 13270,0, already loaded.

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

> "A hundred CCD a period. What is spent. What is left. A lease with an expiry
> date on it.
>
> That is not this server's opinion. It was read from a contract on Concordium
> on this request. The shop holds no key that can change any of it."

*Optional, two seconds:* flick to the CCDScan tab, flick back. Do not linger.

---

## 0:40 to 0:55  The agent is ordinary

**Press beat 3.** `POST /orders/wine-rioja-2021`.

A `402` comes back with the decoded `PAYMENT-REQUIRED` header under it.

> "An agent orders a bottle. It gets a 402 with the price and the account to
> pay. Exactly what x402 does for a shop that has never heard of this project.
>
> The agent is unmodified. There is no SDK to adopt and nothing extra for it to
> send. Coin lives on the shop's side of the wire."

---

## 0:55 to 1:25  Money moves, and the contract knows

This is the beat the whole project is for. Slow down.

**Press beat 3b.** `POST /coin/demo-pay`.

It takes about forty seconds, because it is really signing, really settling
and really waiting for finalisation. Say the first line, let the silence sit,
and cut the middle of the wait in the edit if you need the time back. When it lands, read the first
block and the last block out loud, in that order.

> "Remaining, before: a hundred CCD.
>
> A real x402 client answers that 402. Concordium's hosted facilitator settles
> the transfer. The shop books the spend against the cap on chain before it
> hands over the wine.
>
> Remaining, after: eighty-two."
>
> One request. The money moved and the contract knows it did. That second half
> is the part nobody else does: a payment that settles without debiting the cap
> is worse than a payment that fails, because the shop took money the leash
> does not know about."

---

## 1:25 to 1:40  The cap says no

**Press beat 8.** The cellar lot.

Stop talking. Let them read `wouldFit: false`.

> "Five hundred CCD against what is left. Refused.
>
> And the refusal is not a rule this server invented. The contract has already
> rejected a transaction for exactly this. Correct sender, correct asset,
> correct signature, one number too big."

---

## 1:40 to 1:55  The policy says no, and money was never the question

**Press beat 9.** The smart decanter.

> "This one is well inside the cap. It is refused because the owner agreed to
> groceries and wine, and this is electronics.
>
> A spending limit would have let this through. The limit is not the
> interesting part. The *scope* is."

---

## 1:55 to 2:30  The beat that is actually new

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

## 2:30 to 2:45  What a merchant is left holding

**Press beat 10.** `GET /coin/decisions`.

> "Every decision this shop made, allowed and refused, with the rule that
> produced each one.
>
> A refusal nobody can read is indistinguishable from a bug. So the merchant's
> audit trail is a page, not a log file."

---

## 2:45 to 3:00  The close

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

**"Why does the public link answer 503 on an order?"**
It holds no key. Every chain call it makes is a read, which is exactly why its
numbers are worth trusting: you are looking at the contract, not at our opinion
of the contract. Settlement runs where a merchant's key lives. On mainnet that
is the merchant's own deployment, not ours.

**"What if the registry is down?"**
Refuse. Every path through the tenth rule fails closed: no relationship, no
terms, unparseable policy, unreachable registry.

**"What stops the shop lying about the cap?"**
Nothing the shop does matters: the cap is read from the contract on every
request, and the owner's page reads the same contract independently. If they
disagreed, you would see it.

**"What is left to build?"**
A registry event subscription in the watcher, so a revoked agent token is
caught on the next block rather than the agent's next request. Receipt-key
custody, because the signing key currently dies with the process. And Verifier
Service onboarding, so the consent anchor is a zero-knowledge session rather
than a verifier's predicate-only assertion. All three are in the README.

**"What went wrong that you did not expect?"**
Two things, both written down. On 8 December we found a bug where the tenth
rule was registered but never ran against a real payment: money moved, the cap
did not, and all six hundred tests passed. That is the exact failure this
project exists to prevent, and finding 31 is what it cost. Then `setAgentWallet`
rejected a correct proof for a day with `InvalidAgentWalletProof`, which reads
like a wrong key and was not: the signature is over the raw bytes, and the
field wants a 69-byte `AccountSignatures` map rather than the bare 64 the
schema suggests. Neither is in the spec. Finding 35.

---

## After you record

The cut is one command. It trims the head silence off each voice track, joins
them, picks one speed for the voice and the picture so they never drift apart,
seats the capture on a 1920 by 1080 plate with the mark and a progress bar,
writes the captions, and holds on an end card for whatever the voiceover still
has to say.

```powershell
python video/make.py --recording "C:\path\to\recording.mp4" --voice "C:\path\to\part1.mp3" --voice "C:\path\to\part2.mp3" --voice "C:\path\to\part3.mp3" --out video/coin-demo.mp4
```

Pass `--voice` once per track, in the order the words are spoken. It lands at
two minutes fifty-seven, which YouTube shows as 2:57 and a judge with a
three-minute rule reads as inside it.

The captions live in `CAPTIONS` at the top of `video/make.py`, and their times
are seconds of **your recording**, not of the finished file. Re-timing after a
new take means reading the new recording's clock, not doing arithmetic.
