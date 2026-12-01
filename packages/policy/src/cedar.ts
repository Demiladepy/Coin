import { isAuthorized } from "@cedar-policy/cedar-wasm/nodejs";
import type { CoinTerms } from "./terms.js";

/**
 * Values a shop may put in the policy context. Deliberately narrow: Cedar
 * accepts more, but a relationship policy that needs nested records is a
 * relationship policy nobody can read.
 */
export type PolicyContextValue = string | number | boolean;

export interface ActionRequest {
  /** The agent's Concordium account. Becomes the Cedar principal. */
  readonly agent: string;
  /** The shop's Concordium account. Becomes the Cedar resource. */
  readonly shop: string;
  /** `"pay"`, `"viewOrders"`, `"changeAddress"`, … */
  readonly action: string;
  readonly context?: Readonly<Record<string, PolicyContextValue>>;
}

export interface PolicyDecision {
  readonly allowed: boolean;
  /** One line, safe to show the agent and to put on screen in the demo. */
  readonly reason: string;
  /** Ids of the policies that decided it, for the owner's audit trail. */
  readonly policies: readonly string[];
}

export const PRINCIPAL_TYPE = "Coin::Agent";
export const RESOURCE_TYPE = "Coin::Shop";
export const ACTION_TYPE = "Action";

/**
 * Decide whether the relationship's policy allows this action.
 *
 * **Fails closed.** Cedar denies by default, `forbid` always beats `permit`,
 * and if the policy will not even parse this returns a denial rather than
 * throwing — a shop with a broken policy refuses business, it does not give it
 * away. The only thing that produces `allowed: true` is a `permit` that
 * matched and no `forbid` that did.
 */
export function evaluateAction(terms: CoinTerms, request: ActionRequest): PolicyDecision {
  let answer;
  try {
    answer = isAuthorized({
      principal: { type: PRINCIPAL_TYPE, id: request.agent },
      action: { type: ACTION_TYPE, id: request.action },
      resource: { type: RESOURCE_TYPE, id: request.shop },
      context: (request.context ?? {}) as Record<string, PolicyContextValue>,
      policies: { staticPolicies: terms.cedarPolicy },
      entities: [],
    });
  } catch (error) {
    return {
      allowed: false,
      reason: `policy could not be evaluated: ${describe(error)}`,
      policies: [],
    };
  }

  if (answer.type === "failure") {
    const errors = answer.errors.map((e) => e.message).join("; ");
    return {
      allowed: false,
      reason: `policy could not be evaluated: ${errors || "unknown Cedar failure"}`,
      policies: [],
    };
  }

  const { decision, diagnostics } = answer.response;
  const policies = diagnostics.reason.map(String);
  if (decision === "allow") {
    return { allowed: true, reason: `allowed by the relationship's policy`, policies };
  }
  return {
    allowed: false,
    reason: `"${request.action}" is not allowed by the relationship's policy`,
    policies,
  };
}

/**
 * Check a policy parses and is not vacuous, before an owner commits its hash to
 * the chain. A policy that denies everything is legal Cedar and a useless
 * relationship, so the owner app should warn rather than refuse.
 */
export function lintPolicy(terms: CoinTerms): { readonly parses: boolean; readonly reason: string } {
  const probe = evaluateAction(terms, {
    agent: terms.agent,
    shop: terms.shop.account,
    action: "pay",
    context: { category: "groceries", amount: 1 },
  });
  if (probe.reason.startsWith("policy could not be evaluated")) {
    return { parses: false, reason: probe.reason };
  }
  return { parses: true, reason: probe.reason };
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
