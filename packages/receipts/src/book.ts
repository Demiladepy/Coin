import { randomUUID } from "node:crypto";
import type { Offer, Receipt, Signed } from "./documents.js";
import { signOffer, signReceipt } from "./documents.js";
import type { ReceiptSigner } from "./keys.js";

/**
 * # The shop's book of offers and receipts
 *
 * Deliberately small, and deliberately the shop's own: there is no central
 * place that collects receipts, because a central place that collects receipts
 * is a central place that watches everybody's agents. A shop keeps what it
 * signed. An agent keeps what it was given. Reputation is assembled from
 * documents an agent chooses to show, which is the only version of this that
 * does not need a new trusted party.
 *
 * The default store is in memory, which is right for a demo and wrong for a
 * shop. `ReceiptStore` is the seam.
 */

export interface ReceiptStore {
  rememberOffer(digest: string, offer: Offer, signed: Signed): void;
  offer(digest: string): { readonly offer: Offer; readonly signed: Signed } | null;
  /**
   * The offer this sale answers, found by what the sale and the offer have in
   * common.
   *
   * The 402 carries a signed offer out; nothing in x402 carries its digest
   * back. So at settlement the shop looks in its own book for the offer it
   * made for this resource, at this price, still inside its window — which it
   * can do precisely because the book is its own. Newest match wins; no match
   * is reported as no match, never as a guess.
   */
  findOffer(
    match: {
      readonly resource: string;
      readonly asset: string;
      readonly amount: string;
      readonly action: string;
    },
    now: Date,
  ): { readonly offer: Offer; readonly signed: Signed; readonly digest: string } | null;
  rememberReceipt(receipt: Receipt, signed: Signed): void;
  /** Newest first. */
  receipts(filter?: { readonly agent?: string; readonly relationshipId?: string }): readonly {
    readonly receipt: Receipt;
    readonly signed: Signed;
  }[];
}

export class InMemoryStore implements ReceiptStore {
  private readonly offers = new Map<string, { offer: Offer; signed: Signed }>();
  private readonly kept: { receipt: Receipt; signed: Signed }[] = [];

  constructor(private readonly limit = 500) {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error("a store keeps a positive whole number of receipts");
    }
  }

  rememberOffer(digest: string, offer: Offer, signed: Signed): void {
    this.offers.set(digest, { offer, signed });
    // Offers are short-lived; keep the map from growing without bound in a
    // long-running demo.
    if (this.offers.size > this.limit * 2) {
      const oldest = this.offers.keys().next();
      if (!oldest.done) this.offers.delete(oldest.value);
    }
  }

  offer(digest: string): { readonly offer: Offer; readonly signed: Signed } | null {
    return this.offers.get(digest) ?? null;
  }

  findOffer(
    match: { resource: string; asset: string; amount: string; action: string },
    now: Date,
  ): { readonly offer: Offer; readonly signed: Signed; readonly digest: string } | null {
    let best: { offer: Offer; signed: Signed; digest: string } | null = null;
    for (const [digest, held] of this.offers) {
      const { offer } = held;
      if (
        offer.resource !== match.resource ||
        offer.asset !== match.asset ||
        offer.amount !== match.amount ||
        offer.action !== match.action
      ) {
        continue;
      }
      if (new Date(offer.expiresAt).getTime() <= now.getTime()) continue;
      if (best === null || offer.issuedAt > best.offer.issuedAt) {
        best = { offer, signed: held.signed, digest };
      }
    }
    return best;
  }

  rememberReceipt(receipt: Receipt, signed: Signed): void {
    this.kept.unshift({ receipt, signed });
    if (this.kept.length > this.limit) this.kept.length = this.limit;
  }

  receipts(filter: { agent?: string; relationshipId?: string } = {}): readonly {
    receipt: Receipt;
    signed: Signed;
  }[] {
    return this.kept.filter(
      ({ receipt }) =>
        (filter.agent === undefined || receipt.agent === filter.agent) &&
        (filter.relationshipId === undefined || receipt.relationshipId === filter.relationshipId),
    );
  }
}

export interface OfferDraft {
  readonly resource: string;
  readonly action?: string;
  readonly asset: string;
  readonly decimals: number;
  readonly amount: bigint;
  readonly description: string;
  /** Seconds. Defaults to five minutes, and is capped at an hour. */
  readonly validForSeconds?: number;
}

export interface ReceiptDraft {
  readonly offerDigest: string | null;
  readonly relationshipId: bigint;
  readonly agent: string;
  readonly owner: string;
  readonly action: string;
  readonly asset: string;
  readonly decimals: number;
  readonly amount: bigint;
  readonly remaining: bigint;
  readonly cap: bigint;
  readonly periodEnd: Date;
  readonly policyHash: string;
  readonly settlementTx: string;
  readonly recordTx: string | null;
  /**
   * When the sale settled. Defaults to now.
   *
   * The shop's own clock either way — it is signing the document, so it could
   * write any time it liked. Explicit here because a settlement and the
   * receipt for it are not always the same instant, and a receipt that claims
   * they were is a small lie nobody needs.
   */
  readonly settledAt?: Date;
}

/** An offer must not outlive the 402 that carried it by much. */
export const MAX_OFFER_SECONDS = 60 * 60;

export interface BookConfig {
  readonly signer: ReceiptSigner;
  readonly shop: string;
  readonly domain: string;
  readonly store?: ReceiptStore;
  now?: () => Date;
  /** For tests. Production uses `randomUUID`. */
  nonce?: () => string;
}

export class ReceiptBook {
  private readonly store: ReceiptStore;

  constructor(private readonly config: BookConfig) {
    this.store = config.store ?? new InMemoryStore();
  }

  get keyId(): string {
    return this.config.signer.keyId;
  }

  /** What a shop serves so anyone can check its receipts. */
  get publicKey(): { readonly keyId: string; readonly jwk: ReceiptSigner["publicKeyJwk"] } {
    return { keyId: this.config.signer.keyId, jwk: this.config.signer.publicKeyJwk };
  }

  offer(draft: OfferDraft): { readonly offer: Offer; readonly signed: Signed; readonly digest: string } {
    const now = this.config.now?.() ?? new Date();
    const seconds = Math.min(MAX_OFFER_SECONDS, Math.max(1, Math.floor(draft.validForSeconds ?? 300)));
    const offer: Offer = {
      v: 1,
      kind: "offer",
      shop: this.config.shop,
      domain: this.config.domain,
      resource: draft.resource,
      action: draft.action ?? "pay",
      asset: draft.asset,
      decimals: draft.decimals,
      amount: draft.amount.toString(),
      description: draft.description,
      nonce: this.config.nonce?.() ?? randomUUID(),
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + seconds * 1000).toISOString(),
    };
    const signed = signOffer(this.config.signer, offer);
    this.store.rememberOffer(signed.digest, offer, signed);
    return { offer, signed, digest: signed.digest };
  }

  /**
   * The receipt for a settled sale.
   *
   * `offerDigest` is taken on trust from the caller, because the only caller
   * is the shop's own extension and it has just read the offer out of the
   * payment it verified. What is *not* taken on trust is whether the offer is
   * one this shop signed: `knownOffer` answers that, and a receipt for an
   * offer the shop never made is worth saying out loud.
   */
  receipt(draft: ReceiptDraft): { readonly receipt: Receipt; readonly signed: Signed } {
    const now = this.config.now?.() ?? new Date();
    const receipt: Receipt = {
      v: 1,
      kind: "receipt",
      offerDigest: draft.offerDigest,
      relationshipId: draft.relationshipId.toString(),
      agent: draft.agent,
      owner: draft.owner,
      shop: this.config.shop,
      domain: this.config.domain,
      action: draft.action,
      asset: draft.asset,
      decimals: draft.decimals,
      amount: draft.amount.toString(),
      remaining: draft.remaining.toString(),
      cap: draft.cap.toString(),
      periodEnd: draft.periodEnd.toISOString(),
      policyHash: draft.policyHash,
      settlementTx: draft.settlementTx,
      recordTx: draft.recordTx,
      settledAt: (draft.settledAt ?? now).toISOString(),
    };
    const signed = signReceipt(this.config.signer, receipt);
    this.store.rememberReceipt(receipt, signed);
    return { receipt, signed };
  }

  knownOffer(digest: string): boolean {
    return this.store.offer(digest) !== null;
  }

  /** The offer a settled sale answers, if this shop signed one for it. */
  offerFor(
    match: { readonly resource: string; readonly asset: string; readonly amount: string; readonly action: string },
    now?: Date,
  ): { readonly offer: Offer; readonly signed: Signed; readonly digest: string } | null {
    return this.store.findOffer(match, now ?? this.config.now?.() ?? new Date());
  }

  history(filter?: { readonly agent?: string; readonly relationshipId?: string }) {
    return this.store.receipts(filter);
  }
}
