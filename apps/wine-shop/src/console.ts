/**
 * # The demo console
 *
 * A page of buttons, one per beat of the demo, so the whole thing can be shown
 * from a browser instead of from a terminal.
 *
 * That is not a presentation convenience. A terminal demo asks the viewer to
 * believe that the command being typed is the command that ran and that its
 * output was not edited. This page makes every call from the viewer's own
 * browser against the shop serving the page, shows the method and path before
 * the call, and prints the status line and the unmodified body after it.
 * Nothing is staged, there is nothing to type, and anyone watching can open the
 * same URL and press the same buttons.
 *
 * Every beat is an HTTP request the shop answers anyway. The console adds no
 * authority logic: when a beat refuses, the refusal came from
 * `@coin/authority` reading the relationship on chain, and the body says which
 * of the ten rules produced it.
 */
import type { ShopIdentity } from "./catalogue.js";
import { CATALOGUE } from "./catalogue.js";
import { CSS, esc } from "./page.js";

export interface ConsoleModel {
  readonly shop: ShopIdentity;
  readonly contractAddress: string | null;
  /** Whether a facilitator is configured, so the page can say what beat 3 will do. */
  readonly live: boolean;
  readonly relationshipId: string | null;
  readonly demoAgent: string | null;
  /** Whether `/coin/settlement` exists here. Only the live shop serves it. */
  readonly settlementRoute: boolean;
  /**
   * Whether this shop can run a whole x402 payment on its own machine.
   *
   * It is false on the public deployment on purpose: that one holds no key,
   * which is the reason its numbers are worth reading. A shop that cannot
   * sign cannot settle, so the button that settles is not offered there.
   */
  readonly payRoute: boolean;
}

interface Beat {
  readonly n: string;
  readonly title: string;
  /** What a viewer should take from this beat, in one sentence. */
  readonly says: string;
  readonly method: "GET" | "POST";
  readonly path: string;
  /** Which rule, or which part of the design, this exercises. */
  readonly rule: string;
  /** `token` sends the action token beat 4 produced, as a bearer. */
  readonly auth?: "token";
}

/**
 * The script of the demo, as data.
 *
 * Ordered so each beat is only interesting if the one before it was believed:
 * read the authority off the chain, spend inside it, take an action inside it,
 * then watch the same token be refused for an action that costs nothing, then
 * watch money be refused two different ways.
 */
function beats(model: ConsoleModel): readonly Beat[] {
  const q = (sku: string): string =>
    `/coin/would-you-allow/${sku}${model.demoAgent === null ? "" : `?agent=${encodeURIComponent(model.demoAgent)}`}`;
  const cheap = CATALOGUE[0]?.sku ?? "";
  const overCap = CATALOGUE.find((i) => i.price > 20_000n);
  const outOfScope = CATALOGUE.find((i) => i.category === "electronics");

  return [
    {
      n: "1",
      title: "Read the authority off the chain",
      says:
        "The cap, what is spent, what is left, the lease and the hash of the policy the owner signed. Every beat after this is judged against these numbers, and they are the contract's answer, not this server's.",
      method: "GET",
      path: "/coin/live",
      rule: "A Wasm contract on Concordium testnet holds all of it.",
    },
    {
      n: "2",
      title: "Price a bottle inside the cap",
      says:
        "An ordinary x402 payment option: scheme, network, the account to pay, an exact amount in base units. The item's category travels with it, which is what lets the policy judge what is being bought and not only how much.",
      method: "GET",
      path: `/quote/${cheap}`,
      rule: "x402 exact, on Concordium. Nothing of Coin's has happened yet.",
    },
    {
      n: "3",
      title: "Order it with no payment attached",
      says: model.live
        ? "A 402 carrying the price and the account to pay. This is x402 behaving exactly as it does for a shop that has never heard of Coin."
        : "This shop holds no key that may book a spend against the cap, so it will not take money at all. A 503 rather than a payment it could not account for.",
      method: "POST",
      path: `/orders/${cheap}`,
      rule: "x402's nine rules are about the transaction. None of them has asked who this agent is.",
    },
    {
      n: "4",
      title: "Take an action token",
      says:
        "The lease the chain granted, in a form a route that carries no payment can present. It is a receipt, not an authority: the guard re-reads the relationship on every request, so a revoke bites the moment it lands.",
      method: "GET",
      path: "/coin/action-token",
      rule: "The relationship governs actions, not only payments.",
    },
    {
      n: "5",
      title: "Do something the owner allowed",
      says:
        "Viewing orders is inside the policy, so it is answered, and the answer carries what is left of the allowance. Same token as the next beat.",
      method: "GET",
      path: "/orders",
      auth: "token",
      rule: "Rule 10.9, the policy, deciding an action that moves no money.",
    },
    {
      n: "6",
      title: "Do something the owner did not",
      says:
        "Redirecting a delivery costs nothing, so no spending cap would ever see it. This is the attack a budget cannot catch, and the same token that just worked is refused before the handler runs.",
      method: "POST",
      path: "/orders/ord_1/address",
      auth: "token",
      rule: "Rule 10.9 again. One token, two actions, two answers.",
    },
    {
      n: "7",
      title: "Ask whether a cheap bottle would be allowed",
      says:
        "The tenth rule, run against the real relationship, plus what each rule read. Note that the cap had room and the policy allowed the category: that is visible even when another rule refuses.",
      method: "GET",
      path: q(cheap),
      rule: "All ten rules, with the first refusal named.",
    },
    {
      n: "8",
      title: "Ask about something over the cap",
      says: `${overCap?.name ?? "The cellar lot"} is in a category the owner allowed, at a price the cap does not cover. "wouldFit: false" is arithmetic over numbers the contract returned, not a judgement this server made.`,
      method: "GET",
      path: q(overCap?.sku ?? ""),
      rule: "Rule 10.7, the cap. There is a rejected transaction on CCDScan for the same sum.",
    },
    {
      n: "9",
      title: "Ask about something outside the policy",
      says: `${outOfScope?.name ?? "The smart decanter"} is comfortably inside the cap and in a category the owner never agreed to. Money was never the question, so a budget would have let it through.`,
      method: "GET",
      path: q(outOfScope?.sku ?? ""),
      rule: "Rule 10.9, against the Cedar policy whose hash is on chain.",
    },
    {
      n: "10",
      title: "Every decision this shop has made",
      says:
        "The merchant's audit trail: each decision, the rule that produced it and the relationship it was about, allowed and refused in one feed. A refusal nobody can read is indistinguishable from a bug.",
      method: "GET",
      path: "/coin/decisions",
      rule: "Authority fails closed; bookkeeping fails open. Both are written down.",
    },
    ...(model.payRoute
      ? [
          {
            n: "3b",
            title: "Pay for real, and watch the cap move",
            says:
              "An unmodified x402 client answers the 402, Concordium's hosted facilitator settles the transfer, and the shop books the spend against the cap before it hands over the goods. Read the last two lines: the contract's own remaining balance, before and after.",
            method: "POST" as const,
            path: "/coin/demo-pay",
            rule: "The whole claim, in one request. Money moved and the contract knows it did.",
          },
        ]
      : []),
    ...(model.settlementRoute
      ? [
          {
            n: "11",
            title: "What settlement is configured to do",
            says:
              "Which facilitator this shop points at, which account may book a spend against the cap, and whether the chain agrees that account may. A correct key for the wrong account would settle every payment and debit nothing.",
            method: "GET" as const,
            path: "/coin/settlement",
            rule: "The check that nobody expects to fail and that matters most.",
          },
        ]
      : []),
  ];
}

export function renderConsolePage(model: ConsoleModel): string {
  const { shop } = model;
  const list = beats(model);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Coin: the demo, as buttons</title>
<style>${CSS}${EXTRA}</style>
</head>
<body>
<header class="bar">
  <div class="bar__in">
    <a class="brand" href="/"><span class="brand__mark"></span>Coin</a>
    <span class="bar__where">the demo, as buttons &middot; ${esc(shop.domain)}</span>
    <span class="bar__right">
      <span class="chip chip--${model.live ? "live" : "idle"}">
        <span class="dot dot--${model.live ? "live" : "idle"}"></span>
        ${model.live ? "Taking payments" : "No facilitator configured"}
      </span>
    </span>
  </div>
</header>

<main>
  <section class="hero">
    <p class="eyebrow">the demo · ${list.length} beats · nothing to type</p>
    <h1>Press them in order.</h1>
    <p class="lede">
      Each button is one HTTP request, made from <em>your</em> browser to the
      shop serving this page. The path is shown before the call; the status line
      and the unedited body after it. When a beat refuses, the refusal came from
      the relationship on chain and the body names which of the ten rules said
      no.
    </p>
  </section>

  <div class="ribbon">
    <div class="ribbon__i"><span class="ribbon__k">Contract</span><span class="mono">${
      model.contractAddress === null ? "not configured" : esc(model.contractAddress)
    }</span></div>
    <div class="ribbon__i"><span class="ribbon__k">Relationship</span><span class="mono">${
      model.relationshipId === null ? "unknown" : esc(model.relationshipId)
    }</span></div>
    <div class="ribbon__i"><span class="ribbon__k">Agent</span><span class="mono">${
      model.demoAgent === null ? "pass ?agent=" : esc(shorten(model.demoAgent))
    }</span></div>
    <div class="ribbon__i"><span class="ribbon__k">Shop</span><span class="mono">${esc(shop.domain)} · ${esc(shop.asset)}</span></div>
  </div>

  <p class="runall">
    <button class="btn btn--all" id="all">Run all ${list.length}, in order</button>
    <button class="btn btn--ghost" id="clear">Clear</button>
    <span class="runall__hint">Beats 5 and 6 need beat 4 first. Running them all does that for you.</span>
  </p>

  <ol class="beats">
    ${list.map(renderBeat).join("")}
  </ol>

  <footer class="foot">
    <p class="foot__line">
      Nine rules say the transaction is well formed. The tenth says the agent
      was allowed to make it. Both have to pass.
    </p>
    <nav class="foot__nav">
      <a href="/">The shop's own page</a>
      <a href="/owner">The owner's side</a>
      <a href="/coin/live">The relationship, as JSON</a>
      <a href="https://github.com/Demiladepy/Coin">Source, and what is not finished</a>
    </nav>
  </footer>
</main>

<script>${script(list)}</script>
</body>
</html>`;
}

function renderBeat(b: Beat): string {
  return `<li class="beat" id="beat-${b.n}">
  <div class="beat__head">
    <span class="beat__n">${esc(b.n)}</span>
    <div class="beat__text">
      <h2 class="beat__title">${esc(b.title)}</h2>
      <p class="beat__says">${esc(b.says)}</p>
      <p class="beat__rule">${esc(b.rule)}</p>
    </div>
  </div>
  <div class="beat__act">
    <button class="btn" data-beat="${esc(b.n)}">
      <span class="btn__m">${esc(b.method)}</span>
      <span class="mono">${esc(b.path)}</span>
      ${b.auth === "token" ? `<span class="btn__auth">with the token</span>` : ""}
    </button>
    <span class="beat__status" id="status-${b.n}"></span>
  </div>
  <pre class="out" id="out-${b.n}" hidden></pre>
</li>`;
}

function shorten(account: string): string {
  return account.length <= 14 ? account : `${account.slice(0, 6)}…${account.slice(-6)}`;
}

/**
 * The client.
 *
 * Deliberately plain: no framework, no build step, and no state beyond the one
 * action token beat 4 produces. A console that needed a bundler to be believed
 * would be a worse argument than a terminal.
 */
function script(list: readonly Beat[]): string {
  const table = JSON.stringify(list.map((b) => ({ n: b.n, method: b.method, path: b.path, auth: b.auth ?? null })));
  return `
var BEATS=${table};
var token=null;
function byId(x){return document.getElementById(x);}
function find(n){for(var i=0;i<BEATS.length;i++){if(BEATS[i].n===n)return BEATS[i];}return null;}
function pretty(text){try{return JSON.stringify(JSON.parse(text),null,2);}catch(e){return text;}}

/* The verdict line, in the viewer's language.
   An HTTP status is not a verdict. 402 is x402 working, 403 is the shop
   refusing, and both are 4xx; a 200 from /coin/would-you-allow can carry a
   refusal in its body. So the colour comes from what the body says, and the
   status code is only the fallback. */
function verdict(res,text){
  var j=null;try{j=JSON.parse(text);}catch(e){}
  if(j&&j.verdict){
    if(j.verdict.allowed)return{k:'ok',w:'Allowed. All ten rules passed.'};
    /* The decision short-circuits at the first refusal, so three different
       orders can all read "refused by 10.6" and the cap and the policy become
       invisible. The facts each rule read are in the body regardless, so they
       are said out loud: that is the difference between "the shop is broken"
       and "this order is over the cap AND the registry disagrees". */
    return{k:'no',w:'Refused by rule '+(j.verdict.rule||'?')+' ('+(j.verdict.refusal||'')+'): '+(j.verdict.message||'')+alsoRead(j.reads)};
  }
  if(res.status===402)return{k:'wait',w:'402 Payment Required. x402 is asking for the money, which is x402 working.'};
  if(res.status===403)return{k:'no',w:'403 Forbidden. The relationship refused it: '+(reason(j)||'see the body.')};
  if(res.status===503)return{k:'no',w:'503. This shop will not take money it cannot book against the cap.'};
  if(res.status>=200&&res.status<300){
    var r=reason(j);
    return{k:'ok',w:res.status+' '+(res.statusText||'OK')+(r?'. '+r:'')};
  }
  return{k:'no',w:res.status+' '+(res.statusText||'')+(reason(j)?'. '+reason(j):'')};
}

/* What the other rules read, when the first refusal hid them. */
function alsoRead(r){
  if(!r)return '';
  var also=[];
  if(r.cap&&r.cap.wouldFit===false){
    also.push('rule 10.7 would also refuse: '+r.cap.thisOrder+' against '+r.cap.remaining+' left of '+r.cap.cap);
  }
  if(r.policy&&r.policy.checked&&r.policy.allowed===false){
    also.push('rule 10.9 would also refuse: '+r.policy.reason);
  }
  if(r.policy&&r.policy.checked&&r.policy.allowed===true&&r.cap&&r.cap.wouldFit===true){
    also.push('the cap had room ('+r.cap.remaining+' left) and the policy allowed '+r.policy.category);
  }
  return also.length===0?'':'. Also: '+also.join('; ')+'.';
}

/* The one sentence worth reading out of a response, when it has one. */
function reason(j){
  if(!j)return '';
  if(j.message)return String(j.message);
  if(j.error)return String(j.error);
  if(j.allowance&&j.allowance.left)return 'Allowance: '+j.allowance.left+' left of '+j.allowance.of+'.';
  if(j.left!=null&&j.cap!=null)return 'Allowance: '+j.left+' left of '+j.cap+'.';
  if(j.remaining!=null&&j.cap!=null)return 'Allowance: '+j.remaining+' left of '+j.cap+'.';
  if(j.price&&j.price.amount)return 'Price: '+j.price.amount+' '+(j.price.asset||'')+'.';
  if(j.counts)return j.counts.allowed+' allowed, '+j.counts.refused+' refused so far.';
  if(j.ready!=null)return j.ready?'Settlement is configured.':'Settlement is not configured.';
  return '';
}

function run(n){
  var b=find(n);if(!b)return Promise.resolve();
  var st=byId('status-'+n),out=byId('out-'+n);
  st.className='beat__status beat__status--wait';st.textContent='calling '+b.path+' ...';
  var init={method:b.method,headers:{accept:'application/json'}};
  if(b.auth==='token'){
    if(!token){
      st.className='beat__status beat__status--no';
      st.textContent='Run beat 4 first: this one carries the action token.';
      return Promise.resolve();
    }
    init.headers.authorization='Bearer '+token;
  }
  if(b.method==='POST'){init.headers['content-type']='application/json';init.body='{}';}
  var res;
  return fetch(b.path,init).then(function(r){res=r;return r.text();}).then(function(text){
    /* Beat 4's only job is to give beats 5 and 6 something to carry. */
    if(b.path==='/coin/action-token'){
      try{var j=JSON.parse(text);token=j.token||j.actionToken||null;}catch(e){}
    }
    /* x402 v2 puts the payment requirements in a base64 PAYMENT-REQUIRED
       header, not in the body, so a 402 body on its own reads as an error with
       nothing in it. Same origin, so the header is readable; decoded here and
       shown alongside, because the price and the account to pay are the whole
       content of beat 3. */
    var offered=null;
    try{
      var head=res.headers.get('payment-required');
      if(head)offered=JSON.stringify(JSON.parse(atob(head)),null,2);
    }catch(e){}
    var v=verdict(res,text);
    st.className='beat__status beat__status--'+v.k;
    st.textContent=v.w;
    out.hidden=false;
    out.textContent=b.method+' '+b.path+'\\n'+res.status+' '+(res.statusText||'')+'\\n\\n'+pretty(text)
      +(offered?'\\n\\nPAYMENT-REQUIRED header, decoded:\\n'+offered:'');
  }).catch(function(e){
    st.className='beat__status beat__status--no';
    st.textContent='Could not reach the shop: '+(e&&e.message?e.message:String(e));
  });
}

document.addEventListener('click',function(ev){
  var t=ev.target;
  while(t&&t!==document.body&&!(t.getAttribute&&t.getAttribute('data-beat')))t=t.parentNode;
  if(t&&t.getAttribute&&t.getAttribute('data-beat'))run(t.getAttribute('data-beat'));
});

byId('all').addEventListener('click',function(){
  /* Sequential on purpose. Parallel calls would land out of order, and the
     demo's whole structure is that each beat follows from the last. */
  var i=0;
  (function next(){
    if(i>=BEATS.length)return;
    var n=BEATS[i].n;i++;
    run(n).then(function(){setTimeout(next,450);});
  })();
});

byId('clear').addEventListener('click',function(){
  token=null;
  for(var i=0;i<BEATS.length;i++){
    var n=BEATS[i].n;
    byId('status-'+n).textContent='';byId('status-'+n).className='beat__status';
    byId('out-'+n).hidden=true;byId('out-'+n).textContent='';
  }
});
`;
}

const EXTRA = `
.ribbon{display:grid;grid-template-columns:repeat(4,1fr);border:1px solid var(--border-strong);border-radius:12px;overflow:hidden;margin-block-start:1.5rem}
.ribbon__i{padding:0.75rem 1rem;border-inline-end:1px solid var(--border);display:flex;flex-direction:column;gap:0.1875rem;min-width:0}
.ribbon__i:last-child{border-inline-end:0}
.ribbon__k{font-size:0.6875rem;text-transform:uppercase;letter-spacing:0.07em;color:var(--faint)}
.ribbon .mono{overflow-wrap:anywhere}

.runall{display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin:1.75rem 0 0.5rem}
.runall__hint{font-size:0.8125rem;color:var(--muted)}

.btn{appearance:none;cursor:pointer;display:inline-flex;align-items:center;gap:0.5rem;
  background:var(--bg);color:var(--ink);border:1px solid var(--border-strong);border-radius:9px;
  padding:0.4375rem 0.75rem;font-family:var(--sans);font-size:0.875rem;font-weight:550;text-align:start}
.btn:hover{border-color:var(--ink)}
.btn:active{transform:translateY(1px)}
.btn__m{font-family:var(--mono);font-size:0.6875rem;font-weight:600;letter-spacing:0.04em;
  background:var(--surface);color:var(--muted);border-radius:5px;padding:0.125rem 0.375rem}
.btn__auth{font-size:0.75rem;color:var(--faint)}
.btn--all{background:var(--ink);color:var(--bg);border-color:var(--ink);font-weight:600}
.btn--all:hover{opacity:0.88}
.btn--ghost{color:var(--muted)}

.beats{list-style:none;margin:1rem 0 0;padding:0;display:flex;flex-direction:column;gap:0.75rem}
.beat{border:1px solid var(--border);border-radius:14px;padding:1.125rem 1.25rem;background:var(--bg)}
.beat__head{display:flex;gap:0.875rem;align-items:flex-start}
.beat__n{flex:none;inline-size:1.75rem;block-size:1.75rem;border-radius:999px;background:var(--surface);
  color:var(--muted);display:grid;place-items:center;font-size:0.8125rem;font-weight:650;font-variant-numeric:tabular-nums}
.beat__text{min-width:0}
.beat__title{margin:0.125rem 0 0.375rem;font-size:1.0625rem;font-weight:650;letter-spacing:-0.02em}
.beat__says{margin:0 0 0.375rem;font-size:0.9375rem;color:var(--muted)}
.beat__rule{margin:0;font-size:0.8125rem;color:var(--faint)}
.beat__act{display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-block-start:0.875rem;padding-inline-start:2.625rem}
.beat__status{font-size:0.875rem;font-weight:550;overflow-wrap:anywhere}
.beat__status--ok{color:#0f7a37}
.beat__status--no{color:var(--red)}
.beat__status--wait{color:var(--muted);font-weight:450}

.out{margin:0.875rem 0 0 2.625rem;padding:0.875rem 1rem;background:var(--surface);border:1px solid var(--border);
  border-radius:10px;font-family:var(--mono);font-size:0.78125rem;line-height:1.55;overflow-x:auto;
  white-space:pre-wrap;overflow-wrap:anywhere;max-block-size:24rem}

@media (max-width:52rem){
  .ribbon{grid-template-columns:repeat(2,1fr)}
  .ribbon__i:nth-child(2){border-inline-end:0}
  .beat__act,.out{padding-inline-start:0;margin-inline-start:0}
}
`;
