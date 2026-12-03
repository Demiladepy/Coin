import { randomUUID } from "node:crypto";
import type { Artifact, OfferPayload, ReceiptPayload } from "./documents.js";
import { PAYLOAD_VERSION, signOffer, signReceipt } from "./documents.js";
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

export interface HeldOffer {
  readonly payload: OfferPayload;
  readonly artifact: Artifact;
}

export interface HeldReceipt {
  readonly payload: ReceiptPayload;
  readonly artifact: Artifact;
}

export interface ReceiptStore {
  rememberOffer(digest: string, held: HeldOffer): void;
  offer(digest: string): HeldOffer | null;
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
  ): (HeldOffer & { readonly digest: string }) | null;
  rememberReceipt(held: HeldReceipt): void;
  /** Newest first. */
  receipts(filter?: {
    readonly agent?: string;
    readonly relationshipId?: string;
  }): readonly HeldReceipt[];
}

export class InMemoryStore implements ReceiptStore {
  private readonly offers = new Map<string, HeldOffer>();
  private readonly kept: HeldReceipt[] = [];

  constructor(private readonly limit = 500) {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error("a store keeps a positive whole number of receipts");
    }
  }

  rememberOffer(digest: string, held: HeldOffer): void {
    this.offers.set(digest, held);
    // Offers are short-lived; keep the map from growing without bound in a
    // long-running demo.
    if (this.offers.size > this.limit * 2) {
      const oldest = this.offers.keys().next();
      if (!oldest.done) this.offers.delete(oldest.value);
    }
  }

  offer(digest: string): HeldOffer | null {
    return this.offers.get(digest) ?? null;
  }

  findOffer(
    match: { resource: string; asset: string; amount: string; action: string },
    now: Date,
  ): (HeldOffer & { readonly digest: string }) | null {
    let best: (HeldOffer & { digest: string }) | null = null;
    for (const [digest, held] of this.offers) {
      const { payload } = held;
      if (
        payload.resourceUrl !== match.resource ||
        payload.asset !== match.asset ||
        payload.amount !== match.amount ||
        payload.coin.action !== match.action
      ) {
        continue;
      }
      if (payload.validUntil * 1000 <= now.getTime()) continue;
      if (best === null || payload.coin.issuedAt > best.payload.coin.issuedAt) {
        best = { ...held, digest };
      }
    }
    return best;
  }

  rememberReceipt(held: HeldReceipt): void {
    this.kept.unshift(held);
    if (this.kept.length > this.limit) this.kept.length = this.limit;
  }

  receipts(filter: { agent?: string; relationshipId?: string } = {}): readonly HeldReceipt[] {
    return this.kept.filter(
      ({ payload }) =>
        (filter.agent === undefined || payload.payer === filter.agent) &&
        (filter.relationshipId === undefined ||
          payload.coin.relationshipId === filter.relationshipId),
    );
  }
}

export interface OfferDraft {
  /** The paid resource, as a URL. Upstream's `resourceUrl`. */
  readonly resource: string;
  readonly action?: string;
  readonly asset: string;
  readonly decimals: number;
  readonly amount: bigint;
  readonly description: string;
  /** Seconds. Defaults to five minutes, and is capped at an hour. */
  readonly validForSeconds?: number;
  /** Which `accepts[]` entry this offer is for. Unsigned, per upstream §4.1.1. */
  readonly acceptIndex?: number;
}

export interface ReceiptDraft {
  readonly offerDigest: string | null;
  readonly relationshipId: bigint;
  readonly agent: string;
  readonly owner: string;
  readonly resource: string;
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
   * When the receipt was issued. Defaults to now.
   *
   * Upstream's `issuedAt`, and it is the receipt's own time rather than the
   * settlement's. The shop does not observe the settlement instant precisely
   * — the chain does — so a receipt that claimed to be that instant would be
   * asserting something it does not know. The settlement is named by
   * `transaction`, and anybody who wants its time can ask the chain.
   */
  readonly issuedAt?: Date;
}

/** An offer must not outlive the 402 that carried it by much. */
export const MAX_OFFER_SECONDS = 60 * 60;

export interface BookConfig {
  readonly signer: ReceiptSigner;
  readonly shop: string;
  readonly domain: string;
  /** The payment network, as x402 names it. Signed into every document. */
  readonly network: string;
  /** Defaults to `"exact"`, the only scheme Coin implements. */
  readonly scheme?: string;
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

  get domain(): string {
    return this.config.domain;
  }

  /** What a shop serves so anyone can check its receipts. */
  get publicKey(): { readonly keyId: string; readonly jwk: ReceiptSigner["publicKeyJwk"] } {
    return { keyId: this.config.signer.keyId, jwk: this.config.signer.publicKeyJwk };
  }

  offer(draft: OfferDraft): HeldOffer & { readonly digest: string } {
    const now = this.config.now?.() ?? new Date();
    const seconds = Math.min(
      MAX_OFFER_SECONDS,
      Math.max(1, Math.floor(draft.validForSeconds ?? 300)),
    );
    const payload: OfferPayload = {
      version: PAYLOAD_VERSION,
      resourceUrl: draft.resource,
      scheme: this.config.scheme ?? "exact",
      network: this.config.network,
      asset: draft.asset,
      payTo: this.config.shop,
      amount: draft.amount.toString(),
      validUntil: Math.floor(now.getTime() / 1000) + seconds,
      coin: {
        v: PAYLOAD_VERSION,
        domain: this.config.domain,
        action: draft.action ?? "pay",
        decimals: draft.decimals,
        description: draft.description,
        nonce: this.config.nonce?.() ?? randomUUID(),
        issuedAt: now.toISOString(),
      },
    };
    const signed = signOffer(
      this.config.signer,
      payload,
      draft.acceptIndex === undefined ? {} : { acceptIndex: draft.acceptIndex },
    );
    const held: HeldOffer = { payload, artifact: signed.artifact };
    this.store.rememberOffer(signed.digest, held);
    return { ...held, digest: signed.digest };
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
  receipt(draft: ReceiptDraft): HeldReceipt & { readonly digest: string } {
    const now = this.config.now?.() ?? new Date();
    const payload: ReceiptPayload = {
      version: PAYLOAD_VERSION,
      network: this.config.network,
      resourceUrl: draft.resource,
      payer: draft.agent,
      issuedAt: Math.floor((draft.issuedAt ?? now).getTime() / 1000),
      transaction: draft.settlementTx,
      coin: {
        v: PAYLOAD_VERSION,
        offerDigest: draft.offerDigest,
        relationshipId: draft.relationshipId.toString(),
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
        recordTx: draft.recordTx,
      },
    };
    const signed = signReceipt(this.config.signer, payload);
    const held: HeldReceipt = { payload, artifact: signed.artifact };
    this.store.rememberReceipt(held);
    return { ...held, digest: signed.digest };
  }

  knownOffer(digest: string): boolean {
    return this.store.offer(digest) !== null;
  }

  /** The offer a settled sale answers, if this shop signed one for it. */
  offerFor(
    match: {
      readonly resource: string;
      readonly asset: string;
      readonly amount: string;
      readonly action: string;
    },
    now?: Date,
  ): (HeldOffer & { readonly digest: string }) | null {
    return this.store.findOffer(match, now ?? this.config.now?.() ?? new Date());
  }

  history(filter?: {
    readonly agent?: string;
    readonly relationshipId?: string;
  }): readonly HeldReceipt[] {
    return this.store.receipts(filter);
  }
}
