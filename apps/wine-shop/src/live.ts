/**
 * # The shop, against the real chain
 *
 * Dev mode exists so a fresh clone runs with no setup, and it is honest about
 * being a variable. This is the other one: the relationship it checks is the
 * relationship on Concordium testnet, and nothing here is invented.
 *
 * The shop holds **no key**. Every call it makes is an `invokeContract` read,
 * which needs no account and no funds — so the thing a judge can run is the
 * thing a shop would actually run, rather than a privileged version of it.
 *
 * The one thing it cannot do without a key is `record_spend`. That is the
 * bookkeeping half, and this project's rule is that authority fails closed
 * while bookkeeping fails open: a shop that cannot book a spend still honours
 * a payment it already decided to allow, and says so. See `docs/01-findings.md`.
 */

import { readFileSync, statSync } from "node:fs";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";
import { ContractAddress } from "@concordium/web-sdk";
import { CoinContractClient, loadSigner, moduleSchemaBytes } from "@coin/contract-client";
import { formatAmount } from "@coin/authority";
import type { CoinAuthorityDeps, RelationshipStatus, SpendRecord, SpendRecorder } from "@coin/authority";
import type { CoinTerms } from "@coin/policy";
import { HostedAgentRegistry, agentActiveCheck, registryNetworkOf } from "@coin/registry";
import type { Express, RequestHandler } from "express";
import { DecisionLog, coinGuard, issueActionToken } from "@coin/shop";
import { InMemoryStore, ReceiptBook, receiptKeyFromSeed, signerFromPem } from "@coin/receipts";
import { createApp } from "./app.js";
import { buildPaymentMiddleware } from "./payments.js";
import { planSettlement, settlementPayload } from "./settlement.js";
import type { SettlementEnv } from "./settlement.js";
import type { ShopIdentity } from "./catalogue.js";
import type { ProofSnapshot } from "./page.js";

/** Concordium testnet's genesis hash, the CAIP-2 reference for this chain. */
export const TESTNET_GENESIS = "4221332d34e1694168c2a0c0b3fd0f27";

export interface LiveConfig {
  /** `"<index>,<subindex>"`, as `scripts/deploy.mjs` writes it into `.env`. */
  readonly contract: string;
  /**
   * The relationship this shop reads, if it is known at boot.
   *
   * Only the demo console uses it, and only to print an id a viewer can paste
   * into an explorer. Optional because the shop resolves the relationship from
   * `(agent, shop)` on every request and never needs to be told which one.
   */
  readonly relationshipId?: string;
  /** Transaction hashes from docs/LIVE.json, for the landing page's proof links. */
  readonly tx?: Readonly<Record<string, string>>;
  /**
   * Runs one whole x402 payment and reports what the cap did, for the demo's
   * one button that spends money. Only a shop holding a key can supply it.
   */
  readonly payHandler?: RequestHandler;
  /** `"<host>:<port>"`. Defaults to Concordium's public testnet node. */
  readonly grpc?: string;
  readonly network?: string;
  /** The chain's genesis hash, for the CAIP-2 network id. Defaults to testnet. */
  readonly genesis?: string;
  /** The terms document the owner signed. Must hash to the chain's policy. */
  readonly terms: CoinTerms;
  /**
   * Where `terms` was read from, so the shop can notice it changing.
   *
   * Optional: the tests build terms in memory and have no file. Without it
   * the shop behaves as it always did and holds the boot-time document.
   */
  readonly termsPath?: string;
}

export function parseContract(text: string): ContractAddress.Type {
  const [index, subindex] = text.split(",").map((part) => part.trim());
  if (index === undefined || subindex === undefined) {
    throw new Error(`COIN_CONTRACT should be "<index>,<subindex>", got "${text}"`);
  }
  return ContractAddress.create(BigInt(index), BigInt(subindex));
}

/** Read the terms the chain committed to. Shipped for the demo; see docs/terms.json. */
export function readTerms(path: string): CoinTerms {
  return JSON.parse(readFileSync(path, "utf8")) as CoinTerms;
}

/**
 * The terms document as it is on disk *now*, not as it was at boot.
 *
 * This cost a whole recording take. `scripts/anchor-consent.mjs` revokes the
 * old relationship, creates a new one, and rewrites `docs/terms.json` with the
 * new policy. A shop process started before that still held the previous
 * document in memory, so it reproduced a policy hash the chain no longer
 * committed to and refused every action with `policy_hash_mismatch` — the
 * shop's copy of the terms really did not match the terms on chain, and the
 * guard was right to say so. The bug was that the shop had no way to notice
 * the file under it had changed.
 *
 * Stat per call, parse only when the file moved. The guard reads terms once
 * per request, so this is one `stat` per request and nothing else.
 */
export function termsReloader(path: string): () => CoinTerms {
  let at = -1;
  let held: CoinTerms | null = null;
  return () => {
    const stamp = statSync(path).mtimeMs;
    if (held === null || stamp !== at) {
      held = readTerms(path);
      at = stamp;
    }
    return held;
  };
}

/** CCDScan's permalink for a contract, so a reader can leave the page here. */
export function ccdScanContractUrl(contract: string): string {
  const [index = "0", subindex = "0"] = contract.split(",").map((part) => part.trim());
  return (
    "https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract" +
    `&dcontractAddressIndex=${index}&dcontractAddressSubIndex=${subindex}`
  );
}

/**
 * "6 days left", "ran out 2 days ago" — the lease in the words a human uses.
 *
 * Floored, never rounded, and the owner app's `compactLease` floors too. Six
 * days and twenty hours is "6 days left" in both places: rounding it up would
 * overstate a deadline, and worse, would have the shop's page and the owner's
 * disagree about one relationship in a way a reader would be right to find
 * suspicious.
 */
export function leaseWords(expiry: Date, now: Date = new Date()): string {
  const seconds = Math.round((expiry.getTime() - now.getTime()) / 1000);
  const past = seconds < 0;
  const n = Math.abs(seconds);
  const [value, unit] =
    n < 3600
      ? [Math.max(1, Math.floor(n / 60)), "minute"]
      : n < 86_400
        ? [Math.floor(n / 3600), "hour"]
        : [Math.floor(n / 86_400), "day"];
  const words = `${value} ${unit}${value === 1 ? "" : "s"}`;
  return past ? `ran out ${words} ago` : `${words} left`;
}

/**
 * The relationship, shaped for the strip at the top of the shop's page.
 *
 * Formatting only. Every value is the contract's own, and `contractUrl` is a
 * public explorer rather than anything this project serves, so a reader who
 * distrusts the page has somewhere to go from every line of it.
 */
export function proofOf(
  status: RelationshipStatus,
  contract: string,
  now: Date = new Date(),
): ProofSnapshot {
  const token = { decimals: status.decimals, tokenId: status.tokenId };
  return {
    contract,
    relationshipId: status.id.toString(),
    state: status.state,
    live: status.live,
    reason: status.reason,
    remaining: formatAmount(status.remaining, token),
    cap: formatAmount(status.cap, token),
    spent: formatAmount(status.spentThisPeriod, token),
    used: status.cap === 0n ? 0 : Number((status.spentThisPeriod * 10_000n) / status.cap) / 10_000,
    leaseWords: leaseWords(status.leaseExpiry, now),
    policyHash: status.policyHash,
    consentAnchor: status.consentAnchor,
    readAt: now.toISOString(),
    contractUrl: ccdScanContractUrl(contract),
  };
}

export function liveWorld(config: LiveConfig) {
  const currentTerms =
    config.termsPath === undefined ? () => config.terms : termsReloader(config.termsPath);
  const [host, port] = (config.grpc ?? "grpc.testnet.concordium.com:20000").split(":");
  const grpc = new ConcordiumGRPCNodeClient(host ?? "", Number(port ?? 20000), credentials.createSsl());
  const client = new CoinContractClient({
    grpc,
    contract: parseContract(config.contract),
    // `moduleSchemaBytes()` rather than `Buffer.from(b64).buffer`. A Buffer's
    // `.buffer` is the allocator's, not the data's: for anything Node decides
    // to take from its pool it is an 8 KiB arena at some offset, so the schema
    // parser reads whatever is next to it and says "Missing Schema Version".
    // It worked locally and failed on Vercel, which is the worst version of
    // this bug: pooling depends on the size, and the size depends on the
    // build. See docs/01-findings.md.
    moduleSchema: moduleSchemaBytes(),
    // No signer. The shop reads; it does not write.
  });

  const network = config.network ?? "testnet";
  const registryCheck = agentActiveCheck({
    registry: new HostedAgentRegistry(),
    required: config.terms.agentRegistry !== undefined,
    readClaim: async () => {
      const entry = config.terms.agentRegistry;
      if (entry === undefined) return null;
      return {
        tokenId: entry.tokenId,
        owner: config.terms.owner,
        agent: config.terms.agent,
        network: registryNetworkOf(network) ?? "testnet",
      };
    },
  });

  const deps: CoinAuthorityDeps = {
    /**
     * One `invokeContract` round trip per payment.
     *
     * A rejection is the contract answering "no such relationship" and becomes
     * a refusal. A thrown error means we could not ask, and must not be
     * mistaken for one — so it propagates rather than returning null.
     */
    async resolve(agent: string, shop: string): Promise<RelationshipStatus | null> {
      return client.resolve(agent, shop);
    },
    isAgentActive: registryCheck,
    async loadTerms(): Promise<CoinTerms> {
      return currentTerms();
    },
  };

  return {
    deps,
    client,
    /**
     * Bookkeeping, fail-open and keyless.
     *
     * The deployed shop holds no key, so it cannot write the spend. It returns
     * the relationship's own remaining balance, read back from the chain, and
     * flags that the booking did not happen.
     *
     * This is only honest while no money moves. `recordingWorld` is what
     * replaces it the moment a facilitator is configured, and
     * `planSettlement` is what stops the two being confused: a shop with a
     * facilitator and this recorder would take real payments and never debit
     * the cap.
     */
    recorder: {
      async recordSpend(record: SpendRecord) {
        const status = await client.resolve(config.terms.agent, config.terms.shop.account);
        return {
          transactionHash: "not-recorded-no-key",
          remaining: status?.remaining ?? 0n,
          note: `This shop holds no key, so the spend of ${record.amount} was not booked on chain. Authority was still checked against the contract, and failed closed.`,
        };
      },
    },
  };
}

/**
 * A client that can sign `record_spend`, from a key file outside the repo.
 *
 * Separate from `liveWorld` because the reading half must stay keyless: that
 * is the claim the deployment makes and the reason a judge can believe the
 * enforcement is not privileged. This is the one place in the shop that holds
 * a key, it is only reached when settlement is configured, and `loadSigner`
 * refuses a key file that is inside the working tree, so the key cannot be
 * committed even by accident.
 *
 * It does **not** fall back when the key is missing or wrong. A recorder that
 * quietly degrades to the keyless stand-in is exactly the failure this module
 * exists to prevent.
 */
export function signingRecorder(config: LiveConfig, keyFile: string, account: string): SpendRecorder {
  const [host, port] = (config.grpc ?? "grpc.testnet.concordium.com:20000").split(":");
  const grpc = new ConcordiumGRPCNodeClient(host ?? "", Number(port ?? 20000), credentials.createSsl());
  const client = new CoinContractClient({
    grpc,
    contract: parseContract(config.contract),
    moduleSchema: moduleSchemaBytes(),
    signer: loadSigner(keyFile, {
      network: config.network ?? "testnet",
      expectAccount: account,
    }),
  });
  return {
    async recordSpend(record: SpendRecord) {
      // Throws on anything it cannot confirm, including a stale settled count
      // and a relationship that did not move. `onUnrecordedSpend` is
      // "fail-closed", so a throw here means the shop does not fulfil and the
      // payment is reconciled by hand -- which is the right answer, because an
      // unrecorded spend means the cap is wrong and that is the one state Coin
      // cannot reason about.
      return client.recordSpend(record);
    },
  };
}

/**
 * The live shop as an Express app, reading contract 13270,0.
 *
 * Deliberately *not* a variant of `createDevApp`. Dev mode's honesty rests on
 * saying out loud that its relationship is invented; this one's rests on never
 * inventing anything. Sharing a constructor between them would mean one flag
 * deciding which of those two claims the page makes, and a flag is exactly the
 * thing a reader cannot check.
 *
 * `POST /orders` still answers 503 until a facilitator key is configured. That
 * is the one honest answer available: a shop with no facilitator cannot take
 * money, and faking the settlement would be the single thing that would make
 * the rest of this worthless.
 */
/**
 * The strip's snapshot, read from the chain and held for three seconds.
 *
 * The page polls every 1.5s and there can be many readers, so reading per
 * request would mean dozens of `invokeContract` calls a minute at a public
 * node for one row that changes when a transaction lands. Three seconds is
 * shorter than a block.
 *
 * It does not weaken what the page claims, and that is worth being precise
 * about: `readAt` is the moment the chain actually answered, so the "read N
 * ago" counter shows the age of the read rather than the age of the request.
 * A cache that lied about this would be worse than no strip. The decisions
 * the guard makes are not cached at all — those re-read the contract every
 * time, which is where it matters.
 */
export function proofReader(
  world: { readonly deps: CoinAuthorityDeps },
  config: LiveConfig,
  ttlMs = 3000,
): () => Promise<ProofSnapshot | null> {
  let held: { readonly at: number; readonly proof: ProofSnapshot | null } | null = null;
  let inFlight: Promise<ProofSnapshot | null> | null = null;
  return async () => {
    const now = Date.now();
    if (held !== null && now - held.at < ttlMs) return held.proof;
    // One read in flight at a time, so a burst of polls does not become a
    // burst of chain reads.
    inFlight ??= (async () => {
      try {
        // One retry. The first gRPC call out of a cold serverless instance
        // sets up a TLS connection to a public node and sometimes does not
        // finish in time; the second one has the channel. The guard does not
        // retry and must not — a payment decision that cannot read the
        // contract fails closed, immediately.
        const status = await world.deps
          .resolve(config.terms.agent, config.terms.shop.account)
          .catch(async () => world.deps.resolve(config.terms.agent, config.terms.shop.account));
        const proof = status === null ? null : proofOf(status, config.contract);
        held = { at: Date.now(), proof };
        return proof;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  };
}

export function createLiveApp(
  config: LiveConfig & { readonly secret: string; readonly env?: SettlementEnv },
): Express {
  const world = liveWorld(config);
  // Read once, at boot, so the 503, the page's chip and `/coin/settlement`
  // cannot disagree about whether this shop can take money.
  const settlement = planSettlement(config.env ?? process.env);
  const network = `ccd:${config.genesis ?? TESTNET_GENESIS}` as `${string}:${string}`;
  const shop: ShopIdentity = {
    account: config.terms.shop.account,
    domain: config.terms.shop.domain,
    asset: config.terms.token.id,
    assetDecimals: config.terms.token.decimals,
    network,
    // The catalogue is in cents; CCD is in micro-CCD. See `priceScale`.
    priceScale: 10n ** BigInt(config.terms.token.decimals - 2),
  };
  const decisions = new DecisionLog(60);
  // Derived, not generated. A serverless shop is many processes, and a key made
  // at boot means the instance that signs a receipt and the instance that
  // serves the did:web document can be different ones — a valid signature
  // against a valid document that nonetheless does not verify, which is the
  // worst failure mode available to a project arguing its evidence is
  // checkable. The seed is public, so the receipt proves the shop's statement
  // and not the shop's identity, and the key route says that in words.
  const key = receiptKeyFromSeed(
    process.env["COIN_RECEIPT_SEED"] ?? `coin-demo-receipt-key:${shop.domain}:${config.contract}`,
  );
  const receipts = new ReceiptBook({
    signer: signerFromPem(key.privateKeyPem),
    shop: shop.account,
    domain: shop.domain,
    network: shop.network,
    store: new InMemoryStore(50),
  });

  /**
   * Ask the real guard the three questions, at boot, and log the answers.
   *
   * A deployed shop's decision feed is the visible half of the argument, and a
   * judge opening the page cold would otherwise see "nothing has knocked yet" —
   * which tells them nothing and, on a serverless host, would stay true even
   * after someone had run the curl commands, because the next request can land
   * on a different instance with its own empty log.
   *
   * So the shop asks itself. This is not a fixture: it builds a real action
   * token, runs the same `coinGuard` middleware the routes run, against the
   * same relationship read from the same contract, and takes whatever answer
   * comes back. If the relationship were revoked, all three rows would say
   * refused — which is the point, and is also why nothing here asserts what
   * the answers will be.
   *
   * The rows are stamped `self-check` and the page labels them, because a row
   * the shop provoked itself must not read as a customer.
   */
  const selfCheck = async (): Promise<void> => {
    const status = await world.deps.resolve(config.terms.agent, config.terms.shop.account);
    const token =
      status === null
        ? null
        : issueActionToken(config.secret, {
            relationshipId: status.id,
            agent: status.agent,
            shop: status.shop,
            leaseExpiry: status.leaseExpiry,
          });
    const ask = async (action: string, authorization: string | undefined): Promise<void> => {
      const guard = coinGuard(
        { deps: world.deps, secret: config.secret, onDecision: decisions.observer, origin: "self-check" },
        action,
      );
      // Stub request and response. The middleware only reads the one header
      // and only writes a status and a body, and both are thrown away: the
      // decision has already reached the log by then.
      await guard(
        { headers: authorization === undefined ? {} : { authorization } },
        {
          status: () => ({ status: () => ({}) as never, json: () => undefined, setHeader: () => undefined }),
          json: () => undefined,
          setHeader: () => undefined,
        } as never,
        () => undefined,
      );
    };
    const bearer = token === null ? undefined : `Bearer ${token}`;
    // Oldest first, so the feed reads top-down as refused, allowed, refused.
    await ask("viewOrders", undefined);
    await ask("viewOrders", bearer);
    await ask("changeAddress", bearer);
  };
  // Fire and forget, deliberately. A chain read that hangs must not hold up
  // the first page load, and a self-check that fails is a log line rather than
  // an outage: the routes themselves do not depend on it having run.
  void selfCheck().catch((error: unknown) => {
    console.error(`[coin] boot self-check could not reach the chain: ${String(error)}`);
  });

  /**
   * The middleware, but only when money can both move and be booked.
   *
   * `planSettlement` refuses to report ready on a facilitator key alone, so
   * there is no configuration in which this shop settles a payment it cannot
   * debit the cap for. Building it throws if the key file is missing or
   * belongs to another account, and that throw is right: a shop that was told
   * to take money and cannot book it should not start.
   */
  const paymentMiddleware =
    settlement.ready && settlement.facilitatorUrl !== null && settlement.recorderKeyFile !== null
      ? buildPaymentMiddleware({
          shop,
          deps: world.deps,
          recorder: signingRecorder(config, settlement.recorderKeyFile, settlement.recorderAccount ?? ""),
          contractAddress: config.contract,
          decisions,
          receipts,
          secret: config.secret,
          facilitatorUrl: settlement.facilitatorUrl,
          // Read per request, never captured: a key in a closure is a key in a
          // heap dump, and this one has already been burned once.
          facilitatorApiKey: () => (config.env ?? process.env)["COIN_FACILITATOR_API_KEY"] ?? "",
        })
      : undefined;
  if (!settlement.ready) console.log(`[coin] ${settlement.summary}`);

  return createApp({
    shop,
    deps: world.deps,
    secret: config.secret,
    decisions,
    receipts,
    ...(paymentMiddleware === undefined ? {} : { paymentMiddleware }),
    settlementNote: settlement.summary,
    ephemeralReceiptKey: false,
    receiptKeyNote:
      process.env["COIN_RECEIPT_SEED"] === undefined
        ? "Derived from a seed that ships in this repository's public bundle, so every instance of this serverless shop signs with the same key and old receipts keep verifying. The seed being public means a receipt proves the shop's statement -- these terms, this cap, this remaining -- and proves nothing about who the shop is. A production shop holds a real key and publishes its rotations; see docs/09-mainnet.md."
        : "Derived from COIN_RECEIPT_SEED.",
    contractAddress: config.contract,
    // The console is a page: it cannot sign, so it has no agent of its own.
    // Naming the relationship's agent here is what lets every beat be a button
    // rather than a URL the viewer has to assemble.
    demoAgent: config.terms.agent,
    owner: config.terms.owner,
    ...(config.tx === undefined ? {} : { tx: config.tx }),
    ...(config.relationshipId === undefined ? {} : { relationshipId: config.relationshipId }),
    settlementRoute: true,
    ...(config.payHandler === undefined ? {} : { payHandler: config.payHandler }),
    proof: proofReader(world, config),
    extraRoutes: (live) => {
      /**
       * The facts a reader can check for themselves, as JSON.
       *
       * Every value here is either read from the chain in this request or is a
       * transaction hash they can paste into CCDScan. Nothing is asserted that
       * the next route cannot be made to contradict.
       */
      live.get("/coin/live", async (_req, res) => {
        let status: RelationshipStatus | null;
        try {
          status = await world.deps.resolve(config.terms.agent, config.terms.shop.account);
        } catch (error) {
          // A read that could not be made is not a refusal, and the difference
          // matters enough to spell out rather than let Express turn into a
          // bare 500. "Could not ask the chain" and "the chain said no" lead a
          // reader to opposite conclusions about whether this project works.
          res.status(502).json({
            error: "could not read the contract",
            contract: config.contract,
            grpc: config.grpc ?? "grpc.testnet.concordium.com:20000",
            detail: error instanceof Error ? error.message : String(error),
            note: "The shop refuses nothing here. It failed to ask, which is a different thing from being told no.",
          });
          return;
        }
        res.json({
          contract: config.contract,
          network: config.network ?? "testnet",
          agent: config.terms.agent,
          shop: config.terms.shop.account,
          owner: config.terms.owner,
          relationship:
            status === null
              ? null
              : {
                  id: status.id.toString(),
                  state: status.state,
                  live: status.live,
                  reason: status.reason,
                  cap: status.cap.toString(),
                  spentThisPeriod: status.spentThisPeriod.toString(),
                  remaining: status.remaining.toString(),
                  policyHash: status.policyHash,
                  consentAnchor: status.consentAnchor,
                  leaseExpiry: status.leaseExpiry.toISOString(),
                  settledCount: status.settledCount.toString(),
                },
          note: "Read from the contract on this request. No cached copy, no fixture.",
        });
      });

      /**
       * Sign an offer and a receipt over the **real** relationship.
       *
       * Same path as dev mode's, so `scripts/check-receipt.mjs` works against
       * either without knowing which it is talking to. The difference is that
       * every number in it — the relationship id, the policy hash, the
       * remaining balance — is read out of the contract rather than invented,
       * so a reader checking the signature is checking a statement about
       * something real.
       *
       * What is still not real is the settlement: no money moved for this
       * particular offer, and the answer says so. A receipt is evidence, not
       * authority; it binds the shop to a story it cannot later change, and
       * the story here is "this is what I would have charged".
       */
      live.post("/dev/receipt", async (_req, res) => {
        let status: RelationshipStatus | null;
        try {
          status = await world.deps.resolve(config.terms.agent, config.terms.shop.account);
        } catch (error) {
          res.status(502).json({
            error: "could not read the contract",
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }
        if (status === null) {
          res.status(404).json({ error: "no relationship between this agent and this shop on chain" });
          return;
        }
        const amount = 18_000_000n; // the Rioja, at the shop's own catalogue price
        const offer = receipts.offer({
          resource: `https://${shop.domain}/orders`,
          asset: status.tokenId,
          decimals: status.decimals,
          amount,
          description: "Rioja Reserva 2021 (wine-rioja-2021)",
        });
        const settled = receipts.receipt({
          offerDigest: offer.digest,
          relationshipId: status.id,
          agent: status.agent,
          owner: status.owner,
          resource: `https://${shop.domain}/orders`,
          action: "pay",
          asset: status.tokenId,
          decimals: status.decimals,
          amount,
          remaining: status.remaining > amount ? status.remaining - amount : 0n,
          cap: status.cap,
          periodEnd: status.periodEnd,
          policyHash: status.policyHash,
          settlementTx: "not-settled-no-facilitator",
          recordTx: null,
        });
        res.json({
          note: "Real signatures over the real relationship, read from contract " +
            `${config.contract}. No money moved for this offer, and the receipt says so.`,
          verify:
            "Both are x402 offer-receipt artifacts. Check them with @x402/extensions/offer-receipt against /.well-known/did.json.",
          relationshipId: status.id.toString(),
          offerDigest: offer.digest,
          offer: { payload: offer.payload, artifact: offer.artifact },
          receipt: { payload: settled.payload, artifact: settled.artifact },
        });
      });

      /**
       * An action token for the relationship as it stands right now.
       *
       * A shop issues these at the agent's last payment; without a facilitator
       * there is no payment to hang one on, so this route stands in for it.
       * It is not a bypass: the token names the relationship and the lease it
       * was cut from, and every guarded route re-reads the chain anyway. Hand
       * one to a revoked relationship and the route still refuses.
       */
      /**
       * Why `POST /orders` answers what it answers.
       *
       * The most-asked question about this project, answerable with one curl
       * and without reading the source. It contacts nothing: it is what the
       * shop was configured with, which is the question "is it the key?" is
       * really asking.
       */
      live.get("/coin/settlement", (_req, res) => {
        res.json(settlementPayload(settlement));
      });

      live.get("/coin/action-token", async (_req, res) => {
        let status: RelationshipStatus | null;
        try {
          status = await world.deps.resolve(config.terms.agent, config.terms.shop.account);
        } catch (error) {
          res.status(502).json({
            error: "could not read the contract",
            detail: error instanceof Error ? error.message : String(error),
          });
          return;
        }
        if (status === null) {
          res.status(404).json({ error: "no relationship between this agent and this shop on chain" });
          return;
        }
        res.json({
          token: issueActionToken(config.secret, {
            relationshipId: status.id,
            agent: status.agent,
            shop: status.shop,
            leaseExpiry: status.leaseExpiry,
          }),
          relationshipId: status.id.toString(),
          leaseExpiry: status.leaseExpiry.toISOString(),
          warning:
            "This route is a stand-in, not the mechanism. A shop issues an action token at the agent's LAST PAYMENT; " +
            "there is no payment to hang one on while POST /orders answers 503, so this shop hands one to anybody who asks.",
          why_that_is_safe:
            "It grants nothing. The guard re-reads the relationship from the contract on every request and asks the policy " +
            "hashed into it, so a stranger holding this token is refused exactly what the agent is refused -- and a revoke " +
            "refuses them both. Try it: the two routes below use this same token and disagree.",
          try: [
            "GET  /orders                     an action the owner allowed",
            "POST /orders/ord_1/address       an action the owner forbade",
          ],
        });
      });
    },
  });
}
