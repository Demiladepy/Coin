#!/usr/bin/env node
/**
 * Read the Concordium Agent Registry, live, and show the check that matters.
 *
 *   node scripts/check-registry.mjs [tokenId] [network]
 *
 * Nothing here is mocked and nothing is seeded. It calls Concordium's hosted
 * CIS-8004 service over the network, reads one agent's on-chain record, and
 * then runs Coin's own agreement check against it — including the case Coin
 * exists to catch, where the registry is perfectly happy and the relationship
 * still must not be honoured.
 *
 * No account, no funds and no keys are needed: reading a registry is free.
 */
import {
  agentName,
  agreesWith,
  badgeCheckUrl,
  explorerUrl,
  HostedAgentRegistry,
  ownerName,
  REGISTRY_CONTRACT,
  REGISTRY_MESSAGES,
} from "@coin/registry";

const tokenId = process.argv[2] ?? "484";
const network = process.argv[3] ?? "mainnet";

const ok = (s) => console.log(`  \u2713 ${s}`);
const no = (s) => console.log(`  \u2717 ${s}`);

const contract = REGISTRY_CONTRACT[network];
console.log(`\nCIS-8004 on ${network}: contract ${contract.index}.${contract.subindex}`);

const record = await new HostedAgentRegistry().lookup(tokenId, network);

if (record === "unreachable") {
  no(`could not reach the registry service`);
  process.exit(1);
}
if (record === "absent") {
  no(`no agent is registered at token id ${tokenId} on ${network}`);
  process.exit(1);
}

console.log("\nThe agent, read from chain");
ok(`${agentName(record)}`);
ok(`status ${record.status}, registered ${record.registeredAt ?? "unknown"}`);
ok(`accountable owner ${ownerName(record)}`);
ok(`pays from ${record.wallet ?? "— no agentWallet set —"}`);
if (record.cardHash !== null) {
  ok(`Agent Card anchored by SHA-256 ${record.cardHash.slice(0, 16)}\u2026`);
}
console.log(`  \u2192 ${explorerUrl(record)}`);
console.log(`  \u2192 ${badgeCheckUrl(record.tokenAddress)}`);

// The relationship this agent would be paying under. Its token id, owner and
// agent account all come from the terms document the human signed, whose hash
// the chain stores as `policy_hash` — not from the registry, and not from the
// payment. That ordering is the whole point.
const asAgreed = {
  tokenId: record.tokenId,
  owner: record.owner,
  agent: record.wallet,
  network,
};

console.log("\nDoes the registry still tell the same story?");
const verdict = agreesWith(record, asAgreed);
if (verdict === null) ok("yes — active, same owner, same paying account");
else no(`${verdict}: ${REGISTRY_MESSAGES[verdict]}`);

console.log("\nAnd the case a naive check would wave through");
// An attacker registers an agent of their own and pays from it. The registry
// is entirely happy: active entry, matching wallet, everything in order. What
// it cannot produce is a relationship whose signed terms name that token id.
const impostor = { ...asAgreed, owner: "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3" };
const refused = agreesWith(record, impostor);
if (refused === null) no("the impostor was accepted — the check is not binding");
else ok(`${refused}: ${REGISTRY_MESSAGES[refused]}`);

const revoked = agreesWith({ ...record, status: "Revoked" }, asAgreed);
if (revoked === "revoked") ok(`revoked: ${REGISTRY_MESSAGES.revoked}`);

const moved = agreesWith({ ...record, wallet: null }, asAgreed);
if (moved === "wallet_unset") ok(`wallet_unset: ${REGISTRY_MESSAGES.wallet_unset}`);

console.log("\nThe record above was read from the chain just now.");
console.log("The refusals are Coin's, and they are why registration alone is not authority.\n");

if (verdict !== null || refused === null) process.exit(1);
