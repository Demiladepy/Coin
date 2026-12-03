# The owner app's design

Revised 3 Dec 2026. The first direction — ledger paper, engraved serif, minted
copper — was rejected by the project owner after seeing it rendered. This
records what replaced it and why.

## How this was researched

Refero's MCP was unavailable, so there was no live style research. The
references are the ones the project owner supplied directly, which is a
stronger source than a search would have been:

- **Vimcal** — sign-in, trial, work-email prompt, and a role-picker onboarding
  step. Four of the five shots are product UI, which is what this app is.
- **Spyglass** — a landing page: alternating light and dark full-bleed
  sections, pill chips, a dark closing block.

Plus the skill's bundled craft references for anti-slop, motion, typography and
touch targets.

The brief in the owner's words: *clean, white background, proper buttons — not
the button you can tell an AI made.*

## Reference lock

```
Primary direction: Vimcal's product language. It is product UI, like this app.
Preserve:  white canvas · near-black tight bold headings · one saturated blue
           for the action you are meant to take · light-grey grouped surfaces
           with hairline borders · generous whitespace, one narrow column ·
           keyboard chips on primary actions · progress segments on a stepped flow
Borrow:    exactly one move from Spyglass — a dark, full-bleed block, spent on
           the Stop confirmation rather than on marketing
Add:       one red, semantic only. Stop is the single irreversible act in the
           product and it should not share a colour with "continue".
Role rules: blue = primary action and the checks that confirm one. Never a
           background, a border, or a status.
           red = destructive only.
           green/amber = status dots, never the only carrier of a state.
           mono = accounts and hashes only. One typeface otherwise.
Reject:    ledger paper · engraved serif · copper · milled-edge coin · serif
           VOID stamp · ruled ledger rows · three type families · dark mode ·
           indigo · emoji · decorative cards
```

### What "an AI-made button" meant, and what replaced it

The old primary was a full-width black rounded rectangle with centred bold
white text. That is the default every model reaches for, and the owner spotted
it immediately. The references do something specific instead, and all of it is
now in `.btn`:

- A saturated blue with real hover and active states, not flat black.
- 12px radius, 52px tall — sized by the thumb, not by a guess.
- A **keyboard chip** at the right edge (`Enter`, `N`, `1`–`8`). This is the
  references' signature move and the most distinctive thing carried over: it
  tells you the keyboard works, which is the whole promise of a product someone
  lives in.
- Secondary is a bordered white button, not a grey one. Ghost is text.
- Destructive is red, and only Stop is destructive.

## Decision ledger

| Decision | Source | Role preserved | Why |
|---|---|---|---|
| White canvas, hairline borders | Vimcal | canvas | The owner asked for white. The references are white, not off-white. |
| One blue, action only | Vimcal | CTA-only accent | Blue appears on exactly one control per screen, so the next step is never ambiguous. |
| One red, Stop only | added, semantic | destructive-only | The palette had no way to say "this cannot be undone". Blue would have said "go ahead"; black said nothing. |
| Grouped card list, hairline dividers | Vimcal's feature list | container = interaction | Replaces the ruled ledger rows. The card is the thing you tap. |
| Keyboard chips | Vimcal | — | The signature trait. Carried to every primary action, and wired for real. |
| Stepped setup, progress segments | Vimcal's role picker | — | **Reverses an earlier decision.** I argued a wizard for six decisions was friction; the reference changed it. One decision at a time can be asked in full words, the keyboard carries you through faster than a form, and it films better for a three-minute demo. |
| Dark sheet for Stop | Spyglass's closing block | the one borrow | The only act that cannot be undone gets the only surface that is not white. |
| Coin as a progress ring | kept metaphor, new drawing | — | The ring is still the lease and the bar is still the budget. The milled edge and engraved numerals were craft for their own sake and read as a woodcut next to a real product. |
| One typeface | Vimcal | mono = compared strings | The three-family split went. Monospace survives only for accounts and hashes, which people compare character by character. |
| System font stack | craft (performance) | — | No webfont request, no layout shift, works on conference wifi during a demo. |

## The memorable move

**The coin turns over when you stop it**, and the lock drops in as the turn
finishes. One piece of movement in the whole product, spent on the one
irreversible act, 340ms, and it does not happen at all under
`prefers-reduced-motion` — the coin is simply the other way round.

## What visual QA caught

Checked at 375×812 and desktop against the lock:

| Found | Fixed |
|---|---|
| Domains truncated to `panaderia.exam…` in the list | The unit appears once, on the quiet line, which gave the domain its width back |
| The state wrapped to two lines, so every row was a different height | A compact lease (`4 min left`) and `nowrap` with ellipsis |
| A lease with minutes left drew a 1-pixel arc that read as a rendering bug | The arc is floored at a visible sliver while any lease remains |
| The relationship headline was a three-line sentence set in display type | The domain is the heading; the sentence moved to the line beneath it |

## Known gaps

- **No wallet, no chain.** `data/store.ts` is still the only file in the app
  that invents data, and every screen reads `RelationshipStatus` — the shape the
  contract's `resolve` returns — so swapping it changes nothing above it.
- Hashing stays out of the browser: `@coin/owner/browser` and
  `@coin/authority/browser` exclude `node:crypto` and Cedar's WASM.
- Setup does not yet run Verify & Access, so the consent document has no
  verification anchor.
