# The owner app's design

## How this was researched

Refero's MCP returned `NO_SUBSCRIPTION`, so there was no live style, screen or
flow research. The `refero-design` skill covers that case: research with the
bundled craft references and any user-provided references. Those were:

- **The plan's own design direction** (`00-original-plan.txt`), which is a
  detailed user-provided reference: the coin metaphor, the rim as lease, the
  face fill as budget, the flip to void, the Stop button as hero, the palette,
  the three type roles, and the accessibility rules.
- The skill's craft references for **anti-AI-slop**, **motion**, **typography**
  and **touch/focus**.

Nothing here is invented from vibe memory. Where a choice has no source, it is
not in the build.

## Reference lock

```
Primary direction: a ledger and a mint — the two objects the product actually is.
Preserve:  ledger-paper canvas · ink rules as the structural device · copper as
           metal, not mood · serif confined to money and time · the coin as the
           single carrier of state · Stop as the heaviest thing on screen
Borrow:    nothing from a second visual source; the direction is single-sourced
Role rules: copper = the coin's metal and the void stamp, nowhere else.
           live/expiring/void = status only, never decoration, never alone.
           serif = numerals and dates only, never a display headline.
           mono = accounts, hashes and domains — things compared character by character.
Media:     the coin is code-native SVG, which is correct here: it is a diagram of
           state, not an illustration. No bitmap assets, no placeholders needed.
Reject:    oversized serif display headlines · one-word italic/colour swaps ·
           cream + olive/clay/terracotta · dark mode · cards as default containers ·
           decorative left stripes · emoji · indigo
```

### Why a serif at all, given the "calm editorial" slop warning

The warning is real and this direction sits next to it, so it has to answer the
skill's four questions:

1. **Why an engraved voice?** The product's subject is a struck coin and a
   tamper-evident record. Coinage and ledgers are the literal domain, not a
   borrowed mood.
2. **Why serif for amounts?** Currency, banknotes and share certificates set
   figures in engraved serifs with lining numerals, because the figures are the
   point. Here the figures are money under an authority. The serif is scoped to
   **numerals and dates only** — the exact opposite of the slop pattern, which
   is an oversized serif *headline* with one italic word. Every headline in this
   app is sans.
3. **Why off-white and copper?** Off-white is ledger paper; copper is minted
   metal. Both denote; neither is atmosphere. The canvas is `#f3f1ea`, paper-warm
   rather than ivory, and there is no olive, clay or terracotta anywhere.
4. **Which references support it?** The user's own design direction, in full
   detail, which is a stronger source than a style search would have been.

## Decision ledger

| Decision | Source | Role preserved | Why |
|---|---|---|---|
| Ledger-paper canvas, ink rules | user direction | canvas | The product is a record. Rules are a ledger's own device, so they do structural work instead of boxes. |
| Copper only on the coin and the stamp | user direction | accent, CTA-excluded | One accent, one meaning. A destructive button borrowing the coin's colour would blur both. |
| **Stop is ink, not copper or red** | user direction + anti-slop | — | The palette has no red, and copper is the coin's metal. Weight and size carry the gravity: full-width, 3.5rem, last on the page where a thumb lands. |
| Serif for amounts and dates only | user direction + typography ref | serif = figures | Lining tabular numerals that line up in a column; and it keeps the direction clear of the editorial-serif slop pattern. |
| Mono for accounts, hashes and domains | typography ref | mono = compared text | These are read character by character. The agent's *name* is sans, because a name is prose. |
| System font stacks, no webfont | craft (performance) | — | No network request, no layout shift, works on conference wifi during a demo. |
| Ruled rows, not cards, in the ledger | anti-slop #2 | — | Each row is a `<button>`, so the container earns its interactivity; the rule between rows replaces the box. |
| Quotation rule on the consent statement | anti-slop #6 | stripe = meaning | The only side stripe in the app, and it marks a blockquote — the owner's own words read back. |
| Status dot **and** words, always | user direction (a11y) | status colour | "Never colour alone." The dot is decoration; the sentence is the state. |
| Flip 420ms, `ease-emphasized` | motion ref | level 4, justified | The one expressive animation, for the one irreversible act. Inside the 500ms product ceiling. |
| Reduced motion: no rotation, no strike | motion ref | — | The state still reads; the movement does not happen. |
| Coin becomes a mark below 120px | visual QA | — | At 56px the legend was an illegible smudge. A mark reads; a miniature does not. |

## The one memorable move

**The rim is the coin's reeding, and the reeding goes out as the lease burns
down.** Milled edges exist to prove a coin has not been shaved; a coin losing
its milled edge is a coin losing its authority. It is a clock and a provenance
mark in the same device, and a renewal restores it.

## What visual QA caught

Checked at 375×812 and at desktop width, against the lock:

| Found | Fixed |
|---|---|
| 56px coin rendered the full legend as an illegible smudge | mark mode below 120px |
| Three-column ledger row overflowed at 375px; state wrapped mid-phrase | two columns, entry stacks: who → how much → state |
| Agent's human name inherited monospace from the domain | names are sans; only accounts are mono |
| Headline read `16:51` while the facts read `04:51 PM` | the coin hard-coded `en-GB`; now follows the owner's locale, and the test pins its own |
| VOID stamp collided with "VERIFIED OWNER", both illegible | the credential recedes to 22% behind the stamp |
| A stopped relationship still showed "Left to spend" and "Budget starts again" | relabelled "Unspent"; the budget row is hidden once void |
| The consent sentence said "It may also **viewOrders**." | actions are written as English; an unknown action degrades to words, not jargon |

The last one was the worst: that sentence is what the owner consents to, and
its hash is what goes on chain.

## Known gaps

- **No wallet.** `data/store.ts` holds relationships in memory and is the only
  file in the app that invents data. Every screen reads `RelationshipStatus`,
  the same shape the contract's `resolve` and `status` views return, so swapping
  it for the real client changes nothing above it.
- **Hashing is deliberately absent from the browser.** `@coin/owner/browser` and
  `@coin/authority/browser` are subpath exports that exclude `node:crypto` and
  Cedar's WASM. Preparing and signing a relationship happens next to the wallet.
- Setup does not yet run Verify & Access, so there is no verification anchor in
  the consent document the app builds.
