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
import { applyTenthRule } from "@coin/authority";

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
  /** Issued on a successful payment so non-payment routes need no micro-fee. */
  readonly issueActionToken?: (result: { relationshipId: bigint; leaseExpiry: Date }) => string;
}

/**
 * # The tenth rule, as an x402 extension
 *
 * x402's Concordium facilitator checks nine MUST rules, all about the
 * transaction. None asks whether the sender is allowed to be spending at all.
 * This extension asks that, using x402's own resource-server extension
 * interface, so it runs **around Concordium's hosted facilitator** rather than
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

  const check = async (
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<TenthRuleResult> =>
    applyTenthRule(config.deps, payload, requirements);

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
      return { info };
    },

    hooks: {
      /** Authority before the transaction. */
      async onBeforeVerify(_declaration, context: VerifyContext) {
        const result = await check(
          context.paymentPayload as PaymentPayload,
          context.requirements as PaymentRequirements,
        );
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
        const result = await check(
          context.paymentPayload as PaymentPayload,
          context.requirements as PaymentRequirements,
        );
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
          if (mode === "fail-closed") {
            throw new AfterSettleAbortError("coin_unrecorded_spend", gap.error);
          }
          return;
        }

        try {
          await config.recorder.recordSpend({
            relationshipId: result.status.id,
            amount: result.amount,
            policyHash: result.status.policyHash,
            paymentRef: context.result.transaction,
            // Optimistic concurrency, so a retry cannot double-count.
            expectedSettledCount: result.status.settledCount,
          });
          return;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // One safe retry. `expectedSettledCount` means that if the first
          // attempt actually landed, this second one is refused rather than
          // counted twice — so we can retry without risking the counter.
          try {
            const fresh = await config.deps.resolve(result.status.agent, result.status.shop);
            if (fresh !== null && fresh.settledCount > result.status.settledCount) {
              return; // The first attempt landed after all.
            }
            await config.recorder.recordSpend({
              relationshipId: result.status.id,
              amount: result.amount,
              policyHash: result.status.policyHash,
              paymentRef: context.result.transaction,
              expectedSettledCount: fresh?.settledCount ?? result.status.settledCount,
            });
            return;
          } catch (retryError) {
            const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
            const gap = describeGap(context, result.amount, `${message}; retry: ${retryMessage}`, mode);
            raiseGap(gap);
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
        ...(token === undefined ? {} : { actionToken: token }),
      };
    },
  };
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

function firstRequirements(context: { requirements: PaymentRequirements[] }): PaymentRequirements | null {
  const [first] = context.requirements;
  return first ?? null;
}
