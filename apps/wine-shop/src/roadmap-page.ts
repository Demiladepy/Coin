/**
 * # `/roadmap`
 *
 * Where this is and where it goes, as a road you travel rather than a list
 * you read.
 *
 * The honest version of a roadmap is uncomfortable to write, because half of
 * it is things that are not done. The move this page makes is to put the
 * finished work and the unfinished work on the same road, in the order they
 * happen, so a reader sees the distance instead of being told about it.
 * Everything behind the marker has a transaction hash; everything ahead of it
 * has a date.
 *
 * The motion does one job and is not decoration. The road is a single SVG
 * path that draws itself as you scroll, and the marker rides it with
 * `getPointAtLength`, so the reader's position in the page and the project's
 * position on the road are the same number. Stations light as the marker
 * reaches them, and their figures count up once, when they arrive.
 *
 * It degrades in the three ways that matter: with `prefers-reduced-motion`
 * everything is drawn in its finished state and nothing moves; with no
 * JavaScript the stops are plain sections in order; and under 900px the road
 * stops being sticky and becomes a rail beside the text, because a sticky
 * illustration on a phone is a stolen half-screen.
 */
import { CSS_SHARED } from "./landing.js";

const REPO = "https://github.com/Demiladepy/Coin";
const SCAN = "https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=";

interface Stop {
  readonly when: string;
  readonly tag: string;
  readonly title: string;
  readonly body: string;
  readonly state: "done" | "now" | "next";
  /** Counted up when the station lights. `[value, suffix, label]`. */
  readonly figures?: readonly (readonly [number, string, string])[];
  readonly proof?: { readonly label: string; readonly href: string };
  readonly bullets?: readonly string[];
}

const STOPS: readonly Stop[] = [
  {
    when: "Nov 2026",
    tag: "Week one",
    title: "The question nobody was asking",
    body:
      "x402 shipped and the ecosystem started building the payer's seatbelt: capped wallets, " +
      "scoped session keys, agent budgets. Every one of them puts the limit inside the " +
      "component most likely to be compromised. The tenth rule is the other half, and it lives " +
      "on the shop's side of the wire: is this agent allowed to be spending here at all?",
    state: "done",
    figures: [
      [9, "", "rules x402 checks"],
      [0, "", "that ask about the agent"],
    ],
  },
  {
    when: "2 Dec",
    tag: "Shipped",
    title: "The contract, with no admin key",
    body:
      "A relationship is an owner, an agent, a shop, a policy hash, a cap per period and a " +
      "lease. Only the owner revokes. The agent cannot call a single entrypoint, and there is a " +
      "test named for that claim because it is the claim everything else rests on.",
    state: "done",
    figures: [
      [12, "", "entrypoints"],
      [0, "", "admin keys"],
      [29, "", "tests against the real Wasm"],
    ],
    proof: {
      label: "contract 13270,0 on CCDScan",
      href:
        "https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract" +
        "&dcontractAddressIndex=13270&dcontractAddressSubIndex=0",
    },
  },
  {
    when: "6 Dec",
    tag: "Shipped",
    title: "Consent a stranger can check",
    body:
      "A verifier anchors a predicate-only record with REGISTER_DATA. The document the human " +
      "signed names that anchor; the contract stores the document's hash. Anyone holding only " +
      "the relationship id can walk contract to consent to record to a finalised identity " +
      "event, with no keys and nothing to ask us for.",
    state: "done",
    figures: [
      [4, "", "links in the chain"],
      [0, "", "keys needed to walk it"],
    ],
    proof: {
      label: "the anchor transaction",
      href: `${SCAN}46b90fec2a07469d14df2edadeb45df559f92511eac8f9e53b8c05a5b6456732`,
    },
  },
  {
    when: "9 Dec",
    tag: "Shipped",
    title: "The loop closed on chain",
    body:
      "An unmodified x402 client paid, Concordium's hosted facilitator settled it, and the shop " +
      "booked the spend against the cap in the same request. The opposite case is on chain too: " +
      "a spend the contract refused for being over the cap and correct in every other respect.",
    state: "done",
    figures: [
      [100, " CCD", "cap, before"],
      [82, " CCD", "remaining, after"],
      [1, "", "request, start to finish"],
    ],
    proof: {
      label: "the payment that moved the cap",
      href: `${SCAN}29819718371b8d27c60e9c5d65cb1130d2f6b43dc0c2915f69dd40a32a499f8e`,
    },
  },
  {
    when: "Today",
    tag: "You are here",
    title: "Everything above runs on testnet",
    body:
      "Twelve beats in a browser, each one request, each answer unedited and none of it cached. " +
      "Thirty-five written findings, including the one where our own bug let money move without " +
      "debiting the cap. Nothing on this page is a mock.",
    state: "now",
    figures: [
      [664, "", "tests, zero failures"],
      [12, "", "beats you can press"],
      [35, "", "findings written down"],
    ],
    proof: { label: "run the twelve beats", href: "/coin/console" },
  },
  {
    when: "Weeks 1-3",
    tag: "Next",
    title: "The three things testnet cannot prove",
    body:
      "Named in the README rather than buried, and each is a known piece of work rather than a " +
      "research problem.",
    state: "next",
    bullets: [
      "The watcher subscribes to registry events. Written and tested against a fake stream; it has never held a real subscription open for a week.",
      "Receipt keys move out of process memory into managed custody, with a published rotation history. A restart currently loses the signer.",
      "The consent anchor becomes a verifier's zero-knowledge session rather than one we write ourselves as the demo's verifier.",
    ],
  },
  {
    when: "Weeks 3-8",
    tag: "Next",
    title: "An audit, then mainnet",
    body:
      "The contract is small on purpose: one state map, six entrypoints, no upgrade key and no " +
      "admin. That is an audit measured in days rather than months, and the mainnet move is a " +
      "verifiable build and a deploy.",
    state: "next",
    bullets: [
      "External review of the contract and of the tenth rule's eight checks.",
      "Mainnet deploy, with the owner dashboard pointed at it.",
      "A stable-value asset for the cap, so a limit means the same thing next month.",
    ],
  },
  {
    when: "Month 2-4",
    tag: "Next",
    title: "The first ten shops",
    body:
      "There is no network to bootstrap. One shop adds one middleware to an x402 endpoint it " +
      "already runs and gets value that day, from its own relationships, with nobody else " +
      "participating. The agents calling it need no change at all.",
    state: "next",
    figures: [
      [1, "", "middleware to adopt"],
      [0, "", "lines the agent changes"],
      [10, "", "messages, not a market"],
    ],
    bullets: [
      "An npm package and one page of docs, so adoption is a dependency rather than a fork.",
      "API sellers already on x402 first: they can see, in their own logs, requests they were paid for and would not have served.",
      "A hosted verifier, so an owner proves they are a real human once rather than once per shop.",
    ],
  },
];

/**
 * The case for this being the right thing to build, in other people's words.
 *
 * Every line is something published outside this project, with the link next
 * to it, because a founder's claim that the timing is right is worth nothing
 * and a protocol's own roadmap saying the same thing is worth a lot. Checked
 * on 9 December 2026.
 */
const EVIDENCE: readonly {
  readonly stat: string;
  readonly said: string;
  readonly who: string;
  readonly href: string;
}[] = [
  {
    stat: "The gap, in their words",
    said:
      "Concordium's own October update draws the line in two: a spending limit says what an " +
      "agent may spend, and the badge says who stands behind it. Neither asks what the agent " +
      "may do, at which shop, or who can stop it mid-flight. That is the tenth rule.",
    who: "Concordium, Agent Registry update, 20 October 2026",
    href: "https://www.concordium.com/article/agent-registry-update-october-2026",
  },
  {
    stat: "Already on their roadmap",
    said:
      "The same update names agent-assisted Verify & Pay, where an agent proves it is " +
      "authorised and settles in one step, as work still to come. Coin is that, built today " +
      "on what already ships, as an extension rather than a protocol change.",
    who: "Concordium roadmap, alongside Protocol-Level Locks targeted 27 January 2027",
    href: "https://www.concordium.com/roadmap",
  },
  {
    stat: "3,828 agents",
    said:
      "Registered agents on Concordium mainnet as of 20 October 2026, up from 1,131 in July, " +
      "against 614,472 agent transactions. Six platforms read the registry before they trust " +
      "an agent. This is not a market waiting to exist.",
    who: "Concordium, Agent Registry update, 20 October 2026",
    href: "https://www.concordium.com/article/agent-registry-update-october-2026",
  },
  {
    stat: "8.13M payments",
    said:
      "x402 payments settled through verified facilitators in November 2026, up 94 per cent on " +
      "October, and 98 per cent of them under ten cents. Micropayments at that rate are exactly " +
      "where a per-transaction human approval stops being possible.",
    who: "Paymentscan, x402 payments by facilitator",
    href: "https://paymentscan.xyz/agentic/x402",
  },
  {
    stat: "Merged upstream",
    said:
      "@x402/concordium went into the official x402 repository on 26 June 2026, with client, " +
      "server and facilitator. Coin is built against that package rather than around it, which " +
      "is why an unmodified x402 client works on the first try.",
    who: "x402 Foundation repository, pull request 2390",
    href: "https://github.com/x402-foundation/x402/pull/2390",
  },
];

const PEOPLE: readonly (readonly [string, string, string])[] = [
  [
    "The owner",
    "A person whose agent buys things",
    "Signs one document, gets a page with every agent on it and a Stop button that is a " +
      "transaction. They never hold a session key, and never have to trust a shop to honour a limit.",
  ],
  [
    "The shop",
    "Anyone already taking x402",
    "Adds one middleware. Gains the ability to refuse a request that was paid for correctly and " +
      "should not have been made, which today they have no way to even ask about.",
  ],
  [
    "The agent builder",
    "Does nothing at all",
    "This is the point. Coin lives on the shop's side of the wire, so an unmodified x402 client " +
      "works against it on the first try and a compromised one still cannot exceed its leash.",
  ],
];

/**
 * The road.
 *
 * One cubic path down a 420 by 1500 box, leaning left and right so the marker
 * has something to do. The station coordinates are not hand-placed: the script
 * asks the path where its own fractions are, so editing the curve cannot leave
 * a dot floating beside it.
 */
const ROAD =
  "M 210 26 C 58 26, 58 262, 210 262 C 362 262, 362 498, 210 498 " +
  "C 58 498, 58 734, 210 734";

export function renderRoadmapPage(): string {
  const stations = STOPS.map(
    (_, i) => `<circle class="st st--${STOPS[i]?.state ?? "next"}" data-station="${i}" r="9"></circle>`,
  ).join("");

  const stops = STOPS.map((s, i) => {
    const figures =
      s.figures === undefined
        ? ""
        : `<div class="figs">${s.figures
            .map(
              ([n, suffix, label]) =>
                `<div class="fig"><span class="fig__n" data-to="${n}" data-suffix="${suffix}">0${suffix}</span><span class="fig__l">${label}</span></div>`,
            )
            .join("")}</div>`;
    const bullets =
      s.bullets === undefined
        ? ""
        : `<ul class="stop__list">${s.bullets.map((b) => `<li>${b}</li>`).join("")}</ul>`;
    const proof =
      s.proof === undefined
        ? ""
        : `<a class="stop__proof" href="${s.proof.href}">${s.proof.label}<span aria-hidden="true"> &rarr;</span></a>`;
    return `
    <li class="stop stop--${s.state}" data-stop="${i}">
      <p class="stop__tag"><span class="stop__when">${s.tag}</span>${s.when}</p>
      <h3>${s.title}</h3>
      <p class="stop__text">${s.body}</p>
      ${figures}${bullets}${proof}
    </li>`;
  }).join("");

  const evidence = EVIDENCE.map(
    (e) => `
    <li class="ev">
      <p class="ev__stat">${e.stat}</p>
      <p class="ev__said">${e.said}</p>
      <a class="ev__who" href="${e.href}">${e.who}<span aria-hidden="true"> &rarr;</span></a>
    </li>`,
  ).join("");

  const people = PEOPLE.map(
    ([who, what, how]) => `
    <div class="who">
      <p class="who__tag">${what}</p>
      <h3>${who}</h3>
      <p class="who__text">${how}</p>
    </div>`,
  ).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Coin: testnet to mainnet</title>
<meta name="description" content="Where Coin is, what it has already proved on Concordium testnet, and the dated work between here and mainnet. Everything behind the marker has a transaction hash.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>${CSS_SHARED}
.road{padding-block:64px 0}
.road__head{max-width:760px}
.road__head h1{font-size:clamp(2.25rem,5.4vw,3.5rem)}
.road__meter{display:flex;align-items:baseline;gap:12px;margin-block-start:32px;
  font-family:var(--mono);font-size:0.8125rem;color:var(--steel)}
.road__bar{position:relative;flex:1;max-inline-size:280px;block-size:3px;
  background:var(--cloud);border-radius:999px;overflow:hidden}
.road__bar span{position:absolute;inset-block:0;inset-inline-start:0;
  inline-size:var(--p,0%);background:var(--teal)}

/* The stage: the road on the left, sticky, and the stops scrolling past it. */
.journey{display:grid;grid-template-columns:clamp(300px,30vw,420px) minmax(0,1fr);gap:56px;
  margin-block-start:56px;padding-block-end:80px}
.stage{position:sticky;inset-block-start:88px;block-size:min(78vh,760px);
  display:flex;align-items:center;justify-content:center}
.stage svg{inline-size:100%;block-size:100%;overflow:visible}
.road__line{fill:none;stroke:var(--cloud);stroke-width:3;stroke-linecap:round}
.road__done{fill:none;stroke:var(--teal);stroke-width:3;stroke-linecap:round}
.st{fill:var(--canvas);stroke:var(--cloud);stroke-width:3;
  transition:fill 420ms ease,stroke 420ms ease,r 420ms cubic-bezier(.2,1.4,.4,1)}
.st.is-on{fill:var(--teal);stroke:var(--teal)}
.st--now.is-on{fill:var(--paper);stroke:var(--teal)}
.halo{fill:none;stroke:var(--teal);stroke-width:2;opacity:0}
.rider{fill:var(--teal);stroke:var(--canvas);stroke-width:5}
.rider__ring{fill:none;stroke:var(--teal);stroke-width:2;opacity:0.32}
.stage__pct{font-family:var(--mono);font-size:0.75rem;fill:var(--steel)}

.stops{list-style:none;margin:0;padding:0}
.stop{padding-block:calc(min(78vh,760px) * 0.16) 0;max-inline-size:620px;
  opacity:0.26;transform:translateY(12px);
  transition:opacity 520ms ease,transform 520ms ease}
.stop:first-child{padding-block-start:4px}
.stop.is-on{opacity:1;transform:none}
.stop__tag{margin:0 0 10px;font-size:0.75rem;font-weight:500;letter-spacing:0.08em;
  text-transform:uppercase;color:var(--steel)}
.stop__when{display:inline-block;margin-inline-end:10px;padding:2px 9px;border-radius:999px;
  background:var(--mist);color:var(--steel);letter-spacing:0.06em}
.stop--done .stop__when{background:var(--ok-soft);color:var(--ok)}
.stop--now .stop__when{background:var(--teal);color:var(--paper)}
.stop h3{font-size:clamp(1.5rem,2.6vw,1.875rem);letter-spacing:-0.028em}
.stop__text{margin:12px 0 0;color:var(--steel);font-size:1.0625rem;line-height:1.62}
.figs{display:flex;flex-wrap:wrap;gap:36px;margin-block-start:26px}
.fig__n{display:block;font-family:var(--display);font-weight:600;font-size:1.875rem;
  letter-spacing:-0.03em;font-variant-numeric:tabular-nums}
.stop--done .fig__n,.stop--now .fig__n{color:var(--teal)}
.fig__l{display:block;font-size:0.8125rem;color:var(--fog);margin-block-start:5px}
.stop__list{margin:22px 0 0;padding-inline-start:0;list-style:none;
  border-block-start:1px solid var(--mist)}
.stop__list li{padding:13px 0 13px 24px;border-block-end:1px solid var(--mist);
  color:var(--steel);font-size:0.9375rem;position:relative;line-height:1.55}
.stop__list li::before{content:"";position:absolute;inset-inline-start:0;inset-block-start:20px;
  inline-size:7px;block-size:7px;border-radius:999px;border:1.5px solid var(--cloud)}
.stop__proof{display:inline-flex;align-items:center;margin-block-start:20px;font-size:0.875rem;
  font-weight:500;color:var(--teal);text-decoration:none;padding:7px 13px;border-radius:999px;
  border:1px solid var(--cloud);background:var(--paper)}
.stop__proof:hover{border-color:var(--teal)}

.ev-wrap{margin-block-start:92px}
.evs{list-style:none;margin:36px 0 0;padding:0;display:grid;gap:1px;background:var(--cloud);
  border:1px solid var(--cloud);border-radius:16px;overflow:hidden}
.ev{background:var(--paper);padding:28px 30px;display:grid;
  grid-template-columns:minmax(0,230px) minmax(0,1fr);gap:32px;align-items:start}
.ev__stat{margin:0;font-family:var(--display);font-weight:600;font-size:1.25rem;
  letter-spacing:-0.025em;color:var(--teal)}
.ev__said{margin:0;color:var(--steel);font-size:1rem;line-height:1.62}
.ev__who{display:inline-block;margin-block-start:12px;font-size:0.8125rem;color:var(--fog);
  text-decoration:none;font-family:var(--mono)}
.ev__who:hover{color:var(--ink)}
@media (max-width:720px){.ev{grid-template-columns:1fr;gap:12px}}
.who-grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));
  margin-block-start:36px}
.who{background:var(--paper);border:1px solid var(--cloud);border-radius:14px;padding:26px}
.who__tag{margin:0 0 10px;font-size:0.75rem;font-weight:500;letter-spacing:0.07em;
  text-transform:uppercase;color:var(--teal)}
.who h3{font-size:1.1875rem;letter-spacing:-0.02em}
.who__text{margin:10px 0 0;color:var(--steel);font-size:0.9375rem;line-height:1.6}

.ask{margin-block:88px 96px;background:var(--ink);color:var(--paper);border-radius:18px;
  padding:52px 46px}
.ask h2{font-size:clamp(1.75rem,3.6vw,2.5rem);letter-spacing:-0.03em;max-width:19ch}
.ask p{color:var(--fog);max-width:58ch;margin:18px 0 0;font-size:1.0625rem;line-height:1.62}
.ask__cta{display:flex;gap:12px;flex-wrap:wrap;margin-block-start:30px}

@media (max-width:900px){
  .journey{grid-template-columns:1fr;gap:0}
  .stage{display:none}
  .stop{padding-block-start:44px;opacity:1;transform:none;
    border-inline-start:2px solid var(--cloud);padding-inline-start:24px}
  .stop--done{border-color:var(--teal)}
}
@media (prefers-reduced-motion:reduce){
  .stop{opacity:1;transform:none;transition:none}
  .st{transition:none}
}
</style>
</head>
<body>

<header class="nav">
  <div class="wrap nav__in">
    <a class="logo" href="/"><span class="logo__mark"></span>Coin</a>
    <nav class="nav__links">
      <a href="/#how">How it works</a>
      <a href="/#proof">Proof</a>
      <a href="/deck">Deck</a>
      <a href="${REPO}">Source</a>
    </nav>
    <a class="btn btn--primary" href="/coin/console">Run the demo</a>
  </div>
</header>

<main class="wrap road">
  <div class="road__head">
    <p class="eyebrow">Testnet to mainnet</p>
    <h1>Everything behind the marker has a hash.<br>Everything ahead of it has a date.</h1>
    <p class="lede">A roadmap is only worth reading if the finished half can be checked. Every
      stop below that says shipped links to a transaction on a public explorer or to a page you
      can press yourself. The rest is dated, scoped and short.</p>
    <p class="road__meter"><span id="pct">0%</span> of the road
      <span class="road__bar"><span id="bar"></span></span></p>
  </div>

  <div class="journey">
    <div class="stage" aria-hidden="true">
      <svg id="svg" viewBox="0 0 420 760" preserveAspectRatio="xMidYMid meet">
        <path id="line" class="road__line" d="${ROAD}"></path>
        <path id="done" class="road__done" d="${ROAD}"></path>
        <g id="stations">${stations}</g>
        <circle id="halo" class="halo" r="9"></circle>
        <circle id="ring" class="rider__ring" r="20"></circle>
        <circle id="rider" class="rider" r="11"></circle>
      </svg>
    </div>
    <ol class="stops" id="stops">${stops}</ol>
  </div>

  <section class="ev-wrap">
    <p class="eyebrow">Why now, and not us saying it</p>
    <h2 style="font-size:clamp(1.75rem,4vw,2.5rem);letter-spacing:-0.03em;max-width:21ch">The
      people who built the rails have already named the gap.</h2>
    <ol class="evs">${evidence}</ol>
  </section>

  <section>
    <p class="eyebrow">Who this is for</p>
    <h2 style="font-size:clamp(1.75rem,4vw,2.5rem);letter-spacing:-0.03em">Three people, and
      one of them does nothing.</h2>
    <div class="who-grid">${people}</div>
  </section>

  <section class="ask">
    <p class="eyebrow eyebrow--inv">The ask</p>
    <h2>An audit, and an introduction to one agent platform.</h2>
    <p>The contract is small enough to review in days and there is no upgrade key to argue
      about. After that, what this needs is not funding so much as the first shop: one x402
      endpoint whose operator wants to be able to refuse a request that was paid for correctly.
      Everything else is already written.</p>
    <div class="ask__cta">
      <a class="btn btn--primary btn--lg" href="/coin/console">Run the twelve beats</a>
      <a class="btn btn--ghost btn--lg" href="${REPO}">Read the source</a>
    </div>
  </section>
</main>

<script>
(function(){
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var line = document.getElementById('line');
  var done = document.getElementById('done');
  var rider = document.getElementById('rider');
  var ring = document.getElementById('ring');
  var halo = document.getElementById('halo');
  var stage = document.querySelector('.stage');
  var journey = document.querySelector('.journey');
  var items = Array.prototype.slice.call(document.querySelectorAll('.stop'));
  var dots = Array.prototype.slice.call(document.querySelectorAll('.st'));
  var pct = document.getElementById('pct');
  var bar = document.getElementById('bar');
  if (!line || !journey) return;

  var L = line.getTotalLength();
  done.style.strokeDasharray = L + ' ' + L;
  done.style.strokeDashoffset = L;

  // The stations are asked where they are rather than being placed by hand,
  // so editing the curve cannot leave a dot floating beside the road.
  var marks = dots.map(function(dot, i){
    var at = dots.length < 2 ? 0 : i / (dots.length - 1);
    var p = line.getPointAtLength(L * at);
    dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y);
    return at;
  });

  function countUp(el){
    if (el.dataset.ran) return;
    el.dataset.ran = '1';
    var to = parseFloat(el.dataset.to) || 0;
    var suffix = el.dataset.suffix || '';
    if (reduce || to === 0) { el.textContent = to + suffix; return; }
    var started = null, ms = 700;
    function step(now){
      if (started === null) started = now;
      var t = Math.min(1, (now - started) / ms);
      // Ease out, so the number settles rather than stopping dead.
      var v = Math.round(to * (1 - Math.pow(1 - t, 3)));
      el.textContent = v + suffix;
      if (t < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function light(i, on){
    var dot = dots[i];
    if (!dot) return;
    dot.classList.toggle('is-on', on);
    dot.setAttribute('r', on ? 11 : 9);
  }

  var seen = new IntersectionObserver(function(entries){
    entries.forEach(function(e){
      var i = Number(e.target.getAttribute('data-stop'));
      if (e.isIntersecting) {
        e.target.classList.add('is-on');
        light(i, true);
        Array.prototype.forEach.call(e.target.querySelectorAll('.fig__n'), countUp);
      }
    });
  }, { rootMargin: '0px 0px -38% 0px', threshold: 0.01 });
  items.forEach(function(el){ seen.observe(el); });

  var ticking = false;
  function place(){
    ticking = false;
    var box = journey.getBoundingClientRect();
    var h = stage ? stage.getBoundingClientRect().height : window.innerHeight;
    // Progress is how far the sticky stage has travelled through the journey,
    // which is exactly the fraction of the road behind the marker.
    var span = Math.max(box.height - h, 1);
    var p = Math.min(Math.max(-box.top + 88, 0), span) / span;
    done.style.strokeDashoffset = L * (1 - p);
    var at = line.getPointAtLength(L * p);
    rider.setAttribute('cx', at.x); rider.setAttribute('cy', at.y);
    ring.setAttribute('cx', at.x); ring.setAttribute('cy', at.y);
    // The halo sits on whichever station the marker is nearest, which is how
    // a reader tells "I am at this stop" from "I am between two".
    var near = 0;
    for (var i = 0; i < marks.length; i++) {
      if (Math.abs(marks[i] - p) < Math.abs(marks[near] - p)) near = i;
    }
    var close = Math.abs(marks[near] - p) < 0.045;
    var np = line.getPointAtLength(L * marks[near]);
    halo.setAttribute('cx', np.x); halo.setAttribute('cy', np.y);
    halo.setAttribute('r', close ? 18 : 9);
    halo.style.opacity = close ? 0.55 : 0;
    var shown = Math.round(p * 100);
    pct.textContent = shown + '%';
    bar.style.width = shown + '%';
  }
  function onScroll(){ if (!ticking) { ticking = true; requestAnimationFrame(place); } }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  place();
})();
</script>
</body>
</html>`;
}
