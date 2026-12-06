# Do this now — 10 minutes, three accounts

This replaces errand 2 for the submission. Five accounts was my framing and it
was too big. The contract only requires that **owner, agent and shop are three
different accounts** (`roles_must_differ`). Three accounts is enough to deploy,
create a relationship, accept it, make one real payment, and get a transaction
hash a judge can click. That unblocks three judged criteria.

Accounts 4 and 5 (spend recorder, renewer) only matter for two secondary
demos. Do them later, or not at all.

---

## Step 0 — once (~3 min)

1. Install **Concordium Wallet for Web** (browser extension).
2. Set the network to **Testnet**.
3. Create **one identity**, identity provider **`Concordium testnet IP`**.
   No ID document is needed on testnet — that is what the test IP is for.
   This one identity carries all three accounts.

## Steps 1-3 — three accounts (~2 min each)

For each account, **in this exact order**. The order is the whole point.

1. Create the account.
2. **Activity -> Request CCD.**
3. **Wait. Confirm ~2000 CCD actually arrived.**
4. **Accounts -> Export** (next to Private key) -> passcode -> Show private key
   -> Export. You get `<ADDRESS>.export`.

> **The trap:** the faucet works **once per account, and only before any
> incoming transaction**. Request the CCD before anything else touches the
> account. Get this backwards and that account is dead — you cannot fund it
> again.

| # | Account | What it is |
|---|---|---|
| 1 | **Owner** | Deploys the contract, creates relationships, revokes. The human's authority. |
| 2 | **Agent** | The AI agent. Holds the spending float and nothing else. |
| 3 | **Shop** | Receives payments, calls `accept`. |

## Step 4 — the keys (~1 min)

Make a folder **outside this repo**:

    C:\Users\User\coin-keys\

Move the three `.export` files into it. Nothing else.

- Do **not** paste key material into the chat.
- Do **not** put it in the repo.
- Do **not** screenshot it.

`.env` is gitignored and will hold only the **paths** to these files.

## Step 5 — paste me four lines

    keys: C:\Users\User\coin-keys\
    owner: <address>
    agent: <address>
    shop:  <address>

Addresses are public. They are safe to paste. Keys are not.

---

# Then, while I deploy

## Errand 7 — register Coin's agent (free, ~3 min, judged criterion)

1. Go to **agent-registry.concordium.com**.
2. Connect the wallet holding the **owner** account. Pick **testnet** in the
   connect dialog.
3. Register one agent.
4. Set the agent's payment wallet (`setAgentWallet`) to the **agent** account —
   **not** the owner account. The registry keeps those apart on purpose: the
   owner is who is accountable, the wallet is what pays. Coin checks both
   against the signed terms, so the wrong way round surfaces as a
   `wrong_wallet` refusal.
5. Paste me the **token id** (a number, e.g. `484`).

Check your own work first, no tools needed:

    curl.exe -s https://agent-registry-mcp.concordium.com/v1/check-badge/<token-address>

CIS-8004 is contract **12802.0** on testnet, **10082.0** on mainnet — already
pinned in the code, so you do not need to look it up.

## Errand 3 — rotate the burned facilitator key (~2 min)

The key you pasted earlier is in this conversation's transcript. Treat it as
public. Rotate it at Concordium, and tell me **which service it is for** — the
hosted x402 facilitator, Agent IDP on DevNet, the registry, or the ID app. A
facilitator key and a chain key are not interchangeable, and `.env.example`
currently assumes facilitator.

Give me the **name** of the service. Put the new key itself in `.env` yourself,
or hand me the path to a file holding it. Never the value in chat.
