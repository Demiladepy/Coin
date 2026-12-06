# Do this now

Status at 6 Dec, 17:30. The owner account is saved and Coin's agent is
registered. Four accounts to go, and one correction that matters.

---

## The correction: one address cannot hold three roles

The contract refuses it. `roles_must_differ` in
`contracts/coin-relationships/tests/tests.rs` asserts that **owner, agent and
shop must be three different accounts**, and it refuses `create` with
`RolesMustDiffer` if any two match.

That is not a technicality we could relax. It is the entire security claim:

- If the **agent** is the **owner**, the agent can revoke its own leash.
- If the **agent** is the **shop**, the agent pays itself and the second
  signature means nothing.

A judge who sees one address in all three fields sees a demo that proves
nothing. So we need four more accounts. All from the identity you already
have — you do not create a new identity.

---

## How to add an account (you already have the identity)

In **Concordium Wallet for Web**, with Testnet selected:

1. Click the account name at the top — `4keU5...Xk6Y` with the up/down arrows.
2. That opens the account list. At the bottom of it is **Add account** (on some
   builds the grid icon at the top right opens a menu with the same item).
3. Choose the identity you already made, give the account a name, confirm.

The identity is reusable. Each new account is derived from it instantly and
needs no ID document.

Then, **for each new account, in this exact order**:

1. Create it
2. **Activity -> Request CCD**
3. **Wait. Confirm the CCD actually arrived.**
4. **Accounts -> Export** next to Private key -> passcode -> Show private key
   -> Export

> **The trap:** the faucet works **once per account, and only before any
> incoming transaction.** Request the CCD before anything else touches the
> account. Backwards and that account can never be funded.

---

## The four remaining accounts

| # | Role | Why it is its own account | Command when you have it |
|---|---|---|---|
| 2 | **Agent** | Holds the spending float and nothing else. Compromise loses at most one period's float, and the agent cannot revoke its own leash. | `.\scripts\save-key.ps1 -Role agent` |
| 3 | **Shop** | Receives payments, calls `accept`. The second signature is only a second signature if it is a second party. | `.\scripts\save-key.ps1 -Role shop` |
| 4 | **Spend recorder** | Books each spend against the cap. Separate because bookkeeping must not hold authority — it fails open, and a key that fails open must not be able to do anything that fails closed. | `.\scripts\save-key.ps1 -Role recorder` |
| 5 | **Renewer** | Holds the contract's `renewer` role: **may renew, nothing else.** If it stops, leases lapse and the agent stops. It fails closed. | `.\scripts\save-key.ps1 -Role renewer` |

Each command gives you a masked prompt. The value is never displayed, never
logged, never sent anywhere. Paste, then tell me `"agent saved"` and nothing
else.

Accounts 4 and 5 are not strictly required for a payment to settle, but they
are what makes the architecture legible to a judge: five keys, five different
things they are allowed to do, and the blast radius of each one written down.
Include them.

---

## Also outstanding on the registry

Agent **1829** is registered and Active, but its `agentWallet` is still the
owner account, because the agent account did not exist yet.

Once account 2 is created, go back to **agent-registry.concordium.com**,
connect with the owner account, open agent 1829, and **`setAgentWallet` to the
agent account**. Then `node scripts/check-coin-agent.mjs` will stop printing
its warning.

Right now Coin's own check would refuse a correct three-role relationship with
`wrong_wallet` — which is the check working, but it has to be satisfied, not
just correct.

## And errand 3

Rotate the facilitator API key you pasted earlier. It is in this
conversation's transcript; treat it as public. Tell me only **which service it
is for** — hosted x402 facilitator, Agent IDP on DevNet, the registry, or the
ID app. Put the value in `.env` yourself.
