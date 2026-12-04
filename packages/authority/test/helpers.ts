import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import type { CoinTerms } from "@coin/policy";
import { WINE_SHOP_POLICY, domainHash, policyHash } from "@coin/policy";
import type { CoinAuthorityDeps, RelationshipStatus } from "../src/index.js";

export const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
export const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
export const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
export const SPONSOR = "3JzqJH2FqYk9J8HjX3rJ6cH2xw6sQJ5dXfLw2v7Uo5W8x9Qk2s";
export const OTHER_AGENT = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";

export const TESTNET = "ccd:4221332d34e1694168c2a0c0b3fd0f27" as const;
export const DOMAIN = "vinoteca.example";
export const RESOURCE_URL = `https://${DOMAIN}/orders`;

/** EUR 60 a month, groceries and wine only. 2 decimals, so 6000 base units. */
export const CAP = 6_000n;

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

export const NOW = new Date("2026-12-01T12:00:00.000Z");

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
    leaseExpiry: new Date("2026-12-02T12:00:00.000Z"),
    now: NOW,
    settledCount: 0n,
    totalSettled: 0n,
    ...overrides,
  };
}

export function requirements(overrides: Partial<PaymentRequirements> = {}): PaymentRequirements {
  return {
    scheme: "exact",
    network: TESTNET,
    asset: "EURR",
    amount: "1800", // 18.00 EURR
    payTo: SHOP,
    maxTimeoutSeconds: 15,
    extra: { feePayer: SPONSOR, coin: { action: "pay", context: { category: "wine" } } },
    ...overrides,
  };
}

/** A payload shaped like the Concordium exact scheme's, with the agent as sender. */
export function payload(options: { sender?: string; url?: string | null; omitHeader?: boolean } = {}): PaymentPayload {
  const sender = options.sender ?? AGENT;
  const url = options.url === undefined ? RESOURCE_URL : options.url;
  const inner = options.omitHeader === true
    ? { sender }
    : {
        signedTransaction: {
          version: 1,
          header: { sender, nonce: 42, expiry: 1_700_000_300, numSignatures: 1, sponsor: { address: SPONSOR, numSignatures: 1 } },
          payload: { tokenId: "EURR", recipient: SHOP, amount: "1800" },
          signatures: { sender: { 0: { 0: "a1b2c3" } }, sponsor: {} },
        },
      };

  return {
    x402Version: 2,
    ...(url === null ? {} : { resource: { url, description: "Wine", mimeType: "application/json" } }),
    accepted: requirements(),
    payload: inner,
  };
}

export interface FakeDepsOptions {
  readonly resolved?: RelationshipStatus | null;
  readonly agentActive?: boolean;
  readonly agentActiveThrows?: boolean;
  readonly storedTerms?: CoinTerms | null;
}

export interface FakeDeps extends CoinAuthorityDeps {
  readonly calls: { resolve: Array<[string, string]>; isAgentActive: Array<[string, bigint]> };
}

export function fakeDeps(options: FakeDepsOptions = {}): FakeDeps {
  const calls: FakeDeps["calls"] = { resolve: [], isAgentActive: [] };
  const resolved = options.resolved === undefined ? status() : options.resolved;
  const stored = options.storedTerms === undefined ? terms() : options.storedTerms;
  return {
    calls,
    async resolve(agent, shop) {
      calls.resolve.push([agent, shop]);
      return resolved;
    },
    async isAgentActive(agent, id) {
      calls.isAgentActive.push([agent, id]);
      if (options.agentActiveThrows === true) throw new Error("registry unreachable");
      return options.agentActive ?? true;
    },
    async loadTerms() {
      return stored;
    },
  };
}
