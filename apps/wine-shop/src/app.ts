import express, { type Express, type Request, type Response } from "express";
import type { CoinAuthorityDeps, RelationshipStatus } from "@coin/authority";
import { formatAmount } from "@coin/authority";
import { ACTIONS } from "@coin/policy";
import { DID_PATH, didWebDocument, didWebKid } from "@coin/receipts";
import type { PublicKeyJwk, ReceiptBook } from "@coin/receipts";
import { PinnedKeyDirectory, assess } from "@coin/reputation";
import { DecisionLog, coinGuard, type MinimalRequest, type MinimalResponse } from "@coin/shop";
import { CATALOGUE, type ShopIdentity, buildPaymentOption, findItem, priceOf } from "./catalogue.js";
import { decisionsPayload, renderShopPage } from "./page.js";
import type { ProofSnapshot } from "./page.js";
import { planSettlement } from "./settlement.js";

export interface WineShopConfig {
  readonly shop: ShopIdentity;
  readonly deps: CoinAuthorityDeps;
  /** HMAC secret for the action tokens. From `WINE_SHOP_TOKEN_SECRET`. */
  readonly secret: string;
  /**
   * The x402 payment middleware, already carrying the Coin extension. Left out
   * in tests and in local development, where the paid route answers 503 rather
   * than pretending to take money.
   */
  readonly paymentMiddleware?: express.RequestHandler;
  /**
   * The shop's authority decisions, shared with the x402 extension so the page
   * shows payment refusals and action refusals in one feed.
   *
   * Passed in rather than created here, because `server.ts` has to hand the
   * same log to `createCoinExtension` — the two surfaces are one story.
   */
  readonly decisions?: DecisionLog;
  /** `<index>,<subindex>`, shown on the page so the claim can be checked. */
  readonly contractAddress?: string;
  /** The shop's book of signed offers and receipts, when it signs them. */
  readonly receipts?: ReceiptBook;
  /** True when the receipt key was generated at boot and dies with it. */
  readonly ephemeralReceiptKey?: boolean;
  /**
   * Where the receipt key came from, in one sentence for `/coin/receipt-key`.
   *
   * Overrides the ephemeral/loaded wording. The deployed shop derives its key
   * from a seed that ships in a public bundle, which is neither of those two
   * cases and is a thing a reader deserves to be told plainly rather than left
   * to infer.
   */
  readonly receiptKeyNote?: string;
  /**
   * Why settlement is or is not configured, in one sentence.
   *
   * The 503 used to say "Set COIN_FACILITATOR_API_KEY and COIN_CONTRACT",
   * which was a guess at the reader's problem rather than an answer. This is
   * `planSettlement`'s own summary, so the 503, the boot log and
   * `/coin/settlement` cannot say three different things.
   */
  readonly settlementNote?: string;

  /**
   * The relationship as the chain has it, read fresh for whoever is asking.
   *
   * A function rather than a value because the page's whole claim is that the
   * number on it was true a moment ago. Dev mode leaves this out and the page
   * says there is nothing on chain to show, which is the honest answer.
   *
   * It may throw. The page treats that as "could not ask" and shows the strip
   * as unread rather than inventing a state, because a failed read and a
   * refusal lead a reader to opposite conclusions.
   */
  readonly proof?: () => Promise<ProofSnapshot | null>;
  /**
   * Other shops' receipt keys, by domain, for reading an agent's standing.
   *
   * Pinned rather than fetched. `/coin/standing` is unauthenticated, and a
   * route that fetches a URL built from a domain in the request body is a
   * route an outsider can point at anything. A shop that wants to resolve keys
   * live can use `HttpsKeyDirectory` from a job it controls instead.
   */
  readonly knownShopKeys?: ReadonlyMap<string, PublicKeyJwk>;
  /**
   * Routes added just before the catch-all 404.
   *
   * Express matches in registration order and this app ends with a catch-all,
   * so anything registered on the returned app is unreachable. The dev
   * harness's `/dev/*` routes were registered that way and silently 404ed —
   * a seam is the fix, not a convention nobody can see.
   */
  readonly extraRoutes?: (app: Express) => void;
}

interface CoinRequest extends Request {
  coin?: { status: RelationshipStatus; action: string };
}

/**
 * The demo wine shop.
 *
 * Three routes, which are three beats of the video:
 *
 * | route | what it shows |
 * |---|---|
 * | `POST /orders` | an unmodified x402 agent pays, inside the cap |
 * | `GET /orders` | a non-payment action the owner **allowed** |
 * | `POST /orders/:id/address` | a non-payment action the owner **forbade** |
 *
 * The last two carry no payment, so there is no x402 exchange to hang a check
 * on. They use the short-lived action token the shop issued at the agent's last
 * payment — the `auth-hints` pattern — and re-read the relationship from the
 * chain on every request, so a revoke bites immediately.
 */
export function createApp(config: WineShopConfig): Express {
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  // Refusal reasons are meant to be read by the agent that was refused.
  app.disable("x-powered-by");

  const decisions = config.decisions ?? new DecisionLog();

  const guard = (action: string) =>
    coinGuard(
      { deps: config.deps, secret: config.secret, onDecision: decisions.observer },
      action,
    ) as unknown as express.RequestHandler;

  /**
   * The relationship, and if there is none, why there is none.
   *
   * The error is kept rather than flattened into null because the page says
   * different things in the three cases, and getting that wrong is the one
   * failure this project cannot afford: a cold instance whose chain read timed
   * out was telling readers that every number on the page was invented, which
   * is not true and is the exact opposite of what had happened.
   *
   * Catching at all is right here and wrong everywhere else: this is a strip
   * on a page that works without it, and the routes that decide anything let
   * the failure propagate.
   */
  const readProof = async (): Promise<{
    readonly proof: ProofSnapshot | null;
    readonly proofError: string | null;
  }> => {
    if (config.proof === undefined) return { proof: null, proofError: null };
    try {
      return { proof: await config.proof(), proofError: null };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[coin] could not read the relationship for the page: ${detail}`);
      return { proof: null, proofError: detail };
    }
  };

  /**
   * The shop's own page.
   *
   * It is the merchant's view, not a storefront: no human buys wine here, an
   * agent does. What a merchant wants to see is which agents were allowed and
   * which were refused, which is also the thing the demo needs to be visible.
   */
  app.get("/", async (_req, res) => {
    res.type("html").send(
      renderShopPage({
        ...(await readProof()),
        shop: config.shop,
        contractAddress: config.contractAddress ?? null,
        decisions: decisions.entries,
        counts: decisions.counts,
        live: config.paymentMiddleware !== undefined,
      }),
    );
  });

  /** What the page polls. Also the merchant's audit trail, as JSON. */
  app.get("/coin/decisions", async (_req, res) => {
    res.json({
      ...(decisionsPayload(decisions.entries, decisions.counts, config.shop) as object),
      ...(await readProof()),
    });
  });

  if (config.receipts !== undefined) {
    const book = config.receipts;

    /**
     * The DID document, so anybody can check a receipt this shop signed.
     *
     * This is the whole trust story for receipts, and it is the one the
     * upstream extension points at. A receipt's JWS header names a key as
     * `did:web:<domain>#coin-receipts-<keyId>`; `did:web` resolves to this
     * path at this domain; the document says which key the domain authorizes
     * to make statements. No registry, nobody to ask, and no central collector
     * of anyone's purchase history.
     *
     * Served at the well-known path precisely so that a verifier which has
     * never heard of Coin — upstream's own `extractPublicKeyFromKid`, for one
     * — can resolve it without being told how.
     */
    app.get(DID_PATH, (_req, res) => {
      res.json(didWebDocument(config.shop.domain, book.publicKey.jwk));
    });

    /**
     * The same key, with the part a person needs said in words.
     *
     * Not a second source of truth: the document above is. This exists because
     * an ephemeral key is the single most confusing thing about the demo, and
     * a judge should not have to guess why a receipt from five minutes ago
     * stopped verifying.
     */
    app.get("/coin/receipt-key", (_req, res) => {
      res.json({
        keyId: book.keyId,
        kid: didWebKid(config.shop.domain, book.keyId),
        algorithm: "EdDSA",
        did: DID_PATH,
        publicKey: book.publicKey.jwk,
        ephemeral: config.ephemeralReceiptKey === true,
        note:
          config.receiptKeyNote ??
          (config.ephemeralReceiptKey === true
            ? "This key was generated when the shop started and dies with it. Set WINE_SHOP_RECEIPT_KEY to keep receipts checkable across restarts."
            : "Loaded from WINE_SHOP_RECEIPT_KEY."),
      });
    });

    /**
     * The receipts this shop has signed, newest first.
     *
     * The shop's own copies. An agent keeps the ones it was handed, and the
     * two should agree — that they can be compared at all is the point.
     */
    app.get("/coin/receipts", (req, res) => {
      const agent = typeof req.query["agent"] === "string" ? req.query["agent"] : undefined;
      const relationshipId =
        typeof req.query["relationship"] === "string" ? req.query["relationship"] : undefined;
      const found = book.history({
        ...(agent === undefined ? {} : { agent }),
        ...(relationshipId === undefined ? {} : { relationshipId }),
      });
      res.json({
        keyId: book.keyId,
        kid: didWebKid(config.shop.domain, book.keyId),
        count: found.length,
        // `payload` and `artifact` rather than a reshaping of our own: these
        // are the names the upstream extension uses, and a client that already
        // speaks `offer-receipt` should not have to learn a second spelling.
        receipts: found.map(({ payload, artifact }) => ({ payload, artifact })),
      });
    });

    const known = new Map<string, PublicKeyJwk>(config.knownShopKeys ?? []);
    // Its own key is always known to it.
    known.set(config.shop.domain, book.publicKey.jwk);
    const directory = new PinnedKeyDirectory(known);

    /**
     * An agent's standing, as this shop reads it.
     *
     * The agent shows what it chooses; the shop checks every signature itself
     * and reads the contract itself. The answer is facts and named signals,
     * never a score — `only_my_own_receipts` among them, which is the shop
     * being told that the evidence tells it nothing it did not already know.
     */
    app.post("/coin/standing", async (req: Request, res: Response) => {
      const body = req.body as { agent?: unknown; receipts?: unknown } | undefined;
      const agent = typeof body?.agent === "string" ? body.agent : "";
      if (agent === "") {
        res.status(400).json({ error: "name the agent whose standing you are asking about" });
        return;
      }
      const presented = Array.isArray(body?.receipts) ? body.receipts : [];
      // Shaped here, checked in `assess`. Everything inside is verified there;
      // this only keeps the wrong shape from getting that far.
      const shaped = presented.flatMap((entry: unknown) => {
        if (typeof entry !== "object" || entry === null) return [];
        const candidate = entry as { artifact?: unknown; domain?: unknown };
        if (typeof candidate.artifact !== "object" || candidate.artifact === null) return [];
        // `domain` is optional: the artifact names its own key, so an agent
        // that just forwards what it was handed is presenting enough.
        return [
          {
            artifact: candidate.artifact as never,
            ...(typeof candidate.domain === "string" ? { domain: candidate.domain } : {}),
          },
        ];
      });

      const standing = await assess({
        agent,
        presented: shaped,
        keys: directory,
        askingDomain: config.shop.domain,
        resolve: (who, shopAccount) => config.deps.resolve(who, shopAccount),
      });
      res.json(standing);
    });
  }

  app.get("/health", (_req, res) => {
    res.json({ ok: true, shop: config.shop.domain });
  });

  /** Free: an agent has to be able to see what is for sale before it pays. */
  app.get("/wine", (_req, res) => {
    res.json({
      shop: config.shop.domain,
      asset: config.shop.asset,
      items: CATALOGUE.map((i) => ({
        sku: i.sku,
        name: i.name,
        category: i.category,
        price: priceOf(i, config.shop).toString(),
      })),
    });
  });

  /**
   * What an order would cost and what Coin will be asked to allow. Free, and
   * useful in the demo: it shows the category that the policy will judge.
   */
  app.get("/quote/:sku", (req: Request, res: Response) => {
    const item = findItem(String(req.params["sku"]));
    if (item === undefined) {
      res.status(404).json({ error: "no such item" });
      return;
    }
    res.json(buildPaymentOption(config.shop, item));
  });

  // --- the paid route -------------------------------------------------------
  if (config.paymentMiddleware !== undefined) {
    app.use(config.paymentMiddleware);
  }

  /**
   * Fulfil an order whose payment the middleware already accepted.
   *
   * Reaching here means x402 verified a payment and Coin's tenth rule allowed
   * it. The extension books the spend in its `onAfterSettle` hook.
   */
  const fulfil = (sku: string, res: Response): void => {
    if (config.paymentMiddleware === undefined) {
      res.status(503).json({
        // With no note, nothing was configured, which is what an empty
        // environment means -- so the plan for one says the same thing and
        // names all four settings rather than two of them.
        error: config.settlementNote ?? planSettlement({}).summary,
        checkYourself: "GET /coin/settlement names every setting this needs and which are missing.",
      });
      return;
    }
    const item = findItem(sku);
    if (item === undefined) {
      res.status(400).json({ error: "no such item" });
      return;
    }
    res.status(201).json({
      ordered: item.sku,
      name: item.name,
      paid: priceOf(item, config.shop).toString(),
      asset: config.shop.asset,
      deliverTo: "the address on the account",
    });
  };

  // The route the x402 middleware actually protects is `POST /orders/<sku>`:
  // one protected route per catalogue item, so the item's category can travel
  // in the payment requirements and the policy can judge what is being bought.
  //
  // Until 8 December 2026 the only handler was `POST /orders`, with the sku in
  // the body. So an unpaid request got a correct 402 from the middleware, and
  // a *paid* request got 404 from the router: the payment succeeded and the
  // order did not exist. Nothing caught it, because the dev shop's tests drive
  // the 402 and the test suite never completed a settlement.
  app.post("/orders/:sku", (req: Request, res: Response) => {
    fulfil(String(req.params["sku"]), res);
  });

  app.post("/orders", (req: Request, res: Response) => {
    fulfil(String((req.body as { sku?: unknown } | undefined)?.sku ?? ""), res);
  });

  // --- non-payment routes ---------------------------------------------------

  /** Allowed by the demo policy. */
  app.get("/orders", guard(ACTIONS.viewOrders), (req: CoinRequest, res: Response) => {
    const status = req.coin?.status;
    res.json({
      orders: [{ id: "ord_1", sku: "wine-rioja-2021", status: "delivered" }],
      allowance:
        status === undefined
          ? undefined
          : {
              left: formatAmount(status.remaining, status),
              of: formatAmount(status.cap, status),
              until: status.leaseExpiry.toISOString(),
            },
    });
  });

  /**
   * Forbidden by the demo policy — the beat at 1:15.
   *
   * A compromised agent redirecting a delivery is the attack this exists to
   * stop, and it costs nothing, so no spending cap would ever catch it. The
   * guard refuses before the handler runs.
   */
  app.post("/orders/:id/address", guard(ACTIONS.changeAddress), (_req: Request, res: Response) => {
    res.status(500).json({ error: "unreachable: the policy forbids changing the address" });
  });

  /** Also forbidden, and worth showing: money cannot be sent back out. */
  app.post("/orders/:id/refund", guard(ACTIONS.refund), (_req: Request, res: Response) => {
    res.status(500).json({ error: "unreachable: the policy forbids refunds" });
  });

  /**
   * What the shop currently believes about an agent's authority. This is the
   * shop-side view of the coin, and it is what a merchant integrating Coin
   * would call first.
   */
  app.get("/coin/relationship", async (req: Request, res: Response) => {
    const agent = String(req.query["agent"] ?? "");
    if (agent === "") {
      res.status(400).json({ error: "pass ?agent=<account>" });
      return;
    }
    const status = await config.deps.resolve(agent, config.shop.account);
    if (status === null) {
      res.status(404).json({ error: "no Coin relationship between this agent and this shop" });
      return;
    }
    res.json({
      id: status.id.toString(),
      live: status.live,
      reason: status.reason,
      spent: formatAmount(status.spentThisPeriod, status),
      left: formatAmount(status.remaining, status),
      cap: formatAmount(status.cap, status),
      periodEnd: status.periodEnd.toISOString(),
      leaseExpiry: status.leaseExpiry.toISOString(),
      policyHash: status.policyHash,
      consentAnchor: status.consentAnchor,
    });
  });

  config.extraRoutes?.(app);

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "no such route" });
  });

  return app;
}

/** Narrow the structural guard types to Express's, which satisfy them. */
export type { MinimalRequest, MinimalResponse };
