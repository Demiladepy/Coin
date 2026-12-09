/**
 * # The landing page
 *
 * What `/` was before this file: a merchant's dashboard for a shop called
 * `vinoteca.example`. Which is correct, and tells a first-time reader nothing
 * about what the project is, what it is called, or why they should keep
 * reading. The dashboard is still there, at `/shop`, where it belongs: it is
 * one of three surfaces, not the front door.
 *
 * This page has one job: a stranger arrives knowing nothing, and ninety
 * seconds later can say what Coin is, see that it is real, and press a button
 * that proves it. Everything on it is either a live read from the contract or
 * a link to a public explorer. There is no screenshot of a thing, there is
 * the thing.
 *
 * The visual system is deliberately not the dashboard's. A dashboard is dense
 * because density is information; a landing page is spacious because the
 * reader has not agreed to concentrate yet.
 */
import { CATALOGUE, type ShopIdentity } from "./catalogue.js";
import { esc } from "./page.js";

export interface LandingModel {
  readonly shop: ShopIdentity;
  readonly contractAddress: string | null;
  readonly relationshipId: string | null;
  readonly agent: string | null;
  readonly owner: string | null;
  /** Transaction hashes from docs/LIVE.json, so every claim here has a link. */
  readonly tx: Readonly<Record<string, string>>;
  readonly live: boolean;
}

const CCDSCAN = "https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=";
const REPO = "https://github.com/Demiladepy/Coin";

/**
 * The ten rules, as the page shows them.
 *
 * Nine of them are x402's and are listed by name rather than summarised,
 * because the whole argument is that Coin does not touch them. The tenth is
 * expanded into the eight questions it actually asks.
 */
const NINE = [
  "version", "sender", "sponsor", "destination", "amount",
  "asset", "expiry", "signature", "payload",
];

interface Step {
  readonly k: string;
  readonly title: string;
  readonly body: string;
  /** The one thing a reader can open to check this step. */
  readonly check: { readonly label: string; readonly href: string } | null;
}

function steps(m: LandingModel): readonly Step[] {
  const tx = (name: string): string => m.tx[name] ?? "";
  return [
    {
      k: "1",
      title: "A human writes the sentence",
      body: "Sixty CCD a month at this shop, groceries and wine only. It goes in a terms document with the accounts, the token, the period, the lease length and a Cedar policy. The document is hashed, and that hash is what the chain will remember. Edit one word and it stops matching.",
      check: { label: "The terms, and their hash", href: `${REPO}/blob/main/docs/terms.json` },
    },
    {
      k: "2",
      title: "A verifier says they are a real, eligible human",
      body: "Written on chain with REGISTER_DATA: predicate names only. No name, no date of birth, no attribute values. The consent the owner signed names that record, and the contract stores the consent's hash.",
      check: tx("consentAnchorTx") === "" ? null : { label: "The consent anchor, on chain", href: CCDSCAN + tx("consentAnchorTx") },
    },
    {
      k: "3",
      title: "The relationship goes on chain",
      body: "The owner creates it, the shop accepts it. No admin key, no upgrade entrypoint, no money held, and the agent cannot call a single entrypoint. There is a contract test named agent_key_is_rejected_on_every_entrypoint, because that is the claim everything else rests on.",
      check: tx("create") === "" ? null : { label: "The relationship being created", href: CCDSCAN + tx("create") },
    },
    {
      k: "4",
      title: "An ordinary agent tries to buy something",
      body: "An unmodified x402 client that has never heard of Coin. It gets a 402, signs a Concordium transaction, retries. Nothing about the agent changes: the relationship is addressed by the accounts the payment already names, so there is nothing for it to send and nothing to forget.",
      check: { label: "The x402 extension", href: `${REPO}/blob/main/packages/shop/src/extension.ts` },
    },
    {
      k: "5",
      title: "The shop runs the tenth rule",
      body: "Eight questions, failing closed at the first no, inside the shop's own x402 resource server. It runs before verification and again before settlement, so a revoke landing between the two makes the settlement fail. A missing relationship, a lost terms document, an unparseable policy and an unreachable registry all refuse.",
      check: { label: "The tenth rule, in full", href: `${REPO}/blob/main/packages/authority/src/tenth-rule.ts` },
    },
    {
      k: "6",
      title: "The money moves, and the cap moves",
      body: "Only the account the shop named at accept may book a spend, and the contract refuses record_spend from anyone else. If the booking fails the shop does not fulfil: an unrecorded spend means the cap is wrong, and a wrong cap is the one state Coin cannot reason about.",
      check: tx("recordSpend") === "" ? null : { label: "A spend booked against the cap", href: CCDSCAN + tx("recordSpend") },
    },
    {
      k: "7",
      title: "The chain refuses the one that is too big",
      body: "Correct sender, correct asset, correct signature, correct in every respect except the amount. Rejected OverCap, spent counter unmoved. This is the difference between an enforcement story and an enforcement.",
      check: tx("overCapRefusal") === "" ? null : { label: "The refusal, on a public explorer", href: CCDSCAN + tx("overCapRefusal") },
    },
    {
      k: "8",
      title: "And the one that costs nothing",
      body: "Changing a delivery address is free, so no spending cap in the world sees it. That is the realistic attack: a compromised agent does not overspend, because overspending is noisy, it redirects the goods. The same token that just listed the orders is refused here, by the policy whose hash is on chain.",
      check: { label: "Try it yourself", href: "/coin/console" },
    },
    {
      k: "9",
      title: "The owner can stop it in one transaction",
      body: "Revoke, or let the lease lapse. A renewal key the owner names can extend the lease and can do nothing else, so the always-online key is not a second owner. The shop re-reads the chain on every request, so a revoke bites at once rather than at the next restart.",
      check: tx("renew") === "" ? null : { label: "A lease extended by the renewal key", href: CCDSCAN + tx("renew") },
    },
  ];
}

export function renderLandingPage(m: LandingModel): string {
  const list = steps(m);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Coin: standing, scoped, revocable authority for AI agents</title>
<meta name="description" content="x402 checks nine rules. Coin adds the tenth: is this agent allowed to be spending at all? Enforced by a contract on Concordium, checked by the shop.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>${CSS_SHARED}</style>
</head>
<body>

<header class="nav">
  <div class="wrap nav__in">
    <a class="logo" href="/"><span class="logo__mark"></span>Coin</a>
    <nav class="nav__links">
      <a href="#how">How it works</a>
      <a href="#surfaces">The three surfaces</a>
      <a href="#proof">Proof</a>
      <a href="/roadmap">Roadmap</a>
      <a href="${REPO}">Source</a>
    </nav>
    <a class="btn btn--primary" href="/coin/console">Run the demo</a>
  </div>
</header>

<main>

<section class="wrap hero">
  <p class="eyebrow">Authority for AI agents, on Concordium</p>
  <h1>Let the agent spend.<br>Keep the leash.</h1>
  <p class="lede">
    x402 checks nine rules before a payment, and every one of them is about the
    transaction. None asks whether the agent was allowed to be spending at all.
    Coin is that question, enforced by a contract the agent cannot reach.
  </p>
  <p class="hero__cta">
    <a class="btn btn--primary btn--lg" href="/coin/console">Run the live demo</a>
    <a class="btn btn--ghost btn--lg" href="#how">See how it works</a>
  </p>
</section>

<section class="wrap">
  <div class="panel" id="live">
    <div class="panel__head">
      <div>
        <p class="panel__eyebrow">The relationship this demo enforces</p>
        <h2 class="panel__title">Read from Concordium, on this request</h2>
      </div>
      <span class="chip" id="live-chip"><span class="dot"></span><span id="live-chip-text">reading the chain</span></span>
    </div>
    <div class="stats">
      <div class="stat">
        <span class="stat__k">Contract</span>
        <span class="stat__v mono">${m.contractAddress === null ? "not configured" : esc(m.contractAddress)}</span>
      </div>
      <div class="stat">
        <span class="stat__k">Relationship</span>
        <span class="stat__v mono" id="s-id">${m.relationshipId === null ? "&mdash;" : esc(m.relationshipId)}</span>
      </div>
      <div class="stat">
        <span class="stat__k">State</span>
        <span class="stat__v" id="s-state">reading</span>
      </div>
      <div class="stat">
        <span class="stat__k">Lease</span>
        <span class="stat__v" id="s-lease">reading</span>
      </div>
    </div>
    <div class="meter">
      <p class="meter__top">
        <span class="meter__big" id="s-left">&mdash;</span>
        <span class="meter__of">left of <span id="s-cap">&mdash;</span> this period</span>
      </p>
      <div class="meter__track"><div class="meter__fill" id="s-fill"></div></div>
      <p class="meter__note"><span id="s-spent">&mdash;</span> spent so far, booked on chain by the account the shop named. Nothing on this page is cached.</p>
    </div>
    <div class="hashes">
      <div class="hash"><span class="hash__k">Policy hash</span><span class="mono" id="s-policy">&mdash;</span></div>
      <div class="hash"><span class="hash__k">Consent anchor</span><span class="mono" id="s-consent">&mdash;</span></div>
    </div>
  </div>
</section>

<section class="wrap built">
  <p class="built__k">Built on</p>
  <ul class="built__list">
    <li>Concordium testnet</li>
    <li>x402, as an extension</li>
    <li>CIS-8004 Agent Registry</li>
    <li>Cedar policy</li>
    <li>Rust, wasm32v1-none</li>
    <li>Concordium ID</li>
  </ul>
</section>

<section class="band">
  <div class="wrap">
    <p class="eyebrow eyebrow--inv">What x402 checks</p>
    <h2 class="band__title">Nine rules about the transaction.<br>None about the agent.</h2>
    <ul class="nine">
      ${NINE.map((n) => `<li class="nine__i"><span class="nine__tick">&#10003;</span>${esc(n)}</li>`).join("")}
      <li class="nine__i nine__i--open"><span class="nine__q">?</span>allowed to spend</li>
    </ul>
    <p class="band__after">
      That last box is answered today inside the agent: a cap in its config, a
      key with a small balance, a session token. The component most likely to
      be compromised is the one holding its own leash. Coin moves it onto a
      contract, and makes the shop check it.
    </p>
  </div>
</section>

<section class="wrap sec" id="how">
  <p class="eyebrow">How it works</p>
  <h2 class="sec__title">Nine steps, start to finish.</h2>
  <p class="sec__lede">
    Click any step. Each one says what happens and gives you the single thing
    you can open to check it: a transaction on a public explorer, or the file
    that does it.
  </p>

  <div class="flow">
    <ol class="flow__rail" id="rail">
      ${list
        .map(
          (s, i) =>
            `<li><button class="rail__b${i === 0 ? " is-on" : ""}" data-step="${s.k}">
               <span class="rail__n">${esc(s.k)}</span>
               <span class="rail__t">${esc(s.title)}</span>
             </button></li>`,
        )
        .join("")}
    </ol>
    <div class="flow__panel">
      <p class="flow__n" id="f-n">Step 1 of ${list.length}</p>
      <h3 class="flow__title" id="f-title"></h3>
      <p class="flow__body" id="f-body"></p>
      <a class="flow__check" id="f-check" href="#"></a>
    </div>
  </div>
</section>

<section class="wrap sec" id="surfaces">
  <p class="eyebrow">The product</p>
  <h2 class="sec__title">One relationship.<br>Three places you can see it.</h2>
  <p class="sec__lede">
    All three read the same contract independently. If they ever disagreed, you
    would be able to tell, which is the point of there being three.
  </p>
  <div class="cards">
    <a class="card card--go" href="/coin/console">
      <span class="card__tag">Start here</span>
      <h3 class="card__t">The demo, as buttons</h3>
      <p class="card__b">Eleven beats, one HTTP request each, made from your own browser. Path shown before the call, unedited body after it. Nothing to type and nothing staged.</p>
      <span class="card__go">Run it</span>
    </a>
    <a class="card" href="/shop">
      <span class="card__tag">The merchant</span>
      <h3 class="card__t">The shop's door</h3>
      <p class="card__b">Every authority decision this shop has made, allowed and refused, with the rule that produced each one. A refusal nobody can read is indistinguishable from a bug.</p>
      <span class="card__go">Open the shop</span>
    </a>
    <a class="card" href="/owner">
      <span class="card__tag">The owner</span>
      <h3 class="card__t">The other side, and Stop</h3>
      <p class="card__b">The same relationship from the owner's side: what is left, what it covers, when the lease ends, and a Stop button that is one transaction.</p>
      <span class="card__go">Open the dashboard</span>
    </a>
  </div>
</section>

<section class="wrap sec" id="proof">
  <p class="eyebrow">Proof</p>
  <h2 class="sec__title">Every claim has a hash<br>or a file beside it.</h2>
  <p class="sec__lede">
    Nothing here needs a key, an account or our permission to check. That
    property does not change on mainnet.
  </p>
  <div class="proofs">
    ${[
      ["An x402 payment that moved the cap", "Settled through Concordium's hosted facilitator, then booked on chain in the same request. The contract's spent counter moved by the price of a bottle.", m.tx["payment"], "transaction"],
      ["The chain refused an over-cap spend", "101 CCD against a 100 CCD cap. Correct in every other respect. OverCap, and the spent counter did not move.", m.tx["overCapRefusal"], "transaction"],
      ["The agent proved it owns its wallet", "A CIS-8004 setAgentWallet signature from the agent account itself, so the registry routes its payments to the account the relationship authorises.", m.tx["setAgentWallet"], "transaction"],
      ["A real consent anchor", "A verifier's predicate-only record, written with REGISTER_DATA. The consent names it, the contract stores its hash.", m.tx["consentAnchorTx"], "transaction"],
      ["A spend booked against the cap", "Sent by the one account the shop named at accept. The contract refuses it from anybody else.", m.tx["recordSpend"], "transaction"],
      ["The renewal key extended a lease", "Sent by the renewer, not the owner. It may replace the lease and may do nothing else.", m.tx["renew"], "transaction"],
    ]
      .filter((p) => typeof p[2] === "string" && p[2] !== "")
      .map(
        (p) => `<a class="proof" href="${CCDSCAN}${esc(String(p[2]))}">
          <h3 class="proof__t">${esc(String(p[0]))}</h3>
          <p class="proof__b">${esc(String(p[1]))}</p>
          <span class="proof__h mono">${esc(String(p[2]).slice(0, 18))}&hellip;</span>
        </a>`,
      )
      .join("")}
    <a class="proof" href="${REPO}/blob/main/docs/CLAIMS.md">
      <h3 class="proof__t">The claims ledger</h3>
      <p class="proof__b">Every public claim this project makes, with the command or hash that backs it, and the three it deliberately does not make.</p>
      <span class="proof__h mono">docs/CLAIMS.md</span>
    </a>
    <a class="proof" href="${REPO}/blob/main/docs/01-findings.md">
      <h3 class="proof__t">Thirty-five findings</h3>
      <p class="proof__b">Including the one where the tenth rule was registered but never ran against a real payment: money moved, the cap did not, and every test passed.</p>
      <span class="proof__h mono">docs/01-findings.md</span>
    </a>
  </div>
</section>

<section class="wrap numbers">
  <div class="num"><span class="num__n">662</span><span class="num__k">tests</span></div>
  <div class="num"><span class="num__n">12</span><span class="num__k">contract entrypoints</span></div>
  <div class="num"><span class="num__n">0</span><span class="num__k">admin keys</span></div>
  <div class="num"><span class="num__n">0</span><span class="num__k">forks of x402</span></div>
</section>

<section class="wrap sec">
  <div class="gap">
    <p class="eyebrow">Where the line is</p>
    <h2 class="gap__t">What testnet proves,<br>and what mainnet still has to.</h2>
    <p class="gap__b">
      The core loop is done and on chain: an unmodified x402 client pays, the
      tenth rule reads the relationship from the contract, the facilitator
      settles, and the cap debits in the same request. Three things are built
      against testnet assumptions and need a mainnet answer before anyone
      trusts this with real money.
    </p>
    <p class="gap__b">
      The watcher&rsquo;s registry event subscription is written and tested but
      not yet subscribed to a live stream, so a revoked agent token is noticed
      on the next request rather than the next block. Receipt keys live in
      process memory and die with it, which is correct for a demo and wrong for
      a merchant. And the consent anchor is a verifier&rsquo;s predicate-only
      assertion rather than a Concordium zero-knowledge session, because
      Verifier Service onboarding is an application, not a commit.
    </p>
    <p class="gap__b">
      These are in the README rather than buried, because a project that marks
      its own gaps is easier to believe about everything else.
    </p>
  </div>
</section>

</main>

<footer class="foot">
  <div class="wrap foot__in">
    <div>
      <a class="logo logo--inv" href="/"><span class="logo__mark logo__mark--inv"></span>Coin</a>
      <p class="foot__line">x402 checks nine rules. Coin adds the tenth.</p>
    </div>
    <nav class="foot__nav">
      <a href="/coin/console">The demo</a>
      <a href="/shop">The shop</a>
      <a href="/owner">The owner</a>
      <a href="/coin/live">The relationship, as JSON</a>
      <a href="${REPO}">Source</a>
    </nav>
  </div>
</footer>

<script>
var STEPS = ${JSON.stringify(list)};
${SCRIPT}
</script>
</body>
</html>`;
}

const SCRIPT = `
(function(){
  function id(x){return document.getElementById(x);}

  /* --- the flow stepper ---------------------------------------------------
     A list and a panel rather than a drawn diagram. A diagram of nine boxes
     is a picture a reader nods at; a panel that changes forces one idea at a
     time and leaves room for the link that checks it. */
  function show(k){
    var s=null;
    for(var i=0;i<STEPS.length;i++){if(STEPS[i].k===k){s=STEPS[i];var n=i;}}
    if(!s)return;
    id('f-n').textContent='Step '+(n+1)+' of '+STEPS.length;
    id('f-title').textContent=s.title;
    id('f-body').textContent=s.body;
    var c=id('f-check');
    if(s.check){c.textContent=s.check.label;c.setAttribute('href',s.check.href);c.hidden=false;}
    else{c.hidden=true;}
    var bs=document.querySelectorAll('.rail__b');
    for(var j=0;j<bs.length;j++){
      bs[j].className='rail__b'+(bs[j].getAttribute('data-step')===k?' is-on':'');
    }
  }
  var rail=id('rail');
  if(rail){
    rail.addEventListener('click',function(ev){
      var t=ev.target;
      while(t&&t!==rail&&!(t.getAttribute&&t.getAttribute('data-step')))t=t.parentNode;
      if(t&&t.getAttribute&&t.getAttribute('data-step'))show(t.getAttribute('data-step'));
    });
    show(STEPS[0].k);
  }

  /* --- the live strip -----------------------------------------------------
     One read, on load. Not a poll: this is a landing page, and a number that
     redraws every second while someone is reading a paragraph is a distraction
     dressed as rigour. The dashboard at /shop is where live belongs. */
  function words(iso){
    var d=Date.parse(iso);
    if(isNaN(d))return 'unknown';
    var days=Math.round((d-Date.now())/86400000);
    if(days<0)return 'expired';
    if(days===0)return 'ends today';
    return days===1?'1 day left':days+' days left';
  }
  fetch('/coin/live',{headers:{accept:'application/json'}})
    .then(function(r){return r.ok?r.json():null})
    .then(function(d){
      var r=d&&d.relationship;
      if(!r)throw new Error('no relationship');
      var dec=6, unit=' CCD';
      function amt(v){return (Number(v)/Math.pow(10,dec)).toFixed(2).replace(/\\.00$/,'')+unit;}
      id('s-id').textContent='#'+r.id;
      id('s-state').textContent=r.state;
      id('s-lease').textContent=words(r.leaseExpiry);
      id('s-left').textContent=amt(r.remaining);
      id('s-cap').textContent=amt(r.cap);
      id('s-spent').textContent=amt(r.spentThisPeriod);
      id('s-policy').textContent=String(r.policyHash).slice(0,24)+'\\u2026';
      id('s-consent').textContent=String(r.consentAnchor).slice(0,24)+'\\u2026';
      var used=Number(r.spentThisPeriod)/Number(r.cap);
      id('s-fill').style.inlineSize=Math.max(2,Math.min(100,Math.round(used*100)))+'%';
      id('live-chip-text').textContent='read just now from the chain';
      id('live-chip').className='chip chip--ok';
    })
    .catch(function(){
      /* A failed read and a refusal lead a reader to opposite conclusions, so
         this says which one happened rather than showing zeros. */
      id('live-chip-text').textContent='could not reach the chain just now';
      id('live-chip').className='chip chip--no';
    });
})();
`;

/**
 * The shared sheet. `/deck` imports it so the two pages are one system rather
 * than two pages that happen to resemble each other.
 */
export const CSS_SHARED = `
*,*::before,*::after{box-sizing:border-box}
:root{
  --teal:#019d91;--teal-ink:#017a71;
  --ink:#09090b;--charcoal:#18181b;--steel:#71717b;--fog:#9f9fa9;
  --cloud:#e4e4e7;--mist:#f2f2f3;--canvas:#f4f4f5;--paper:#fff;
  --red:#dc3626;--red-soft:#fdeceb;--ok:#0f7a37;--ok-soft:#e9f8ee;
  --display:'DM Sans',ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  --sans:'Inter',ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  --mono:ui-monospace,SFMono-Regular,"Cascadia Mono",Menlo,Consolas,monospace;
  --wrap:1200px;
}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:var(--canvas);color:var(--ink);font-family:var(--sans);
  font-size:16px;line-height:1.5;letter-spacing:-0.01em;-webkit-font-smoothing:antialiased}
a{color:inherit}
.wrap{max-width:var(--wrap);margin:0 auto;padding-inline:24px}
.mono{font-family:var(--mono);font-size:0.8125rem;letter-spacing:-0.01em}
h1,h2,h3{font-family:var(--display);font-weight:500;margin:0}

/* --- nav ---------------------------------------------------------------- */
.nav{position:sticky;inset-block-start:0;z-index:20;background:rgba(244,244,245,0.86);
  backdrop-filter:blur(10px);border-block-end:1px solid var(--mist)}
.nav__in{display:flex;align-items:center;gap:24px;padding-block:14px}
.logo{display:inline-flex;align-items:center;gap:9px;font-family:var(--display);
  font-weight:600;font-size:1.125rem;letter-spacing:-0.03em;text-decoration:none}
.logo__mark{inline-size:16px;block-size:16px;border-radius:999px;border:3px solid var(--teal)}
.logo--inv{color:var(--paper)}
.logo__mark--inv{border-color:var(--teal)}
.nav__links{display:flex;gap:24px;margin-inline-start:auto;font-size:0.875rem;font-weight:500}
.nav__links a{color:var(--steel);text-decoration:none}
.nav__links a:hover{color:var(--ink)}

/* --- buttons ------------------------------------------------------------ */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;
  font-family:var(--sans);font-size:0.875rem;font-weight:500;text-decoration:none;
  padding:9px 16px;border-radius:8px;border:1px solid transparent;cursor:pointer;white-space:nowrap}
.btn--primary{background:var(--teal);color:var(--paper)}
.btn--primary:hover{background:var(--teal-ink)}
.btn--ghost{background:var(--paper);color:var(--ink);border-color:var(--cloud)}
.btn--ghost:hover{border-color:var(--ink)}
.btn--lg{font-size:1rem;padding:13px 24px;border-radius:8px}

/* --- hero --------------------------------------------------------------- */
.hero{padding-block:96px 48px;max-width:860px}
.eyebrow{margin:0 0 20px;font-size:0.75rem;font-weight:500;letter-spacing:0.08em;
  text-transform:uppercase;color:var(--steel)}
.eyebrow--inv{color:var(--fog)}
h1{font-size:clamp(2.5rem,6.2vw,4rem);line-height:1.04;letter-spacing:-0.04em}
.lede{margin:24px 0 0;font-size:1.25rem;line-height:1.5;color:var(--steel);max-width:640px;
  font-family:var(--display);font-weight:400;letter-spacing:-0.02em}
.hero__cta{display:flex;gap:12px;flex-wrap:wrap;margin:32px 0 0}

/* --- the live panel ----------------------------------------------------- */
.panel{background:var(--paper);border-radius:24px;border:1px solid var(--mist);overflow:hidden}
.panel__head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;
  flex-wrap:wrap;padding:24px 24px 20px;border-block-end:1px solid var(--mist)}
.panel__eyebrow{margin:0 0 4px;font-size:0.75rem;font-weight:500;letter-spacing:0.08em;
  text-transform:uppercase;color:var(--fog)}
.panel__title{font-size:1.25rem;letter-spacing:-0.025em}
.chip{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;
  background:var(--mist);color:var(--steel);font-size:0.8125rem;font-weight:500}
.chip--ok{background:var(--ok-soft);color:var(--ok)}
.chip--no{background:var(--red-soft);color:var(--red)}
.dot{inline-size:7px;block-size:7px;border-radius:999px;background:currentColor;flex:none}
.stats{display:grid;grid-template-columns:repeat(4,1fr);border-block-end:1px solid var(--mist)}
.stat{padding:18px 24px;border-inline-end:1px solid var(--mist);display:flex;flex-direction:column;gap:5px;min-width:0}
.stat:last-child{border-inline-end:0}
.stat__k{font-size:0.6875rem;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--fog)}
.stat__v{font-size:0.9375rem;font-weight:500;overflow-wrap:anywhere}
.meter{padding:24px}
.meter__top{margin:0 0 14px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.meter__big{font-family:var(--display);font-size:2.5rem;font-weight:500;letter-spacing:-0.04em;line-height:1}
.meter__of{color:var(--steel);font-size:0.9375rem}
.meter__track{block-size:8px;border-radius:999px;background:var(--mist);overflow:hidden}
.meter__fill{block-size:100%;inline-size:0;border-radius:999px;background:var(--ink);
  transition:inline-size 600ms cubic-bezier(0.4,0,0.2,1)}
.meter__note{margin:12px 0 0;font-size:0.875rem;color:var(--steel)}
.hashes{display:grid;grid-template-columns:1fr 1fr;border-block-start:1px solid var(--mist)}
.hash{padding:16px 24px;border-inline-end:1px solid var(--mist);display:flex;flex-direction:column;gap:5px;min-width:0}
.hash:last-child{border-inline-end:0}
.hash__k{font-size:0.6875rem;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--fog)}

/* --- built on ----------------------------------------------------------- */
.built{padding-block:48px 80px;display:flex;align-items:center;gap:32px;flex-wrap:wrap}
.built__k{margin:0;font-size:0.75rem;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--fog)}
.built__list{display:flex;gap:28px;flex-wrap:wrap;list-style:none;margin:0;padding:0;
  font-size:0.9375rem;font-weight:500;color:var(--steel)}

/* --- the dark band ------------------------------------------------------ */
.band{background:var(--ink);color:var(--paper);padding-block:96px;border-radius:48px;
  margin-inline:24px}
.band__title{font-size:clamp(1.875rem,4vw,3rem);line-height:1.1;letter-spacing:-0.035em;margin-block-end:40px}
.nine{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
.nine__i{display:inline-flex;align-items:center;gap:9px;padding:9px 16px;border-radius:999px;
  background:var(--charcoal);font-size:0.9375rem;font-weight:500;color:#d4d4d8}
.nine__tick{color:var(--teal);font-size:0.875rem}
.nine__i--open{background:transparent;border:1px dashed #52525b;color:var(--paper)}
.nine__q{color:var(--teal);font-weight:600}
.band__after{margin:40px 0 0;max-width:620px;font-size:1.0625rem;color:#a1a1aa;line-height:1.6}

/* --- sections ----------------------------------------------------------- */
.sec{padding-block:96px}
.sec__title{font-size:clamp(1.875rem,4vw,3rem);line-height:1.1;letter-spacing:-0.035em}
.sec__lede{margin:20px 0 0;font-size:1.0625rem;color:var(--steel);max-width:600px}

/* --- the flow ----------------------------------------------------------- */
.flow{display:grid;grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:24px;margin-block-start:40px}
.flow__rail{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.rail__b{inline-size:100%;display:flex;align-items:flex-start;gap:12px;text-align:start;
  background:transparent;border:0;cursor:pointer;padding:12px 14px;border-radius:12px;
  font-family:var(--sans);font-size:0.9375rem;color:var(--steel);
  transition:background 150ms ease,color 150ms ease}
.rail__b:hover{background:var(--mist);color:var(--ink)}
.rail__b.is-on{background:var(--paper);color:var(--ink);font-weight:500;box-shadow:rgba(0,0,0,0.05) 0 1px 2px 0}
.rail__n{flex:none;inline-size:22px;block-size:22px;border-radius:999px;background:var(--mist);
  color:var(--steel);display:grid;place-items:center;font-size:0.75rem;font-weight:500;font-variant-numeric:tabular-nums}
.rail__b.is-on .rail__n{background:var(--teal);color:var(--paper)}
.flow__panel{background:var(--paper);border:1px solid var(--mist);border-radius:24px;padding:32px;
  display:flex;flex-direction:column;align-items:flex-start}
.flow__n{margin:0 0 12px;font-size:0.75rem;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--fog)}
.flow__title{font-size:1.625rem;letter-spacing:-0.03em;line-height:1.15}
.flow__body{margin:16px 0 0;font-size:1.0625rem;line-height:1.6;color:var(--steel);max-width:52ch}
.flow__check{margin-block-start:24px;display:inline-flex;align-items:center;gap:7px;
  font-size:0.875rem;font-weight:500;color:var(--teal);text-decoration:none;
  padding:9px 14px;border-radius:8px;border:1px solid var(--cloud)}
.flow__check:hover{border-color:var(--teal)}
.flow__check::after{content:"\\2192"}

/* --- cards -------------------------------------------------------------- */
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-block-start:40px}
.card{background:var(--paper);border:1px solid var(--mist);border-radius:24px;padding:24px;
  text-decoration:none;display:flex;flex-direction:column;transition:border-color 150ms ease}
.card:hover{border-color:var(--ink)}
.card--go{background:var(--ink);color:var(--paper);border-color:var(--ink)}
.card--go:hover{border-color:var(--teal)}
.card__tag{font-size:0.6875rem;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:var(--fog)}
.card--go .card__tag{color:var(--teal)}
.card__t{margin-block-start:10px;font-size:1.25rem;letter-spacing:-0.025em}
.card__b{margin:12px 0 0;font-size:0.9375rem;color:var(--steel);flex:1}
.card--go .card__b{color:#a1a1aa}
.card__go{margin-block-start:20px;font-size:0.875rem;font-weight:500;color:var(--teal)}
.card__go::after{content:" \\2192"}

/* --- proof -------------------------------------------------------------- */
.proofs{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-block-start:40px}
.proof{background:var(--paper);border:1px solid var(--mist);border-radius:16px;padding:24px;
  text-decoration:none;display:flex;flex-direction:column;transition:border-color 150ms ease}
.proof:hover{border-color:var(--teal)}
.proof__t{font-size:1.0625rem;letter-spacing:-0.02em}
.proof__b{margin:10px 0 0;font-size:0.875rem;color:var(--steel);flex:1}
.proof__h{margin-block-start:16px;color:var(--teal)}

/* --- numbers ------------------------------------------------------------ */
.numbers{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding-block-end:32px}
.num{display:flex;flex-direction:column;gap:4px}
.num__n{font-family:var(--display);font-size:3rem;font-weight:500;letter-spacing:-0.04em;line-height:1}
.num__k{font-size:0.875rem;color:var(--steel)}

/* --- the gap ------------------------------------------------------------ */
.gap{background:var(--paper);border:1px dashed var(--cloud);border-radius:24px;padding:40px}
.gap__t{font-size:1.875rem;letter-spacing:-0.03em}
.gap__b{margin:20px 0 0;font-size:1.0625rem;line-height:1.6;color:var(--steel);max-width:68ch}

/* --- footer ------------------------------------------------------------- */
.foot{background:var(--ink);color:var(--paper);padding-block:64px;margin-block-start:48px}
.foot__in{display:flex;justify-content:space-between;gap:40px;flex-wrap:wrap}
.foot__line{margin:16px 0 0;color:var(--fog);font-size:0.9375rem}
.foot__nav{display:flex;flex-direction:column;gap:10px;font-size:0.9375rem}
.foot__nav a{color:var(--fog);text-decoration:none}
.foot__nav a:hover{color:var(--paper)}

@media (max-width:60rem){
  .flow{grid-template-columns:1fr}
  .cards,.proofs{grid-template-columns:1fr}
  .stats{grid-template-columns:1fr 1fr}
  .stat:nth-child(2){border-inline-end:0}
  .numbers{grid-template-columns:1fr 1fr}
  .nav__links{display:none}
  .band{border-radius:24px;margin-inline:12px;padding-block:64px}
  .hero{padding-block:64px 32px}
  .sec{padding-block:64px}
}
`;
