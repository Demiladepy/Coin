import type { AgentRecord, Lookup, RegistryRefusal, RelationshipClaim } from "./types.js";

/**
 * Does the registry agree with what this relationship claims about its agent?
 *
 * The obvious way to use an agent registry is the wrong one, and it is worth
 * saying why before the code.
 *
 * The obvious way is: take the account that is paying, ask whether it belongs
 * to a registered, active agent, and accept if it does. That check passes for
 * anybody. Registration is open and free; an attacker registers an agent of
 * their own, points its `agentWallet` at their own account, and is now a
 * registered active agent paying from a registered active wallet. The shop has
 * learnt that someone vouched for this agent. It has not learnt that anyone
 * vouched for *this spending*.
 *
 * Which is the same mistake as trusting a valid signature from an unauthorised
 * key, one layer up. A signature says a key signed. Authorization says that key
 * was allowed to sign for that party. Registration says an agent exists and
 * someone owns it. Authority says the owner agreed to this relationship.
 *
 * So the token id is not discovered from the payment. It is named in the terms
 * document that the owner and the shop both signed when the relationship was
 * set up, and this function asks whether the registry still tells the same
 * story:
 *
 * 1. the agent exists and is Active,
 * 2. it is still owned by the same account the terms name,
 * 3. its payment wallet is still the account the terms authorise.
 *
 * Any of those drifting is a real event, not a formality. A transfer of the
 * NFT changes the owner and clears the wallet. A `setAgentWallet` points the
 * agent's spending somewhere else. A revoke withdraws it entirely. In each
 * case the relationship was agreed about an agent that no longer exists in
 * that form, and a shop should stop accepting against it until a human looks.
 *
 * Returns null when the registry agrees, or the reason it does not.
 */
export function agreesWith(
  lookup: Lookup,
  claim: RelationshipClaim,
): RegistryRefusal | null {
  if (lookup === "absent") return "not_registered";
  if (lookup === "unreachable") return "unreachable";
  const record: AgentRecord = lookup;

  // Checked first, because a record read from the wrong chain is not weaker
  // evidence about this agent — it is evidence about a different agent that
  // happens to share a token id. Token ids are per-contract and sequential,
  // so the same id exists on testnet and mainnet, naming unrelated agents.
  if (record.network !== claim.network) return "wrong_network";

  if (record.status !== "Active") return "revoked";

  // Case-sensitive on purpose: Base58 account addresses are case-significant,
  // and lowercasing one to be forgiving would make two different accounts
  // compare equal.
  if (record.owner !== claim.owner) return "wrong_owner";

  // Unset is its own answer rather than a mismatch. It is the state the
  // registry leaves behind after a transfer, until the new owner re-runs
  // `setAgentWallet` — so it usually means the agent has just changed hands,
  // which is worth saying plainly to whoever reads the refusal.
  if (record.wallet === null) return "wallet_unset";

  if (record.wallet !== claim.agent) return "wrong_wallet";

  return null;
}

/** What a shop should say out loud about each refusal. */
export const REGISTRY_MESSAGES: Readonly<Record<RegistryRefusal, string>> = {
  not_registered: "this agent has no entry in the Concordium Agent Registry",
  revoked: "this agent's registry entry has been revoked",
  wrong_owner: "the registry names a different owner than this relationship does",
  wrong_wallet: "the registry routes this agent's payments to a different account",
  wallet_unset: "this agent's registry entry has no payment wallet set",
  wrong_network: "the registry entry was read from a different network",
  unreachable: "the Concordium Agent Registry could not be reached",
};

/**
 * Whether a fetched Agent Card is the one the chain anchors.
 *
 * CIS-8004 stores a SHA-256 of the card bytes, so a card served from a URL
 * can be checked against it without trusting the host. The comparison is on
 * the raw bytes, not on reparsed JSON: re-serialising would let a host change
 * key order or whitespace and still match, which is exactly what the anchor
 * is there to prevent.
 *
 * Returns null — neither true nor false — when either side is absent, because
 * "this agent anchored no card" is not a failed integrity check and should not
 * be reported as one.
 */
export function cardMatchesAnchor(
  record: AgentRecord,
  cardSha256Hex: string | null,
): boolean | null {
  if (record.cardHash === null || cardSha256Hex === null) return null;
  return record.cardHash.toLowerCase() === cardSha256Hex.toLowerCase();
}
