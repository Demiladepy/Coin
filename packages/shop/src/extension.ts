import { AfterSettleAbortError } from "@x402/core/server";
import type {
  PaymentPayload,
  PaymentRequirements,
  ResourceServerExtension,
  SettleContext,
  SettleResultContext,
  VerifyContext,
} from "@x402/core/types";
import type {
  CoinAuthorityDeps,
  ReconciliationGap,
  SpendRecorder,
  TenthRuleResult,
} from "@coin/authority";
import { applyTenthRule, readSender } from "@coin/authority";
import { didWebKid } from "@coin/receipts";
import type { Artifact, ReceiptBook } from "@coin/receipts";
import { type DecisionObserver, type DecisionPhase, notify } from "./decisions.js";

/** The extension key, used in `extensions` on both the 402 and the payload. */
export const COIN_EXTENSION_KEY = "coin-authority";

export interface CoinExtensionConfig {
  readonly deps: CoinAuthorityDeps;
  readonly recorder: SpendRecorder;
  /**
   * The relationship contract, as `<index>,<subindex>`, advertised to clients
   * so a shop's claim about authority can be checked independently.
   */
  readonly contractAddress: string;
  /**
   * What to do when money has moved but `record_spend` could not be written.
   *
   * `"fail-closed"` (the default) throws {@link AfterSettleAbortError}, which
   * x402 provides for exactly this case: the settle comes back
   * `success: false` while keeping the transaction hash, so the shop does not
   * fulfil and the payment can be reconciled or refunded by hand.
   *
   * Coin's whole thesis is failing closed, and an unrecorded spend means the
   * cap is wrong — which is the hole in docs/01-findings.md #1. A shop that
   * would rather fulfil and reconcile later can choose `"fulfil-and-flag"`,
   * but it is then trusting its own reconciliation.
   */
  readonly onUnrecordedSpend?: "fail-closed" | "fulfil-and-flag";
  readonly onReconciliationGap?: (gap: ReconciliationGap) => void;
  /**
   * Called with every authority decision this extension makes, allowed or
   * refused, at each of the three points it makes one.
   *
   * A bystander: it is called after the decision and cannot change it, and a
   * throw from it is swallowed. See `DecisionLog.observer` for why bookkeeping
   * must fail open while authority fails closed.
   */
  readonly onDecision?: DecisionObserver;
  /** Issued on a successful payment so non-payment routes need no micro-fee. */
  readonly issueActionToken?: (result: { relationshipId: bigint; leaseExpiry: Date }) => string;
  /**
   * The shop's book of signed offers and receipts.
   *
   * When present, the 402 advertises the key a receipt can be checked with,
   * and a settled payment comes back with a signed receipt naming the offer it
   * answers. The chain says 18.00 moved under relationship 7; the receipt says
   * what was bought, at the price the shop had already committed to. See
   * `@coin/receipts`.
   *
   * Entirely optional. A shop that does not want to sign anything still gets
   * the tenth rule.
   */
  readonly receipts?: ReceiptBook;
  /**
   * The decimals of the asset this shop prices in, so an offer can be read as
   * money rather than as base units.
   *
   * Required to mint **offers**: without it the extension still signs receipts,
   * but with `offerDigest: null`, because an offer that cannot say what its
   * amount means is not worth signing. Receipts take their decimals from the
   * relationship's own terms, which is what the cap is enforced in — if the
   * two ever disagree, `receiptAnswersOffer` says so instead of papering over
   * it.
   */
  readonly offerDecimals?: number;
  /**
   * One line describing what is being sold, for the offer and so for the
   * receipt. Given the requirements and the resource URL.
   *
   * Defaults to the resource URL, which is honest but dull. A shop that knows
   * it is selling two bottles of Carignan should say so: this line is the only
   * part of a receipt that answers "what did my agent actually buy".
   */
  readonly describeOffer?: (requirements: PaymentRequirements, resource: string) => string;
}

/**
 * # The tenth rule, as an x402 extension
 *
 * x402's Concordium facilitator checks nine MUST rules, all about the
 * transaction. None asks whether the sender is allowed to be spending at all.
 * This extension asks that, using x402's own resource-server extension
 * interface, so it runs **around whichever facilitator the shop points at** rather than
 * requiring a fork of it:
 *
 * | hook | what Coin does |
 * |---|---|
 * | `enrichPaymentRequiredResponse` | advertise Coin in the 402 |
 * | `onBeforeVerify` | the tenth rule — abort before the nine run |
 * | `onBeforeSettle` | the tenth rule again — this is what bounds the revoke race |
 * | `onAfterSettle` | `record_spend`, with a safe retry |
 * | `enrichSettlementResponse` | the receipt: what was allowed, and what is left |
 *
 * Running it in the shop's server rather than in a facilitator we operate is
 * better on every count: Coin rides on Concordium's official x402
 * infrastructure, there is no sponsor account to fund for payments, and the
 * upstream extension spec writes itself because this *is* x402's extension
 * interface.
 */
export function createCoinExtension(config: CoinExtensionConfig): ResourceServerExtension {
  const mode = config.onUnrecordedSpend ?? "fail-closed";
  const raiseGap = config.onReconciliationGap ?? (() => {});

  /**
   * The `record_spend` hash for a settlement, between the hook that writes it
   * and the hook that puts it on the receipt.
   *
   * x402 runs `onAfterSettle` before `enrichSettlementResponse`, and only the
   * first one sees the recorder's answer. Keyed by the settlement transaction,
   * which is unique, and trimmed hard: this is a relay between two hooks of
   * one request, not a cache.
   */
  const recordedBy = new Map<string, string | null>();
  const remember = (settlementTx: string, recordTx: string | null): void => {
    recordedBy.set(settlementTx, recordTx);
    if (recordedBy.size > 64) {
      const oldest = recordedBy.keys().next();
      if (!oldest.done) recordedBy.delete(oldest.value);
    }
  };

  const check = async (
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<TenthRuleResult> =>
    applyTenthRule(config.deps, payload, requirements);

  /**
   * Report one decision. Called after the answer is already decided, so the
   * observer cannot influence it, and `notify` swallows a throwing observer.
   */
  const report = (
    phase: DecisionPhase,
    payload: PaymentPayload,
    requirements: PaymentRequirements,
    result: TenthRuleResult,
    override?: { readonly allowed: boolean; readonly refusal: string; readonly message: string },
  ): void => {
    const agent = readSender(payload);
    const action = result.ok ? result.action : actionOf(requirements);
    const status = result.ok ? result.status : result.status;
    notify(config.onDecision, {
      at: new Date(),
      phase,
      action,
      agent,
      allowed: override === undefined ? result.ok : override.allowed,
      refusal:
        override !== undefined
          ? override.refusal
          : result.ok
            ? null
            : result.refusal,
      message: override === undefined ? messageOf(result) : override.message,
      amount: result.ok ? result.amount : amountOf(requirements),
      relationshipId: status === undefined ? null : status.id,
    });
  };

  return {
    key: COIN_EXTENSION_KEY,

    // The live numbers change on every 402, so they must not take part in the
    // strict client-echo check. Only the static facts are committed terms.
    dynamicInfoFields: ["relationship", "checkedAt"],

    /**
     * Tell the client, before it pays, that this shop checks Coin authority —
     * and what it currently thinks of this agent's relationship. An agent that
     * is already out of budget can stop here instead of signing a transaction
     * that will be refused.
     */
    async enrichPaymentRequiredResponse(_declaration, context) {
      const requirements = firstRequirements(context);
      const info: Record<string, unknown> = {
        version: 1,
        contract: config.contractAddress,
        rule: "tenth",
        checkedAt: new Date().toISOString(),
      };
      if (requirements !== null) {
        // We do not know the agent yet — the 402 goes out before any payment —
        // so there is nothing to resolve. This is exactly why Coin resolves by
        // (agent, shop) at verify time instead of needing an id from the client.
        info["payTo"] = requirements.payTo;
        info["asset"] = requirements.asset;
      }
      if (config.receipts !== undefined) {
        // The key a receipt will name, so an agent knows where to look.
        //
        // Only the `kid`. Serving the JWK inline here as well would be two
        // encodings of one fact, and the inline copy is the weaker of the two:
        // a client that trusts this response did not need it, and a client
        // that does not trust this response must resolve the `kid` anyway.
        info["receiptKid"] = didWebKid(config.receipts.domain, config.receipts.keyId);

        // And the offer itself: the shop's price commitment, signed *before*
        // the money moves. The agent keeps it; the shop keeps it too, and
        // finds it again at settlement to bind the receipt to it. Without this
        // a shop could settle and then describe the sale however it liked.
        //
        // `offers`, plural and an array, is upstream's shape — one entry per
        // `accepts[]` entry. Coin advertises the one entry it priced, in the
        // same shape, so a reader that knows `offer-receipt` needs no second
        // code path and a server that registers both extensions emits the same
        // bytes in both places.
        const offer = mintOffer(config, requirements, resourceOfContext(context));
        if (offer !== null) {
          info["offers"] = [offer.artifact];
          info["offerDigest"] = offer.digest;
        }
      }
      return { info };
    },

    hooks: {
      /** Authority before the transaction. */
      async onBeforeVerify(_declaration, context: VerifyContext) {
        const payload = context.paymentPayload as PaymentPayload;
        const requirements = context.requirements as PaymentRequirements;
        const result = await check(payload, requirements);
        report("verify", payload, requirements, result);
        if (!result.ok) {
          return { abort: true, reason: `coin_${result.refusal}`, message: result.message };
        }
        return undefined;
      },

      /**
       * Authority again, immediately before the money moves.
       *
       * This is what bounds the revoke race. A revoke that lands between
       * `/verify` and `/settle` aborts here, and the contract's `record_spend`
       * would refuse it too. The window is at most `maxTimeoutSeconds`, which
       * is why the demo shop sets that to 15 seconds rather than the default 60.
       */
      async onBeforeSettle(_declaration, context: SettleContext) {
        const payload = context.paymentPayload as PaymentPayload;
        const requirements = context.requirements as PaymentRequirements;
        const result = await check(payload, requirements);
        report("settle", payload, requirements, result);
        if (!result.ok) {
          return { abort: true, reason: `coin_${result.refusal}`, message: result.message };
        }
        return undefined;
      },

      /**
       * Money has moved. Book it against the cap.
       *
       * Deliberately after settlement: recording first would consume budget for
       * a payment that then failed, and the contract has no way to un-spend —
       * by design, since a decrement would be a way to hide spending.
       */
      async onAfterSettle(_declaration, context: SettleResultContext) {
        const payload = context.paymentPayload as PaymentPayload;
        const requirements = context.requirements as PaymentRequirements;
        const result = await check(payload, requirements);
        if (!result.ok) {
          // Should be unreachable: `onBeforeSettle` just passed. If it happens,
          // the spend is unrecorded and that is a gap either way.
          const gap = describeGap(context, 0n, `authority changed after settlement: ${result.message}`, mode);
          raiseGap(gap);
          report("record", payload, requirements, result, {
            allowed: false,
            refusal: "unrecorded_spend",
            message: `money moved but the spend was not booked: ${result.message}`,
          });
          if (mode === "fail-closed") {
            throw new AfterSettleAbortError("coin_unrecorded_spend", gap.error);
          }
          return;
        }

        try {
          const written = await config.recorder.recordSpend({
            relationshipId: result.status.id,
            amount: result.amount,
            policyHash: result.status.policyHash,
            paymentRef: context.result.transaction,
            // Optimistic concurrency, so a retry cannot double-count.
            expectedSettledCount: result.status.settledCount,
          });
          remember(context.result.transaction, written.transactionHash);
          report("record", payload, requirements, result);
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // One safe retry. `expectedSettledCount` means that if the first
          // attempt actually landed, this second one is refused rather than
          // counted twice — so we can retry without risking the counter.
          try {
            const fresh = await config.deps.resolve(result.status.agent, result.status.shop);
            if (fresh !== null && fresh.settledCount > result.status.settledCount) {
              // It landed, but we never saw its hash. `null` rather than a
              // guess: a receipt that names the wrong transaction is worse
              // than one that admits it does not know.
              remember(context.result.transaction, null);
              report("record", payload, requirements, result);
              return; // The first attempt landed after all.
            }
            const written = await config.recorder.recordSpend({
              relationshipId: result.status.id,
              amount: result.amount,
              policyHash: result.status.policyHash,
              paymentRef: context.result.transaction,
              expectedSettledCount: fresh?.settledCount ?? result.status.settledCount,
            });
            remember(context.result.transaction, written.transactionHash);
            report("record", payload, requirements, result);
            return;
          } catch (retryError) {
            const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
            const gap = describeGap(context, result.amount, `${message}; retry: ${retryMessage}`, mode);
            raiseGap(gap);
            report("record", payload, requirements, result, {
              allowed: false,
              refusal: "unrecorded_spend",
              message: `money moved but the spend was not booked: ${retryMessage}`,
            });
            if (mode === "fail-closed") {
              throw new AfterSettleAbortError("coin_unrecorded_spend", gap.error);
            }
          }
        }
      },
    },

    /**
     * The receipt. What was allowed, what is left, and — when the shop wants
     * it — a short-lived token so the agent can use non-payment routes without
     * paying a micro-fee for each one.
     */
    async enrichSettlementResponse(_declaration, context: SettleResultContext) {
      const result = await check(
        context.paymentPayload as PaymentPayload,
        context.requirements as PaymentRequirements,
      );
      if (!result.ok) {
        return { allowed: false, refusal: result.refusal, message: result.message };
      }
      const token =
        config.issueActionToken === undefined
          ? undefined
          : config.issueActionToken({
              relationshipId: result.status.id,
              leaseExpiry: result.status.leaseExpiry,
            });
      const receipt = signReceiptFor(config, context, result, recordedBy);

      return {
        allowed: true,
        relationshipId: result.status.id.toString(),
        action: result.action,
        amount: result.amount.toString(),
        remaining: result.status.remaining.toString(),
        cap: result.status.cap.toString(),
        token: result.status.tokenId,
        periodEnd: result.status.periodEnd.toISOString(),
        leaseExpiry: result.status.leaseExpiry.toISOString(),
        policyHash: result.status.policyHash,
        consentAnchor: result.status.consentAnchor,
        ...(token === undefined ? {} : { actionToken: token }),
        ...(receipt === null ? {} : { receipt }),
      };
    },
  };
}

/**
 * The signed receipt for a settled sale, or `null` when this shop signs none.
 *
 * Two ways to find the offer this sale answers, in order of strength: the
 * digest the shop put in the requirements, which the client echoes back
 * untouched, and failing that a match in the shop's own book on resource,
 * asset, amount and action. If neither finds one the receipt says
 * `offerDigest: null`, because inventing an offer here would turn a
 * pre-commitment into a story told afterwards.
 *
 * It never throws. A receipt is evidence, and evidence is bookkeeping: the
 * money has already moved and the spend is already booked, so a failure to
 * sign a record of it must not undo either. Same rule as the decision log —
 * authority fails closed, bookkeeping fails open.
 */
function signReceiptFor(
  config: CoinExtensionConfig,
  context: SettleResultContext,
  result: Extract<TenthRuleResult, { ok: true }>,
  recordedBy: Map<string, string | null>,
): Artifact | null {
  const book = config.receipts;
  if (book === undefined) return null;

  try {
    const requirements = context.requirements as PaymentRequirements;
    const payload = context.paymentPayload as PaymentPayload;
    const action = actionOf(requirements);
    const declared = declaredOfferDigest(requirements);

    const offerDigest =
      declared !== null && book.knownOffer(declared)
        ? declared
        : (book.offerFor({
            resource: resourceOf(payload),
            asset: requirements.asset,
            amount: result.amount.toString(),
            action,
          })?.digest ?? null);

    const settlementTx = context.result.transaction;
    const { artifact } = book.receipt({
      offerDigest,
      relationshipId: result.status.id,
      agent: result.status.agent,
      owner: result.status.owner,
      resource: resourceOf(payload),
      action,
      asset: result.status.tokenId,
      decimals: result.status.decimals,
      amount: result.amount,
      remaining: result.status.remaining,
      cap: result.status.cap,
      periodEnd: result.status.periodEnd,
      policyHash: result.status.policyHash,
      settlementTx,
      recordTx: recordedBy.get(settlementTx) ?? null,
    });
    recordedBy.delete(settlementTx);
    return artifact;
  } catch {
    return null;
  }
}

/**
 * The signed offer for a 402, when this shop signs offers at all.
 *
 * Never throws, for the same reason the receipt never does: a 402 that cannot
 * be enriched is still a perfectly good 402, and a shop whose payments stop
 * because its receipt signer is unhappy has traded a working payment path for
 * a nicer audit trail.
 */
function mintOffer(
  config: CoinExtensionConfig,
  requirements: PaymentRequirements | null,
  resource: string,
): { readonly artifact: Artifact; readonly digest: string } | null {
  const book = config.receipts;
  const decimals = config.offerDecimals;
  if (book === undefined || decimals === undefined || requirements === null) return null;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) return null;

  let amount: bigint;
  try {
    amount = BigInt(requirements.amount);
  } catch {
    return null;
  }

  try {
    const { artifact, digest } = book.offer({
      resource,
      action: actionOf(requirements),
      asset: requirements.asset,
      decimals,
      amount,
      description: config.describeOffer?.(requirements, resource) ?? resource,
      // Comfortably longer than `maxTimeoutSeconds`, so the offer is still
      // live at settlement, and far short of an hour.
      validForSeconds: 10 * 60,
      acceptIndex: 0,
    });
    return { artifact, digest };
  } catch {
    return null;
  }
}

function resourceOfContext(context: { resourceInfo?: { url?: unknown } }): string {
  return typeof context.resourceInfo?.url === "string" ? context.resourceInfo.url : "";
}

/** `extra.coin.offerDigest`, when the shop put one there. */
function declaredOfferDigest(requirements: PaymentRequirements): string | null {
  const extra = requirements.extra as { coin?: { offerDigest?: unknown } } | undefined;
  const value = extra?.coin?.offerDigest;
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : null;
}

function resourceOf(payload: PaymentPayload): string {
  const resource = (payload as { resource?: { url?: unknown } }).resource;
  return typeof resource?.url === "string" ? resource.url : "";
}

function describeGap(
  context: SettleResultContext,
  amount: bigint,
  error: string,
  mode: "fail-closed" | "fulfil-and-flag",
): ReconciliationGap {
  return {
    relationshipId: 0n,
    amount,
    paymentRef: context.result.transaction,
    error,
    failedClosed: mode === "fail-closed",
  };
}

/**
 * The action the policy was asked about, for a decision that refused before
 * the rule got far enough to report one itself.
 *
 * `pay` is the default rather than `unknown`, because a payment with no
 * declared action *is* a payment: the policy judges it as `pay`.
 */
function actionOf(requirements: PaymentRequirements): string {
  const extra = requirements.extra as { coin?: { action?: unknown } } | undefined;
  const action = extra?.coin?.action;
  return typeof action === "string" && action !== "" ? action : "pay";
}

/** The amount the refused payment would have moved, when it can be read. */
function amountOf(requirements: PaymentRequirements): bigint | null {
  const raw = (requirements as { amount?: unknown }).amount;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return null;
  try {
    return BigInt(raw);
  } catch {
    return null;
  }
}

function messageOf(result: TenthRuleResult): string {
  return result.ok
    ? `allowed: ${result.action}, ${result.remainingAfter.toString()} left after this`
    : result.message;
}

function firstRequirements(context: { requirements: PaymentRequirements[] }): PaymentRequirements | null {
  const [first] = context.requirements;
  return first ?? null;
}
