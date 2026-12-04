# Your errands

These are the only things in the project I cannot do. Everything else is mine.
Written 3 Dec 2026. Submit 8 Dec, buffer 9 Dec.

Do them in this order. Three of them have traps, and the traps are the reason
this file exists rather than a list of links.

---

## Read this first: the demo is not blocked on a stablecoin

I had this wrong in my earlier reporting, and it was the biggest thing standing
between us and a working testnet demo.

`@x402/concordium` supports **native CCD as a payment asset** — 6 decimals,
`price: { amount: "10000000", asset: "CCD" }`. And the relationship contract
already carries the asset as `token_id: String` plus `decimals: u8`, with CCD
named in its own comment.

The testnet faucet gives **2000 CCD per account**.

So there is a floor nobody can take away: **the whole five-step gate can run end
to end on faucet CCD, today, with no issuance request and no issuer's goodwill.**
No part of the submission depends on anyone at Concordium answering us.

What a PLT still buys, and why it is worth chasing anyway: with a PLT the agent
account holds **no fee-paying asset at all**, so "the agent cannot pay unless a
facilitator agrees to sponsor it" stops being a convention and becomes
structural. That is a real security claim ([findings](01-findings.md) #1), so
pursue it — but on three parallel tracks, never as a blocker.

> **Flagged honestly:** if we demo in CCD, the agent *can* pay its own
> transaction fees outside the x402 path, and the submission must say so in one
> sentence rather than let a judge discover it. Inside the x402 path it still
> cannot: Concordium's `exact` scheme is sponsored-only and the client never
> broadcasts.

---

## Errand 1 — the spending asset, three tracks at once

Start all three today. Ship on whichever arrives.

**Track A — our own test PLT (best outcome, slowest).**
Submit the official form: <https://docs.google.com/forms/d/e/1FAIpQLScjTvpdAYeWO9VEYitaXR46Fb5flT70zi5U88dVsjLIKWAKXA/viewform>
(reached from <https://docs.concordium.com/en/mainnet/tutorials/plt/request-plt.html>).
Issuance is **manual, by the Concordium team**, so the clock starts the moment
you submit and not before.

Fill it in as:

| Field | Value |
|---|---|
| Network | **Testnet** |
| Native or wrapped | **Native** |
| Symbol | `COINR` — 3–6 Latin letters/digits, must start and end with a letter |
| Token name | Coin Demo Euro |
| Decimals | **2** (money, and it matches the terms in the demo) |
| Initial supply | 1000000 |
| Mintable | **yes** — so we can top the agent up during rehearsals |
| Burnable | yes |
| Allowlist / denylist | **no** — an allow list would gate our own demo |
| Nominated account | the **treasury** address from errand 2 |
| Metadata URL | see below |

The metadata URL must be a public JSON file. Tell me when you have the treasury
address and **I will write the metadata JSON and host it**, so that field is not
what holds you up.

**Track B — ask for an existing testnet stablecoin (fastest if it lands).**
`@x402/concordium` ships a `USDR_TOKEN_ID` constant and notes that the symbol is
the same on mainnet and testnet, so USDR exists on testnet — we just hold none.
Ask in Discord (errand 5). Quantoz's EURQ is also on testnet per Concordium's
Town Hall #6.

**Track C — CCD.** Already works. No action. This is the floor.

---

## Errand 2 — the accounts, and the trap that would cost us the demo

**THE TRAP:** the testnet faucet can be used **once per account, and only before
that account has ever received an incoming transaction.** Concordium documents
this, and `@x402/concordium`'s own README repeats it.

So if you create the agent account and send it CCD from the treasury to get it
started, **that account can never be funded from the faucet again.** Order is
not a style preference here:

> **create an account → claim its CCD immediately → only then use it.**

Do all five before any transfers.

### Setup

1. Install the **Concordium Wallet for Web** in Chrome:
   <https://chrome.google.com/webstore/detail/concordium-wallet/mnnkpffndmickbiakofclnpoiajlegmg>
2. Set it to **Testnet**.
3. Create one identity, choosing the **`Concordium testnet IP`** identity
   provider. **No ID document is needed on testnet** — that is the whole point
   of the test IP. One identity carries all five accounts.
4. For each of the five accounts below, in this order, one account at a time:
   create it → **Activity → Request CCD** → confirm ~2000 CCD arrived → then
   **Accounts → Export next to Private key** → passcode → Show private key →
   Export. You get `<ADDRESS>.export` holding `signKey` and `verifyKey`.

### The five accounts

| # | Account | Goes in `.env` as | Why it exists | Needs |
|---|---|---|---|---|
| 1 | **Treasury / owner** | `COIN_OWNER_ACCOUNT` | Deploys the contract, creates relationships, revokes. The human's authority. | CCD for fees |
| 2 | **Agent** | `COIN_AGENT_ACCOUNT` | The AI agent. Holds the spending asset and **nothing else**. Compromise loses at most one period's float. | the payment asset |
| 3 | **Shop** | `WINE_SHOP_ACCOUNT` | Receives payments; calls `accept` and `end`. | CCD for fees |
| 4 | **Spend recorder** | `COIN_SPEND_RECORDER_ACCOUNT` | Pays ~EUR 0.01 per `record_spend`. Concordium's facilitator sponsors the payment itself; this is only the second transaction that books the spend against the cap. | CCD for fees |
| 5 | **Renewer** | `COIN_RENEWER_ACCOUNT` | The owner service key. Holds the contract's `renewer` role: **may renew, nothing else.** If it stops, leases lapse and the agent stops — it fails closed. | CCD for fees |

Five accounts × 2000 CCD = 10,000 testnet CCD, which is far more than we need.

### Then hand me

Put the files anywhere outside the repo — say `C:\Users\User\coin-keys\` —
and tell me the folder. **Do not paste key material into the chat**, do not put
it in the repo, and do not screenshot it. `.env` is gitignored; the key *files*
should live outside the working tree entirely, and `.env` should only hold their
paths.

What I need in words, which is safe to paste: the five **addresses**.

---

## Errand 3 — rotate the facilitator API key. It is burned.

The key you sent is in this conversation's transcript. Treat it as public:
rotate it at Concordium, put the new one **only** in `.env`, and never let it
reach a chat, a screenshot, a terminal you share, or a commit.

While you are there, the answer to one question changes where it belongs in the
build: **which service is it for** — the hosted x402 facilitator, Agent IDP on
DevNet, the registry, or the ID app? A facilitator key and a chain key are not
interchangeable, and right now `.env.example` assumes facilitator.

---

## Errand 4 — GitHub push protection, not just secret scanning

`Demiladepy/Coin` is public and must stay public for the submission. Secret
scanning tells you after a key has landed. **Push protection refuses the push.**

Settings → Code security → **Push protection: Enable**.

Three minutes, and it is the difference between a near miss and a leaked key in
a public hackathon repo on judging day.

---

## Errand 5 — Discord, paste-ready

<https://discord.com/invite/GpKGE2hCFx>, developer channel. Two asks, and the
first one is the one that matters:

> Building for the Trusted Agents hackathon. Two questions.
>
> 1. Is there any way for a hackathon builder to get a testnet balance of an
>    existing PLT stablecoin — USDR, EURR or EURQ — before 9 December? I have
>    submitted a testnet PLT issuance request for my own test token, but I would
>    rather demo against a real issuer's stablecoin if there is a distribution
>    or test-mint route. I can fall back to native CCD, so this is an
>    improvement rather than a blocker.
> 2. For CIS-8004 Agent Registry: how is an agent's identity object revoked or
>    marked expired if the agent's key is compromised, and how does that status
>    read back through the contract's view functions? I check it before
>    authorising an agent's payment, so I need to know what a revoked agent
>    looks like from the outside.

---

## Errand 6 — Piotr, paste-ready

He has been responsive; these three answers each change what I build.

> Thanks — the Human Consent Request answer was exactly what I needed, and it
> sharpened the pitch rather than competing with it. Three follow-ups:
>
> 1. Is **Human Consent Request usable on testnet before 9 December**, and is
>    there an SDK or API to trigger a request from a backend and read the
>    resulting audit anchor? Right now my setup step anchors a consent hash
>    alongside a Verify & Access proof, which imitates the pattern. If the real
>    thing is reachable this week I would rather point the relationship at a
>    genuine identity event than at my own imitation of one.
> 2. Is there a **hosted mainnet x402 facilitator**, or should a mainnet
>    deployment run its own from `@x402/concordium`? My tenth-rule check is a
>    resource-server extension and does not care which facilitator it wraps, but
>    it decides whether a mainnet demo is configuration or a deployment.
> 3. Which service is the **API key** you sent for — the hosted facilitator,
>    Agent IDP on DevNet, the registry, or the ID app?

---

## Errand 7 — register Coin's agent. Free, minutes, and it is a judged criterion.

Go to **agent-registry.concordium.com**, connect the wallet holding the
**owner** account from errand 2, and register one agent. Pick testnet in the
wallet connect dialog.

While registering, set the agent's payment wallet (`setAgentWallet`) to the
**agent** account — not the owner account. The registry keeps those apart on
purpose: the owner is who is accountable, the wallet is what pays. Coin checks
that both still match what the terms say, so getting them the wrong way round
will show up as a `wrong_wallet` refusal rather than as nothing.

Then hand me the **token id** (a number, e.g. `484`). That is all I need. With
it set as `COIN_AGENT_TOKEN_ID`, the registry check in the demo stops being
advisory and starts refusing.

You can check your own work before telling me, with no tools:

```powershell
curl.exe -s https://agent-registry-mcp.concordium.com/v1/check-badge/<your-token-address>
```

For reference, already confirmed and pinned in the code so you do not need to
look it up: CIS-8004 is contract **12802.0** on testnet and **10082.0** on
mainnet. The testnet address is not in Concordium's documentation — see
finding #25.

## Errand 8 — Verify & Access, so the consent anchor has something to anchor

The whole check is built and it runs against the real chain today — try it:

```powershell
node scripts/check-consent.mjs
```

What is missing is one transaction: Coin has never written an anchor of its
own. Three things are needed, in this order.

**1. A funded verifier account.** Not the owner account and not the agent
account — a fourth one, which only ever writes anchors. It is in the errand 2
list. Each anchor costs about €0.02 in CCD, so a small balance lasts the
demo and beyond. Once it exists I can write a real anchor and the script above
turns every refusal into a tick.

**2. A Reown project id**, free, at the Reown Cloud Dashboard. This is what
lets the owner app open the Concordium ID app on a phone and request the
proof. Register an application and hand me the project id — it is a public
identifier, so it is safe in `.env` and safe to say out loud.

**3. The Concordium Verifier Service**, a Docker container Concordium
publishes. It validates the zero-knowledge proof and answers verified or
failed. It is self-hosted on purpose: the proof never leaves our side until
it has been reduced to a predicate. This is the biggest of the three and the
one worth asking Concordium's Discord about if the image is not public.

Steps 1 and 2 alone are enough to demonstrate the anchor end to end with a
hand-run proof. Step 3 is what makes it a product rather than a demonstration,
and it is the right thing to say in the video either way.

Worth knowing, because it caught me out: **the owner does not write the
anchor.** Coin does. The pattern is that the service provider keeps the record
and notarises it, which is why there is a verifier account at all. See
finding #6.

## What happens the moment errand 2 is done

Nothing waits on me. These are written and will run as soon as there are keys:

1. `.\scripts\deploy.ps1` — deploys the module, instantiates
   `coin_relationships`, prints the `<index>,<subindex>` and writes it into
   `.env`. One command.

   It needs `concordium-client` on PATH and the treasury key imported:

   ```
   concordium-client config account import <ADDRESS>.export --name treasury
   ```

   **If you would rather not install the CLI at all**, Concordium hosts a
   browser tool that deploys and instantiates through the Wallet for Web, on
   testnet: <https://sctools.mainnet.concordium.software/>. Upload
   `contracts/coin-relationships/concordium-out/module.wasm.v1`, initialize
   `coin_relationships` (it takes **no parameter** — the contract has no
   privileged account and no configuration), and tell me the
   `<index>,<subindex>` it gives you. Either route gets us to the same place;
   this one needs nothing installed.
2. `apps/core-gate` in its **live** world — the five-step gate against real
   testnet, every step emitting a CCDExplorer link. It passes 11/11 in rehearsal
   today; the live world has never run, and that is the single thing standing
   between "it works" and "it worked, here are the transactions".
3. The owner app stops inventing data: `data/store.ts` is deliberately the only
   file in it that does, and every screen already reads the exact shape the
   contract's `resolve` view returns.

Until then I am building the rest of batches 2, 5, 6 and 7, which do not need a
chain. See [06-remaining.md](06-remaining.md).
