import type { CoinAuthorityDeps, RelationshipStatus, SpendRecord } from "@coin/authority";
import type { CoinTerms } from "@coin/policy";
import { WINE_SHOP_POLICY, domainHash, policyHash } from "@coin/policy";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";

export const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
export const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
export const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
export const SPONSOR = "3JzqJH2FqYk9J8HjX3rJ6cH2xw6sQJ5dXfLw2v7Uo5W8x9Qk2s";
export const TESTNET = "ccd:4221332d34e1694168c2a0c0b3fd0f27" as const;
export const DOMAIN = "vinoteca.example";
export const CAP = 6_000n;
export const SECRET = "a-shop-secret-at-least-32-characters-long";
export const NOW = new Date("2026-12-01T12:00:00.000Z");
/**
 * Relative to the real clock, not a fixed date.
 *
 * This was `2026-12-02T12:00:00Z` — a date that was comfortably in the future
 * when it was written and silently became the past, at which point the action
 * tokens it issues are genuinely expired and the Express adapter's tests start
 * failing for a reason that has nothing to do with the code. A lease is a
 * duration from now; the fixture has to be one too.
 */
export const LEASE_EXPIRY = new Date(Date.now() + 24 * 60 * 60 * 1000);

export function terms(overrides: Partial<CoinTerms> = {}): CoinTerms {
  return {
    version: 1,
    salt: "c".repeat(64),
    statement: "EUR 60 a month at vinoteca.example, groceries and wine only.",
    owner: OWNER,
    agent: AGENT,
    shop: { account: SHOP, domain: DOMAIN },
    token: { id: "EURR", decimals: 2 },
    cap: CAP.toString(),
    periodSeconds: 30 * 24 * 60 * 60,
    leaseSeconds: 24 * 60 * 60,
    cedarPolicy: WINE_SHOP_POLICY,
    ...overrides,
  };
}

export function status(overrides: Partial<RelationshipStatus> = {}): RelationshipStatus {
  return {
    id: 7n,
    live: true,
    reason: "Live",
    state: "Active",
    owner: OWNER,
    renewer: null,
    agent: AGENT,
    shop: SHOP,
    facilitator: SPONSOR,
    shopDomainHash: domainHash(DOMAIN),
    policyHash: policyHash(terms()),
    consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    tokenId: "EURR",
    decimals: 2,
    cap: CAP,
    spentThisPeriod: 0n,
    remaining: CAP,
    periodStart: new Date("2026-11-20T00:00:00.000Z"),
    periodEnd: new Date("2026-12-20T00:00:00.000Z"),
    leaseExpiry: LEASE_EXPIRY,
    now: NOW,
    settledCount: 3n,
    totalSettled: 0n,
    ...overrides,
  };
}

export function requirements(overrides: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: "exact",
    network: TESTNET,
    asset: "EURR",
    amount: "1800",
    payTo: SHOP,
    maxTimeoutSeconds: 15,
    extra: { feePayer: SPONSOR, coin: { action: "pay", context: { category: "wine" } } },
    ...overrides,
  };
}

export function payload(): PaymentPayload {
  return {
    x402Version: 2,
    resource: { url: `https://${DOMAIN}/orders`, description: "Wine" },
    accepted: requirements(),
    payload: {
      signedTransaction: {
        version: 1,
        header: { sender: AGENT, nonce: 42, expiry: 1_700_000_300, sponsor: { address: SPONSOR } },
        payload: { tokenId: "EURR", recipient: SHOP, amount: "1800" },
        signatures: { sender: { 0: { 0: "a1b2c3" } }, sponsor: {} },
      },
    },
  };
}

export interface FakeDeps extends CoinAuthorityDeps {
  resolveCount: number;
  /** Swap the answer mid-test, to model a revoke landing between hooks. */
  setStatus(next: RelationshipStatus | null): void;
}

export function fakeDeps(
  options: { initial?: RelationshipStatus | null; storedTerms?: CoinTerms | null; agentActive?: boolean } = {},
): FakeDeps {
  let current = options.initial === undefined ? status() : options.initial;
  const stored = options.storedTerms === undefined ? terms() : options.storedTerms;
  const deps: FakeDeps = {
    resolveCount: 0,
    setStatus(next) {
      current = next;
    },
    async resolve() {
      deps.resolveCount += 1;
      return current;
    },
    async isAgentActive() {
      return options.agentActive ?? true;
    },
    async loadTerms() {
      return stored;
    },
  };
  return deps;
}

export function fakeRecorder(options: { failTimes?: number; error?: string } = {}) {
  const records: SpendRecord[] = [];
  let failures = options.failTimes ?? 0;
  return {
    records,
    async recordSpend(record: SpendRecord) {
      records.push(record);
      if (failures > 0) {
        failures -= 1;
        throw new Error(options.error ?? "node unreachable");
      }
      return { transactionHash: "record-tx", remaining: CAP - record.amount };
    },
  };
}

export const SETTLEMENT_TX = "a1b2c3d4e5f6789012345678901234567890abcdef1234567890abcdef123456";

export function settleResultContext(extra: { transaction?: string } = {}) {
  return {
    paymentPayload: payload(),
    requirements: requirements(),
    declaredExtensions: {},
    phase: "settle" as unknown as never,
    result: {
      success: true,
      transaction: extra.transaction ?? SETTLEMENT_TX,
      network: TESTNET,
      payer: AGENT,
    },
  } as never;
}

export function verifyContext() {
  return {
    paymentPayload: payload(),
    requirements: requirements(),
    declaredExtensions: {},
  } as never;
}
