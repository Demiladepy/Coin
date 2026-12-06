import type { CoinAuthorityDeps, RelationshipStatus, SpendRecord } from "@coin/authority";
import type { ConsentDocument } from "@coin/consent";
import { hashConsent } from "@coin/consent";
import type { CoinTerms } from "@coin/policy";
import { WINE_SHOP_POLICY, domainHash, policyHash } from "@coin/policy";
import type { AgentRegistry } from "@coin/registry";
import { HostedAgentRegistry, agentActiveCheck, registryNetworkOf } from "@coin/registry";
import { CcdScanReader } from "@coin/consent";
import { DecisionLog, checkAccept, issueActionToken } from "@coin/shop";
import { InMemoryStore, ReceiptBook, generateReceiptKey, signerFromPem } from "@coin/receipts";
import { createApp } from "./app.js";
import type { ShopIdentity } from "./catalogue.js";

/**
 * # The shop with no chain
 *
 * Runs the real app, the real guard and the real policy against an in-memory
 * relationship, so the non-payment half of the demo works with no node, no
 * keys and no facilitator. `.env.example` has promised this as `COIN_MODE=dev`
 * since the first commit; this is it.
 *
 * What is real here: the Cedar policy, the terms hash, the action tokens, the
 * tenth rule's policy and liveness checks, every refusal message, and the
 * decision feed on the page.
 *
 * What is not: the relationship is held in a variable instead of on chain, and
 * `/orders` cannot take money because there is no facilitator — it answers 503
 * and says so. **Never use this for the submission demo.** The point of Coin is
 * that the enforcement is outside the agent and on a chain; a demo of it
 * against a variable would be a demo of nothing.
 */

const SHOP_ACCOUNT = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const AGENT_ACCOUNT = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const OWNER_ACCOUNT = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";
const DOMAIN = "vinoteca.example";
const SECRET = "dev-only-shop-secret-at-least-32-characters-long";
const NETWORK = "ccd:4221332d34e1694168c2a0c0b3fd0f27" as const;

/**
 * The dev agent's CIS-8004 token id, when there is one.
 *
 * Unset, the shop still asks the registry nothing and says so on every boot:
 * a relationship that names no registry entry is accepted, because insisting
 * on one here would only mean refusing every payment in a mode that has no
 * registered agent to name.
 *
 * Set, the check is live and binding — the real hosted registry is read over
 * the network, and the agent must still be active, still owned by the owner
 * these terms name, and still paying from this account.
 */
const AGENT_TOKEN_ID = process.env["COIN_AGENT_TOKEN_ID"];

export function devTerms(): CoinTerms {
  return {
    version: 1,
    salt: "d".repeat(64),
    statement: "EUR 60 a month at vinoteca.example, groceries and wine only.",
    owner: OWNER_ACCOUNT,
    agent: AGENT_ACCOUNT,
    shop: { account: SHOP_ACCOUNT, domain: DOMAIN },
    token: { id: "EURR", decimals: 2 },
    cap: "6000",
    periodSeconds: 30 * 24 * 60 * 60,
    leaseSeconds: 24 * 60 * 60,
    cedarPolicy: WINE_SHOP_POLICY,
    // Spread rather than set, because the terms are hashed into `policy_hash`
    // and `undefined` members are dropped from the canonical form. Naming the
    // key with no value would change nothing on chain but would read as
    // though it did.
    ...(AGENT_TOKEN_ID === undefined ? {} : { agentRegistry: { tokenId: AGENT_TOKEN_ID } }),
  };
}

/**
 * The consent the dev owner gave.
 *
 * No `verification` member, and that absence is the honest part: dev mode has
 * never run an identity proof, so a consent claiming one would be a lie the
 * accept gate would then cheerfully verify against a hash of the same lie. A
 * consent with no proof hashes differently from one with it, so the shop can
 * tell which kind it was handed — see docs/01-findings.md #6.
 */
export function devConsent(): ConsentDocument {
  const terms = devTerms();
  return {
    version: 1,
    statement: terms.statement,
    owner: OWNER_ACCOUNT,
    agent: AGENT_ACCOUNT,
    shop: SHOP_ACCOUNT,
    policyHash: policyHash(terms),
    agreedAt: "2026-12-01T12:00:00.000Z",
  };
}

export function devStatus(now: Date = new Date()): RelationshipStatus {
  const terms = devTerms();
  return {
    id: 7n,
    live: true,
    reason: "Live",
    state: "Active",
    owner: OWNER_ACCOUNT,
    renewer: null,
    agent: AGENT_ACCOUNT,
    shop: SHOP_ACCOUNT,
    facilitator: null,
    shopDomainHash: domainHash(DOMAIN),
    policyHash: policyHash(terms),
    consentAnchor: hashConsent(devConsent()),
    tokenId: "EURR",
    decimals: 2,
    cap: 6_000n,
    spentThisPeriod: 1_800n,
    remaining: 4_200n,
    periodStart: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
    periodEnd: new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000),
    // A duration from now, never a fixed date. See docs/01-findings.md #14 for
    // what a hard-coded expiry did to the test suite two days after it was
    // written.
    leaseExpiry: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    now,
    settledCount: 1n,
    totalSettled: 1_800n,
  };
}

/** An in-memory world that the real guard cannot tell from a chain. */
export function devWorld(options: { readonly registry?: AgentRegistry } = {}) {
  let status: RelationshipStatus | null = devStatus();
  const spends: SpendRecord[] = [];
  // The registry check is the one part of dev mode that reaches a real chain.
  // It can, because reading CIS-8004 needs no account, no funds and no keys —
  // so the check a shop would run in production is the check that runs here.
  const registryCheck = agentActiveCheck({
    registry: options.registry ?? new HostedAgentRegistry(),
    required: AGENT_TOKEN_ID !== undefined,
    readClaim: async () => {
      const terms = devTerms();
      if (terms.agentRegistry === undefined) return null;
      return {
        tokenId: terms.agentRegistry.tokenId,
        owner: terms.owner,
        agent: terms.agent,
        network: registryNetworkOf(NETWORK) ?? "testnet",
      };
    },
  });
  const deps: CoinAuthorityDeps = {
    async resolve(agent, shop) {
      if (status === null) return null;
      if (agent !== status.agent || shop !== status.shop) return null;
      // Re-stamp `now` on every read, so a lease genuinely lapses while the
      // process is running rather than being frozen at startup.
      return { ...status, now: new Date() };
    },
    isAgentActive: registryCheck,
    async loadTerms() {
      return devTerms();
    },
  };
  return {
    deps,
    spends,
    recorder: {
      async recordSpend(record: SpendRecord) {
        spends.push(record);
        if (status !== null) {
          const spent = status.spentThisPeriod + record.amount;
          status = {
            ...status,
            spentThisPeriod: spent,
            remaining: status.cap > spent ? status.cap - spent : 0n,
            settledCount: status.settledCount + 1n,
            totalSettled: status.totalSettled + record.amount,
          };
        }
        return { transactionHash: "dev-no-chain", remaining: status?.remaining ?? 0n };
      },
    },
    /** Model the owner pressing Stop, so a refusal can be shown live. */
    revoke() {
      if (status !== null) {
        status = { ...status, live: false, state: "Revoked", reason: "RevokedByOwner" };
      }
    },
  };
}

/**
 * The dev shop as an Express app, without binding a port.
 *
 * Split out of `main` so the same app can be served by a long-running process
 * locally and by a serverless function in a deployment. Nothing about the
 * shop changes between the two; only who calls `listen`.
 */
export function createDevApp() {
  const shop: ShopIdentity = {
    account: SHOP_ACCOUNT,
    domain: DOMAIN,
    asset: "EURR",
    assetDecimals: 2,
    network: NETWORK,
  };
  const world = devWorld();
  const decisions = new DecisionLog(60);
  // A real key and real signatures, over a relationship that is a variable.
  // The crypto is the honest part of dev mode; the relationship is not.
  const receipts = new ReceiptBook({
    signer: signerFromPem(generateReceiptKey().privateKeyPem),
    shop: SHOP_ACCOUNT,
    domain: DOMAIN,
    network: shop.network,
    store: new InMemoryStore(50),
  });

  const app = createApp({
    shop,
    deps: world.deps,
    secret: SECRET,
    decisions,
    receipts,
    ephemeralReceiptKey: true,
    // Registered before the catch-all 404. Added to the returned app instead,
    // they would never be reached — which is exactly what happened to
    // `/dev/revoke` until the seam existed.
    extraRoutes: (dev) => {
      /**
       * Run the accept gate against this shop's relationship and show every
       * verdict, strict and lax.
       *
       * The gate is the shop's last cheap no — after accepting it is a
       * counterparty, and every later objection is made in front of a
       * customer. Exposing it as a route is not how a shop would use it; it is
       * how a reader checks that it does what this project says it does.
       *
       * Strict insists on a verified consent and a registered agent, and dev
       * mode has neither, so it refuses. That refusal is the honest answer and
       * not a bug: see docs/01-findings.md #6 and errand 8.
       */
      dev.get("/dev/accept-check", async (req, res) => {
        const status = { ...devStatus(), state: "Pending" as const, live: false, reason: "AwaitingShop" as const };
        const base = {
          shop: SHOP_ACCOUNT,
          domain: DOMAIN,
          asset: "EURR",
          assetDecimals: 2,
          network: NETWORK,
          chain: new CcdScanReader({ network: "testnet" }),
        };
        const ask = (strict: boolean) =>
          checkAccept(
            { status, terms: devTerms(), consent: devConsent() },
            { ...base, requireVerifiedConsent: strict, requireRegisteredAgent: strict },
          );
        const [strict, lax] = await Promise.all([ask(true), ask(false)]);
        res.json({
          consentAnchor: status.consentAnchor,
          policyHash: status.policyHash,
          strict,
          lax,
          note:
            String(req.query["note"] ?? "") === "off"
              ? undefined
              : "strict refuses because dev mode has run no identity proof and registered no agent. Both are errands, not code.",
        });
      });

      // Lets the demo show a live refusal without a wallet.
      dev.post("/dev/revoke", (_req, res) => {
        world.revoke();
        res.json({ revoked: true, note: "the owner has withdrawn authority; try the routes again" });
      });

      /**
       * Sign an offer and a receipt for it, so the pair can be looked at
       * without a facilitator. Both are real documents under a real key; what
       * is fake is that no money moved, which the answer says.
       */
      dev.post("/dev/receipt", (_req, res) => {
        const status = devStatus();
        const offer = receipts.offer({
          resource: `https://${DOMAIN}/orders`,
          asset: status.tokenId,
          decimals: status.decimals,
          amount: 1_800n,
          description: "Rioja Reserva 2021 (wine-rioja-2021)",
        });
        const settled = receipts.receipt({
          offerDigest: offer.digest,
          relationshipId: status.id,
          agent: status.agent,
          owner: status.owner,
          resource: `https://${DOMAIN}/orders`,
          action: "pay",
          asset: status.tokenId,
          decimals: status.decimals,
          amount: 1_800n,
          remaining: status.remaining - 1_800n,
          cap: status.cap,
          periodEnd: status.periodEnd,
          policyHash: status.policyHash,
          settlementTx: "dev-settlement-not-a-real-transaction",
          recordTx: null,
        });
        res.json({
          note: "Real signatures over a relationship that is a variable. No money moved.",
          verify:
            "Both are x402 offer-receipt artifacts. Check them with @x402/extensions/offer-receipt against /.well-known/did.json.",
          offerDigest: offer.digest,
          offer: { payload: offer.payload, artifact: offer.artifact },
          receipt: { payload: settled.payload, artifact: settled.artifact },
        });
      });
    },
  });

  return app;
}

export function main(): void {
  const app = createDevApp();
  const token = issueActionToken(SECRET, {
    relationshipId: 7n,
    agent: AGENT_ACCOUNT,
    shop: SHOP_ACCOUNT,
    leaseExpiry: devStatus().leaseExpiry,
  });

  const port = Number(process.env["WINE_SHOP_PORT"] ?? 4021);
  app.listen(port, () => {
    const base = `http://localhost:${port}`;
    console.log(`
[coin] DEV MODE — no chain, no keys, no facilitator.`);
    console.log(`[coin] The policy, the terms hash and every refusal are real.`);
    console.log(`[coin] The relationship is a variable. Do not demo this.
`);
    console.log(`  The shop's own view   ${base}/`);
    console.log(`  Allowed action        curl -H "authorization: Bearer ${token}" ${base}/orders`);
    console.log(`  Refused action        curl -X POST -H "authorization: Bearer ${token}" ${base}/orders/ord_1/address`);
    console.log(`  No token at all       curl ${base}/orders`);
    console.log(`  Sign a receipt        curl -X POST ${base}/dev/receipt`);
    console.log(`  The key to check it   curl ${base}/coin/receipt-key`);
    console.log(`  Then stop the agent   curl -X POST ${base}/dev/revoke`);
    console.log(`
  Watch ${base}/ while you run those.
`);
  });
}
