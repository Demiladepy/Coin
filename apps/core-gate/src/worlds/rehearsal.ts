import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import type { CoinAuthorityDeps, RelationshipStatus } from "@coin/authority";
import { applyTenthRule } from "@coin/authority";
import type { CoinTerms } from "@coin/policy";
import { WINE_SHOP_POLICY, domainHash, policyHash } from "@coin/policy";
import type { AgentRegistry } from "@coin/registry";
import { PinnedAgentRegistry, agentActiveCheck, registryNetworkOf } from "@coin/registry";
import type { ConsentDocument } from "@coin/consent";
import { hashConsent } from "@coin/consent";
import { checkAccept, checkCoinAction, issueActionToken } from "@coin/shop";
import { type Item, findItem } from "@coin/wine-shop";
import type {
  ActionOutcome,
  ChainAction,
  GateWorld,
  NewRelationship,
  PaymentOutcome,
  RelationshipFacts,
} from "../gate.js";

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const AGENT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SHOP = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const SPONSOR = "3JzqJH2FqYk9J8HjX3rJ6cH2xw6sQJ5dXfLw2v7Uo5W8x9Qk2s";
const DOMAIN = "vinoteca.example";
const TOKEN = "EURR";
const DECIMALS = 2;
const SECRET = "rehearsal-shop-secret-at-least-32-characters";
const NETWORK = "ccd:4221332d34e1694168c2a0c0b3fd0f27" as const;

interface Row {
  readonly id: bigint;
  readonly terms: CoinTerms;
  state: "Pending" | "Active" | "Revoked" | "Ended";
  periodStart: Date;
  spent: bigint;
  leaseExpiry: Date;
  settledCount: bigint;
  totalSettled: bigint;
}

/**
 * # The rehearsal world
 *
 * A simulated chain and a simulated shop — but **not** simulated authority.
 *
 * Payments go through the real `applyTenthRule`, non-payment routes through the
 * real `checkCoinAction`, and both evaluate the real Cedar policy against a
 * real salted terms hash. What is faked is the transport: there is no node, no
 * facilitator, and no HTTP.
 *
 * So a green rehearsal proves the sequence, the refusal codes, the cap
 * arithmetic, the period, the lease and the policy. It does **not** prove the
 * chain transport, the x402 facilitator, or the wallet. Those are what the live
 * world is for, and the transcript says which mode produced it so the two can
 * never be confused.
 *
 * It is deliberately not called a "mock": it is a second implementation of the
 * same port, and it is allowed to refuse things the real one would refuse.
 */
export class RehearsalWorld implements GateWorld {
  readonly network = "testnet" as const;
  readonly contract = { index: 9001n, subindex: 0n };

  private clock: Date;
  private readonly rows = new Map<string, Row>();
  private nextId = 1n;
  private transactions = 0;
  /** Every wait the gate asked for, so the transcript can show the real cost. */
  readonly waits: { seconds: number; why: string }[] = [];

  constructor(
    startAt = new Date("2026-12-02T12:00:00.000Z"),
    /**
     * Where the Agent Registry check reads from.
     *
     * Empty by default, and never consulted by default: a rehearsal
     * relationship names no registry entry, so the check has nothing to ask
     * about and the rehearsal stays offline. Pass a registry, and terms that
     * name a token id, to rehearse the refusals.
     */
    private readonly registry: AgentRegistry = new PinnedAgentRegistry(new Map()),
  ) {
    this.clock = startAt;
  }

  async createRelationship(input: NewRelationship): Promise<ChainAction & { id: bigint }> {
    const id = this.nextId;
    this.nextId += 1n;
    const terms: CoinTerms = {
      version: 1,
      salt: id.toString(16).padStart(64, "e"),
      statement: `My agent may spend up to ${input.cap} base units of ${TOKEN} at ${DOMAIN}.`,
      owner: OWNER,
      agent: AGENT,
      shop: { account: SHOP, domain: DOMAIN },
      token: { id: TOKEN, decimals: DECIMALS },
      cap: input.cap.toString(),
      periodSeconds: input.periodSeconds,
      leaseSeconds: input.leaseSeconds,
      cedarPolicy: WINE_SHOP_POLICY,
    };
    this.rows.set(id.toString(), {
      id,
      terms,
      state: "Pending",
      periodStart: this.clock,
      spent: 0n,
      // While Pending this is the shop's deadline to accept.
      leaseExpiry: this.after(3600),
      settledCount: 0n,
      totalSettled: 0n,
    });
    return { id, transactionHash: this.hash("create") };
  }

  async acceptAsShop(id: bigint): Promise<ChainAction> {
    const row = this.require(id);
    if (row.state !== "Pending") throw new Error(`relationship ${id} is ${row.state}, not Pending`);

    // The shop's last cheap no. After this line it is a counterparty, and
    // every remaining objection has to be made in front of a customer.
    const decision = await checkAccept(
      {
        status: this.toStatus(row),
        terms: row.terms,
        consent: consentFor(row.terms),
        now: this.clock,
      },
      {
        shop: SHOP,
        domain: DOMAIN,
        asset: TOKEN,
        assetDecimals: DECIMALS,
        network: NETWORK,
        // The rehearsal has run no identity proof and registered no agent, so
        // insisting on either would refuse the relationship the rehearsal
        // exists to exercise. What the gate still enforces here is everything
        // that does not need the network: the terms hashing to the chain's
        // commitment, the domain, the asset, the limit and the window.
        requireVerifiedConsent: false,
        requireRegisteredAgent: false,
      },
    );
    if (!decision.accept) {
      throw new Error(`the shop refused to accept relationship ${id}: ${decision.message}`);
    }

    row.state = "Active";
    row.periodStart = this.clock;
    row.spent = 0n;
    row.leaseExpiry = this.after(row.terms.leaseSeconds);
    return { transactionHash: this.hash("accept") };
  }

  async revokeAsOwner(id: bigint): Promise<ChainAction> {
    const row = this.require(id);
    row.state = "Revoked";
    return { transactionHash: this.hash("revoke") };
  }

  async statusOf(id: bigint): Promise<RelationshipFacts> {
    const status = this.toStatus(this.require(id));
    return {
      live: status.live,
      reason: status.reason,
      cap: status.cap,
      remaining: status.remaining,
      settledCount: status.settledCount,
      decimals: status.decimals,
      tokenId: status.tokenId,
    };
  }

  async pay(input: { relationshipId: bigint; sku: string }): Promise<PaymentOutcome> {
    const item = findItem(input.sku);
    if (item === undefined) throw new Error(`the shop does not sell "${input.sku}"`);
    const row = this.require(input.relationshipId);

    const result = await applyTenthRule(
      this.deps(),
      this.payload(),
      this.requirements(item),
    );
    if (!result.ok) {
      return { settled: false, refusal: `coin_${result.refusal}`, message: result.message };
    }

    // Settled. Book it, exactly as `record_spend` would: roll the period first,
    // then add — and refuse over the cap, because the contract would.
    const start = this.effectivePeriodStart(row);
    const base = start.getTime() === row.periodStart.getTime() ? row.spent : 0n;
    const next = base + item.price;
    if (next > BigInt(row.terms.cap)) {
      return { settled: false, refusal: "coin_over_cap", message: "the contract refused the spend" };
    }
    row.periodStart = start;
    row.spent = next;
    row.settledCount += 1n;
    row.totalSettled += item.price;

    return { settled: true, transactionHash: this.hash("settle") };
  }

  async act(input: { relationshipId: bigint; action: string }): Promise<ActionOutcome> {
    const row = this.require(input.relationshipId);
    const token = issueActionToken(SECRET, {
      relationshipId: row.id,
      agent: AGENT,
      shop: SHOP,
      leaseExpiry: row.leaseExpiry,
      now: this.clock,
    });

    const decision = await checkCoinAction(
      { deps: this.deps(), secret: SECRET },
      { action: input.action, authorization: `Bearer ${token}`, now: this.clock },
    );
    if (decision.allowed) return { allowed: true, httpStatus: 200 };
    return {
      allowed: false,
      refusal: decision.refusal,
      httpStatus: decision.httpStatus,
      message: decision.message,
    };
  }

  /** Instant: the rehearsal has a virtual clock, so a five-minute lease costs nothing. */
  async wait(seconds: number, why: string): Promise<void> {
    this.waits.push({ seconds, why });
    this.clock = this.after(seconds);
  }

  // -- the world's innards --------------------------------------------------

  private deps(): CoinAuthorityDeps {
    return {
      resolve: async (agent, shop) => {
        const row = [...this.rows.values()].find(
          (r) => r.terms.agent === agent && r.terms.shop.account === shop,
        );
        // Newest wins, as the contract's (agent, shop) index does.
        const newest = [...this.rows.values()]
          .filter((r) => r.terms.agent === agent && r.terms.shop.account === shop)
          .sort((a, b) => Number(b.id - a.id))[0];
        const chosen = newest ?? row;
        return chosen === undefined ? null : this.toStatus(chosen);
      },
      isAgentActive: agentActiveCheck({
        registry: this.registry,
        // A relationship that names no registry entry is accepted here. The
        // rehearsal's job is the payment path; refusing every payment in it
        // because no agent has been registered would rehearse nothing.
        required: false,
        readClaim: async (agent, relationshipId) => {
          const terms = this.rows.get(relationshipId.toString())?.terms;
          if (terms?.agentRegistry === undefined) return null;
          return {
            tokenId: terms.agentRegistry.tokenId,
            owner: terms.owner,
            agent: terms.agent,
            network: registryNetworkOf(NETWORK) ?? "testnet",
          };
        },
      }),
      loadTerms: async (relationshipId) => this.rows.get(relationshipId.toString())?.terms ?? null,
    };
  }

  private toStatus(row: Row): RelationshipStatus {
    const expired = this.clock.getTime() > row.leaseExpiry.getTime();
    const reason =
      row.state === "Revoked"
        ? "RevokedByOwner"
        : row.state === "Ended"
          ? "EndedByShop"
          : row.state === "Pending"
            ? expired
              ? "AcceptWindowClosed"
              : "AwaitingShop"
            : expired
              ? "LeaseExpired"
              : "Live";
    const start = this.effectivePeriodStart(row);
    const spent = start.getTime() === row.periodStart.getTime() ? row.spent : 0n;
    const cap = BigInt(row.terms.cap);

    return {
      id: row.id,
      live: reason === "Live",
      reason,
      state: row.state,
      owner: OWNER,
      renewer: null,
      agent: AGENT,
      shop: SHOP,
      facilitator: SPONSOR,
      shopDomainHash: domainHash(DOMAIN),
      policyHash: policyHash(row.terms),
      consentAnchor: hashConsent(consentFor(row.terms)),
      tokenId: TOKEN,
      decimals: DECIMALS,
      cap,
      spentThisPeriod: spent,
      remaining: cap > spent ? cap - spent : 0n,
      periodStart: start,
      periodEnd: new Date(start.getTime() + row.terms.periodSeconds * 1000),
      leaseExpiry: row.leaseExpiry,
      now: this.clock,
      settledCount: row.settledCount,
      totalSettled: row.totalSettled,
    };
  }

  /** Rolls by whole periods, as the contract does. */
  private effectivePeriodStart(row: Row): Date {
    const periodMs = row.terms.periodSeconds * 1000;
    const elapsed = this.clock.getTime() - row.periodStart.getTime();
    if (elapsed <= 0) return row.periodStart;
    const whole = Math.floor(elapsed / periodMs);
    return new Date(row.periodStart.getTime() + whole * periodMs);
  }

  private requirements(item: Item): PaymentRequirements {
    return {
      scheme: "exact",
      network: NETWORK,
      asset: TOKEN,
      amount: item.price.toString(),
      payTo: SHOP,
      maxTimeoutSeconds: 15,
      extra: {
        feePayer: SPONSOR,
        coin: { action: "pay", context: { category: item.category, sku: item.sku } },
      },
    };
  }

  private payload(): PaymentPayload {
    return {
      x402Version: 2,
      resource: { url: `https://${DOMAIN}/orders` },
      accepted: this.requirements(findItem("wine-rioja-2021")!),
      payload: {
        signedTransaction: {
          version: 1,
          header: { sender: AGENT, nonce: 1, expiry: 0, sponsor: { address: SPONSOR } },
          signatures: { sender: { 0: { 0: "rehearsal" } }, sponsor: {} },
        },
      },
    };
  }

  private require(id: bigint): Row {
    const row = this.rows.get(id.toString());
    if (row === undefined) throw new Error(`no relationship ${id}`);
    return row;
  }

  private after(seconds: number): Date {
    return new Date(this.clock.getTime() + seconds * 1000);
  }

  /** Looks like a transaction hash so the transcript's links look real. */
  private hash(kind: string): string {
    this.transactions += 1;
    const seed = `${kind}${this.transactions}`;
    let out = "";
    for (let i = 0; i < 64; i += 1) {
      out += "0123456789abcdef"[(seed.charCodeAt(i % seed.length) * (i + 7)) % 16];
    }
    return out;
  }
}

/**
 * The consent the rehearsal owner gave.
 *
 * Carries no `verification`, because the rehearsal has never run an identity
 * proof. The accept gate can therefore refuse it for exactly that, which is
 * the behaviour worth rehearsing — a consent that claimed a proof it never had
 * would pass a check made of the same claim.
 */
function consentFor(terms: CoinTerms): ConsentDocument {
  return {
    version: 1,
    statement: terms.statement,
    owner: terms.owner,
    agent: terms.agent,
    shop: terms.shop.account,
    policyHash: policyHash(terms),
    agreedAt: "2026-12-02T12:00:00.000Z",
  };
}
