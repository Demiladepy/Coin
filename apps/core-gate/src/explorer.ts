/** Which chain a run happened on. Decides every link in the transcript. */
export type Network = "testnet" | "mainnet";

/**
 * CCDExplorer links.
 *
 * The submission checklist asks for explorer links to the contract, an agent
 * registration, a payment, a refusal context, and a revoke — on both testnet and
 * mainnet. Every on-chain step the gate takes records one, so the checklist is
 * filled in by running the gate rather than by hand afterwards.
 */
const BASE = "https://ccdexplorer.io";

export function transactionLink(network: Network, hash: string): string {
  return `${BASE}/${network}/transaction/${hash}`;
}

export function accountLink(network: Network, address: string): string {
  return `${BASE}/${network}/account/${address}`;
}

/** The deployed instance: its state, its transactions, its schema. */
export function instanceLink(network: Network, index: bigint, subindex: bigint): string {
  return `${BASE}/${network}/instance/${index}/${subindex}`;
}

/** The contract overview, which is a different page from the instance. */
export function contractLink(network: Network, index: bigint, subindex: bigint): string {
  return `${BASE}/${network}/contract/${index}/${subindex}`;
}
