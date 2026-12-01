import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import { ACTIONS, domainHash, domainOfUrl, evaluateAction, policyHash } from "@coin/policy";
import { formatAmount } from "./format.js";
import type {
  CoinAuthorityDeps,
  CoinRequirementsExtra,
  TenthRuleResult,
} from "./types.js";

/**
 * # The tenth rule
 *
 * The x402 Concordium facilitator checks nine rules, all of them about the
 * transaction: version, sender validity, sponsor match, destination, exact
 * amount, asset type, expiry, sender signature, payload safety. **None of them
 * asks whether the sender is allowed to be spending at all.**
 *
 * This is that question, in eight parts:
 *
 * | # | check |
 * |---|---|
 * | 10.1 | a relationship exists for `(agent, shop)` |
 * | 10.2 | it is live — Active, lease not expired — or say why not |
 * | 10.3 | the sender is its agent and the recipient is its shop |
 * | 10.4 | the payment's asset is the relationship's token |
 * | 10.5 | the resource's domain matches the relationship's shop domain |
 * | 10.6 | the agent's Agent Registry entry is active |
 * | 10.7 | amount plus spend this period stays under the cap |
 * | 10.8 | the action is allowed by the policy whose hash is on chain |
 *
 * It runs at `/verify` and again at `/settle`, immediately before the sponsor
 * signature. Running it twice is what bounds the revoke race: a revoke that
 * lands between the two makes settlement fail.
 *
 * Every path refuses by default. A missing relationship, a lost terms
 * document, an unparseable policy and an unreachable registry all refuse.
 */
export async function applyTenthRule(
  deps: CoinAuthorityDeps,
  payload: PaymentPayload,
  requirements: PaymentRequirements,
): Promise<TenthRuleResult> {
  const agent = readSender(payload);
  if (agent === null) {
    return {
      ok: false,
      refusal: "malformed_payment",
      message: "the payment carries no sender account",
    };
  }

  const shop = requirements.payTo;
  if (typeof shop !== "string" || shop === "") {
    return {
      ok: false,
      refusal: "malformed_payment",
      message: "the payment requirements name no recipient",
    };
  }

  let amount: bigint;
  try {
    amount = parseBaseUnits(requirements.amount);
  } catch {
    return {
      ok: false,
      refusal: "malformed_payment",
      message: `"${String(requirements.amount)}" is not an amount in base units`,
    };
  }

  // 10.1 — a relationship exists for this pair. The agent is not consulted:
  // the x402 Concordium scheme makes the transaction's sender authoritative and
  // `payTo` is in the requirements, so both halves are always in hand.
  const status = await deps.resolve(agent, shop);
  if (status === null) {
    return {
      ok: false,
      refusal: "no_relationship",
      message: `no Coin relationship between this agent and ${shop}`,
    };
  }

  // 10.2 — live, or the reason it is not. The contract computes this against
  // block time, so the lease and the status are judged by the chain, not by us.
  if (!status.live) {
    return {
      ok: false,
      refusal: "not_live",
      message: notLiveMessage(status.reason, status.leaseExpiry),
      status,
    };
  }

  // 10.3 — belt and braces over the index. If this ever fired it would mean the
  // contract's `(agent, shop)` map disagreed with the record it points at.
  if (status.agent !== agent) {
    return {
      ok: false,
      refusal: "wrong_agent",
      message: "this relationship belongs to a different agent",
      status,
    };
  }
  if (status.shop !== shop) {
    return {
      ok: false,
      refusal: "wrong_shop",
      message: "this relationship belongs to a different shop",
      status,
    };
  }

  // 10.4 — the token must be the one the cap is denominated in. Without this an
  // agent could pay in a different PLT and be metered against the wrong budget,
  // or against none.
  if (requirements.asset !== status.tokenId) {
    return {
      ok: false,
      refusal: "wrong_token",
      message: `this relationship is for ${status.tokenId}, not ${String(requirements.asset)}`,
      status,
    };
  }

  // 10.5 — the shop is named by domain, not only by account. This stops a shop
  // account being reused to charge under a different domain.
  const domainCheck = checkDomain(payload, status.shopDomainHash);
  if (domainCheck !== null) {
    return { ok: false, refusal: "domain_mismatch", message: domainCheck, status };
  }

  // 10.6 — the agent must still be a registered agent. Read off-chain so the
  // registry is not in the payment path; the watcher subscribes to its events
  // and revokes when one is withdrawn.
  let registered: boolean;
  try {
    registered = await deps.isAgentActive(agent, status.id);
  } catch {
    registered = false; // fail closed
  }
  if (!registered) {
    return {
      ok: false,
      refusal: "agent_not_registered",
      message: "this agent's Agent Registry entry is not active",
      status,
    };
  }

  // 10.7 — the cap. Compared against `remaining`, which the contract has
  // already rolled to the current period, so a period boundary cannot be gamed
  // by asking twice.
  if (amount > status.remaining) {
    return {
      ok: false,
      refusal: "over_cap",
      message: `${formatAmount(amount, status)} would exceed what is left this period (${formatAmount(status.remaining, status)} of ${formatAmount(status.cap, status)})`,
      status,
    };
  }

  // 10.8 — the action, against the policy the chain committed to.
  const extra = readCoinExtra(requirements);
  const action = extra.action ?? ACTIONS.pay;

  const terms = await deps.loadTerms(status.id);
  if (terms === null) {
    return {
      ok: false,
      refusal: "policy_unavailable",
      message: "the shop cannot find its copy of this relationship's terms",
      status,
    };
  }

  let localHash: string;
  try {
    localHash = policyHash(terms);
  } catch (error) {
    return {
      ok: false,
      refusal: "policy_unavailable",
      message: `the shop's copy of the terms is not valid: ${describe(error)}`,
      status,
    };
  }
  if (localHash !== status.policyHash) {
    return {
      ok: false,
      refusal: "policy_hash_mismatch",
      message: "the shop's copy of the terms does not match the terms on chain",
      status,
    };
  }

  const decision = evaluateAction(terms, {
    agent,
    shop,
    action,
    ...(extra.context === undefined ? {} : { context: extra.context }),
  });
  if (!decision.allowed) {
    return { ok: false, refusal: "policy_denied", message: decision.reason, status };
  }

  return {
    ok: true,
    status,
    amount,
    action,
    remainingAfter: status.remaining - amount,
  };
}

/**
 * The agent's account, from the transaction the agent signed.
 *
 * The Concordium scheme says facilitators MUST treat
 * `signedTransaction.header.sender` as the source of truth, so the optional
 * `payload.sender` is only a fallback for payloads that omit the header.
 */
export function readSender(payload: PaymentPayload): string | null {
  const p = payload.payload as Record<string, unknown> | undefined;
  if (p === undefined) return null;

  const signed = p["signedTransaction"] as Record<string, unknown> | undefined;
  const header = signed?.["header"] as Record<string, unknown> | undefined;
  const fromHeader = header?.["sender"];
  if (typeof fromHeader === "string" && fromHeader !== "") return fromHeader;

  const fallback = p["sender"];
  if (typeof fallback === "string" && fallback !== "") return fallback;

  return null;
}

/** What the shop says this request is. Shop-asserted, read by the shop's own facilitator. */
export function readCoinExtra(requirements: PaymentRequirements): CoinRequirementsExtra {
  const extra = requirements.extra as Record<string, unknown> | undefined;
  const coin = extra?.["coin"];
  if (coin === null || typeof coin !== "object") return {};
  return coin as CoinRequirementsExtra;
}

function checkDomain(payload: PaymentPayload, expectedHash: string): string | null {
  const url = payload.resource?.url;
  if (typeof url !== "string" || url === "") {
    // Nothing to check against. Refuse rather than skip a rule.
    return "the payment names no resource URL, so its domain cannot be checked";
  }
  let host: string;
  try {
    host = domainOfUrl(url);
  } catch {
    return `cannot read a hostname from ${url}`;
  }
  if (domainHash(host) !== expectedHash) {
    return `${host} is not the domain this relationship was agreed for`;
  }
  return null;
}

function notLiveMessage(reason: string, leaseExpiry: Date): string {
  switch (reason) {
    case "RevokedByOwner":
      return "the owner has withdrawn this agent's authority";
    case "EndedByShop":
      return "this relationship was closed by the shop";
    case "LeaseExpired":
      return `this authority lapsed at ${leaseExpiry.toISOString()} and was not renewed`;
    case "AwaitingShop":
      return "this relationship has not been accepted by the shop yet";
    case "AcceptWindowClosed":
      return "this relationship was never accepted and can no longer be";
    default:
      return "this relationship is not live";
  }
}

/** Strict base-units parse. No decimals, no signs, no exponents, no whitespace. */
export function parseBaseUnits(value: unknown): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) throw new Error("negative amount");
    return value;
  }
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new Error("not a base-unit amount");
  }
  return BigInt(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
