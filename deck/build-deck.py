"""
Build the Coin pitch deck.

Why a script rather than a file someone edits by hand: every number on these
slides is also a number in the repository, and a deck that drifts from the
build it describes is worse than no deck. Run this again after the numbers
change and the deck is correct again.

The visual language is lifted from the deck Demilade used for Mezoir and for
Canton: black canvas, white Inter headings, Varela Round body, a thin accent
rule under each section label, 16:9 at 10 x 5.625 inches. The accent colour is
Coin's teal rather than that deck's, so the slides and the site agree.

Images are screenshots of the real thing, taken from the running shop and from
CCDScan. There is no stock art and no mockup: the point of the deck is that
the product exists.

    pip install python-pptx pillow
    python deck/build-deck.py
"""

from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN
from pptx.util import Emu, Inches, Pt

HERE = Path(__file__).resolve().parent
SHOTS = HERE / "shots"
OUT = HERE / "Coin-deck.pptx"

# --- the system -------------------------------------------------------------

BLACK = RGBColor(0x00, 0x00, 0x00)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
TEAL = RGBColor(0x01, 0x9D, 0x91)
MUTED = RGBColor(0xA1, 0xA1, 0xAA)
FAINT = RGBColor(0x71, 0x71, 0x7B)
CARD = RGBColor(0x18, 0x18, 0x1B)
RED = RGBColor(0xDC, 0x36, 0x26)

HEAD = "Inter"
BODY = "Varela Round"

W, H = Inches(10), Inches(5.625)
M = Inches(0.55)  # the page margin everything hangs off


def deck() -> Presentation:
    p = Presentation()
    p.slide_width, p.slide_height = W, H
    return p


def slide(p: Presentation):
    """A blank black slide. Every slide in this deck is drawn, not filled in."""
    s = p.slides.add_slide(p.slide_layouts[6])
    bg = s.background.fill
    bg.solid()
    bg.fore_color.rgb = BLACK
    return s


def text(
    s,
    body: str,
    *,
    x,
    y,
    w,
    h=Inches(0.4),
    size=12,
    color=WHITE,
    bold=False,
    font=BODY,
    align=PP_ALIGN.LEFT,
    space=4,
    line=None,
):
    """
    One text box.

    Returns the shape so a caller can measure it, but most callers do not:
    positions in this deck are absolute, because a pitch deck is a poster and
    a poster is laid out, not flowed.
    """
    box = s.shapes.add_textbox(x, y, w, h)
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, chunk in enumerate(body.split("\n")):
        para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        para.alignment = align
        para.space_after = Pt(space)
        if line is not None:
            para.line_spacing = line
        run = para.add_run()
        run.text = chunk
        run.font.name = font
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.color.rgb = color
    return box


def rule(s, *, x, y, w, color=TEAL, thick=Inches(0.022)):
    """The thin accent bar that sits under a section label."""
    from pptx.enum.shapes import MSO_SHAPE

    bar = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, thick)
    bar.fill.solid()
    bar.fill.fore_color.rgb = color
    bar.line.fill.background()
    bar.shadow.inherit = False
    return bar


def card(s, *, x, y, w, h, fill=CARD):
    from pptx.enum.shapes import MSO_SHAPE

    box = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x, y, w, h)
    box.fill.solid()
    box.fill.fore_color.rgb = fill
    box.line.fill.background()
    box.shadow.inherit = False
    # python-pptx exposes the corner radius as the shape's first adjustment,
    # as a fraction of the shorter side. The default is a lozenge.
    box.adjustments[0] = 0.06
    return box


def label(s, words: str, *, y=M):
    """A section label and its rule, the deck's only recurring chrome."""
    text(s, words.upper(), x=M, y=y, w=Inches(8), size=9.5, color=TEAL, bold=True, font=HEAD)
    rule(s, x=M, y=y + Inches(0.26), w=Inches(1.1))


def shot(s, name: str, *, x, y, w):
    """
    A screenshot, placed by width so its own aspect ratio is kept.

    Distorting a screenshot of the product to fit a box is the sort of thing
    that makes a viewer stop believing the screenshot.
    """
    path = SHOTS / name
    if not path.exists():
        return None
    pic = s.shapes.add_picture(str(path), x, y, width=w)
    return pic


def footer(s, words="Coin  ·  Concordium Trusted Agents Hackathon  ·  coin-concordium.vercel.app"):
    text(s, words, x=M, y=H - Inches(0.45), w=Inches(9), size=7.5, color=FAINT, font=BODY)


# --- the slides -------------------------------------------------------------


def s01_cover(p):
    s = slide(p)
    text(s, "COIN", x=M, y=Inches(1.5), w=Inches(5), size=62, color=WHITE, bold=True, font=HEAD)
    rule(s, x=M, y=Inches(2.65), w=Inches(1.5))
    text(
        s,
        "x402 checks nine rules.\nCoin adds the tenth.",
        x=M,
        y=Inches(2.95),
        w=Inches(4.6),
        size=17,
        color=WHITE,
        font=BODY,
        line=1.25,
    )
    text(
        s,
        "Standing, scoped, revocable authority for AI agents,\nenforced by a contract on Concordium.",
        x=M,
        y=Inches(4.0),
        w=Inches(4.6),
        size=10,
        color=MUTED,
        font=BODY,
        line=1.3,
    )
    shot(s, "hero.jpg", x=Inches(5.3), y=Inches(1.05), w=Inches(4.3))
    footer(s)
    return s


def s02_title(p):
    s = slide(p)
    card(s, x=M, y=Inches(2.05), w=Inches(8.9), h=Inches(1.75))
    text(s, "COIN", x=Inches(0.95), y=Inches(2.35), w=Inches(6), size=30, color=WHITE, bold=True, font=HEAD)
    text(
        s,
        "The tenth rule for x402 payments.",
        x=Inches(0.95),
        y=Inches(2.95),
        w=Inches(7),
        size=13,
        color=TEAL,
        font=BODY,
    )
    text(
        s,
        "Demilade Ayeku  ·  Concordium Trusted Agents Hackathon  ·  2026  ·  coin-concordium.vercel.app",
        x=M,
        y=Inches(4.15),
        w=Inches(9),
        size=9,
        color=MUTED,
        font=BODY,
    )
    # Four numbers, because a title card with nothing on it but a name asks
    # the room to wait, and these are the four a judge would check first.
    marks = [
        ("13270,0", "contract, live on testnet"),
        ("664", "tests"),
        ("0", "admin keys, forks, or money held"),
        ("10", "rules, nine of them not ours"),
    ]
    for i, (big, small) in enumerate(marks):
        bx = M + Inches(2.25) * i
        text(s, big, x=bx, y=Inches(0.75), w=Inches(2.1), size=20, color=TEAL, bold=True, font=HEAD)
        text(s, small, x=bx, y=Inches(1.18), w=Inches(2.1), size=8.5, color=MUTED, font=BODY, line=1.25)
    return s


def s03_why_now(p):
    """
    The slide that says the build is not a guess.

    Every claim on it is something that shipped, with a name a judge can go
    and look up. A "why now" slide made of market projections is a slide
    nobody believes; one made of four things that already exist is a slide
    that only needs checking.
    """
    s = slide(p)
    label(s, "Why now  ·  what is already true")
    text(
        s,
        "Nobody has to be convinced that agents will pay for things.\nIt already works. The authority layer is the part that is missing.",
        x=M,
        y=Inches(1.08),
        w=Inches(8.9),
        size=19,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.15,
    )
    facts = [
        ("x402 shipped.",
         "HTTP 402 Payment Required sat unused in the spec for thirty years. x402 turned it on, and machine-to-machine payment over plain HTTP stopped being a thought experiment."),
        ("Concordium shipped a facilitator.",
         "A hosted x402 facilitator on testnet, today, at x402-facilitator.testnet.concordium.com. Coin's settlement route is pointed at it and authenticates against it."),
        ("Concordium shipped an agent registry.",
         "CIS-8004 gives an agent an on-chain identity, an owner and a payment wallet. Coin's rule 10.6 reads it live, so a revoked agent stops being able to pay."),
        ("Concordium put identity in the protocol.",
         "Every account is already identity-backed, so a shop can be told it is dealing with a real, eligible human without being told which one. No other chain starts here."),
        ("And this hackathon is called Trusted Agents.",
         "Concordium has said out loud that agents acting for people is where this chain is going. Trust is not a feature bolted on afterwards; it is the thing being asked for. Coin is the authority half of it."),
    ]
    y = Inches(2.05)
    for i, (head, body) in enumerate(facts):
        colour = TEAL if i == len(facts) - 1 else WHITE
        text(s, "→", x=M, y=y, w=Inches(0.3), size=11, color=TEAL, bold=True, font=HEAD)
        text(s, head, x=M + Inches(0.32), y=y, w=Inches(2.9), size=10.5, color=colour, bold=True, font=HEAD, line=1.2)
        text(s, body, x=M + Inches(3.3), y=y, w=Inches(5.7), size=9.5, color=MUTED, font=BODY, line=1.3)
        y += Inches(0.62)
    footer(s)
    return s


def s03b_their_words(p):
    """
    The case for this build, made by the people who built the rails.

    A founder saying the timing is right is worth nothing. A protocol's own
    update drawing exactly the line this project fills is worth a great deal,
    so this slide is almost entirely other people's words and numbers, each
    with somewhere to go and check.
    """
    s = slide(p)
    label(s, "Why now  ·  not us saying it")
    text(
        s,
        "Concordium has already named the gap.\nThey called it two questions. We built the third.",
        x=M,
        y=Inches(1.05),
        w=Inches(8.9),
        size=22,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.14,
    )
    y = Inches(2.1)
    card(s, x=M, y=y, w=Inches(8.9), h=Inches(1.22))
    text(s, "THEIR LINE", x=M + Inches(0.26), y=y + Inches(0.18), w=Inches(2.0),
         size=9, color=TEAL, bold=True, font=HEAD)
    text(
        s,
        "A spending limit says what an agent may spend. The badge says who stands behind it.\n"
        "Neither asks what it may do, at which shop, or who can stop it mid-flight. That is the tenth rule.",
        x=M + Inches(1.9),
        y=y + Inches(0.17),
        w=Inches(6.8),
        size=10.5,
        color=WHITE,
        font=BODY,
        line=1.34,
    )
    text(s, "Concordium, Agent Registry update, 20 October 2026", x=M + Inches(1.9),
         y=y + Inches(0.86), w=Inches(6.8), size=8, color=FAINT, font=BODY)

    y = Inches(3.52)
    nums = [
        ("3,828", "agents registered on\nmainnet, up from 1,131\nin July 2026"),
        ("614,472", "agent transactions on\nConcordium in the same\nthree months"),
        ("8.13M", "x402 payments in\nNovember 2026, and 98%\nof them under ten cents"),
        ("27 Jan", "their own target for the\nlock that holds an agent's\nfunds. We are the leash"),
    ]
    for i, (n, label_words) in enumerate(nums):
        bx = M + Inches(2.26) * i
        text(s, n, x=bx, y=y, w=Inches(2.1), size=27, color=TEAL, bold=True, font=HEAD)
        text(s, label_words, x=bx, y=y + Inches(0.46), w=Inches(2.05), size=8.5,
             color=MUTED, font=BODY, line=1.28)
    footer(s, "Sources: concordium.com/article/agent-registry-update-october-2026  ·  paymentscan.xyz/agentic/x402")
    return s


def s04_team(p):
    s = slide(p)
    label(s, "Who built it")
    photo = HERE / "media" / "image11.png"
    if photo.exists():
        s.shapes.add_picture(str(photo), Inches(7.35), Inches(1.15), height=Inches(2.6))
    text(
        s,
        "Demilade Ayeku",
        x=M,
        y=Inches(1.15),
        w=Inches(6.4),
        size=24,
        color=WHITE,
        bold=True,
        font=HEAD,
    )
    text(
        s,
        "Software engineer and researcher. Lagos, Nigeria.",
        x=M,
        y=Inches(1.72),
        w=Inches(6.4),
        size=11,
        color=TEAL,
        font=BODY,
    )
    text(
        s,
        "I build the part of a system that says no.\n\n"
        "Most of what I ship is infrastructure other people's products stand on: the "
        "authority layer, the policy layer, the thing that refuses. It is unglamorous "
        "and it is the part that decides whether anything else can be trusted.\n\n"
        "Coin came out of a question nobody in agent payments was answering. x402 made "
        "machine payments work. It did not make them safe, because none of its checks "
        "ask whether the agent was allowed to spend. I spent this hackathon putting that "
        "question somewhere the agent cannot reach, and writing down every place I was "
        "wrong along the way.",
        x=M,
        y=Inches(2.2),
        w=Inches(6.4),
        size=10.5,
        color=MUTED,
        font=BODY,
        line=1.4,
    )
    footer(s)
    return s


def s05_problem(p):
    s = slide(p)
    label(s, "Problem  ·  the hook")
    text(
        s,
        "Nine rules about the transaction.\nNone about the agent.",
        x=M,
        y=Inches(1.1),
        w=Inches(5.0),
        size=23,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.12,
    )
    text(
        s,
        "x402 solved machine payments. Concordium's facilitator checks "
        "version, sender, sponsor, destination, amount, asset, expiry, "
        "signature and payload.\n\n"
        "Every one of them is about the transaction. Not one asks whether "
        "the sender should be spending at all.\n\n"
        "Today that question is answered inside the agent: a cap in its "
        "config, a key with a small balance, a session token. We gave the "
        "component most likely to be prompt-injected or compromised the job "
        "of holding its own leash.",
        x=M,
        y=Inches(2.25),
        w=Inches(4.7),
        size=10.5,
        color=MUTED,
        font=BODY,
        line=1.4,
    )
    shot(s, "nine.jpg", x=Inches(5.5), y=Inches(1.35), w=Inches(4.1))
    text(
        s,
        "A spending cap also cannot see the attack that costs nothing:\na compromised agent that redirects the delivery instead of overspending.",
        x=Inches(5.5),
        y=Inches(4.25),
        w=Inches(4.1),
        size=9,
        color=RED,
        font=BODY,
        line=1.3,
    )
    footer(s)
    return s


def s06_solution(p):
    s = slide(p)
    label(s, "Solution")
    text(
        s,
        "A relationship on chain the agent cannot touch.",
        x=M,
        y=Inches(1.1),
        w=Inches(8.9),
        size=23,
        color=WHITE,
        bold=True,
        font=HEAD,
    )
    text(
        s,
        "This agent  ·  at this shop  ·  may do these actions  ·  up to this much per period  ·  until this lease ends.",
        x=M,
        y=Inches(1.72),
        w=Inches(8.9),
        size=11.5,
        color=TEAL,
        font=BODY,
    )
    bullets = [
        ("Enforced by a contract, not a database.",
         "No admin key, no upgrade entrypoint, holds no money. We cannot change a live cap either."),
        ("Checked by the shop, not the payer.",
         "It runs in the shop's own x402 resource server, so an unmodified agent is governed."),
        ("Covers actions that move no money.",
         "Viewing orders, changing an address, asking for a refund. A budget cannot see any of them."),
        ("An extension, not a fork.",
         "Upstream's own hooks, around whichever facilitator the shop points at. Nothing to keep in step."),
    ]
    y = Inches(2.35)
    for i, (head, sub) in enumerate(bullets):
        bx = M + Inches(2.3) * i
        card(s, x=bx, y=y, w=Inches(2.08), h=Inches(2.0))
        text(s, f"0{i + 1}", x=bx + Inches(0.2), y=y + Inches(0.18), w=Inches(1), size=10, color=TEAL, bold=True, font=HEAD)
        text(s, head, x=bx + Inches(0.2), y=y + Inches(0.5), w=Inches(1.72), size=10, color=WHITE, bold=True, font=HEAD, line=1.2)
        text(s, sub, x=bx + Inches(0.2), y=y + Inches(1.18), w=Inches(1.72), size=8, color=MUTED, font=BODY, line=1.3)
    footer(s)
    return s


def s06b_works(p):
    """The money shot. Everything before this slide is an argument; this is the
    argument having happened, in one request, with the chain's own numbers on
    either side of it."""
    s = slide(p)
    label(s, "It works  ·  one request, end to end")
    text(
        s,
        "An unmodified x402 client pays.\nThe cap moves on chain.",
        x=M,
        y=Inches(1.1),
        w=Inches(4.3),
        size=21,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.12,
    )
    text(
        s,
        "The agent gets a 402 and answers it with upstream's own client. Nothing "
        "Coin-specific is in the payload.\n\n"
        "Concordium's hosted facilitator settles the transfer. Before the shop "
        "hands over the wine, it books the spend against the relationship's cap "
        "in the same request.\n\n"
        "Read the first block and the last. A payment that settles without "
        "debiting the cap is worse than one that fails: the shop took money the "
        "leash does not know about.",
        x=M,
        y=Inches(2.25),
        w=Inches(4.3),
        size=10,
        color=MUTED,
        font=BODY,
        line=1.4,
    )
    text(
        s,
        "remaining  100 CCD  \u2192  82 CCD",
        x=M,
        y=Inches(4.45),
        w=Inches(4.3),
        size=12,
        color=TEAL,
        bold=True,
        font=HEAD,
    )
    shot(s, "pay.jpg", x=Inches(5.25), y=Inches(1.15), w=Inches(4.35))
    footer(s)
    return s


def s11b_owner(p):
    """What an owner is actually left holding: one page, read from the contract,
    with a Stop button that is a transaction rather than a support ticket."""
    s = slide(p)
    label(s, "The owner's side  ·  every agent, and how to stop it")
    shot(s, "owner.jpg", x=M, y=Inches(1.1), w=Inches(5.4))
    text(
        s,
        "One page per owner.",
        x=Inches(6.2),
        y=Inches(1.3),
        w=Inches(3.3),
        size=17,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.15,
    )
    text(
        s,
        "What each agent may still do, what is left of its allowance, and when "
        "its lease runs out.\n\n"
        "Every relationship that ended stays on the page with the reason it "
        "ended, because a shop asking about that pair still gets an answer.\n\n"
        "The page holds no key. It reads the same contract the shop reads, "
        "independently, so if the two ever disagreed you would see it.",
        x=Inches(6.2),
        y=Inches(2.1),
        w=Inches(3.3),
        size=9.5,
        color=MUTED,
        font=BODY,
        line=1.4,
    )
    text(
        s,
        "Stop is one transaction, and it bites on the agent's next request.",
        x=Inches(6.2),
        y=Inches(4.3),
        w=Inches(3.3),
        size=9.5,
        color=TEAL,
        bold=True,
        font=HEAD,
        line=1.3,
    )
    footer(s)
    return s


def s07_proof(p):
    s = slide(p)
    label(s, "It is real  ·  the chain says no")
    text(
        s,
        "101 CCD against a 100 CCD cap.\nCorrect in every other respect.",
        x=M,
        y=Inches(1.1),
        w=Inches(4.5),
        size=21,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.12,
    )
    text(
        s,
        "Correct sender. Correct asset. Correct signature. One number too big, "
        "and the contract refused the transaction. The spent counter did not move.\n\n"
        "This is the difference between an enforcement story and an enforcement. "
        "It is on a public explorer and it needs no key, no account and no "
        "permission from us to check.",
        x=M,
        y=Inches(2.3),
        w=Inches(4.3),
        size=10.5,
        color=MUTED,
        font=BODY,
        line=1.4,
    )
    text(
        s,
        "Error code -10  ·  OverCap",
        x=M,
        y=Inches(4.1),
        w=Inches(4.3),
        size=11,
        color=TEAL,
        bold=True,
        font=HEAD,
    )
    shot(s, "rejected.jpg", x=Inches(5.3), y=Inches(1.15), w=Inches(4.3))
    footer(s)
    return s


def s08_architecture(p):
    s = slide(p)
    label(s, "Product overview  ·  architecture")
    shot(s, "flow.jpg", x=M, y=Inches(1.15), w=Inches(4.6))
    shot(s, "console.jpg", x=Inches(5.35), y=Inches(1.15), w=Inches(4.1))
    text(
        s,
        "Nine steps, each with the one thing you can open to check it.",
        x=M,
        y=Inches(4.35),
        w=Inches(4.6),
        size=9.5,
        color=MUTED,
        font=BODY,
        line=1.3,
    )
    text(
        s,
        "The whole demo is eleven buttons on the shop's own page. Each one is a single HTTP request from your browser, with the unedited response underneath.",
        x=Inches(5.35),
        y=Inches(4.0),
        w=Inches(4.1),
        size=9.5,
        color=MUTED,
        font=BODY,
        line=1.3,
    )
    footer(s)
    return s


def s09_why(p):
    s = slide(p)
    label(s, "Concordium integration  ·  why Concordium")
    lines = [
        "Smart contracts. The relationship contract is the product. concordium-std 11, wasm32v1-none, no_std, 12 entrypoints, 29 integration tests against the real Wasm module. Deployed at 13270,0.",
        "x402 payments. The tenth rule is a resource-server extension around whichever facilitator the shop points at, written up as a spec meant to go upstream. Not a fork.",
        "Agent Registry, CIS-8004. Rule 10.6 reads the live registry, and the token id comes from the signed terms, so an impostor with a valid entry of their own is still refused.",
        "Concordium ID. A verifier writes a predicate-only record with REGISTER_DATA. A stranger can walk contract to consent to record to a finalised identity event, with no keys and without learning who the human is.",
        "Sponsored transactions. The shop names the facilitator at accept, and only that account may book a spend, so the party paying the fee is never the party being metered.",
    ]
    y = Inches(1.15)
    for ln in lines:
        head, _, rest = ln.partition(". ")
        text(s, "→", x=M, y=y, w=Inches(0.3), size=11, color=TEAL, bold=True, font=HEAD)
        text(s, head + ".", x=M + Inches(0.32), y=y, w=Inches(3.0), size=10.5, color=WHITE, bold=True, font=HEAD)
        text(s, rest, x=M + Inches(3.4), y=y, w=Inches(5.6), size=9.5, color=MUTED, font=BODY, line=1.3)
        y += Inches(0.78)
    text(
        s,
        "Deliberately not claimed: PLT, A2A, Registry MCP. The contract is token-agnostic and would take a PLT stablecoin unchanged, but this demo settles in CCD, and a tick that is not real makes a judge re-read every other one.",
        x=M,
        y=Inches(5.0),
        w=Inches(8.9),
        size=8.5,
        color=FAINT,
        font=BODY,
    )
    return s


def s10_competition(p):
    s = slide(p)
    label(s, "Competition")
    text(
        s,
        "Four of them built the same thing. We built the other side of it.",
        x=M,
        y=Inches(1.08),
        w=Inches(8.9),
        size=19,
        color=WHITE,
        bold=True,
        font=HEAD,
    )
    rows = [
        ("Earmark, Allova, Agentonomy", "Budget plus a check before paying. All protect the payer. All need you to adopt their agent or their client."),
        ("OpenTab", "Runs a hosted facilitator with a per-buyer reputation contract. An ecosystem contribution we do not have."),
        ("Patron", "Live on mainnet, paying real contractors for two months. Traction is their axis. We will not pretend to beat it."),
    ]
    y = Inches(1.78)
    for name, what in rows:
        text(s, name, x=M, y=y, w=Inches(2.6), size=10.5, color=WHITE, bold=True, font=HEAD, line=1.2)
        text(s, what, x=M + Inches(2.75), y=y, w=Inches(6.2), size=9.5, color=MUTED, font=BODY, line=1.3)
        y += Inches(0.72)

    card(s, x=M, y=Inches(4.05), w=Inches(8.9), h=Inches(1.0), fill=RGBColor(0x0A, 0x2E, 0x2B))
    text(
        s,
        "Everyone here built the payer's seatbelt. Coin built the shop's.",
        x=Inches(0.8),
        y=Inches(4.25),
        w=Inches(8.4),
        size=14,
        color=WHITE,
        bold=True,
        font=HEAD,
    )
    text(
        s,
        "Enforced by a contract rather than by whoever runs the server, and governing what the agent may do, not only what it may spend.",
        x=Inches(0.8),
        y=Inches(4.68),
        w=Inches(8.4),
        size=9.5,
        color=TEAL,
        font=BODY,
    )
    return s


def s11c_first_ten(p):
    """
    How the first ten shops arrive, as three numbers rather than a paragraph.

    "Who would adopt this" is the fair question a hackathon deck usually
    dodges, and the honest answer here is unusually short: one shop gets value
    on the day it installs, from its own relationships, with no other shop
    participating. There is no network to bootstrap, so the slide can be big
    type instead of a go-to-market diagram.
    """
    s = slide(p)
    label(s, "How the first ten arrive")
    text(
        s,
        "No network to bootstrap.\nOne shop. One middleware. Value that day.",
        x=M,
        y=Inches(1.05),
        w=Inches(8.6),
        size=27,
        color=WHITE,
        bold=True,
        font=HEAD,
        line=1.12,
    )
    cols = [
        ("1", "API sellers already on x402", "They can see, in their own logs, requests they were paid for and would not have served. A small list, and a public one."),
        ("2", "Agent platforms", "Whose users keep asking what stops it, and whose honest answer today is a number in a config file."),
        ("3", "Procurement teams", "Where the cap is a control an auditor has to accept, and “it is in the agent's prompt” is not an answer."),
    ]
    y = Inches(2.35)
    for i, (n, who, why) in enumerate(cols):
        bx = M + Inches(3.05) * i
        card(s, x=bx, y=y, w=Inches(2.8), h=Inches(1.95))
        text(s, n, x=bx + Inches(0.22), y=y + Inches(0.18), w=Inches(1.0), size=22, color=TEAL, bold=True, font=HEAD)
        text(s, who, x=bx + Inches(0.22), y=y + Inches(0.62), w=Inches(2.4), size=11.5, color=WHITE, bold=True, font=HEAD)
        text(s, why, x=bx + Inches(0.22), y=y + Inches(0.98), w=Inches(2.4), size=8.5, color=MUTED, font=BODY, line=1.3)
    text(
        s,
        "The agents need no change at all. That is why the integration is a dependency rather than a fork, and why the first ten is ten messages rather than a market.",
        x=M,
        y=Inches(4.55),
        w=Inches(8.9),
        size=9,
        color=FAINT,
        font=BODY,
        line=1.35,
    )
    return s


def s11_users(p):
    s = slide(p)
    label(s, "Who uses it, and how")
    cols = [
        (
            "Owners",
            "Anyone who lets an agent spend: a person with a grocery agent, a company with a procurement agent, a developer paying for APIs.",
            "A cap they did not have to trust the agent to respect, a Stop button that is one transaction, and a ledger of what was allowed and what was refused.",
        ),
        (
            "Shops",
            "The party that today has no way to tell an authorised agent from a compromised one, and that carries the loss when it guesses wrong.",
            "A cheap refusal before they become a counterparty, and a signed receipt afterwards binding them to a story they cannot later change. One contract read per payment.",
        ),
        (
            "Agent builders",
            "Nothing. That is the point.",
            "An unmodified x402 client is governed, because the relationship is addressed by the accounts the payment already names. No SDK to adopt.",
        ),
    ]
    y = Inches(1.15)
    for i, (who, whom, gets) in enumerate(cols):
        bx = M + Inches(3.05) * i
        card(s, x=bx, y=y, w=Inches(2.8), h=Inches(3.0))
        text(s, who, x=bx + Inches(0.22), y=y + Inches(0.22), w=Inches(2.4), size=14, color=TEAL, bold=True, font=HEAD)
        text(s, whom, x=bx + Inches(0.22), y=y + Inches(0.72), w=Inches(2.4), size=9, color=WHITE, font=BODY, line=1.32)
        text(s, gets, x=bx + Inches(0.22), y=y + Inches(1.78), w=Inches(2.4), size=9, color=MUTED, font=BODY, line=1.32)
    text(
        s,
        "Realistically the first users are not consumers with grocery agents. They are developers paying for APIs with agents, and companies running procurement agents, where the cap is a control an auditor has to accept and “it is in the agent's config” is not an answer.",
        x=M,
        y=Inches(4.5),
        w=Inches(8.9),
        size=9,
        color=FAINT,
        font=BODY,
        line=1.35,
    )
    return s


def s12_roadmap(p):
    s = slide(p)
    label(s, "Roadmap  ·  testnet to mainnet")
    stages = [
        ("TODAY  ·  TESTNET", TEAL,
         "Contract 13270,0 live. Real consent anchor, real spends booked, an over-cap spend refused on chain, a lease renewed by a renewal key. 664 tests."),
        ("NEXT  ·  THE THREE GAPS", WHITE,
         "One transaction carrying an x402 settlement and a cap debit together. The watcher's registry event subscription. Verifier Service onboarding for a zero-knowledge consent session."),
        ("MAINNET", WHITE,
         "A verifiable build and a pinned module reference. The contract itself does not change: no admin key, no upgrade path, no money held, token-agnostic amounts, no fork of x402 to keep in step."),
    ]
    y = Inches(1.15)
    for name, colour, what in stages:
        bx = M + Inches(3.05) * stages.index((name, colour, what))
        text(s, name, x=bx, y=y, w=Inches(2.8), size=9.5, color=colour, bold=True, font=HEAD)
        rule(s, x=bx, y=y + Inches(0.26), w=Inches(2.8), color=RGBColor(0x3F, 0x3F, 0x46), thick=Inches(0.012))
        text(s, what, x=bx, y=y + Inches(0.45), w=Inches(2.8), size=9.5, color=MUTED, font=BODY, line=1.35)

    card(s, x=M, y=Inches(3.35), w=Inches(8.9), h=Inches(1.35))
    text(s, "THE ASK", x=Inches(0.8), y=Inches(3.55), w=Inches(3), size=9.5, color=TEAL, bold=True, font=HEAD)
    text(
        s,
        "Continued support past the hackathon, and two specific things from Concordium: the setAgentWallet\n"
        "signing form, and Verifier Service onboarding. Both are written up in the repository, with what we tried.",
        x=Inches(0.8),
        y=Inches(3.9),
        w=Inches(8.4),
        size=11,
        color=WHITE,
        font=BODY,
        line=1.35,
    )
    footer(s, "coin-concordium.vercel.app  ·  github.com/Demiladepy/Coin  ·  contract 13270,0 on Concordium testnet")
    return s


def main() -> None:
    p = deck()
    for build in (
        s01_cover, s02_title, s03_why_now, s03b_their_words, s04_team, s05_problem, s06_solution,
        s06b_works, s07_proof, s08_architecture, s09_why, s10_competition,
        s11_users, s11c_first_ten, s11b_owner, s12_roadmap,
    ):
        build(p)
    p.save(OUT)
    print(f"wrote {OUT} ({len(p.slides._sldIdLst)} slides)")


if __name__ == "__main__":
    main()
