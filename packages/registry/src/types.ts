/**
 * The Concordium Agent Registry, as a shop needs to read it.
 *
 * CIS-8004 mints every registered agent as a CIS-2 non-fungible token. The
 * record below is that token's on-chain state, narrowed to the fields that can
 * decide whether a shop accepts a payment.
 *
 * Two of those fields are easy to confuse and the difference is the whole
 * point of this package:
 *
 * - `owner` is the account that holds the agent NFT. Under Concordium's ID
 *   layer this is the accountable party — a verified human or business.
 * - `wallet` is the reserved `agentWallet` metadata key: the account the agent
 *   pays from. Setting it requires proof of control, and a transfer of the NFT
 *   clears it.
 *
 * A shop that is handed a payment sees only the paying account. The registry
 * is what turns that account back into a name somebody stands behind.
 */
export type RegistryNetwork = "mainnet" | "testnet" | "devnet";

export type RegistryStatus = "Active" | "Revoked";

/** One agent's on-chain state, as read from CIS-8004. */
export interface AgentRecord {
  readonly network: RegistryNetwork;
  /** Base58Check CIS-2 token address — the agent's canonical name. */
  readonly tokenAddress: string;
  /** Decimal u64, as a string: it does not fit a JavaScript number safely. */
  readonly tokenId: string;
  /** The account holding the agent NFT. */
  readonly owner: string;
  /** The `agentWallet` metadata key, or null when unset. */
  readonly wallet: string | null;
  readonly status: RegistryStatus;
  /** Public URL of the Agent Card, or null when none is anchored. */
  readonly cardUrl: string | null;
  /** SHA-256 of the Agent Card bytes, lowercase hex, or null. */
  readonly cardHash: string | null;
  readonly registeredAt: string | null;
}

/**
 * The outcome of one lookup.
 *
 * `"absent"` and `"unreachable"` are kept apart rather than both collapsing to
 * null, because they are different facts about the world. "No agent is
 * registered at that token id" is an answer. "I could not ask" is not, and a
 * reader that cannot tell them apart will eventually report one as the other.
 */
export type Lookup = AgentRecord | "absent" | "unreachable";

/**
 * A source of agent records.
 *
 * Narrow on purpose. A shop checking a payment needs one lookup by token id
 * and nothing else: no search, no enumeration, no listing. Those need an
 * indexer, and an indexer is a second thing that can be down or lying.
 */
export interface AgentRegistry {
  lookup(tokenId: string, network: RegistryNetwork): Promise<Lookup>;
}

/**
 * Why a registry check refused.
 *
 * `unreachable` is listed with the rest rather than treated as a special case,
 * because a shop that cannot reach the registry has not learnt that the agent
 * is fine — it has learnt nothing, and the tenth rule fails closed.
 */
export type RegistryRefusal =
  | "not_registered"
  | "revoked"
  | "wrong_owner"
  | "wrong_wallet"
  | "wallet_unset"
  | "wrong_network"
  | "unreachable";

/**
 * What a relationship says about its agent, to be held against the registry.
 *
 * These values come out of the terms document the owner and the shop both
 * signed at setup — not out of the payment, and not out of the registry. That
 * ordering is what makes the check mean anything: see `agreesWith`.
 */
export interface RelationshipClaim {
  /** The agent's CIS-8004 token id, as named in the terms. */
  readonly tokenId: string;
  /** The owner account the terms name. */
  readonly owner: string;
  /** The agent account the terms authorise to spend. */
  readonly agent: string;
  readonly network: RegistryNetwork;
}
