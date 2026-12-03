# Reading the competition

Written 3 Dec 2026, six days out. Research on one builder who is very likely in
this hackathon or will be: **[Enoch208](https://github.com/Enoch208)** on
GitHub, **[@dreyethh](https://x.com/dreyethh)** on X. Same person — the Dec 1
post about milestone escrow for freelancers matches the `secondline` repo pushed
Dec 3, and the Nov 29 post about `DAY-ONE` matches the `day-one` repo. (The
GitHub profile lists `enochidx` as its Twitter; that field is stale or a second
account.)

Everything below is from public repositories and public posts. The point is not
to score them. The point is that they are **better at the part Coin is worst
at**, and that is fixable in six days.

## What they are

A serial hackathon builder, and a good one. 82 public repos, roughly one new
project every three to seven days since early 2026, across every chain running a
programme: Starknet, Monad, BNB, Cardano, Celo, Sui, Vara, Algorand, Base,
Stellar, Arc, Creditcoin, Nervos/Fiber, QIE. They post a launch thread per
project, tag the sponsor chain, and get 1–2K views on it. On 29 Nov they posted
about claiming a prize from a privacy hackathon they had won.

**They have built Coin's thesis at least four times already**, which is the
thing worth sitting with:

| repo | date | what it is |
|---|---|---|
| `Limen` | Jul 2026 | "action control for AI agents — scoped approvals, one-use grants, protected execution, instant revocation, and tamper-evident receipts" |
| `vow` | Sep 2026 | "confidential delegated spending on Starknet: commit operator permissions without publishing the full policy, enforce budgets on-chain" |
| `Reins` | Sep 2026 | "a runtime financial control layer for enforcing shared budgets across teams of autonomous AI agents" |
| `Clasp` | Jul→Dec 2026 | "secure, scoped, and revocable wallet sessions — permission controls, spending limits, real payments, replay protection, and instant revocation" |

`Clasp`'s one-liner is Coin's pitch with the nouns changed. So the honest
position is: **the idea is not the moat.** Scoped revocable agent authority is
an obvious idea that several people have had. The moat has to be the execution
and the depth.

Also relevant: `selo` (Oct 2026) is **"CI for x402"**, shipped on Algorand
**Mainnet** with real USDC. They already know x402. If they enter this
hackathon, they are not learning the protocol from scratch.

**They have not started a Concordium project yet** — nothing in 82 repos
mentions it, and their last three pushes are QIE and Fly.io work. `Clasp`'s
original build took about **36 hours** from repo creation to submission README,
40-odd commits. That is the shape of the threat: a late, fast, well-presented
port of `Clasp` to Concordium.

## What they do better than us, concretely

I read `Clasp`'s and `selo`'s READMEs as submission artifacts. These are the
devices, and they are all stealable:

1. **A real transaction hash, in the README, near the top.** `selo` links two
   Algorand Mainnet explorer transactions — it getting paid, then it paying the
   target. `Clasp` prints a Fiber payment hash verified on-node. **Coin has no
   on-chain proof of anything yet.** This is the single biggest gap and it is
   also already item one on our own remaining list.
2. **"Verify it yourself in 30 seconds"** — three `curl` commands with their
   expected output, so a judge checks the claims from a terminal instead of
   believing the prose.
3. **`docs/CLAIMS.md` — "every public claim with its evidence."** A table of
   what the project asserts and the artifact that backs each assertion. It is a
   devastating device because it makes honesty legible, and it also disciplines
   the build: anything without evidence is visibly unfinished.
4. **An honesty table** — "What's real vs simplified". Coin has this content
   spread across findings and design notes; nobody will find it there.
5. **A security lab: "attack it and watch it win."** A page where the judge
   turns the demo app hostile and watches structured refusals come back —
   `permission_denied`, `single_payment_limit_exceeded`, `replay_detected`,
   `origin_mismatch`, `rate_limit_exceeded`. Coin has almost all of this
   material already in the decisions feed and `/dev/revoke`; what it lacks is
   the framing that invites a judge to try.
6. **Test count as a badge.** `Clasp` leads with "178 tests". Coin has **479
   TypeScript tests and 29 contract tests** and shows that nowhere.
7. **Machine-readable self-description** — `selo` serves `/llms.txt` and
   `/.well-known/agent-card.json`. On-theme for an agent hackathon, and
   Concordium's registry explicitly names "metadata endpoints following the
   CIS-8004 standard".
8. **Live domain, landing page, embedded video, committed screenshots, repo
   topics, published npm SDK, Docker quickstart.** Presentation as a
   deliverable rather than an afterthought.
9. **An obstacle turned into credibility.** `Clasp`'s problem statement cites a
   real guard it hit in deployment ("an FNN node refuses to bind its JSON-RPC
   to a public interface without Biscuit auth — a guard this project hit
   head-on"). Coin's `01-findings.md` is full of equivalent material and far
   better material; none of it reaches the reader.

## Where Coin is genuinely ahead

Not consolation — these are things a 36-hour port cannot produce:

- **Protocol legitimacy.** Coin has an x402 extension spec written to upstream's
  own authoring conventions, with interop verified against
  `@x402/extensions/offer-receipt` — upstream's implementation, not ours — and
  a submission prepared. "x402 checks nine rules; Coin adds the tenth" is a
  sharper claim than "session layer", and it is checkable.
- **Authority enforced on chain, not in our service.** `Clasp`'s policy engine
  is a wallet core behind a relay: the enforcement lives in their server. Coin's
  authority is a Concordium contract with 29 tests, and the shop reads it. For
  the claim "enforced outside the agent", that difference is the whole claim.
- **Concordium-native identity.** A verified human's consent, anchored on chain.
  A ported project will not have this, because it is the one thing that does not
  port.
- **Parts nobody else has built**: a renewal service holding an always-online key
  that provably cannot overreach; AP2 mandate import that says out loud what
  AP2 cannot carry; reputation as standing read from receipts and the chain,
  with no registry and no score.

## The judging criteria, which settle the argument

From Concordium's own announcement, the judges weigh:

> how deeply a project uses Concordium identity, the Agent Registry and agent
> payments, whether it has a believable route to mainnet and real users, whether
> the core flow works end to end, and whether it solves a real problem.

Scored honestly, today:

| criterion | Coin today | |
|---|---|---|
| Concordium identity, deeply | Consent anchor proves nothing yet — finding #6 | **gap** |
| Agent Registry | `isAgentActive` is a seam stubbed `async () => true` everywhere | **gap** |
| Agent payments | Extension, gate, tenth rule, upstream interop | strong |
| Route to mainnet and real users | Mainnet listed as a "bonus" | **gap** |
| Core flow end to end | No deploy, no live payment | **gap** |
| Solves a real problem | Yes, and the problem is well argued | strong |

Four gaps, and three of them are the same gap: **nothing is on chain yet.** The
competition's strength is precisely proof-of-liveness, and the judges' criteria
reward exactly that. Those agree with each other, so there is no tension about
what to do next.

## What changes in the plan

Not "add polish at the end". Re-ordered, because depth nobody can see loses to
shine:

1. **Testnet deploy, then one real payment, and keep the hash.** Everything
   else is downstream of this. It unblocks three judged criteria at once.
2. **Wire the Agent Registry for real.** `isAgentActive` already exists as a
   dependency with a stub behind it — the seam is built, the connection is not.
   The registry gives each agent a `did:ccd`; Coin just built `did:web`
   resolution for receipt keys, so naming the agent's `did:ccd` in a receipt is
   cheap and lands directly on a judged criterion.
3. **Close the consent anchor** (finding #6). It is the one thing that cannot be
   ported and the first criterion on the list.
4. **README as a submission artifact**: badge row with the real test counts, the
   transaction hash near the top, a verify-it-yourself `curl` block, the
   memorable flow, the honesty table, screenshots, repo topics.
5. **`docs/CLAIMS.md`** — every claim and its evidence. Starting it now, before
   the claims exist, because the empty rows are the to-do list.
6. **Turn the decisions feed into "break it yourself."** Mostly framing over
   machinery that already works.
7. **State a believable mainnet route** even if we do not deploy there.

## The honest summary

They will out-ship us on volume and they are better at the last mile. We cannot
beat them at producing eleven projects a quarter and we should not try.

What beats them here is the thing that does not fit in 36 hours: a real
contract on a real chain, a real payment with a hash, Concordium identity
actually used rather than referenced, and a protocol contribution upstream can
check. Coin has most of the hard half built. It has none of the easy half, and
the easy half is what gets looked at first.

Six days is enough for both, in that order.
