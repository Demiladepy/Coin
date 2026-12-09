# The deck, as a script

Fourteen slides. You build them; this is what goes on each one and what you say
over it.

Two rules that matter more than the content:

- **One sentence per slide, in type big enough to read from the back.** If a
  slide needs a paragraph, it is two slides or it is a document.
- **Never read the slide out loud.** The slide is the headline. You are the
  article.

Timing: about four minutes if you are pitching, about ninety seconds if you are
talking over it while someone else watches the demo.

---

## 1. The title

**On the slide:**

> **Coin**
> x402 checks nine rules. Coin adds the tenth.

**You say:**

> "Coin is standing, scoped, revocable authority for AI agents, enforced by a
> contract on Concordium and checked by the shop."

Do not explain yet. Move.

---

## 2. The problem, as a question

**On the slide:**

> What stops your agent spending your money?

**You say:**

> "Everybody's answer today is the same: a cap in the agent's config, a key
> with a small balance, a session token.
>
> Every one of those puts the limit inside the agent: the component most
> likely to be prompt-injected, misconfigured, or compromised. We gave the
> thing we trust least the job of holding its own leash."

---

## 3. What x402 actually checks

**On the slide:** nine small ticks in a row, and a tenth box, empty.

> version · sender · sponsor · destination · amount · asset · expiry ·
> signature · payload
>
> **?**

**You say:**

> "x402 solved paying. Concordium's facilitator checks nine rules and they are
> good rules, but every one of them is about the transaction.
>
> None of them asks whether the sender should be spending at all. That is the
> tenth box, and right now nothing fills it."

---

## 4. What Coin is

**On the slide:**

> A relationship on chain:
> **this agent · at this shop · may do these actions · up to this much per
> period · until this lease ends.**

**You say:**

> "One object. The owner creates it, the shop accepts it, and from then on the
> shop checks it before it takes money and before it does anything else the
> agent asks for.
>
> The agent cannot call a single entrypoint on that contract. There is a test
> named `agent_key_is_rejected_on_every_entrypoint`, because that is the claim
> everything else rests on."

---

## 5. Where it lives

**On the slide:**

> Contract `13270,0`, Concordium testnet.
> No admin key. No upgrade entrypoint. Holds no money.

**You say:**

> "Not a database row we promise to respect. A contract with nobody in charge
> of it, including us. We cannot change a live relationship's cap, and there is
> nothing in it to drain."

---

## 6. The proof slide

This is the most important slide in the deck. Make it the plainest.

**On the slide:** a screenshot of CCDScan showing the rejected transaction.

> `record_spend` · 101 CCD against a 100 CCD cap
> **Rejected: OverCap**
> spent counter unmoved

**You say:**

> "Correct sender. Correct asset. Correct signature. One number too big, and
> the chain refused it.
>
> That is the difference between an enforcement story and an enforcement. You
> can open this on a public explorer right now."

Say nothing else over this slide. Let it sit for three seconds.

---

## 7. The part that is not about money

**On the slide:**

> Same token. Same second.
> `GET /orders` → **allowed**
> `POST /orders/ord_1/address` → **refused**

**You say:**

> "Changing a delivery address costs nothing, so no spending cap in the world
> sees it.
>
> And that is the realistic attack. A compromised agent does not overspend,
> overspending is noisy. It redirects the goods.
>
> The relationship says what the agent may *do*, not only what it may spend.
> Nobody else in this field has that."

---

## 8. Why a merchant would ever install this

**On the slide:**

> It runs in the **shop's** x402 server.
> An unmodified agent is governed.

**You say:**

> "Everybody else here is protecting the payer, and everybody else needs you to
> adopt their agent or their client.
>
> Coin is on the merchant's side. The relationship is addressed by the accounts
> the payment already names, so an x402 agent that has never heard of us is
> governed anyway. A merchant can adopt this without asking anybody's agent to
> change, and it costs one contract read per payment."

---

## 9. Not a fork

**On the slide:**

> An x402 **resource-server extension**.
> Not a fork. Not a facilitator.

**You say:**

> "The tenth rule runs in upstream's own extension hooks, around whichever
> facilitator the shop points at: Concordium's hosted one in this demo, a
> local one in development.
>
> It is written up as a spec meant to go upstream. 'x402 checks nine rules,
> Coin adds the tenth' is only a good line because the nine are untouched."

---

## 10. It starts with a human

**On the slide:**

> contract → consent → verification record → a finalised identity event
> *walkable by a stranger, with no keys*

**You say:**

> "A verifier writes a predicate-only record on chain: no name, no date of
> birth, no attribute values. The consent the owner signed names that record,
> and the contract stores the consent's hash.
>
> So anyone holding a relationship id can walk all four links and satisfy
> themselves a real, eligible human agreed to this, without learning who they
> are.
>
> Being straight about it: that record is the verifier asserting the
> predicates, not a zero-knowledge session proving them. Our claims file says
> so in those words. Verifier Service onboarding is the gap."

The last paragraph is not a weakness. A judge who hears you mark your own gap
believes the rest of the deck.

---

## 11. What is not finished

**On the slide:**

> One x402 settlement and a `record_spend` in a single transaction.
> A registry event subscription.
> Zero-knowledge consent.

**You say:**

> "Three things. The cap has been debited on chain and an over-cap spend was
> refused on chain, but the live x402 path currently stops at rule ten-six:
> Concordium's Agent Registry routes our agent's payments to the owner account
> while our relationship authorises the agent account, and the shop refuses
> when those disagree.
>
> We could have made that green by relaxing the check. Earlier this week we
> found a bug where the tenth rule was registered but never ran against a real
> payment. Money moved, the cap did not, and six hundred tests passed. That is
> the exact failure this project exists to prevent.
>
> So the refusal stays, and it is written up with everything we tried."

---

## 12. The close

**On the slide:**

> Everyone here built the payer's seatbelt.
> **Coin built the shop's.**

**You say:**

> "Enforced by a contract rather than by whoever runs the server. Covering what
> the agent may do, not only what it may spend. Working against agents that
> have never heard of it.
>
> It is live on testnet, the contract is public, and every claim we make has a
> transaction hash next to it."

Stop. Do not add a thank-you slide, a team slide, or a roadmap slide.

---

## Appendix slides to have ready but not show

Keep these after slide 12 and jump to one only if asked.

- **A1. The ten rules**, as the table from
  [`docs/14-architecture.md`](14-architecture.md).
- **A2. Why the obvious registry check is wrong.** Registration is open, so
  "is this a registered active agent?" passes for anybody; the token id comes
  from the signed terms instead.
- **A3. Path to mainnet.** The contract does not change. See
  [`docs/09-mainnet.md`](09-mainnet.md).
- **A4. The field.** Four entries do "budget plus a check before paying". See
  [`docs/13-field.md`](13-field.md) for the four places Coin differs and the
  three places others win.
- **A5. Numbers.** 662 tests, 29 contract integration tests against the real
  Wasm module, 12 entrypoints, no admin key.
