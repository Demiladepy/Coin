import type { AgentRecord, RegistryNetwork } from "./types.js";

/**
 * Naming an agent, and naming the contract that says so.
 *
 * Concordium's own material advertises that every registered agent receives a
 * `did:ccd`. The normative pages do not define one: the Agent Card, the badge
 * extension and the registry service all name an agent with a CAIP-19 asset
 * identifier, and an account with CAIP-10. So that is what Coin writes. A
 * `did:ccd` can be added when there is a resolution method to point at; an
 * identifier nobody can resolve is decoration.
 */

/** CAIP-2 references: the first 16 bytes of each network's genesis hash. */
export const CAIP2_REFERENCE: Readonly<Record<RegistryNetwork, string | null>> = {
  mainnet: "9dd9ca4d19e9393877d2c44b70f89acb",
  testnet: "4221332d34e1694168c2a0c0b3fd0f27",
  // A devnet's genesis is per-deployment, so there is no constant to state.
  devnet: null,
};

/**
 * The CIS-8004 contract on each network.
 *
 * Mainnet is published in Concordium's reference documentation. Testnet is
 * not — it was read from the registry service's own `contract_info` tool and
 * confirmed against the explorer. Both are pinned here rather than discovered,
 * because a shop that accepts whichever contract a service names has delegated
 * the choice of registry to that service.
 */
export const REGISTRY_CONTRACT: Readonly<
  Record<RegistryNetwork, { readonly index: number; readonly subindex: number } | null>
> = {
  mainnet: { index: 10082, subindex: 0 },
  testnet: { index: 12802, subindex: 0 },
  devnet: null,
};

/** Which registry network a CAIP-2 identifier refers to, if any. */
export function registryNetworkOf(caip2: string): RegistryNetwork | null {
  const [namespace, reference] = caip2.split(":");
  if (namespace !== "ccd" || reference === undefined) return null;
  for (const network of ["mainnet", "testnet"] as const) {
    if (CAIP2_REFERENCE[network] === reference) return network;
  }
  return null;
}

/**
 * The agent's CAIP-19 name: `ccd:<reference>/cis-2:<token address>`.
 *
 * Returns null on a devnet, where there is no stable chain reference to put in
 * it. A name that is only valid on one unnamed deployment is worse than no
 * name, because it looks portable.
 */
export function agentName(record: AgentRecord): string | null {
  const reference = CAIP2_REFERENCE[record.network];
  if (reference === null) return null;
  return `ccd:${reference}/cis-2:${record.tokenAddress}`;
}

/** The account that is accountable for this agent, as CAIP-10. */
export function ownerName(record: AgentRecord): string | null {
  const reference = CAIP2_REFERENCE[record.network];
  if (reference === null) return null;
  return `ccd:${reference}:${record.owner}`;
}

/** Where a reader can look the agent's contract up on the explorer. */
export function explorerUrl(record: AgentRecord): string | null {
  const contract = REGISTRY_CONTRACT[record.network];
  if (contract === null) return null;
  const host = record.network === "mainnet" ? "ccdscan.io" : "testnet.ccdscan.io";
  return `https://${host}/contract/${contract.index}/${contract.subindex}`;
}
