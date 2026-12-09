import express, { type Express, type Request, type Response } from "express";
import type { CoinAuthorityDeps, RelationshipStatus } from "@coin/authority";
import { applyTenthRule, formatAmount } from "@coin/authority";
import { ACTIONS, evaluateAction, policyHash } from "@coin/policy";
import { DID_PATH, didWebDocument, didWebKid } from "@coin/receipts";
import type { PublicKeyJwk, ReceiptBook } from "@coin/receipts";
import { PinnedKeyDirectory, assess } from "@coin/reputation";
import { DecisionLog, coinGuard, type MinimalRequest, type MinimalResponse } from "@coin/shop";
import { CATALOGUE, type ShopIdentity, buildPaymentOption, findItem, priceOf } from "./catalogue.js";
import { renderConsolePage } from "./console.js";
import { renderLandingPage } from "./landing.js";
import { renderDeckPage } from "./deck-page.js";
import { renderRoadmapPage } from "./roadmap-page.js";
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
  /**
   * Which relationship this shop reads, so the console can print an id a
   * viewer can look up on an explorer rather than take on trust.
   */
  readonly relationshipId?: string;
  /**
   * The agent the demo console asks about.
   *
   * The console is a page, so it cannot sign anything and has no agent of its
   * own. Naming the agent here lets `/coin/would-you-allow` answer without a
   * query string, which is the difference between a button and an instruction
   * to construct a URL.
   */
  readonly demoAgent?: string;
  /** True when this shop also serves `/coin/settlement`, which only the live one does. */
  readonly settlementRoute?: boolean;
  /**
   * Runs one whole x402 payment, end to end, and reports what the cap did.
   *
   * Only the shop that holds a key can offer this, which is why it arrives as
   * a handler rather than as a flag: the public deployment has nothing to
   * mount here and its console does not show the button.
   */
  readonly payHandler?: express.RequestHandler;
  /** The owner account, for the landing page. */
  readonly owner?: string;
  /**
   * Transaction hashes from `docs/LIVE.json`.
   *
   * The landing page links one explorer transaction per claim. Passed in
   * rather than imported so a shop with no history renders a page with no
   * broken links rather than a page full of them.
   */
  readonly tx?: Readonly<Record<string, string>>;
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
  /**
   * The front door.
   *
   * It used to be the merchant's dashboard, which is correct and tells a
   * first-time reader nothing: not what this is, not what it is called, not
   * why they should keep reading. The dashboard is one of three surfaces, so
   * it moved to `/shop` and this is what a stranger meets.
   */
  app.get("/", (_req, res) => {
    res.type("html").send(
      renderLandingPage({
        shop: config.shop,
        contractAddress: config.contractAddress ?? null,
        relationshipId: config.relationshipId ?? null,
        agent: config.demoAgent ?? null,
        owner: config.owner ?? null,
        tx: config.tx ?? {},
        live: config.paymentMiddleware !== undefined,
      }),
    );
  });

  app.get("/shop", async (_req, res) => {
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

  /**
   * Run one whole x402 payment against this shop and say what the cap did.
   *
   * Mounted before the payment middleware, because this route is the thing
   * that *makes* a payment: gating it behind one would be a loop.
   */
  if (config.payHandler !== undefined) {
    app.post("/coin/demo-pay", config.payHandler);
  }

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

  /**
   * Would this shop allow a given order, and what did each rule read?
   *
   * The demo console's spine, and the one endpoint here that exists for the
   * demo rather than for a merchant. It answers two different questions and
   * keeps them apart on purpose:
   *
   * `verdict` is `applyTenthRule` itself, run against the real relationship
   * with the real payment requirements for that sku. It is the decision, it
   * short-circuits at the first refusal, and it is the same function the
   * payment path calls. Nothing here re-implements it: finding 31 happened
   * because a second copy of the wiring was the one nobody ran.
   *
   * `reads` is the facts the rules read, gathered independently, so that one
   * refusal does not hide what the other rules would have said. When rule 10.6
   * refuses because the Agent Registry routes the agent's payments elsewhere,
   * a viewer can still see that the cap had room and the policy allowed the
   * category -- which is the difference between "the shop is broken" and "a
   * specific, named precondition is not met".
   *
   * `reads.policy` is not a restatement: it is `evaluateAction`, the function
   * rule 10.8 calls, on the same terms. `reads.cap` is arithmetic over numbers
   * the contract returned.
   */
  app.get("/coin/would-you-allow/:sku", async (req: Request, res: Response) => {
    const item = findItem(String(req.params["sku"]));
    if (item === undefined) {
      res.status(404).json({ error: "no such item" });
      return;
    }
    const agent = String(req.query["agent"] ?? config.demoAgent ?? "");
    if (agent === "") {
      res.status(400).json({ error: "pass ?agent=<account>, or configure demoAgent" });
      return;
    }

    const option = buildPaymentOption(config.shop, item);
    const amount = priceOf(item, config.shop);
    // x402 carries the amount and asset flat on the requirements; the
    // catalogue builds the route's `PaymentOption`, which nests them under
    // `price`. Flattened here rather than in the catalogue, because the route
    // config is what x402 consumes and it wants the nested form.
    const requirements = {
      ...option,
      amount: amount.toString(),
      asset: config.shop.asset,
      payTo: config.shop.account,
      resource: { url: `https://${config.shop.domain}/orders/${item.sku}` },
    } as unknown as Parameters<typeof applyTenthRule>[2];
    const payload = {
      x402Version: 2,
      scheme: "exact",
      network: config.shop.network,
      payload: { sender: agent },
      resource: { url: `https://${config.shop.domain}/orders/${item.sku}` },
    } as unknown as Parameters<typeof applyTenthRule>[1];

    const verdict = await applyTenthRule(config.deps, payload, requirements);

    const status = await config.deps.resolve(agent, config.shop.account).catch(() => null);
    const terms = await config.deps.loadTerms(status?.id ?? 0n).catch(() => null);
    let registry: string;
    try {
      registry = (await config.deps.isAgentActive(agent, status?.id ?? 0n))
        ? "the registry still tells the same story the owner signed"
        : "the registry does not agree with what this relationship claims about its agent";
    } catch {
      registry = "the registry could not be reached, which refuses";
    }
    const policy =
      terms === null
        ? { checked: false as const, why: "the shop has no copy of the terms" }
        : (() => {
            const decision = evaluateAction(terms, {
              agent,
              shop: config.shop.account,
              action: ACTIONS.pay,
              context: { category: item.category, sku: item.sku },
            });
            let hashMatches: boolean | null = null;
            try {
              hashMatches = status === null ? null : policyHash(terms) === status.policyHash;
            } catch {
              hashMatches = false;
            }
            return {
              checked: true as const,
              action: ACTIONS.pay,
              category: item.category,
              allowed: decision.allowed,
              reason: decision.reason,
              hashMatchesChain: hashMatches,
            };
          })();

    res.json({
      sku: item.sku,
      name: item.name,
      price: formatAmount(amount, { decimals: config.shop.assetDecimals, tokenId: config.shop.asset }),
      verdict: verdict.ok
        ? { allowed: true, rule: null, refusal: null, message: "all ten rules passed" }
        : {
            allowed: false,
            rule: RULE_OF[verdict.refusal] ?? null,
            refusal: verdict.refusal,
            message: verdict.message,
          },
      reads: {
        relationship:
          status === null
            ? null
            : {
                id: status.id.toString(),
                live: status.live,
                reason: status.reason,
                leaseExpiry: status.leaseExpiry.toISOString(),
              },
        registry,
        cap:
          status === null
            ? null
            : {
                cap: formatAmount(status.cap, status),
                spentThisPeriod: formatAmount(status.spentThisPeriod, status),
                remaining: formatAmount(status.remaining, status),
                thisOrder: formatAmount(amount, status),
                wouldFit: amount <= status.remaining,
              },
        policy,
      },
    });
  });

  /**
   * The demo, as ten buttons.
   *
   * Served by the shop itself so that every call the page makes is same-origin
   * against the server being demonstrated. A console hosted anywhere else
   * would be asking the viewer to trust a second server.
   */
  /**
   * A link for a submission form: it resolves on Coin's own domain, and offers
   * the deck both to read now and to keep.
   */
  app.get("/deck", (_req, res) => {
    res.type("html").send(renderDeckPage());
  });

  app.get("/coin/console", (_req, res) => {
    res.type("html").send(
      renderConsolePage({
        shop: config.shop,
        contractAddress: config.contractAddress ?? null,
        relationshipId: config.relationshipId ?? null,
        demoAgent: config.demoAgent ?? null,
        live: config.paymentMiddleware !== undefined,
        settlementRoute: config.settlementRoute === true,
        payRoute: config.payHandler !== undefined,
      }),
    );
  });

  config.extraRoutes?.(app);

  // The owner's dashboard is a separate single-page app, built into
  // `public/owner` and served by Vercel's rewrites. A shop running on a
  // laptop has no such rewrite, so the footer link that works in production
  // answered "no such route" in a demo recording. Send the reader to the
  // deployed dashboard instead of nowhere: it reads the same contract.
  // Where this is and where it goes, with the finished half linked to a
  // public explorer. It is a route rather than a section of the landing page
  // because a roadmap is the one thing a judge wants to open on its own.
  app.get("/roadmap", (_req: Request, res: Response) => {
    res.type("html").send(renderRoadmapPage());
  });

  app.get("/owner", (_req: Request, res: Response) => {
    res.redirect(302, "https://coin-concordium.vercel.app/owner");
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "no such route" });
  });

  return app;
}

/**
 * Which of the ten rules produced a refusal.
 *
 * A refusal code is what the code returns; a rule number is what the demo and
 * the spec talk about. Kept as a table rather than embedded in the refusal
 * names so that `specs/extensions/coin-authority.md` and this file can be
 * checked against each other by reading them.
 */
const RULE_OF: Readonly<Record<string, string>> = {
  malformed_payment: "pre-10, the payment is not readable",
  no_relationship: "10.1",
  not_live: "10.2",
  wrong_agent: "10.3",
  wrong_shop: "10.3",
  wrong_token: "10.4",
  domain_mismatch: "10.5",
  agent_not_registered: "10.6",
  over_cap: "10.7",
  policy_unavailable: "10.8",
  policy_hash_mismatch: "10.8",
  policy_denied: "10.9",
};

/** Narrow the structural guard types to Express's, which satisfy them. */
export type { MinimalRequest, MinimalResponse };
