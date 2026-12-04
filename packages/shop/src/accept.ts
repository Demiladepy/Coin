import type { RelationshipStatus } from "@coin/authority";
import type { ChainReader, ConsentDocument, ConsentRefusal, VerificationRecord } from "@coin/consent";
import { CONSENT_MESSAGES, checkConsent, hashConsent } from "@coin/consent";
import type { AgentRegistry, RegistryNetwork, RegistryRefusal } from "@coin/registry";
import { REGISTRY_MESSAGES, agreesWith, registryNetworkOf } from "@coin/registry";
import type { CoinTerms } from "@coin/policy";
import { domainHash, policyHash } from "@coin/policy";

/**
 * # The gate at the door
 *
 * Accepting a relationship is the one moment a shop gets to say no cheaply.
 *
 * After accept, the shop is a counterparty: the agent can spend, the owner
 * expects goods, and the only remaining options are refusing individual
 * payments or ending the relationship — both of which happen in front of a
 * customer. Before accept, nothing has happened and nobody is waiting.
 *
 * It is also the only moment when some of these checks are *possible* at a
 * sensible cost. The consent document and the verification record are handed
 * over out of band; the chain read behind them is a question whose answer
 * cannot change once given, because a finalised transaction stays finalised.
 * Asking it again on every payment would be a network round trip per purchase
 * to re-learn a fact that is already settled. Asking it once, here, is the
 * same guarantee for one request.
 *
 * So the division of labour is:
 *
 * - **this gate**, once, at accept: is this relationship what it claims to be?
 * - **the tenth rule**, on every payment: is it still live, in budget, in
 *   scope, and is the agent still registered?
 *
 * Everything here fails closed, and the gate stops at the first failure rather
 * than collecting them. A shop that is told its terms do not match the chain
 * does not need to also hear what the Cedar policy thinks.
 */
export type AcceptRefusal =
  | "not_pending"
  | "accept_window_closed"
  | "wrong_shop"
  | "terms_mismatch"
  | "domain_mismatch"
  | "wrong_asset"
  | "wrong_decimals"
  | "cap_mismatch"
  | "consent_unavailable"
  | `consent_${ConsentRefusal}`
  | `registry_${RegistryRefusal}`;

export type AcceptDecision =
  | { readonly accept: true; readonly terms: CoinTerms }
  | { readonly accept: false; readonly refusal: AcceptRefusal; readonly message: string };

export interface AcceptRequest {
  /** The relationship as the contract reports it, read fresh. */
  readonly status: RelationshipStatus;
  /** The terms document the owner handed the shop. */
  readonly terms: CoinTerms;
  /** The consent document the owner handed the shop, when they did. */
  readonly consent?: ConsentDocument;
  /** The verification record behind that consent, when there is one. */
  readonly record?: VerificationRecord;
  readonly now?: Date;
}

export interface AcceptConfig {
  /** The shop's own account. Not taken from the terms — that is the claim. */
  readonly shop: string;
  /** The shop's own domain, likewise. */
  readonly domain: string;
  /** The asset this shop can actually take payment in. */
  readonly asset: string;
  readonly assetDecimals: number;
  /** CAIP-2 network, used to decide which registry to ask. */
  readonly network: string;
  /**
   * Whether the shop insists on a consent backed by an identity proof.
   *
   * False still checks a consent it is given — a document that does not hash
   * to the chain's anchor is refused either way. What false allows is a
   * consent that honestly names no proof.
   */
  readonly requireVerifiedConsent: boolean;
  /** Whether the shop insists the agent is in the Agent Registry. */
  readonly requireRegisteredAgent: boolean;
  /** Largest cap this shop will stand behind, in base units. Optional. */
  readonly maxCap?: bigint;
  readonly chain?: ChainReader;
  readonly registry?: AgentRegistry;
}

export const ACCEPT_MESSAGES: Readonly<Record<string, string>> = {
  not_pending: "this relationship is not waiting to be accepted",
  accept_window_closed: "the window to accept this relationship has closed",
  wrong_shop: "this relationship names a different shop",
  terms_mismatch: "the terms handed over do not hash to the ones on chain",
  domain_mismatch: "the terms name a different domain than this shop serves",
  wrong_asset: "this shop cannot take payment in that asset",
  wrong_decimals: "the terms disagree with this shop about the asset's decimals",
  cap_mismatch: "the terms and the chain disagree about the spending limit",
  consent_unavailable: "no consent document was handed over with this relationship",
};

/**
 * Decide whether to accept, in the order that costs least to refuse.
 *
 * The local checks run first and the two network calls last, so a relationship
 * that is addressed to another shop never causes a chain read. Within the
 * network calls, consent comes before the registry because a relationship
 * without a human behind it is wrong in a way that a missing registry entry
 * is not.
 */
export async function checkAccept(
  request: AcceptRequest,
  config: AcceptConfig,
): Promise<AcceptDecision> {
  const { status, terms } = request;
  const now = request.now ?? new Date();

  const no = (refusal: AcceptRefusal, message?: string): AcceptDecision => ({
    accept: false,
    refusal,
    message: message ?? ACCEPT_MESSAGES[refusal] ?? refusal,
  });

  // 1. Is it ours, and is it still open?
  if (status.shop !== config.shop) return no("wrong_shop");
  if (status.state !== "Pending") return no("not_pending");
  // Before accept the contract parks the accept deadline in `leaseExpiry`, so
  // this is the deadline rather than a lease that has run out.
  if (now.getTime() > status.leaseExpiry.getTime()) return no("accept_window_closed");

  // 2. Do the documents we were handed match what the chain committed to?
  //    Everything after this reads fields out of `terms`, so nothing below
  //    means anything until the chain agrees this is that document.
  if (policyHash(terms) !== status.policyHash) return no("terms_mismatch");
  if (domainHash(config.domain) !== status.shopDomainHash) return no("domain_mismatch");

  // 3. Can this shop actually honour it?
  if (terms.token.id !== config.asset) {
    return no("wrong_asset", `this shop takes ${config.asset}, these terms are in ${terms.token.id}`);
  }
  if (terms.token.decimals !== config.assetDecimals) return no("wrong_decimals");
  if (BigInt(terms.cap) !== status.cap) return no("cap_mismatch");
  if (config.maxCap !== undefined && status.cap > config.maxCap) {
    return no("cap_mismatch", "this relationship's limit is larger than this shop accepts");
  }

  // 4. Was there a human, and did they agree to this?
  const consentRefusal = await checkTheConsent(request, config, status);
  if (consentRefusal !== null) return consentRefusal;

  // 5. Is the agent who the relationship says it is?
  const registryRefusal = await checkTheRegistry(terms, config);
  if (registryRefusal !== null) return registryRefusal;

  return { accept: true, terms };
}

async function checkTheConsent(
  request: AcceptRequest,
  config: AcceptConfig,
  status: RelationshipStatus,
): Promise<AcceptDecision | null> {
  const { consent, record } = request;

  if (consent === undefined) {
    return config.requireVerifiedConsent
      ? { accept: false, refusal: "consent_unavailable", message: ACCEPT_MESSAGES["consent_unavailable"]! }
      : null;
  }

  // A consent that does not hash to the chain's anchor is refused whatever the
  // shop's policy is. This is not the shop being strict — it is the document
  // not being the one the owner signed.
  if (hashConsent(consent) !== status.consentAnchor) {
    return refuse("consent_consent_mismatch", CONSENT_MESSAGES["consent_mismatch"]);
  }

  if (consent.verification === undefined || record === undefined) {
    return config.requireVerifiedConsent
      ? refuse("consent_no_verification", CONSENT_MESSAGES["no_verification"])
      : null;
  }

  if (config.chain === undefined) {
    return config.requireVerifiedConsent
      ? refuse("consent_unreachable", CONSENT_MESSAGES["unreachable"])
      : null;
  }

  const reason = await checkConsent({
    consent,
    record,
    anchoredConsentHash: status.consentAnchor,
    reader: config.chain,
  });
  if (reason === null) return null;
  return refuse(`consent_${reason}`, CONSENT_MESSAGES[reason]);
}

async function checkTheRegistry(
  terms: CoinTerms,
  config: AcceptConfig,
): Promise<AcceptDecision | null> {
  if (terms.agentRegistry === undefined) {
    return config.requireRegisteredAgent
      ? refuse("registry_not_registered", REGISTRY_MESSAGES["not_registered"])
      : null;
  }
  if (config.registry === undefined) {
    return config.requireRegisteredAgent
      ? refuse("registry_unreachable", REGISTRY_MESSAGES["unreachable"])
      : null;
  }

  const network: RegistryNetwork = registryNetworkOf(config.network) ?? "testnet";
  const reason = agreesWith(await config.registry.lookup(terms.agentRegistry.tokenId, network), {
    tokenId: terms.agentRegistry.tokenId,
    owner: terms.owner,
    agent: terms.agent,
    network,
  });
  if (reason === null) return null;
  return refuse(`registry_${reason}`, REGISTRY_MESSAGES[reason]);
}

function refuse(refusal: AcceptRefusal, message: string): AcceptDecision {
  return { accept: false, refusal, message };
}
