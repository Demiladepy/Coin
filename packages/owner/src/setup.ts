import { createHash } from "node:crypto";
import type { CoinTerms } from "@coin/policy";
import type { RelationshipChoices } from "./choices.js";
import { SetupError, parseMajorUnits, writePolicy, writeStatement } from "./statement.js";
import {
  assertValidTerms,
  canonicalJson,
  createSalt,
  domainHash,
  normaliseDomain,
  policyHash,
} from "@coin/policy";

/**
 * The owner's consent, in the shape Concordium's Human Consent Request anchors.
 *
 * Piotr confirmed that Human Consent Request is an identity proof with consent
 * wording attached, anchored on-chain with the same audit-anchor pattern as
 * Verify & Access, and that the wording itself "is defined by the use-case, and
 * is not visible on chain". So the wording is ours to choose, and the anchor is
 * a hash of this document.
 *
 * `verificationAnchor` is what makes the consent anchor mean something. Without
 * it, the anchor is a hash of a string we wrote ourselves and proves nothing —
 * docs/01-findings.md #6. With the Verification Audit Anchor transaction from
 * Verify & Access in it, the consent points at a real on-chain identity event.
 */
export interface ConsentDocument {
  readonly version: 1;
  /** What the human was shown and agreed to, word for word. */
  readonly statement: string;
  readonly owner: string;
  readonly agent: string;
  readonly shop: string;
  /** The terms this consent is for. */
  readonly policyHash: string;
  /** RFC 3339, when the human said yes. */
  readonly agreedAt: string;
  /** The Verify & Access audit-anchor transaction hash, when there is one. */
  readonly verificationAnchor?: string;
}

export interface PreparedRelationship {
  readonly terms: CoinTerms;
  readonly policyHash: string;
  readonly shopDomainHash: string;
  readonly consent: ConsentDocument;
  readonly consentAnchor: string;
  /** Cap in base units, as the contract stores it. */
  readonly capBaseUnits: bigint;
  /** What the owner app passes to the contract's `create`. */
  readonly createParams: CreateParams;
}

/** Mirrors the contract's `CreateParams`, with amounts as decimal strings. */
export interface CreateParams {
  readonly agent: string;
  readonly shop: string;
  readonly renewer: string | null;
  readonly shop_domain_hash: string;
  readonly consent_anchor: string;
  readonly accept_window_seconds: number;
  readonly terms: {
    readonly token_id: string;
    readonly decimals: number;
    readonly cap: string;
    readonly period_seconds: number;
    readonly lease_seconds: number;
    readonly policy_hash: string;
  };
}

/** Contract limits, repeated so the owner app can refuse before signing. */
const MAX_LEASE_SECONDS = 7 * 24 * 60 * 60;
const MIN_PERIOD_SECONDS = 60;
const MAX_PERIOD_SECONDS = 366 * 24 * 60 * 60;
const DEFAULT_ACCEPT_WINDOW_SECONDS = 60 * 60;

/**
 * Turn what the owner chose into the terms document, its hash, the consent
 * document, and the parameters for the contract — all consistent with each
 * other by construction.
 *
 * Everything hashed here is hashed once, in one place, so the owner's copy and
 * the shop's copy cannot drift. The shop receives `terms` verbatim.
 */
export function prepareRelationship(
  choices: RelationshipChoices,
  options: {
    readonly now?: Date;
    readonly salt?: string;
    readonly verificationAnchor?: string;
    readonly acceptWindowSeconds?: number;
  } = {},
): PreparedRelationship {
  const now = options.now ?? new Date();

  if (choices.agent === choices.owner || choices.shop.account === choices.owner || choices.agent === choices.shop.account) {
    throw new SetupError("the owner, the agent and the shop must be three different accounts");
  }
  if (choices.renewer !== undefined && choices.renewer === choices.agent) {
    throw new SetupError("the renewal key must not be the agent, or the agent could keep itself alive");
  }
  if (choices.allowedCategories.length === 0) {
    throw new SetupError("choose at least one category the agent may buy, or it can buy nothing");
  }

  const capBaseUnits = parseMajorUnits(choices.capMajor, choices.token.decimals);
  if (capBaseUnits <= 0n) throw new SetupError("the spending limit must be more than zero");

  const periodSeconds = Math.round(choices.periodDays * 24 * 60 * 60);
  const leaseSeconds = Math.round(choices.leaseHours * 60 * 60);
  if (periodSeconds < MIN_PERIOD_SECONDS || periodSeconds > MAX_PERIOD_SECONDS) {
    throw new SetupError("the budget period must be between one minute and a year");
  }
  if (leaseSeconds < 1 || leaseSeconds > MAX_LEASE_SECONDS) {
    throw new SetupError("the lease must be between one second and seven days");
  }

  const domain = normaliseDomain(choices.shop.domain);
  const statement = writeStatement(choices, domain);

  const terms: CoinTerms = {
    version: 1,
    salt: options.salt ?? createSalt(),
    statement,
    owner: choices.owner,
    agent: choices.agent,
    shop: { account: choices.shop.account, domain },
    token: { id: choices.token.id, decimals: choices.token.decimals },
    cap: capBaseUnits.toString(),
    periodSeconds,
    leaseSeconds,
    cedarPolicy: writePolicy(choices),
  };
  assertValidTerms(terms);

  const hash = policyHash(terms);
  const consent: ConsentDocument = {
    version: 1,
    statement,
    owner: choices.owner,
    agent: choices.agent,
    shop: choices.shop.account,
    policyHash: hash,
    agreedAt: now.toISOString(),
    ...(options.verificationAnchor === undefined ? {} : { verificationAnchor: options.verificationAnchor }),
  };

  return {
    terms,
    policyHash: hash,
    shopDomainHash: domainHash(domain),
    consent,
    consentAnchor: hashConsent(consent),
    capBaseUnits,
    createParams: {
      agent: choices.agent,
      shop: choices.shop.account,
      renewer: choices.renewer ?? null,
      shop_domain_hash: domainHash(domain),
      consent_anchor: hashConsent(consent),
      accept_window_seconds: options.acceptWindowSeconds ?? DEFAULT_ACCEPT_WINDOW_SECONDS,
      terms: {
        token_id: terms.token.id,
        decimals: terms.token.decimals,
        cap: terms.cap,
        period_seconds: terms.periodSeconds,
        lease_seconds: terms.leaseSeconds,
        policy_hash: hash,
      },
    },
  };
}


/**
 * The anchor the contract stores.
 *
 * Uses the same `canonicalJson` as the terms hash rather than a second
 * implementation: two ways to canonicalise is two ways to disagree.
 */
export function hashConsent(consent: ConsentDocument): string {
  return createHash("sha256").update(canonicalJson(consent), "utf8").digest("hex");
}
