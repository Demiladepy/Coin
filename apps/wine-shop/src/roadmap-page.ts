/**
 * # `/roadmap`
 *
 * Where this is, and where it goes, as a road rather than as a list.
 *
 * The honest version of a roadmap is uncomfortable to write, because half of
 * it is things that are not done. The move this page makes is to put the
 * finished work and the unfinished work on the same line, in the order they
 * actually happen, so a reader can see the distance rather than being told
 * about it. Everything behind the marker has a transaction hash or a command;
 * everything in front of it is dated and costed.
 *
 * The motion is scroll-driven and does one job: the marker's position on the
 * road is the reader's position in the page, so "how far in am I" and "how far
 * along is the project" are the same question. There is no autoplay, no
 * parallax and no easing on anything a reader is trying to read, and the whole
 * thing turns itself off under `prefers-reduced-motion`.
 */
import { CSS_SHARED } from "./landing.js";

const REPO = "https://github.com/Demiladepy/Coin";

interface Stop {
  /** The marker on the road. Kept to two or three words. */
  readonly tag: string;
  readonly when: string;
  readonly title: string;
  readonly body: string;
  /** "done" draws a filled stop, "now" a ringed one, "next" a hollow one. */
  readonly state: "done" | "now" | "next";
  /** What a reader can check, for anything claimed as done. */
  readonly proof?: { readonly label: string; readonly href: string };
  readonly bullets?: readonly string[];
}

const STOPS: readonly Stop[] = [
  {
    tag: "Nov 2026",
    when: "Week one",
    title: "The question nobody was asking",
    body:
      "x402 shipped and the whole ecosystem started building the payer's seatbelt: " +
      "capped wallets, scoped session keys, agent budgets. Every one of them puts the " +
      "limit inside the component most likely to be compromised. The tenth rule is the " +
      "other half: the shop asks the chain whether this agent was allowed to be spending at all.",
    state: "done",
  },
  {
    tag: "2 Dec",
    when: "Shipped",
    title: "The contract, with no admin key",
    body:
      "A relationship is an owner, an agent, a shop, a policy hash, a cap per period and a " +
      "lease. Only the owner revokes. The agent cannot call a single entrypoint, and there is " +
      "a test named for that claim because it is the claim everything else rests on.",
    state: "done",
    proof: { label: "contract 13270,0 on CCDScan", href: "https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=13270&dcontractAddressSubIndex=0" },
  },
  {
    tag: "6 Dec",
    when: "Shipped",
    title: "Consent a stranger can check",
    body:
      "A verifier anchors a predicate-only record with REGISTER_DATA. The document the human " +
      "signed names that anchor; the contract stores the document's hash. Anyone holding only " +
      "the relationship id can walk contract to consent to record to a finalised identity event, " +
      "with no keys and nothing to ask us for.",
    state: "done",
    proof: { label: "the anchor transaction", href: "https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=46b90fec2a07469d14df2edadeb45df559f92511eac8f9e53b8c05a5b6456732" },
  },
  {
    tag: "9 Dec",
    when: "Shipped",
    title: "The loop closed on chain",
    body:
      "An unmodified x402 client paid, Concordium's hosted facilitator settled it, and the shop " +
      "booked the spend against the cap in the same request. Remaining went 100 to 82 CCD and " +
      "settled_count 0 to 1, read back from the contract. The opposite case is on chain too: a " +
      "spend the contract refused for being over the cap and correct in every other respect.",
    state: "done",
    proof: { label: "the payment, and the refusal", href: "https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=29819718371b8d27c60e9c5d65cb1130d2f6b43dc0c2915f69dd40a32a499f8e" },
  },
  {
    tag: "You are here",
    when: "Today",
    title: "Everything above runs on testnet",
    body:
      "Twelve beats in a browser, each one request, each answer unedited. 664 tests across " +
      "sixteen projects. Thirty-five written findings, including the one where our own bug let " +
      "money move without debiting the cap. Nothing on this page is a mock.",
    state: "now",
    proof: { label: "run the twelve beats", href: "/coin/console" },
  },
  {
    tag: "Weeks 1-3",
    when: "Next",
    title: "The three things testnet cannot prove",
    body:
      "Named in the README rather than buried, and each is a known piece of work, not a research " +
      "problem.",
    state: "next",
    bullets: [
      "The watcher subscribes to registry events. Written and tested against a fake; it has never held a real subscription open for a week.",
      "Receipt keys move out of process memory into a KMS. A restart currently loses the signer, which is fine for a demo and not for a shop.",
      "The consent anchor becomes a verifier's signed assertion rather than one we write ourselves as the demo's verifier.",
    ],
  },
  {
    tag: "Weeks 3-8",
    when: "Next",
    title: "An audit, then mainnet",
    body:
      "The contract is small on purpose: one state map, six entrypoints, no upgrade key and no " +
      "admin. That is an audit measured in days rather than months. Mainnet deployment follows " +
      "the audit, with the same relationship shape and real CCD.",
    state: "next",
    bullets: [
      "External review of the contract and the tenth rule's eight checks.",
      "Mainnet deploy, and the owner dashboard pointed at it.",
      "A stable-value asset for the cap, so a limit means the same thing next month.",
    ],
  },
  {
    tag: "Month 2-4",
    when: "Next",
    title: "The first ten shops",
    body:
      "Coin is a resource-server extension, so a shop adopts it by adding a middleware to an x402 " +
      "endpoint it already runs. That is the whole integration, and it is where the first users " +
      "come from.",
    state: "next",
    bullets: [
      "An npm package and one page of docs, so the integration is a dependency rather than a fork.",
      "Agent platforms first: the shops already taking x402 are the only ones who feel this problem today.",
      "A hosted verifier, so an owner proves they are a real human once rather than per shop.",
    ],
  },
];

const PEOPLE: readonly (readonly [string, string, string])[] = [
  [
    "The owner",
    "A person whose agent buys things",
    "Signs one document, gets a page with every agent on it and a Stop button that is a transaction. " +
      "They never hold a session key, and they never trust a shop to honour a limit.",
  ],
  [
    "The shop",
    "Anyone already taking x402",
    "Adds one middleware. Gains the ability to refuse a request that is paid for correctly and " +
      "should not have been made, which today they have no way to even ask about.",
  ],
  [
    "The agent builder",
    "Does nothing at all",
    "This is the point. Coin lives on the shop's side of the wire, so an unmodified x402 client " +
      "works against it on the first try and a compromised one still cannot exceed its leash.",
  ],
];

export function renderRoadmapPage(): string {
  const stops = STOPS.map(
    (s, i) => `
  <li class="stop stop--${s.state}" data-stop="${i}">
    <div class="stop__rail"><span class="stop__dot"></span></div>
    <div class="stop__body">
      <p class="stop__tag"><span class="stop__when">${s.when}</span>${s.tag}</p>
      <h3>${s.title}</h3>
      <p class="stop__text">${s.body}</p>
      ${
        s.bullets === undefined
          ? ""
          : `<ul class="stop__list">${s.bullets.map((b) => `<li>${b}</li>`).join("")}</ul>`
      }
      ${
        s.proof === undefined
          ? ""
          : `<a class="stop__proof" href="${s.proof.href}">${s.proof.label}<span aria-hidden="true"> &rarr;</span></a>`
      }
    </div>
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
<meta name="description" content="Where Coin is, what it has already proved on Concordium testnet, and the dated work between here and mainnet.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>${CSS_SHARED}
.road{position:relative;padding-block:64px 96px}
.road__head{max-width:720px}
.road__head h1{font-size:clamp(2.25rem,5.4vw,3.5rem)}

/* The road itself. One column on a phone, two from 860px up, and the rail
   lives between them so the marker has somewhere to ride. */
.stops{list-style:none;margin:56px 0 0;padding:0;position:relative}
.stops::before{content:"";position:absolute;inset-block:14px 0;inset-inline-start:7px;
  inline-size:2px;background:var(--cloud)}
/* The part of the road already travelled, drawn over the grey one. */
.stops::after{content:"";position:absolute;inset-block-start:14px;inset-inline-start:7px;
  inline-size:2px;block-size:var(--travelled,0px);background:var(--teal);
  transition:block-size 90ms linear}
.stop{position:relative;display:grid;grid-template-columns:16px 1fr;gap:28px;
  padding-block-end:52px;opacity:0.34;transform:translateY(10px);
  transition:opacity 420ms ease,transform 420ms ease}
.stop.is-on{opacity:1;transform:none}
.stop__rail{position:relative;inline-size:16px}
.stop__dot{position:absolute;inset-block-start:12px;inset-inline-start:0;
  inline-size:16px;block-size:16px;border-radius:999px;background:var(--canvas);
  border:2px solid var(--cloud);z-index:1}
.stop--done .stop__dot{background:var(--teal);border-color:var(--teal)}
.stop--now .stop__dot{background:var(--paper);border-color:var(--teal);
  box-shadow:0 0 0 6px rgba(1,157,145,0.16)}
.stop__body{max-width:680px}
.stop__tag{margin:0 0 8px;font-size:0.75rem;font-weight:500;letter-spacing:0.08em;
  text-transform:uppercase;color:var(--steel)}
.stop__when{display:inline-block;margin-inline-end:10px;padding:2px 8px;border-radius:999px;
  background:var(--mist);color:var(--steel);letter-spacing:0.06em}
.stop--done .stop__when{background:var(--ok-soft);color:var(--ok)}
.stop--now .stop__when{background:var(--teal);color:var(--paper)}
.stop h3{font-size:1.5rem;letter-spacing:-0.025em}
.stop__text{margin:10px 0 0;color:var(--steel);font-size:1.0625rem;line-height:1.6}
.stop__list{margin:16px 0 0;padding-inline-start:0;list-style:none;
  border-block-start:1px solid var(--mist)}
.stop__list li{padding:12px 0 12px 22px;border-block-end:1px solid var(--mist);
  color:var(--steel);font-size:0.9375rem;position:relative}
.stop__list li::before{content:"";position:absolute;inset-inline-start:0;inset-block-start:19px;
  inline-size:7px;block-size:7px;border-radius:999px;border:1.5px solid var(--cloud)}
.stop__proof{display:inline-block;margin-block-start:16px;font-size:0.875rem;font-weight:500;
  color:var(--teal);text-decoration:none}
.stop__proof:hover{text-decoration:underline}

/* The marker. It rides the rail and carries the percentage, so the reader's
   place in the page and the project's place on the road are one number. */
.rider{position:fixed;inset-block-start:50%;z-index:15;display:flex;align-items:center;gap:10px;
  pointer-events:none;transform:translateY(-50%);opacity:0;transition:opacity 260ms ease}
.rider.is-on{opacity:1}
.rider__coin{inline-size:30px;block-size:30px;border-radius:999px;background:var(--teal);
  border:4px solid var(--canvas);box-shadow:0 2px 14px rgba(1,157,145,0.45)}
.rider__pct{font-family:var(--mono);font-size:0.75rem;color:var(--steel);
  background:var(--paper);border:1px solid var(--cloud);border-radius:999px;padding:3px 9px}

.who-grid{display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));
  margin-block-start:36px}
.who{background:var(--paper);border:1px solid var(--cloud);border-radius:14px;padding:24px}
.who__tag{margin:0 0 10px;font-size:0.75rem;font-weight:500;letter-spacing:0.07em;
  text-transform:uppercase;color:var(--teal)}
.who h3{font-size:1.1875rem;letter-spacing:-0.02em}
.who__text{margin:10px 0 0;color:var(--steel);font-size:0.9375rem;line-height:1.6}

.ask{margin-block-start:88px;background:var(--ink);color:var(--paper);border-radius:18px;
  padding:48px 44px}
.ask h2{font-size:clamp(1.75rem,3.6vw,2.5rem);letter-spacing:-0.03em;max-width:18ch}
.ask p{color:var(--fog);max-width:58ch;margin:16px 0 0;font-size:1.0625rem;line-height:1.6}
.ask__cta{display:flex;gap:12px;flex-wrap:wrap;margin-block-start:28px}

@media (prefers-reduced-motion:reduce){
  .stop{opacity:1;transform:none;transition:none}
  .rider{display:none}
  .stops::after{transition:none}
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

<div class="rider" id="rider" aria-hidden="true">
  <span class="rider__coin"></span><span class="rider__pct" id="pct">0%</span>
</div>

<main class="wrap road">
  <div class="road__head">
    <p class="eyebrow">Testnet to mainnet</p>
    <h1>Everything behind the marker has a hash.<br>Everything ahead of it has a date.</h1>
    <p class="lede">A roadmap is only worth reading if the finished half can be checked.
      Every stop below that says shipped links to a transaction on a public explorer or to a
      page you can press yourself. The rest is dated, scoped, and short.</p>
  </div>

  <ol class="stops" id="stops">${stops}</ol>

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
      about. After that, what this needs is not funding so much as the first shop: one
      x402 endpoint whose operator wants to be able to refuse a request that was paid for
      correctly. Everything else is already written.</p>
    <div class="ask__cta">
      <a class="btn btn--primary btn--lg" href="/coin/console">Run the twelve beats</a>
      <a class="btn btn--ghost btn--lg" href="${REPO}">Read the source</a>
    </div>
  </section>
</main>

<script>
(function(){
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var stops = document.getElementById('stops');
  var rider = document.getElementById('rider');
  var pct = document.getElementById('pct');
  var items = Array.prototype.slice.call(document.querySelectorAll('.stop'));
  if (!stops || !rider) return;
  if (reduce.matches) { items.forEach(function(el){ el.classList.add('is-on'); }); return; }

  // A stop lights up when it reaches the middle of the window, which is where
  // a reader's eye already is. IntersectionObserver with a bottom-heavy root
  // margin does this without a scroll handler per element.
  var seen = new IntersectionObserver(function(entries){
    entries.forEach(function(e){ if (e.isIntersecting) { e.target.classList.add('is-on'); } });
  }, { rootMargin: '0px 0px -42% 0px', threshold: 0.01 });
  items.forEach(function(el){ seen.observe(el); });

  var ticking = false;
  function place(){
    ticking = false;
    var box = stops.getBoundingClientRect();
    var mid = window.innerHeight / 2;
    // How far down the road the middle of the window has reached, clamped so
    // the marker never leaves the rail it is supposed to be riding.
    var along = Math.min(Math.max(mid - box.top, 0), box.height);
    stops.style.setProperty('--travelled', along + 'px');
    var on = box.top < mid && box.bottom > mid;
    rider.classList.toggle('is-on', on);
    if (on) {
      rider.style.left = (box.left + 7 - 15) + 'px';
      pct.textContent = Math.round((along / Math.max(box.height, 1)) * 100) + '%';
    }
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
