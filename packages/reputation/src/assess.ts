import { claimedKid, verifierFromJwk, verifyReceipt } from "@coin/receipts";
import type { ReceiptPayload } from "@coin/receipts";
import type {
  KeyDirectory,
  PresentedReceipt,
  Rejected,
  ResolveRelationship,
  ShopStanding,
  Signal,
  Standing,
} from "./types.js";

export interface AssessOptions {
  /** The agent whose standing this is. Every receipt must name it. */
  readonly agent: string;
  readonly presented: readonly PresentedReceipt[];
  readonly keys: KeyDirectory;
  /**
   * The reader's own chain read, per (agent, shop) pair found in the verified
   * receipts. Optional: a reader with no node still gets the receipt half,
   * and the standing says the chain was not consulted.
   */
  readonly resolve?: ResolveRelationship;
  /**
   * The domain doing the asking, when a shop is assessing an agent that wants
   * a relationship with it.
   *
   * Its own receipts are still counted — they are real — but a standing built
   * only out of them tells the shop nothing it did not already know, and
   * `only_my_own_receipts` says so.
   */
  readonly askingDomain?: string;
  /** Settlement transactions this reader considers disputed. */
  readonly disputed?: ReadonlySet<string>;
  readonly now?: Date;
}

/** Several shops, and more than a day between the first and the last. */
export const ESTABLISHED_SHOPS = 2;
export const ESTABLISHED_SPAN_MS = 24 * 60 * 60 * 1000;

/**
 * Read an agent's standing from what it showed, checking everything.
 *
 * Order matters, and it is: find the key, verify the signature, then and only
 * then look at what the document says. Nothing below the signature check reads
 * a field of an unverified receipt.
 *
 * Never throws. A directory that is down, a key that will not parse, a
 * malformed document — each is one rejection with a reason, and the standing
 * still comes back. A reader that cannot get an answer out of this would have
 * to fall back on no evidence at all, which is worse than partial evidence
 * clearly labelled.
 */
export async function assess(options: AssessOptions): Promise<Standing> {
  const now = options.now ?? new Date();
  const disputed = options.disputed ?? new Set<string>();

  const rejected: Rejected[] = [];
  const accepted: { receipt: ReceiptPayload; domain: string }[] = [];
  const seen = new Set<string>();
  const keyCache = new Map<string, Awaited<ReturnType<KeyDirectory["resolve"]>>>();

  for (const presented of options.presented) {
    // The document names its own key in the `kid`, so an agent that did not
    // label what it presented is not a problem. One whose document names no
    // readable key is: there would be nothing to resolve it against.
    const claimed = claimedKid(presented.artifact?.signature);
    if (claimed === null) {
      rejected.push({
        domain: presented.domain ?? "",
        reason: "no_domain",
        message: "that receipt names no did:web key, so there is no key to check it against",
      });
      continue;
    }
    // A presenter that labels a receipt with one domain while the document
    // names another is not making a mistake worth resolving for them.
    if (presented.domain !== undefined && presented.domain !== claimed.domain) {
      rejected.push({
        domain: presented.domain,
        reason: "domain_mismatch",
        message: `that receipt was presented as ${presented.domain} and its key belongs to ${claimed.domain}`,
      });
      continue;
    }
    const domain = claimed.domain;

    let jwk = keyCache.get(claimed.kid);
    if (jwk === undefined) {
      try {
        jwk = await options.keys.resolve(domain, claimed.kid);
      } catch {
        jwk = null;
      }
      keyCache.set(claimed.kid, jwk);
    }
    if (jwk === null) {
      rejected.push({
        domain,
        reason: "no_key_for_domain",
        message: `no published receipt key for ${domain}, so nothing it signed can be checked`,
      });
      continue;
    }

    let verified: ReturnType<typeof verifyReceipt>;
    try {
      verified = verifyReceipt(verifierFromJwk(jwk), presented.artifact);
    } catch {
      rejected.push({
        domain,
        reason: "no_key_for_domain",
        message: `the key published for ${domain} is not usable`,
      });
      continue;
    }
    if (!verified.ok) {
      rejected.push({
        domain,
        // Four different failures all mean the same thing to a reader: this is
        // not authentically that shop's statement about these bytes. A
        // `wrong_key` is a receipt signed by a key the domain does not
        // publish, which is a forgery attempt or a rotation nobody announced;
        // either way it does not count.
        reason: AUTHENTICITY.has(verified.failure) ? "bad_signature" : "malformed",
        message: `${domain}: ${verified.message}`,
      });
      continue;
    }

    const receipt = verified.payload;

    // The receipt has to be about this agent. Otherwise an agent could borrow
    // somebody else's history wholesale.
    if (receipt.payer !== options.agent) {
      rejected.push({
        domain,
        reason: "wrong_agent",
        message: `${domain} signed that receipt for a different agent`,
      });
      continue;
    }

    // And the document's own domain has to be the one whose key signed it,
    // or a shop nobody has heard of could be presented under a name everybody
    // has.
    if (receipt.coin.domain !== domain) {
      rejected.push({
        domain,
        reason: "domain_mismatch",
        message: `that receipt says it is from ${receipt.coin.domain}, and it was checked against ${domain}'s key`,
      });
      continue;
    }

    // One settlement is one sale, however many copies of the receipt exist.
    const fingerprint = `${domain}|${receipt.transaction}`;
    if (seen.has(fingerprint)) {
      rejected.push({
        domain,
        reason: "duplicate",
        message: `a second receipt for settlement ${short(receipt.transaction)} at ${domain}`,
      });
      continue;
    }
    seen.add(fingerprint);

    if (disputed.has(receipt.transaction)) {
      rejected.push({
        domain,
        reason: "disputed",
        message: `settlement ${short(receipt.transaction)} at ${domain} is disputed`,
      });
      continue;
    }

    accepted.push({ receipt, domain });
  }

  const shops = await groupByShop(accepted, options.resolve, options.agent);
  const settled = totalByAsset(accepted.map(({ receipt }) => receipt));
  const times = accepted.map(({ receipt }) => issued(receipt)).sort();
  const first = times[0] ?? null;
  const last = times.length === 0 ? null : (times[times.length - 1] ?? null);

  const signals = readSignals({
    accepted: accepted.length,
    rejected,
    shops,
    first,
    last,
    askingDomain: options.askingDomain,
    consultedChain: options.resolve !== undefined,
  });

  const reading = read(accepted.length, shops, first, last, signals);

  return {
    agent: options.agent,
    verified: accepted.length,
    rejected,
    shops,
    settled,
    first,
    last,
    signals,
    reading,
    because: explain(reading, accepted.length, shops, signals, rejected, now),
  };
}

async function groupByShop(
  accepted: readonly { receipt: ReceiptPayload; domain: string }[],
  resolve: ResolveRelationship | undefined,
  agent: string,
): Promise<readonly ShopStanding[]> {
  const byDomain = new Map<string, { receipt: ReceiptPayload; domain: string }[]>();
  for (const entry of accepted) {
    const held = byDomain.get(entry.domain);
    if (held === undefined) byDomain.set(entry.domain, [entry]);
    else held.push(entry);
  }

  const out: ShopStanding[] = [];
  for (const [domain, entries] of byDomain) {
    const receipts = entries.map(({ receipt }) => receipt);
    const times = receipts.map(issued).sort();
    const shopAccount = receipts[0]?.coin.shop ?? "";

    let relationship: ShopStanding["relationship"] = null;
    if (resolve !== undefined && shopAccount !== "") {
      try {
        const status = await resolve(agent, shopAccount);
        relationship =
          status === null
            ? null
            : { id: status.id.toString(), state: status.state, live: status.live };
      } catch {
        // A node we could not reach is not evidence of anything.
        relationship = null;
      }
    }

    out.push({
      domain,
      shopAccount,
      receipts: receipts.length,
      settled: totalByAsset(receipts),
      first: times[0] ?? "",
      last: times[times.length - 1] ?? "",
      relationship,
    });
  }
  return out.sort((a, b) => b.receipts - a.receipts || a.domain.localeCompare(b.domain));
}

/** Per asset, because adding EURR to CCD would be a lie with a number on it. */
function totalByAsset(receipts: readonly ReceiptPayload[]): Readonly<Record<string, string>> {
  const totals = new Map<string, bigint>();
  for (const receipt of receipts) {
    let amount: bigint;
    try {
      amount = BigInt(receipt.coin.amount);
    } catch {
      continue;
    }
    totals.set(receipt.coin.asset, (totals.get(receipt.coin.asset) ?? 0n) + amount);
  }
  return Object.fromEntries([...totals.entries()].sort().map(([k, v]) => [k, v.toString()]));
}

function readSignals(input: {
  accepted: number;
  rejected: readonly Rejected[];
  shops: readonly ShopStanding[];
  first: string | null;
  last: string | null;
  askingDomain: string | undefined;
  consultedChain: boolean;
}): readonly Signal[] {
  const signals: Signal[] = [];

  if (input.accepted === 0) signals.push("no_evidence");
  if (input.shops.length === 1) signals.push("single_shop");
  if (
    input.askingDomain !== undefined &&
    input.shops.length === 1 &&
    input.shops[0]?.domain === input.askingDomain
  ) {
    signals.push("only_my_own_receipts");
  }
  if (
    input.accepted > 1 &&
    input.first !== null &&
    input.last !== null &&
    new Date(input.last).getTime() - new Date(input.first).getTime() < ESTABLISHED_SPAN_MS
  ) {
    signals.push("all_within_a_day");
  }
  if (input.rejected.some((r) => r.reason !== "disputed")) signals.push("unverifiable_claims");
  if (input.rejected.some((r) => r.reason === "disputed")) signals.push("disputed_receipts");

  if (input.consultedChain && input.shops.length > 0) {
    if (input.shops.every((shop) => shop.relationship === null)) {
      signals.push("receipt_without_relationship");
    }
    if (!input.shops.some((shop) => shop.relationship?.live === true)) {
      signals.push("no_live_relationship");
    }
  }

  return signals;
}

function read(
  accepted: number,
  shops: readonly ShopStanding[],
  first: string | null,
  last: string | null,
  signals: readonly Signal[],
): Standing["reading"] {
  if (accepted === 0) return "unknown";
  if (signals.includes("disputed_receipts")) return "thin";
  if (shops.length < ESTABLISHED_SHOPS) return "thin";
  if (first === null || last === null) return "thin";
  const span = new Date(last).getTime() - new Date(first).getTime();
  return span >= ESTABLISHED_SPAN_MS ? "established" : "thin";
}

function explain(
  reading: Standing["reading"],
  accepted: number,
  shops: readonly ShopStanding[],
  signals: readonly Signal[],
  rejected: readonly Rejected[],
  now: Date,
): readonly string[] {
  const lines: string[] = [];

  if (accepted === 0) {
    lines.push("Nothing checkable was shown, so there is nothing to go on.");
  } else {
    lines.push(
      `${accepted} receipt${accepted === 1 ? "" : "s"} verified, from ${shops.length} shop${shops.length === 1 ? "" : "s"}.`,
    );
  }

  for (const signal of signals) {
    lines.push(SIGNAL_WORDS[signal]);
  }

  if (rejected.length > 0) {
    lines.push(
      `${rejected.length} presented receipt${rejected.length === 1 ? " was" : "s were"} discarded: ${rejected
        .map((r) => r.reason)
        .join(", ")}.`,
    );
  }

  if (reading === "established") {
    lines.push("This agent has been trusted by more than one shop, over more than a day.");
  } else if (reading === "thin") {
    lines.push("This is evidence that something worked once, not evidence of a track record.");
  }

  // Dated on purpose: a standing is a reading taken at a moment, and a reader
  // who caches it should be able to see how old their reading is.
  lines.push(`Read at ${now.toISOString()}.`);
  return lines;
}

const SIGNAL_WORDS: Readonly<Record<Signal, string>> = {
  no_evidence: "No verified receipts at all.",
  single_shop: "Every receipt is from the same shop.",
  only_my_own_receipts:
    "Every receipt is one this shop signed itself, so it says nothing this shop did not already know.",
  all_within_a_day: "Every sale happened inside a single day.",
  unverifiable_claims: "Some of what was presented could not be checked.",
  disputed_receipts: "At least one settlement is disputed.",
  no_live_relationship: "No relationship for these shops is live on the contract right now.",
  receipt_without_relationship:
    "The contract shows no relationship for any of these shops — which can simply mean they were revoked.",
};

const AUTHENTICITY = new Set(["bad_signature", "wrong_key", "not_canonical"]);

/**
 * When the receipt says it was issued, as an ISO string.
 *
 * Upstream carries `issuedAt` as unix seconds, and everything here compares
 * and sorts times as ISO strings — which works because ISO-8601 in UTC sorts
 * lexicographically. Converting once, here, keeps that property in one place.
 */
function issued(receipt: ReceiptPayload): string {
  return new Date(receipt.issuedAt * 1000).toISOString();
}

function short(hash: string): string {
  return hash.length <= 12 ? hash : `${hash.slice(0, 8)}…`;
}
