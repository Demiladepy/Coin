# The demo video, beat by beat

Three minutes. Shot by a human, not generated. Written to be read off a second
screen while recording.

**The one job of this video:** a judge should finish it believing that the thing
refusing the payment is a contract on Concordium, and not the demo. Everything
else is secondary to that.

Two rules that follow from it:

1. **Never cut away from a refusal.** The refusal arriving on screen, in one
   take, is the whole argument. A cut there reads as a splice.
2. **Say the number before it appears, not after.** "Twenty-four CCD left" and
   *then* the screen shows 24 is proof. The other order is narration.

---

## Before you press record

Run these and leave them on screen. Takes about two minutes.

```powershell
node scripts/verify-live.mjs
```

Confirms the relationship is Active with budget left. If `remaining` is under
20 CCD, run `node scripts/anchor-consent.mjs` to make a fresh one — it writes a
new anchor and leaves relationship history behind, which is fine and honest.

Windows and tabs, in this order left to right:

| | |
|---|---|
| **1** | Browser, `https://coin-concordium.vercel.app/owner` — the dashboard. Wait for "1 of 6 active" before recording; the first chain read takes a few seconds. |
| **2** | Browser, `https://coin-concordium.vercel.app/` — the shop's own view, the decision feed |
| **3** | A terminal, cleared, in the repository |
| **4** | Browser tab on CCDScan, **not** yet navigated — you will paste a hash into it live |

Font size up. Dark terminal. Nothing in the tab bar that names another project.

---

## 0:00 – 0:20 · The problem, over the dashboard

> *On screen: the owner dashboard.*

"This is an AI agent's spending authority. Sixty CCD a month at one wine shop,
wine and groceries only, six days left on the lease."

"The agent did not set this. The agent cannot read it, cannot change it, and
cannot extend it. It is a contract on Concordium — thirteen-two-seven-zero —
and the only account that can touch it is mine."

> *Click "read the contract yourself". Let CCDScan load. Two seconds. Come back.*

"That matters because every other answer to 'what stops the agent' puts the
limit inside the agent. Which is the part that gets compromised."

---

## 0:20 – 0:45 · The tenth rule

> *On screen: the shop's own view, window 2.*

"x402 already solved paying. Concordium's facilitator checks nine rules, and all
nine are about the transaction — amount, asset, signature, expiry."

"None of them asks whether this agent should be spending at all."

"Coin is the tenth rule. It runs on the shop's server, twice: before the payment
is verified, and again before it settles. Twice, because a revoke landing in
between has to make the settlement fail."

---

## 0:45 – 1:20 · It is reading the chain, not a fixture

> *Terminal, window 3.*

```powershell
curl https://coin-concordium.vercel.app/coin/live
```

"That is the deployed shop. It just read the contract — relationship five,
Active, cap sixty, thirty-six spent, twenty-four left."

> *Point at the dashboard, window 1. It says 24.000000 of 60.000000 CCD.*

"Same numbers. Two different programs, written separately, reading one row of
one contract. If either were making it up, they would disagree here."

"And the shop holds no key. Every call it makes is a read — no account, no
funds. What I am running is what a shop would run, not a privileged version of
it."

---

## 1:20 – 2:00 · Allowed, and refused, with the same token

> *Terminal.*

```powershell
$t = (curl -s https://coin-concordium.vercel.app/coin/action-token | ConvertFrom-Json).token
```

"A short-lived token, the way the shop would hand one to the agent after a
payment."

```powershell
curl -H "authorization: Bearer $t" https://coin-concordium.vercel.app/orders
```

"Viewing the orders — allowed. And it tells me what is left, read from chain,
on that request."

```powershell
curl -X POST -H "authorization: Bearer $t" https://coin-concordium.vercel.app/orders/ord_1/address
```

> *Do not cut. Let the 403 land.*

"Changing the delivery address — refused. Same token. Same second."

"That is how a compromised agent steals: it does not spend more than the cap, it
just sends the goods somewhere else. The owner forbade that action when they
signed, the forbid is in a policy whose hash is on chain, and the shop asks the
chain on every request."

---

## 1:50 – 2:00 · A real payment, and the cap moving

> *Terminal. Have `node scripts/facilitator.mjs` already running in a window
> you can show for two seconds. Do not run the payment live unless you have
> rehearsed it — read the hash off a previous run instead.*

"This is an x402 payment, start to finish."

```powershell
node scripts/live-pay.mjs wine-rioja-2021 http://localhost:4021
```

"It reads the cap from the contract, takes the 402, signs a sponsored transfer
— the agent holds no CCD for fees — pays, and reads the cap again. Both numbers
on screen, before and after. If the money moved and the cap did not, that
script exits non-zero, because that outcome is worse than a refusal."

---

## 2:00 – 2:35 · The cap is a ceiling, and the chain says so

> *Terminal. This hash is already on chain — paste it, do not re-run the script
> on camera.*

"The cap isn't advisory either. Here is a spend the contract refused."

```powershell
start "https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=09505fad1c6dc341b63ef9e2cdc90a668d053b401873a941e7eaddb84c32fc6a"
```

> *CCDScan, window 4. Show the rejected transaction.*

"Sixty-one CCD against a sixty CCD cap. Right facilitator, right policy hash,
right sequence number — everything about that call was correct except the
amount. `OverCap`. And the spent counter did not move."

"A cap enforced by whoever benefits from ignoring it is a suggestion. This one
is not."

---

## 2:35 – 3:00 · Consent, and the close

> *Terminal.*

```powershell
node scripts/check-live-consent.mjs
```

> *Let it print ACCEPTED, then the three refusals.*

"And none of this started with the agent. It started with a verified human
agreeing to those exact words. The consent document is hashed into the
relationship; the hash points at a verification record anchored on chain by the
verifier; the record carries predicates and no personal data at all."

"Four links, walked by a stranger with no keys. Then the same check against
three near misses — a statement edited after signing, a record naming someone
else, a consent pointing at another anchor — and it refuses all three."

> *Back to the dashboard. Hold on the Stop button.*

"x402 checks nine rules. Coin adds the tenth. The contract, the agent and the
consent anchor are all live on Concordium testnet, and every hash is in the
README."

---

## Pickup shots, if there is time

Each is 10–15 seconds and can be cut in without breaking the spine above.

- **`node scripts/check-coin-agent.mjs`** — Coin's own agent, token 1829, read
  out of the live CIS-8004 registry: accepted, then refused three ways. Good
  over the line about the registry.
- **`node scripts/check-receipt.mjs https://coin-concordium.vercel.app`** — the
  shop's signed receipt checked with upstream x402 code and no Coin imports,
  then one digit changed and it stops verifying.
- **The Stop button**, with a wallet connected. Only shoot this if the wallet is
  already connected and funded; a wallet dialog mid-take costs more than the
  shot is worth.

## Things not to do

- **Do not show dev mode.** It exists so a fresh clone runs, and it says so on
  every page, but on camera "dev" reads as "mock" and no caption fixes that.
- **Do not demo `POST /orders`.** It answers 503 until a facilitator key is
  configured. Saying so in the README is honest; showing a 503 in a demo is just
  a 503.
- **Do not speed up a terminal.** A chain read takes the time it takes, and a
  sped-up refusal looks edited.
- **Do not claim the identity predicates were proved by a zero-knowledge
  session.** They are asserted by the verifier. If identity comes up, the line
  is: *the on-chain half is real and you can walk it; the proving session needs
  Concordium onboarding.* That sentence costs nothing and buys everything.

## What to say if a judge asks the obvious question

**"Has an x402 payment actually gone through, or is this all rehearsal?"**
Yes, on 8 December 2026: 18 CCD on relationship 5, settled on Concordium
testnet, transaction `a0ab12f1…`. It went through a facilitator we run
ourselves — upstream's own `x402Facilitator` and `@x402/concordium`'s own
`exact/facilitator`, not a fork — because x402's documentation says anyone can
run one. Pointing the shop at a hosted facilitator is one environment variable.

That first real payment found three bugs the whole test suite was happy with,
including the worst one possible here: no route declared the Coin extension, so
the nine rules ran and the tenth did not. Money moved and the cap was never
debited. It is written up as finding 31, with the test that now catches it. A
project about failing closed shipped a path that failed open, and the only
thing that found it was running it.


**"Couldn't the shop just ignore Coin?"**
Yes. Coin governs what a shop *accepts*; it is not a custody product. The shop
adopts it because it currently has no way to tell an authorised agent from a
compromised one, and a refusal before settlement is cheaper than a chargeback
after. The receipt it signs is the other half of that trade.

**"What if the agent holds its own funds?"**
Then it can send them anywhere, and nothing on any chain stops that. Coin's
claim is narrower and worth more: the agent cannot spend *against the owner's
authority* beyond what the owner granted, and cannot extend that authority even
with its own key stolen.

**"Why not just a session token with a limit?"**
Because the limit would live where the agent lives. Every property here follows
from the limit being somewhere the compromised component cannot reach.
