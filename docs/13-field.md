# The field, and where Coin wins

Written 8 December 2026 from entries their builders posted publicly in the
hackathon Discord. Nobody here is named in the submission or the video: this
exists so the pitch is aimed at the gap rather than at the crowd.

## What everyone built

| Entry | The shape of it |
|---|---|
| **Earmark** | User funds a bounded CCD allowance from their own wallet, delegates to a CIS-8004 agent, and a deterministic policy engine checks every payment against append-only mandates in Neon PostgreSQL before `@x402/concordium` settles. Instant sweep-back. |
| **Allova** | USDC allowance on Arc. Before every payment the agent checks the payee's Verified by Concordium badge plus a CIS-8 binding of the payee's key to the badge owner. Registry unreachable means nothing gets signed. Ships as an MCP tool. |
| **Agentonomy** | Agents buy inside a user-signed budget and verify the seller's badge, CIS-8 bound to an ERC-8004 identity, before paying. |
| **OpenTab** | Runs a hosted x402 facilitator anyone can point at, with a per-buyer "bureau" contract recording on-time settlements and defaults, so sellers extend credit by reputation. |
| **Patron** | Live on mainnet, has paid real human contractors for two months through non-custodial escrow. Concordium is the identity layer in front. |
| **ProofPath** | Correlates evidence across identity, payment, settlement and provenance into portable evidence manifests with explicit trust boundaries. |
| **CiteFlow** | A research agent that pays its sources. |
| **Verified Forecaster**, **IoMarkets Topup**, **Security-Report Inbox** | Single-purpose agents with Agent Cards and signed receipts. |

## The crowded lane

Four of them are the same idea: **give the agent a budget, check something
before it pays**. That is also, from a distance, what Coin looks like. So
"an agent spends within a limit" is not a differentiator and must not be the
first sentence of the pitch.

## Four places Coin is actually different

**1. The limit is enforced by a contract, not by the operator's database.**

Earmark is the most complete entry in the crowded lane, and its mandates live
in append-only Postgres guarded by database triggers. That is a store the
operator controls, defended by rules the operator can drop. Coin's cap is in a
Wasm contract on Concordium, and there is a rejected transaction on CCDScan to
prove it: 101 CCD against a 100 CCD cap, correct in every other respect,
`OverCap`, spent counter unmoved. Nobody else in this field can show a
*refusal by the chain*.

> "Their budget is a row. Ours is a contract that says no."

**2. It is enforced by the shop, which is the party with the incentive to ignore it.**

Earmark, Allova and Agentonomy all protect the payer, and all of them need you
to adopt their agent or their client. Coin runs inside the *shop's* x402
resource server, so it works against an unmodified x402 agent that has never
heard of Coin. That is a harder claim and a more useful one: a merchant can
adopt it without asking anybody's agent to change.

**3. The relationship governs actions that involve no money.**

Every other entry gates payments. Coin's relationship also says whether the
agent may view orders, change the delivery address, or request a refund. The
action token is issued by the payment and the guard re-reads the chain, so a
revoked agent loses the non-payment actions at the same instant it loses the
money. This is a fifteen-second demo beat and no one else has it.

**4. It is an x402 extension with a spec, not a fork.**

OpenTab runs its own facilitator. Coin changes nothing in x402: the tenth rule
is a resource-server extension whose hooks run around whichever facilitator the
shop points at, and the extension is written up as a spec intended to go
upstream ([`specs/extensions/coin-authority.md`](../specs/extensions/coin-authority.md)).
"x402 checks nine rules, Coin adds the tenth" is only a good line because the
nine are untouched.

## Where they beat us, and what to say

| Their advantage | The honest answer |
|---|---|
| **Patron is on mainnet and has paid real people for two months.** | We cannot beat that and should not try. Coin is testnet, says so everywhere, and [`docs/09-mainnet.md`](09-mainnet.md) is the path. Traction is their axis; enforcement is ours. |
| **OpenTab operates a facilitator others can use.** | An ecosystem contribution we do not have. But Coin works behind *any* facilitator, theirs included, which is the point of not forking one. |
| **Allova and Agentonomy ship as MCP tools.** | Easier for a judge to try in two minutes. Our equivalent is the deployed link and five scripts that each print a verdict; make sure the README leads with them. |
| **Several actually use the Verified by Concordium badge.** | Coin's consent anchor is a verifier's predicate-only record, not a zero-knowledge session, and [`docs/CLAIMS.md`](CLAIMS.md) says so in those words. Being the entry that marks its own gap is worth more than quietly implying otherwise. |

## The one sentence

> Everyone here built the payer's seatbelt. Coin built the shop's, it is
> enforced by a contract rather than by whoever runs the server, and it
> governs what the agent may *do*, not only what it may spend.
