# The deck

`Coin-deck.pptx`, fourteen slides, built by `build-deck.py`.

It is a script rather than a file somebody edits because every number on these
slides is also a number in the repository, and a deck that has drifted from the
build it describes is worse than no deck. Change the build, run the script, and
the deck is correct again:

    pip install python-pptx pillow
    python deck/build-deck.py

## What is in it

1. Cover
2. Title, with the four numbers a judge checks first
3. Why now: five things that already shipped, each with a name you can look up
4. Who built it
5. Problem: nine rules about the transaction, none about the agent
6. Solution: a relationship on chain the agent cannot touch
7. Proof: the chain refusing a spend that was correct in every other respect
8. Product overview and architecture
9. Concordium integration, and what is deliberately not claimed
10. Competition
11. Who uses it, and how
12. Roadmap, testnet to mainnet, and the ask

## The images

`shots/` holds screenshots of the running thing: the landing page, the nine
rules, the step flow, the console refusing a request, and CCDScan showing the
rejected transaction. There is no stock art and no mockup, because the argument
the deck is making is that the product exists.

`media/image11.png` is the only image carried over from the template this deck
is modelled on.

## The template

The visual language comes from the deck used for Mezoir and for Canton: black
canvas, white Inter headings, Varela Round body, a thin accent rule under each
section label, 16:9 at 10 by 5.625 inches. The accent is Coin's teal, so the
deck and the site agree.

`preview.png` is a contact sheet, rendered by a throwaway script, for checking
layout without PowerPoint.
