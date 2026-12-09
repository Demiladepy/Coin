import type { CoinDecision } from "@coin/shop";
import { CATALOGUE, type Item, type ShopIdentity, priceOf } from "./catalogue.js";

/**
 * # The shop's face
 *
 * The owner app answers "what may my agent do". This answers the other half,
 * and it is the half a merchant cares about: **what did this shop allow, and
 * what did it refuse, and why.**
 *
 * It exists because of how the demo reads without it. The refusal at 1:15 is
 * the most important second in the video, and until now it happened in a `curl`
 * response — a 403 and some JSON. The check is the product; it should be
 * visible.
 *
 * Deliberately server-rendered with inline CSS and about thirty lines of
 * script. No bundler, no framework, no build step: the shop stays one process
 * that `node dist/index.js` starts, which is what makes it demoable on a
 * conference connection.
 *
 * The design language is the owner app's, because a shop and an owner looking
 * at the same relationship should not look like two products.
 */

/**
 * The relationship, as the shop last read it, for the proof strip.
 *
 * Every member is either a value the contract returned or a link to a public
 * explorer. Nothing here is computed from anything the shop believes: the
 * point of the strip is that a reader can leave the page at any value in it
 * and check it somewhere this project does not control.
 */
export interface ProofSnapshot {
  readonly contract: string;
  readonly relationshipId: string;
  readonly state: string;
  readonly live: boolean;
  readonly reason: string;
  /** Formatted with the asset's decimals, e.g. `"24.000000 CCD"`. */
  readonly remaining: string;
  readonly cap: string;
  readonly spent: string;
  /** Fraction of the cap already spent, 0 to 1, for the meter. */
  readonly used: number;
  readonly leaseWords: string;
  readonly policyHash: string;
  readonly consentAnchor: string;
  /** When this was read off the chain. ISO 8601. */
  readonly readAt: string;
  readonly contractUrl: string;
}

export interface ShopPageModel {
  /** The relationship on chain, or null when the shop has no chain to read. */
  readonly proof: ProofSnapshot | null;
  /**
   * Why `proof` is null, when it is null because the read failed.
   *
   * Null here with a contract configured means the chain answered and had no
   * relationship for this pair, which is a different sentence.
   */
  readonly proofError?: string | null;
  readonly shop: ShopIdentity;
  /** `<index>,<subindex>`, or null when the shop is running without a chain. */
  readonly contractAddress: string | null;
  readonly decisions: readonly CoinDecision[];
  readonly counts: { readonly allowed: number; readonly refused: number };
  /** Whether a facilitator is configured, i.e. whether `/orders` can take money. */
  readonly live: boolean;
}

export function renderShopPage(model: ShopPageModel): string {
  const { shop } = model;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(shop.domain)}: an x402 shop that checks the tenth rule</title>
<style>${CSS}</style>
</head>
<body>
<header class="bar">
  <div class="bar__in">
    <a class="brand" href="/"><span class="brand__mark"></span>Coin</a>
    <span class="bar__where">the shop's door &middot; ${esc(shop.domain)}</span>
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
    <p class="eyebrow">x402 · exact · Concordium</p>
    <h1>This shop checks the tenth rule.</h1>
    <p class="lede">
      x402's facilitator checks nine rules, all of them about the transaction.
      None of them asks whether the agent is <em>allowed</em> to be spending
      here. This shop asks that: before it verifies, again before the money
      moves, and on actions that involve no money at all.
    </p>
  </section>

  ${renderProof(model)}

  <div class="cols">
    <section class="col">
      <div class="col__head">
        <h2>At the door</h2>
        <p class="tally">
          <span class="tally__n tally__n--ok" id="n-allowed">${model.counts.allowed}</span> allowed
          <span class="tally__sep">·</span>
          <span class="tally__n tally__n--no" id="n-refused">${model.counts.refused}</span> refused
        </p>
      </div>
      <p class="hint">${
        model.decisions.length > 0 && model.decisions.every((d) => d.origin === "self-check")
          ? "Every authority decision this shop has made, newest first. Live. No agent has provoked one yet. These three are the questions the shop asked itself when it started, against the real relationship."
          : "Every authority decision this shop has made, newest first. Live."
      }</p>
      <div id="feed" class="feed">${renderFeed(model.decisions, shop)}</div>
    </section>

    <section class="col">
      <div class="col__head"><h2>What is for sale</h2></div>
      <p class="hint">
        Two of these exist to be refused: one is inside the allowed categories
        but far over a monthly cap, the other is inside the cap but a category
        the owner never agreed to.
      </p>
      <div class="group">${CATALOGUE.map((i) => renderItem(i, shop)).join("")}</div>
    </section>
  </div>

  <footer class="foot">
    <p class="foot__line">
      Nine rules say the transaction is well formed. The tenth says the agent
      was allowed to make it. Both have to pass.
    </p>
    <nav class="foot__nav">
      <a href="/owner">The owner's side of this relationship</a>
      <a href="/coin/live">The relationship, as JSON</a>
      <a href="/coin/action-token">An action token, and why it is a stand-in</a>
      <a href="https://github.com/Demiladepy/Coin">Source, and what is not finished</a>
    </nav>
  </footer>
</main>

<script>${SCRIPT}</script>
</body>
</html>`;
}

/**
 * The proof strip.
 *
 * The one thing on this page that is not an argument. A reader who believes
 * nothing else should still be able to leave from here: every value is either
 * the contract's own answer or a link to a public explorer, and the "read N
 * ago" counter is there so a stale page cannot pass itself off as a live one.
 *
 * It sits above everything else because the project's whole claim is that the
 * enforcement is somewhere the agent cannot reach, and this is the only part
 * of the page that shows that rather than asserting it.
 */
function renderProof(model: ShopPageModel): string {
  const p = model.proof;
  if (p === null) {
    return `<section class="proof proof--none">
  <p class="proof__none">${noProofWords(model)}</p>
  ${renderIdent(model)}
</section>`;
  }
  const pct = Math.max(0, Math.min(100, Math.round(p.used * 100)));
  return `<section class="proof" id="proof">
  <div class="proof__head">
    <h2 class="proof__title">The relationship this shop enforces</h2>
    <p class="proof__read">read <span id="proof-age">just now</span> from the chain, live
      <span class="proof__sep">·</span>
      <a href="${esc(p.contractUrl)}" rel="noreferrer">check it on CCDScan</a></p>
  </div>
  <div class="proof__grid">
    <div class="pf">
      <span class="pf__k">Contract</span>
      <span class="pf__v mono">${esc(p.contract)}</span>
    </div>
    <div class="pf">
      <span class="pf__k">Relationship</span>
      <span class="pf__v mono">#<span id="pf-id">${esc(p.relationshipId)}</span></span>
    </div>
    <div class="pf">
      <span class="pf__k">State</span>
      <span class="pf__v"><span class="dot dot--${p.live ? "live" : "idle"}"></span><span id="pf-state">${esc(p.state)}</span></span>
    </div>
    <div class="pf">
      <span class="pf__k">Lease</span>
      <span class="pf__v" id="pf-lease">${esc(p.leaseWords)}</span>
    </div>
  </div>
  <div class="meter">
    <div class="meter__top">
      <span class="meter__left num" id="pf-remaining">${esc(p.remaining)}</span>
      <span class="meter__of">left of <span id="pf-cap">${esc(p.cap)}</span> this period</span>
    </div>
    <div class="meter__track"><div class="meter__fill" id="pf-fill" style="inline-size:${pct}%"></div></div>
    <p class="meter__note"><span id="pf-spent">${esc(p.spent)}</span> spent so far, booked on chain by the facilitator the shop named.</p>
  </div>
  <dl class="hashes">
    <div><dt>Policy hash</dt><dd class="mono">${esc(p.policyHash)}</dd></div>
    <div><dt>Consent anchor</dt><dd class="mono">${esc(p.consentAnchor)}</dd></div>
  </dl>
  ${renderIdent(model)}
</section>`;
}

/**
 * Who this shop is, under the relationship it enforces.
 *
 * These four do not come from the chain — they are what the shop says about
 * itself, and they are the values a reader needs in order to go and check the
 * chain independently. Kept in the same box as the chain's own numbers and
 * visibly separated from them, rather than in a marketing strip up the page,
 * because the distinction between "what the contract says" and "what this
 * server claims" is the one a judge should never have to guess at.
 */
/**
 * Three different things, and never the wrong one of them.
 *
 * Dev mode's numbers are invented and it says so. A configured contract with
 * nothing to show is the chain answering "no such relationship". A read that
 * could not be made is neither: saying "invented" there would be a false
 * statement about real data, made by the page whose entire argument is that
 * its numbers come from somewhere a reader can check. This project's rule is
 * that failing to ask and being told no are not the same, and this is where a
 * reader meets it first.
 */
function noProofWords(model: ShopPageModel): string {
  if (model.contractAddress === null) {
    return `No contract configured, so this shop has no relationship to show.
  It is running on an in-memory relationship and every number on this page is invented.`;
  }
  const error = model.proofError ?? null;
  if (error !== null) {
    return `The shop could not reach contract ${esc(model.contractAddress)} just now, so the
  relationship is not on screen. It <em>failed to ask</em>, which is not the same as being
  told no, and nothing here has been refused. <span class="mono">${esc(error)}</span>`;
  }
  return `Contract ${esc(model.contractAddress)} is configured and has no relationship between
  this shop and that agent. The chain answered; the answer was none.`;
}

function renderIdent(model: ShopPageModel): string {
  const { shop } = model;
  return `<dl class="ident">
    <div><dt>Receives at</dt><dd class="mono">${esc(shop.account)}</dd></div>
    <div><dt>Asset</dt><dd>${esc(shop.asset)}</dd></div>
    <div><dt>Network</dt><dd class="mono">${esc(shop.network)}</dd></div>
    <div><dt>Relationships</dt><dd class="mono">${
      model.contractAddress === null
        ? `<span class="muted">no contract configured</span>`
        : esc(model.contractAddress)
    }</dd></div>
  </dl>`;
}

function renderFeed(decisions: readonly CoinDecision[], shop: ShopIdentity): string {
  if (decisions.length === 0) {
    return `<p class="empty">Nothing has knocked yet. The first agent request will appear here.</p>`;
  }
  return decisions.map((d) => renderDecision(d, shop)).join("");
}

function renderDecision(d: CoinDecision, shop: ShopIdentity): string {
  return `<article class="row row--${d.allowed ? "ok" : "no"}">
  <span class="row__verdict">${d.allowed ? "Allowed" : "Refused"}</span>
  <div class="row__body">
    <p class="row__top">
      <span class="row__action">${esc(d.action)}</span>
      <span class="row__phase">${esc(phaseWords(d.phase))}</span>
      ${d.origin === "self-check" ? `<span class="row__origin">the shop asking itself at startup</span>` : ""}
      ${d.amount === null ? "" : `<span class="row__amount">${esc(amountWords(d.amount, shop))}</span>`}
    </p>
    <p class="row__msg">${esc(d.message)}</p>
    <p class="row__meta">
      <span class="mono">${esc(d.agent === null ? "unknown agent" : shorten(d.agent))}</span>
      ${d.refusal === null ? "" : `<code class="code">${esc(d.refusal)}</code>`}
      <time>${esc(timeWords(d.at))}</time>
    </p>
  </div>
</article>`;
}

function renderItem(item: Item, shop: ShopIdentity): string {
  return `<div class="group__row">
  <div class="group__body">
    <p class="group__name">${esc(item.name)}</p>
    <p class="group__sku mono">${esc(item.sku)} · ${esc(item.category)}</p>
  </div>
  <span class="group__price num">${esc(amountWords(priceOf(item, shop), shop))}</span>
</div>`;
}

/**
 * Where the decision was made, in words a merchant would use.
 *
 * "record" is the one worth spelling out: money has already moved by then, so a
 * refusal there is not a refused purchase but an unbooked one.
 */
export function phaseWords(phase: CoinDecision["phase"]): string {
  switch (phase) {
    case "verify":
      return "before verifying";
    case "settle":
      return "before the money moved";
    case "record":
      return "booking the spend";
    default:
      return "action, no payment";
  }
}

function amountWords(amount: bigint, shop: ShopIdentity): string {
  const decimals = shop.assetDecimals;
  if (decimals === 0) return `${amount.toString()} ${shop.asset}`;
  const negative = amount < 0n;
  const digits = (negative ? -amount : amount).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals);
  return `${negative ? "-" : ""}${whole}.${frac} ${shop.asset}`;
}

function timeWords(at: Date): string {
  return at.toISOString().slice(11, 19) + "Z";
}

function shorten(account: string): string {
  return account.length <= 14 ? account : `${account.slice(0, 6)}…${account.slice(-4)}`;
}

/**
 * Escape for HTML text and quoted attributes.
 *
 * Every value on this page passes through here. A refusal message is partly
 * agent-supplied — an action name and a policy context come off the wire — so
 * the one page that exists to display refusals is exactly the page that must
 * not be injectable by the thing being refused.
 */
export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** `JSON.stringify` with bigints, for `/coin/decisions`. */
export function decisionsPayload(
  decisions: readonly CoinDecision[],
  counts: { readonly allowed: number; readonly refused: number },
  shop: ShopIdentity,
): unknown {
  return {
    counts,
    decisions: decisions.map((d) => ({
      at: d.at.toISOString(),
      phase: d.phase,
      action: d.action,
      agent: d.agent,
      allowed: d.allowed,
      refusal: d.refusal,
      message: d.message,
      // Atomic units for a caller doing arithmetic, and the formatted string
      // beside it so the page needs no decimals of its own.
      amount: d.amount === null ? null : d.amount.toString(),
      amountWords: d.amount === null ? null : amountWords(d.amount, shop),
      relationshipId: d.relationshipId === null ? null : d.relationshipId.toString(),
      origin: d.origin ?? "request",
    })),
  };
}

export const CSS = `
*,*::before,*::after{box-sizing:border-box}
:root{
  --bg:#ffffff;--surface:#f6f6f7;--border:#e7e7ea;--border-strong:#d6d6db;
  --ink:#0d0d0f;--muted:#6b6b74;--faint:#9b9ba3;
  --blue:#2f6bff;--blue-soft:#ecf1ff;--red:#dc3626;--red-soft:#fdeceb;
  --live:#15a34a;--live-soft:#e9f8ee;
  --sans:-apple-system,BlinkMacSystemFont,"Segoe UI Variable Display","Segoe UI",Inter,system-ui,Roboto,Helvetica,Arial,sans-serif;
  --mono:ui-monospace,SFMono-Regular,"Cascadia Mono",Menlo,Consolas,monospace;
}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);
  font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.mono{font-family:var(--mono);font-size:0.8125rem;letter-spacing:-0.01em}
.num{font-variant-numeric:tabular-nums}
.muted{color:var(--muted)}

.bar{border-block-end:1px solid var(--border);position:sticky;inset-block-start:0;background:rgba(255,255,255,0.92);backdrop-filter:blur(8px);z-index:5}
.bar__in{max-width:68rem;margin:0 auto;padding:0.875rem 1.5rem;display:flex;align-items:center;justify-content:space-between;gap:1rem}
.brand{display:inline-flex;align-items:center;gap:0.5rem;font-weight:650;letter-spacing:-0.015em}
.brand__mark{inline-size:0.875rem;block-size:0.875rem;border-radius:999px;border:2.5px solid var(--ink)}
/* The bar names the project first and the demo shop second. Judges arriving
   on a page headed vinoteca.example had no way to tell what they were looking
   at; the shop is a fixture, and the fixture was wearing the brand. */
.brand{text-decoration:none;color:inherit}
.bar__where{color:var(--muted);font-size:0.8125rem}
.chip{display:inline-flex;align-items:center;gap:0.4375rem;padding:0.25rem 0.625rem;border-radius:999px;font-size:0.8125rem;font-weight:550;white-space:nowrap}
.chip--live{background:var(--live-soft);color:#0f7a37}
.chip--idle{background:var(--surface);color:var(--muted)}
.dot{inline-size:0.4375rem;block-size:0.4375rem;border-radius:999px;flex:none}
.dot--live{background:var(--live)}
.dot--idle{background:var(--faint)}

main{max-width:68rem;margin:0 auto;padding:0 1.5rem 4rem}
.hero{padding:3.5rem 0 2.5rem;max-width:44rem}
/* No uppercase transform: it renders x402 as X402, which is not its name. */
.eyebrow{margin:0 0 0.75rem;font-family:var(--mono);font-size:0.75rem;letter-spacing:0.06em;color:var(--faint)}
h1{margin:0 0 1rem;font-size:clamp(2rem,5vw,2.875rem);line-height:1.08;letter-spacing:-0.03em;font-weight:680}
.lede{margin:0;font-size:1.0625rem;color:var(--muted);max-width:38rem}
.lede em{color:var(--ink);font-style:normal;font-weight:600}

/* --- the proof strip -----------------------------------------------------
   Borrowed in structure from a block explorer's contract header: labelled
   monospace key/values, everything linked out. Not borrowed: the explorer's
   dark canvas, which would make this page dark by default for no reason.   */
.proof{margin-block-start:2.5rem;border:1px solid var(--border-strong);border-radius:14px;overflow:hidden;background:var(--bg)}
.proof__head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;flex-wrap:wrap;
  padding:0.875rem 1.25rem;border-block-end:1px solid var(--border);background:var(--surface)}
.proof__title{margin:0;font-size:0.9375rem;font-weight:650;letter-spacing:-0.015em}
.proof__read{margin:0;font-size:0.8125rem;color:var(--muted);font-variant-numeric:tabular-nums}
.proof__read a{color:var(--blue);text-decoration:none}
.proof__read a:hover{text-decoration:underline}
.proof__sep{color:var(--border-strong);margin:0 0.375rem}
.proof__none{margin:0;padding:1.25rem;font-size:0.875rem;color:var(--muted)}
.proof--none{border-style:dashed}
.proof__grid{display:grid;grid-template-columns:repeat(4,1fr);border-block-end:1px solid var(--border)}
.pf{padding:0.875rem 1.25rem;border-inline-end:1px solid var(--border);display:flex;flex-direction:column;gap:0.25rem;min-width:0}
.pf:last-child{border-inline-end:0}
.pf__k{font-size:0.6875rem;text-transform:uppercase;letter-spacing:0.07em;color:var(--faint)}
.pf__v{font-size:0.9375rem;font-weight:600;display:flex;align-items:center;gap:0.4375rem;overflow-wrap:anywhere}
.pf__v.mono{font-size:0.875rem;font-weight:550}

.meter{padding:1.125rem 1.25rem 1.25rem}
.meter__top{display:flex;align-items:baseline;gap:0.5rem;flex-wrap:wrap}
.meter__left{font-size:1.75rem;font-weight:680;letter-spacing:-0.03em;line-height:1}
.meter__of{font-size:0.875rem;color:var(--muted)}
.meter__track{margin-block-start:0.75rem;block-size:0.5rem;border-radius:999px;background:var(--surface);overflow:hidden}
/* The fill is spend, not budget: the bar grows as authority is used up. */
.meter__fill{block-size:100%;background:var(--ink);border-radius:999px;transition:inline-size 400ms ease}
.meter__note{margin:0.625rem 0 0;font-size:0.8125rem;color:var(--muted)}
.hashes{display:grid;grid-template-columns:1fr 1fr;gap:0;margin:0;border-block-start:1px solid var(--border)}
.hashes>div{padding:0.75rem 1.25rem;border-inline-end:1px solid var(--border);min-width:0}
.hashes>div:last-child{border-inline-end:0}
.hashes dt{margin:0 0 0.1875rem;font-size:0.6875rem;text-transform:uppercase;letter-spacing:0.07em;color:var(--faint)}
.hashes dd{margin:0;font-size:0.75rem;color:var(--muted);overflow-wrap:anywhere}

.ident{display:grid;grid-template-columns:repeat(4,1fr);gap:0;margin:0;border-block-start:1px solid var(--border);background:var(--surface)}
.ident>div{padding:0.75rem 1.25rem;border-inline-end:1px solid var(--border);min-width:0}
.ident>div:last-child{border-inline-end:0}
.ident dt{margin:0 0 0.1875rem;font-size:0.6875rem;text-transform:uppercase;letter-spacing:0.07em;color:var(--faint)}
.ident dd{margin:0;font-size:0.75rem;color:var(--muted);overflow-wrap:anywhere}

.foot__nav{display:flex;flex-wrap:wrap;gap:0 1.5rem;margin-block-start:0.75rem}
.foot__nav a{font-size:0.8125rem;color:var(--blue);text-decoration:none}
.foot__nav a:hover{text-decoration:underline}

@media (max-width:860px){
  .proof__grid{grid-template-columns:repeat(2,1fr)}
  .pf:nth-child(2n){border-inline-end:0}
  .pf:nth-child(-n+2){border-block-end:1px solid var(--border)}
  .hashes{grid-template-columns:1fr}
  .hashes>div{border-inline-end:0;border-block-end:1px solid var(--border)}
  .hashes>div:last-child{border-block-end:0}
  .ident{grid-template-columns:1fr 1fr}
  .ident>div:nth-child(2n){border-inline-end:0}
  .ident>div:nth-child(-n+2){border-block-end:1px solid var(--border)}
}

.facts{display:grid;grid-template-columns:1.7fr 0.6fr 1.3fr 0.8fr;gap:0;margin:2rem 0 0;border:1px solid var(--border);border-radius:12px;overflow:hidden}
.facts>div{padding:0.875rem 1rem;border-inline-end:1px solid var(--border)}
.facts>div:last-child{border-inline-end:0}
.facts dt{margin:0 0 0.25rem;font-size:0.75rem;text-transform:uppercase;letter-spacing:0.05em;color:var(--faint)}
.facts dd{margin:0;font-size:0.875rem;overflow-wrap:anywhere}

.cols{display:grid;grid-template-columns:1.25fr 1fr;gap:2.5rem;margin-block-start:3rem}
.col__head{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;border-block-end:1px solid var(--border);padding-block-end:0.625rem}
h2{margin:0;font-size:1.0625rem;font-weight:650;letter-spacing:-0.015em}
.tally{margin:0;font-size:0.8125rem;color:var(--muted);white-space:nowrap}
.tally__n{font-weight:650;font-variant-numeric:tabular-nums}
.tally__n--ok{color:var(--live)}
.tally__n--no{color:var(--red)}
.tally__sep{color:var(--border-strong);margin:0 0.25rem}
.hint{margin:0.625rem 0 1rem;font-size:0.8125rem;color:var(--muted)}

.feed{display:flex;flex-direction:column;gap:0.5rem}
.empty{margin:0;padding:2rem 1rem;text-align:center;border:1px dashed var(--border-strong);border-radius:12px;color:var(--faint);font-size:0.875rem}
.row{display:flex;gap:0.875rem;padding:0.875rem 1rem 0.875rem 1.0625rem;border:1px solid var(--border);border-radius:12px;background:var(--bg)}
.row--no{border-color:#f0d4d0;background:#fef8f7;box-shadow:inset 3px 0 0 var(--red)}
.row__verdict{flex:none;align-self:flex-start;padding:0.1875rem 0.5rem;border-radius:6px;font-size:0.75rem;font-weight:650;letter-spacing:-0.005em}
.row--ok .row__verdict{background:var(--blue-soft);color:var(--blue)}
.row--no .row__verdict{background:var(--red);color:#fff}
.row__body{min-width:0;flex:1}
.row__top{margin:0 0 0.1875rem;display:flex;align-items:baseline;gap:0.5rem;flex-wrap:wrap}
.row__action{font-weight:620;font-family:var(--mono);font-size:0.8125rem}
.row__phase{font-size:0.75rem;color:var(--muted)}
.row__origin{font-size:0.7rem;color:var(--muted);border:1px solid var(--border);border-radius:999px;padding:0.05rem 0.4rem}
.row__amount{margin-inline-start:auto;font-variant-numeric:tabular-nums;font-size:0.8125rem;font-weight:600}
.row__msg{margin:0 0 0.375rem;font-size:0.875rem}
.row__meta{margin:0;display:flex;align-items:center;gap:0.625rem;flex-wrap:wrap;color:var(--faint);font-size:0.75rem}
.code{font-family:var(--mono);font-size:0.6875rem;padding:0.0625rem 0.3125rem;border-radius:4px;background:rgba(0,0,0,0.05)}
.row--no .code{background:rgba(220,54,38,0.12);color:#9c2317}

.group{border:1px solid var(--border);border-radius:12px;overflow:hidden}
.group__row{display:flex;align-items:center;gap:1rem;padding:0.8125rem 1rem;border-block-end:1px solid var(--border)}
.group__row:last-child{border-block-end:0}
.group__body{min-width:0;flex:1}
.group__name{margin:0;font-size:0.9375rem;font-weight:550}
.group__sku{margin:0.0625rem 0 0;color:var(--faint)}
.group__price{flex:none;font-size:0.875rem;font-weight:600}

.foot{margin-block-start:3.5rem;padding-block-start:1.5rem;border-block-start:1px solid var(--border)}
.foot p{margin:0;max-width:34rem;color:var(--muted);font-size:0.875rem}

@media (max-width:860px){
  .cols{grid-template-columns:1fr;gap:2.5rem}
  .hero{padding-block:2.5rem 1.5rem}
  .facts{grid-template-columns:1fr 1fr}
  .facts>div{border-block-end:1px solid var(--border)}
  .facts>div:nth-child(2n){border-inline-end:0}
  .facts>div:nth-last-child(-n+2){border-block-end:0}
}
@media (max-width:460px){
  .facts{grid-template-columns:1fr}
  .facts>div{border-inline-end:0}
  .facts>div:nth-last-child(-n+2):not(:last-child){border-block-end:1px solid var(--border)}
}
@media (prefers-reduced-motion:no-preference){
  .row{animation:in 220ms ease-out}
  @keyframes in{from{opacity:0;transform:translateY(-3px)}to{opacity:1;transform:none}}
}
`;

/**
 * Polls the decisions endpoint and replaces the feed.
 *
 * It renders with `textContent`, never `innerHTML`, so the client path cannot
 * be injected through a refusal message even though the server already escapes
 * one. Two independent reasons to be safe on the same page is the right number
 * for the page whose whole job is to display hostile input.
 */
const SCRIPT = `
(function(){
  var feed=document.getElementById('feed');
  var nOk=document.getElementById('n-allowed');
  var nNo=document.getElementById('n-refused');
  var readAt=null;
  function id(x){return document.getElementById(x);}
  function put(x,text){var n=id(x);if(n&&text!=null)n.textContent=text;}
  function ago(ms){
    var s=Math.max(0,Math.round(ms/1000));
    if(s<2)return 'just now';
    if(s<60)return s+' seconds ago';
    var m=Math.round(s/60);
    return m===1?'a minute ago':m+' minutes ago';
  }
  function tick(){if(readAt!==null)put('proof-age',ago(Date.now()-readAt));}
  /* The strip's own numbers, from the same poll the feed uses. If a read
     fails the values are left exactly as they were and the age keeps
     counting, so a stale number is visibly stale rather than quietly wrong. */
  function strip(p){
    if(!p)return;
    readAt=Date.parse(p.readAt)||Date.now();
    put('pf-id',p.relationshipId);
    put('pf-state',p.state);
    put('pf-lease',p.leaseWords);
    put('pf-remaining',p.remaining);
    put('pf-cap',p.cap);
    put('pf-spent',p.spent);
    var dot=id('pf-state');
    if(dot&&dot.previousElementSibling)dot.previousElementSibling.className='dot dot--'+(p.live?'live':'idle');
    var fill=id('pf-fill');
    if(fill)fill.style.inlineSize=Math.max(0,Math.min(100,Math.round(p.used*100)))+'%';
    tick();
  }
  if(!feed)return;
  var PHASE={verify:'before verifying',settle:'before the money moved',record:'booking the spend',action:'action, no payment'};
  function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
  function shorten(a){return !a?'unknown agent':(a.length<=14?a:a.slice(0,6)+'\\u2026'+a.slice(-4));}
  /* Redrawing every 1500ms rebuilt the whole feed and both counters whether
     or not anything had changed, which reads as a blink and makes a static
     page look broken. The payload is compared first, so the DOM is touched
     only when the shop actually decided something. */
  var lastDrawn=null;
  function draw(data){
    var key=JSON.stringify(data.counts)+'|'+data.decisions.length+'|'+(data.decisions[0]?data.decisions[0].at:'');
    if(key===lastDrawn)return;
    lastDrawn=key;
    if(nOk)nOk.textContent=String(data.counts.allowed);
    if(nNo)nNo.textContent=String(data.counts.refused);
    feed.textContent='';
    if(!data.decisions.length){feed.appendChild(el('p','empty','Nothing has knocked yet. The first agent request will appear here.'));return;}
    data.decisions.forEach(function(d){
      var row=el('article','row row--'+(d.allowed?'ok':'no'));
      row.appendChild(el('span','row__verdict',d.allowed?'Allowed':'Refused'));
      var body=el('div','row__body');
      var top=el('p','row__top');
      top.appendChild(el('span','row__action',d.action));
      top.appendChild(el('span','row__phase',PHASE[d.phase]||d.phase));
      if(d.origin==='self-check')top.appendChild(el('span','row__origin','the shop asking itself at startup'));
      if(d.amountWords)top.appendChild(el('span','row__amount',d.amountWords));
      body.appendChild(top);
      body.appendChild(el('p','row__msg',d.message));
      var meta=el('p','row__meta');
      meta.appendChild(el('span','mono',shorten(d.agent)));
      if(d.refusal)meta.appendChild(el('code','code',d.refusal));
      meta.appendChild(el('time',null,d.at.slice(11,19)+'Z'));
      body.appendChild(meta);
      row.appendChild(body);
      feed.appendChild(row);
    });
  }
  function poll(){
    fetch('/coin/decisions',{headers:{accept:'application/json'}})
      .then(function(r){return r.ok?r.json():null})
      .then(function(d){if(d){draw(d);strip(d.proof)}})
      .catch(function(){/* the shop is more important than its dashboard */});
  }
  setInterval(poll,1500);
  setInterval(tick,1000);
  poll();
})();
`;
