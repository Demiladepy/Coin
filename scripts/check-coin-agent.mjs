// Reads Coin's OWN registered agent off Concordium testnet, through Coin's own
// registry client, and runs the real accept-time check against it.
//
//   node scripts/check-coin-agent.mjs
//
// No keys, no node, no Coin server. Anyone can run this.

import {
  HostedAgentRegistry,
  agreesWith,
  REGISTRY_MESSAGES,
  explorerUrl,
} from "../packages/registry/dist/index.js";

const TOKEN_ID = process.env["COIN_AGENT_TOKEN_ID"] ?? "1829";
const NETWORK = "testnet";
const STRANGER = "3ZFGxLtnUUSJGW2WqjMh1DDjxyq5rnytCwkSqxFTpsWSFdQnNn";

const registry = new HostedAgentRegistry();

console.log(`\nReading agent ${TOKEN_ID} from the CIS-8004 registry on ${NETWORK}...\n`);
const found = await registry.lookup(TOKEN_ID, NETWORK);

if (found === "absent" || found === "unreachable") {
  console.log(`  ${found}`);
  process.exit(1);
}

console.log(`  token        ${found.tokenAddress}`);
console.log(`  owner        ${found.owner}`);
console.log(`  pays from    ${found.wallet ?? "(unset)"}`);
console.log(`  status       ${found.status}`);
console.log(`  registered   ${found.registeredAt ?? "(unknown)"}`);
console.log(`  explorer     ${explorerUrl(found)}`);

const owner = found.owner;
const agent = found.wallet ?? owner;

console.log(`\nThe accept-time check, against the terms the owner signed:\n`);

const cases = [
  ["the real claim", { tokenId: TOKEN_ID, owner, agent, network: NETWORK }],
  ["an impostor naming someone else as owner", { tokenId: TOKEN_ID, owner: STRANGER, agent, network: NETWORK }],
  ["the same token id, read on mainnet", { tokenId: TOKEN_ID, owner, agent, network: "mainnet" }],
  ["a relationship paying from an unregistered account", { tokenId: TOKEN_ID, owner, agent: STRANGER, network: NETWORK }],
];

for (const [name, claim] of cases) {
  const refusal = agreesWith(found, claim);
  const verdict = refusal === null ? "ACCEPTED" : `REFUSED  ${refusal}`;
  console.log(`  ${verdict.padEnd(30)} ${name}`);
  if (refusal) console.log(`  ${" ".repeat(30)} "${REGISTRY_MESSAGES[refusal]}"`);
}

if (found.wallet === found.owner) {
  console.log(`\n  NOTE: agentWallet is still the owner account. Until it is set to the`);
  console.log(`  agent's own account, a three-role relationship cannot satisfy this check.`);
}
console.log();
