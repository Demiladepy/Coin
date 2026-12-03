import { agreesWith } from "./check.js";
import type { AgentRegistry, RegistryRefusal, RelationshipClaim } from "./types.js";

/**
 * How a shop learns what a relationship claims about its agent.
 *
 * Returns null when the relationship names no registry entry at all — which
 * is a legitimate state, not an error: a relationship can be agreed with an
 * unregistered agent, and whether a shop accepts that is the shop's policy
 * rather than this package's.
 */
export type ClaimReader = (
  agent: string,
  relationshipId: bigint,
) => Promise<RelationshipClaim | null>;

export interface GateOptions {
  readonly registry: AgentRegistry;
  readonly readClaim: ClaimReader;
  /**
   * Whether this shop insists on a registered agent.
   *
   * True refuses a relationship that names no registry entry. False accepts
   * it. There is deliberately no third option that means "accept if you can
   * find one", because that is the check that passes for anybody.
   */
  readonly required: boolean;
  /** Called with the reason whenever the gate refuses. For the decisions feed. */
  readonly onRefusal?: (reason: RegistryRefusal, relationshipId: bigint) => void;
}

/**
 * The Agent Registry check, as the tenth rule consumes it.
 *
 * `@coin/authority` asks a single question — `isAgentActive(agent, id)` — and
 * fails closed when the answer is false or the call throws. This builds that
 * function out of a registry and a way to read what the relationship claims.
 *
 * It is deliberately not a cross-contract call. The registry lookup happens
 * off chain, before and again just before settlement, so that a shop's payment
 * path does not depend on one contract reaching another inside a transaction.
 * The cost is that the answer is a moment old; the watcher closes that by
 * subscribing to the registry's `Revoked` events and revoking the relationship
 * when one arrives.
 */
export function agentActiveCheck(
  options: GateOptions,
): (agent: string, relationshipId: bigint) => Promise<boolean> {
  return async (agent, relationshipId) => {
    const claim = await options.readClaim(agent, relationshipId);

    if (claim === null) {
      if (options.required) {
        options.onRefusal?.("not_registered", relationshipId);
        return false;
      }
      return true;
    }

    // The claim was built from the terms, and the agent account arrives from
    // the payment. They must be the same account or the question being asked
    // is about a different agent than the one paying.
    if (claim.agent !== agent) {
      options.onRefusal?.("wrong_wallet", relationshipId);
      return false;
    }

    const refusal = agreesWith(await options.registry.lookup(claim.tokenId, claim.network), claim);
    if (refusal !== null) {
      options.onRefusal?.(refusal, relationshipId);
      return false;
    }
    return true;
  };
}
