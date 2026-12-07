import type { CoinAuthorityDeps, RelationshipStatus } from "@coin/authority";
import { formatAmount } from "@coin/authority";
import type { PolicyContextValue } from "@coin/policy";
import { evaluateAction, policyHash } from "@coin/policy";
import { type DecisionObserver, notify } from "./decisions.js";
import { verifyActionToken } from "./tokens.js";

export type GuardRefusal =
  | "no_token"
  | "bad_token"
  | "token_expired"
  | "no_relationship"
  | "not_live"
  | "wrong_relationship"
  | "policy_unavailable"
  | "policy_hash_mismatch"
  | "policy_denied";

export type GuardDecision =
  | { readonly allowed: true; readonly status: RelationshipStatus; readonly action: string }
  | {
      readonly allowed: false;
      readonly refusal: GuardRefusal;
      /** 401 when the agent should re-authenticate, 403 when it simply may not. */
      readonly httpStatus: 401 | 403;
      readonly message: string;
      /**
       * The relationship, when one was found before the refusal.
       *
       * Absent for the token failures, which name nobody: a forged or missing
       * token is exactly the case where the shop does not know who is asking.
       * Present from `wrong_relationship` onwards, so a merchant's log can say
       * *which* authority was refused and not merely that one was.
       */
      readonly status?: RelationshipStatus;
    };

export interface GuardConfig {
  readonly deps: CoinAuthorityDeps;
  /** HMAC secret for the action tokens. From the environment, never the repo. */
  readonly secret: string;
  /**
   * Called with each decision {@link coinGuard} makes.
   *
   * Only the adapter reports: {@link checkCoinAction} stays a pure function of
   * its inputs, which is what lets it be tested without a clock or a server.
   */
  readonly onDecision?: DecisionObserver;
  /**
   * Stamped on every decision this guard reports. Defaults to `"request"`.
   *
   * Only a shop running its own boot self-check sets anything else, and it
   * does so precisely so those rows can be told apart on the page.
   */
  readonly origin?: "request" | "self-check";
}

export interface GuardRequest {
  readonly action: string;
  /** The raw `Authorization` header. */
  readonly authorization: string | undefined;
  readonly context?: Readonly<Record<string, PolicyContextValue>>;
  readonly now?: Date;
}

/**
 * The tenth rule for routes that do not involve a payment.
 *
 * "View orders" is allowed and "change the delivery address" is refused — the
 * beat at 1:15 in the demo — and neither involves money, so there is no x402
 * payment to hang the check on. The agent identifies itself with the
 * short-lived token the shop issued at its last payment, and then the same
 * authority questions are asked again:
 *
 * - the token is the shop's own, unexpired
 * - the relationship it names is still live, read fresh from the chain
 * - the shop's copy of the terms still hashes to the on-chain commitment
 * - the policy allows this action
 *
 * The token carries no authority of its own. Because the relationship is re-read
 * on every request, a revoke takes effect immediately even though the token is
 * still unexpired.
 *
 * Deliberately not an Express type: this is a pure function so it can be tested
 * without a server, and adapted to any framework.
 */
export async function checkCoinAction(
  config: GuardConfig,
  request: GuardRequest,
): Promise<GuardDecision> {
  const now = request.now ?? new Date();

  const token = verifyActionToken(config.secret, request.authorization, now);
  if (!token.ok) {
    switch (token.failure) {
      case "missing":
        return {
          allowed: false,
          refusal: "no_token",
          httpStatus: 401,
          message: "this route needs a Coin action token; pay once to get one",
        };
      case "expired":
        return {
          allowed: false,
          refusal: "token_expired",
          httpStatus: 401,
          message: "this action token has expired",
        };
      default:
        return {
          allowed: false,
          refusal: "bad_token",
          httpStatus: 401,
          message: "this action token is not one we issued",
        };
    }
  }

  const status = await config.deps.resolve(token.token.agent, token.token.shop);
  if (status === null) {
    return {
      allowed: false,
      refusal: "no_relationship",
      httpStatus: 403,
      message: "no Coin relationship between this agent and this shop",
    };
  }

  // The token names a relationship; the chain must agree it is the same one.
  // Without this, a token issued under a revoked relationship would be honoured
  // against its replacement.
  if (status.id !== token.token.relationshipId) {
    return {
      allowed: false,
      refusal: "wrong_relationship",
      httpStatus: 403,
      message: "this token was issued under a different relationship",
      status,
    };
  }

  if (!status.live) {
    return {
      allowed: false,
      refusal: "not_live",
      httpStatus: 403,
      message:
        status.reason === "RevokedByOwner"
          ? "the owner has withdrawn this agent's authority"
          : status.reason === "LeaseExpired"
            ? "this authority lapsed and was not renewed"
            : "this relationship is not live",
      status,
    };
  }

  const terms = await config.deps.loadTerms(status.id);
  if (terms === null) {
    return {
      allowed: false,
      refusal: "policy_unavailable",
      httpStatus: 403,
      message: "the shop cannot find its copy of this relationship's terms",
      status,
    };
  }

  let localHash: string;
  try {
    localHash = policyHash(terms);
  } catch (error) {
    return {
      allowed: false,
      refusal: "policy_unavailable",
      httpStatus: 403,
      message: `the shop's copy of the terms is not valid: ${error instanceof Error ? error.message : String(error)}`,
      status,
    };
  }
  if (localHash !== status.policyHash) {
    return {
      allowed: false,
      refusal: "policy_hash_mismatch",
      httpStatus: 403,
      message: "the shop's copy of the terms does not match the terms on chain",
      status,
    };
  }

  const decision = evaluateAction(terms, {
    agent: status.agent,
    shop: status.shop,
    action: request.action,
    ...(request.context === undefined ? {} : { context: request.context }),
  });
  if (!decision.allowed) {
    return { allowed: false, refusal: "policy_denied", httpStatus: 403, message: decision.reason, status };
  }

  return { allowed: true, status, action: request.action };
}

// ---------------------------------------------------------------------------
// A thin adapter for Express-shaped servers, declared structurally so this
// package needs no web-framework dependency.
// ---------------------------------------------------------------------------

export interface MinimalRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  coin?: { status: RelationshipStatus; action: string };
}

export interface MinimalResponse {
  status(code: number): MinimalResponse;
  json(body: unknown): unknown;
  setHeader(name: string, value: string): unknown;
}

/**
 * Guard one route. On a refusal it answers 401 or 403 with the reason in plain
 * language, and sets `WWW-Authenticate` on a 401 — the standard challenge that
 * `auth-hints` is compatible with.
 */
export function coinGuard(
  config: GuardConfig,
  action: string,
  context?: Readonly<Record<string, PolicyContextValue>>,
) {
  return async (req: MinimalRequest, res: MinimalResponse, next: (error?: unknown) => void): Promise<void> => {
    try {
      const header = req.headers["authorization"];
      const decision = await checkCoinAction(config, {
        action,
        authorization: Array.isArray(header) ? header[0] : header,
        ...(context === undefined ? {} : { context }),
      });

      notify(config.onDecision, {
        at: new Date(),
        phase: "action",
        action,
        agent: decision.allowed ? decision.status.agent : (decision.status?.agent ?? null),
        allowed: decision.allowed,
        refusal: decision.allowed ? null : decision.refusal,
        // "allowed: viewOrders" only repeats the action, which is already on
        // the row. What a merchant wants to know about an agent it just let
        // through is how much standing it has left.
        message: decision.allowed
          ? `allowed; ${formatAmount(decision.status.remaining, decision.status)} left of ${formatAmount(decision.status.cap, decision.status)} this period`
          : decision.message,
        // A non-payment action moves no money, which is the whole reason a
        // spending cap could never have caught it.
        amount: null,
        relationshipId: decision.allowed ? decision.status.id : (decision.status?.id ?? null),
        origin: config.origin ?? "request",
      });

      if (decision.allowed) {
        req.coin = { status: decision.status, action: decision.action };
        next();
        return;
      }

      if (decision.httpStatus === 401) {
        res.setHeader("WWW-Authenticate", 'Bearer realm="coin", error="invalid_token"');
      }
      res.status(decision.httpStatus).json({
        error: decision.message,
        refusal: decision.refusal,
        action,
      });
    } catch (error) {
      next(error);
    }
  };
}
