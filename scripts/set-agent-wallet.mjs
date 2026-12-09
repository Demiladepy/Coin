// Point the CIS-8004 agent's `agentWallet` at the account that actually pays.
//
//   node scripts/set-agent-wallet.mjs            # show what would be sent
//   node scripts/set-agent-wallet.mjs --send     # send it
//
// ## Why this matters
//
// Coin's tenth rule, sub-rule 10.6, refuses a payment from an agent the
// registry does not vouch for, and the registry vouches for an agent's
// *payments* through the reserved `agentWallet` metadata key. Until this is
// set, `agentWallet` is the owner account — the human — so a relationship
// whose agent is its own account fails the check and no payment can settle.
// That is the check working: owner and agent are different parties, and the
// registry said they were the same one.
//
// ## The message
//
// `setAgentWallet` needs the NEW WALLET to prove it controls itself, with a
// Concordium account signature over a fixed 162-byte message
// (proposals.concordium.com/CIS/cis-8004.html, read 8 December 2026):
//
//   "CIS-8004/v1/setAgentWallet"   26 bytes, raw ASCII
//   token_id                        8 bytes, little-endian u64 (raw, NOT the
//                                   length-prefixed AgentTokenId wire form)
//   owner                          32 bytes, account address
//   new_wallet                     32 bytes, account address
//   wallet_set_nonce                8 bytes, little-endian u64
//   deadline                        8 bytes, little-endian u64 ms since epoch
//   contract_address               16 bytes, index then subindex, LE u64 each
//   genesis_hash                   32 bytes
//
// The contract derives `contract_address` and `genesis_hash` itself, so a
// signature made for one network cannot be replayed on another. The nonce
// comes from `getAgentWalletNonce` and moves on every successful call and on
// every CIS-2 transfer of the token.
//
// The transaction itself is sent by the OWNER, because the contract rejects
// anyone who is not the CIS-2 owner. So both keys are needed: the owner's to
// send, the agent's to sign the proof. Neither is printed.
import { createPrivateKey, sign as edSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AccountAddress,
  AccountTransactionType,
  ContractAddress,
  ContractName,
  Energy,
  EntrypointName,

  ReceiveName,
  TransactionExpiry,
  buildAccountSigner,
  deserializeReceiveReturnValue,
  serializeUpdateContractParameters,
  signTransaction,
} from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";
import { env, REPO } from "./_env.mjs";
import { readAccountKey } from "./_keys.mjs";

const E = env();
const send = process.argv.includes("--send");
const NAME = ContractName.fromString("CIS-8004");
const [regIndex, regSub] = (E.COIN_AGENT_REGISTRY ?? "12802,0").split(",").map(Number);
const registry = ContractAddress.create(regIndex, regSub);
const tokenId = BigInt(E.COIN_AGENT_TOKEN_ID ?? 0);
if (tokenId === 0n) {
  console.error("COIN_AGENT_TOKEN_ID is not set; nothing to do.");
  process.exit(1);
}

const [host, port] = (E.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000").split(":");
const grpc = new ConcordiumGRPCNodeClient(host, Number(port ?? 20000), credentials.createSsl());

// The registry's schema is embedded in its own module, so nothing here has to
// carry a copy that could go stale against a redeploy.
const instance = await grpc.getInstanceInfo(registry);
const schemaRaw = await grpc.getEmbeddedSchema(instance.sourceModule);
const SCHEMA = Buffer.from(schemaRaw.buffer ?? schemaRaw);

/** The CIS-2 `TokenIdU64` wire form, as schema-driven tooling renders it. */
const tokenHex = Buffer.alloc(8);
tokenHex.writeBigUInt64LE(tokenId);
const tokenIdHex = tokenHex.toString("hex");

async function view(entrypoint, parameter) {
  const ep = EntrypointName.fromString(entrypoint);
  const result = await grpc.invokeContract({
    contract: registry,
    method: ReceiveName.create(NAME, ep),
    parameter: serializeUpdateContractParameters(NAME, ep, parameter, SCHEMA),
  });
  if (result.tag !== "success") throw new Error(`${entrypoint} failed: ${result.tag}`);
  return deserializeReceiveReturnValue(result.returnValue.buffer, SCHEMA, NAME, ep);
}

// Both views return a Rust Option through the schema: {"Some":[x]} or
// {"None":[]}. Unwrapped explicitly -- interpolating the wrapper gives
// "[object Object]" and a message that blames the wrong thing.
const some = (value) => (Array.isArray(value?.Some) ? value.Some[0] : null);
const rawNonce = some(await view("getAgentWalletNonce", tokenIdHex));
if (rawNonce === null) {
  console.error(`the registry has no nonce for agent ${tokenId}; is that the right token id?`);
  process.exit(1);
}
const nonce = BigInt(rawNonce);
const currentWallet = some(await view("getAgentWallet", tokenIdHex));

const owner = readAccountKey(E.COIN_OWNER_KEY_FILE ?? "", {
  network: "testnet",
  refuseInside: REPO,
  ...(E.COIN_OWNER_ACCOUNT ? { expectAccount: E.COIN_OWNER_ACCOUNT } : {}),
});
const agent = readAccountKey(E.COIN_AGENT_KEY_FILE ?? "", {
  network: "testnet",
  refuseInside: REPO,
  ...(E.COIN_AGENT_ACCOUNT ? { expectAccount: E.COIN_AGENT_ACCOUNT } : {}),
});

const consensus = await grpc.getConsensusStatus();
const genesisHash = Buffer.from(consensus.genesisBlock.toString(), "hex");
if (genesisHash.length !== 32) throw new Error("could not read a 32-byte genesis hash");

// 10 minutes. Long enough to finalize, short enough that a signature left in
// a terminal is worthless by the time anyone reads it.
const deadlineMs = BigInt(Date.now() + 10 * 60 * 1000);

function u64le(value) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(value);
  return b;
}

const message = Buffer.concat([
  Buffer.from("CIS-8004/v1/setAgentWallet", "ascii"), // 26
  u64le(tokenId), // 8
  Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(owner.address))), // 32
  Buffer.from(AccountAddress.toBuffer(AccountAddress.fromBase58(agent.address))), // 32
  u64le(nonce), // 8
  u64le(deadlineMs), // 8
  u64le(BigInt(regIndex)), // 8
  u64le(BigInt(regSub)), // 8
  genesisHash, // 32
]);
if (message.length !== 162) {
  throw new Error(`the signed message is ${message.length} bytes; the standard says 162`);
}

// Ed25519 over the message itself. Node wants a PKCS#8 key, which for Ed25519
// is a fixed 16-byte prefix and the 32-byte seed.
const pkcs8 = Buffer.concat([
  Buffer.from("302e020100300506032b657004220420", "hex"),
  Buffer.from(agent.signKey, "hex"),
]);
// Two things here looked like a wrong key and were not. Piotr Wojcik at
// Concordium walked us through both on 9 December 2026.
//
// 1. The signature is plain Ed25519 over the raw 162 bytes. No prehash. The
//    SHA256(address || eight zeros || message) form is the BROWSER WALLET's
//    `signMessage` convention, and this contract does not use it.
//
// 2. The contract parses the `signature` field as a serialised Concordium
//    `AccountSignatures` map, not as a bare signature. The schema's
//    u32-length-prefixed byte list is only the outer `Vec<u8>`; inside it must
//    be the map. For an ordinary single-key account that is 69 bytes:
//
//      01 00  01 00  00  || <64-byte signature>
//      ^^     ^^     ^^
//      |      |      Ed25519
//      |      one key, at index 0
//      one credential, at index 0
//
// Bare 64 bytes fail to parse as that map, and the contract reports that as
// InvalidAgentWalletProof (-7212), which reads exactly like a bad key and sent
// us hunting the signature instead of the envelope.
const bare = edSign(null, message, createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" }));
if (bare.length !== 64) throw new Error(`Ed25519 gave ${bare.length} bytes, not 64`);
const signature = Buffer.concat([
  Buffer.from([0x01, 0x00, 0x01, 0x00, 0x00]),
  bare,
]);
if (signature.length !== 69) {
  throw new Error(`the wrapped signature is ${signature.length} bytes; a single-key account needs 69`);
}

console.log(`
registry        ${regIndex},${regSub}
agent token     ${tokenId}
owner           ${owner.address}
new wallet      ${agent.address}
current wallet  ${currentWallet ?? "(none)"}
nonce           ${nonce}
deadline        ${new Date(Number(deadlineMs)).toISOString()}
message         162 bytes, signed raw by the new wallet
signature       69 bytes, AccountSignatures map around the 64
`);

if (currentWallet === agent.address) {
  console.log("Already set to this account. Nothing to send.\n");
  process.exit(0);
}

if (!send) {
  console.log("Dry run. Re-run with --send to put this on chain.\n");
  process.exit(0);
}

const ep = EntrypointName.fromString("setAgentWallet");
const parameter = serializeUpdateContractParameters(
  NAME,
  ep,
  {
    token_id: tokenIdHex,
    new_wallet: agent.address,
    deadline: new Date(Number(deadlineMs)).toISOString(),
    signature: Array.from(signature),
  },
  SCHEMA,
);

const sender = AccountAddress.fromBase58(owner.address);
const { nonce: accountNonce } = await grpc.getNextAccountNonce(sender);
const header = { sender, nonce: accountNonce, expiry: TransactionExpiry.futureMinutes(10) };
const payload = {
  amount: { microCcdAmount: 0n },
  address: registry,
  receiveName: ReceiveName.create(NAME, ep),
  message: parameter,
  maxContractExecutionEnergy: Energy.create(30_000),
};
const ownerSigner = buildAccountSigner({
  accountKeys: {
    keys: { 0: { keys: { 0: { signKey: owner.signKey, verifyKey: owner.verifyKey ?? "" } }, threshold: 1 } },
    threshold: 1,
  },
});
const signed = await signTransaction({ header, payload, type: AccountTransactionType.Update }, ownerSigner);
const hash = await grpc.sendAccountTransaction(
  { header, payload, type: AccountTransactionType.Update },
  signed,
);
console.log(`sent  ${hash.toString()}`);
console.log(`      https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${hash.toString()}`);
const outcome = await grpc.waitForTransactionFinalization(hash);
const bigints = (_k, v) => (typeof v === "bigint" ? String(v) : v);
const ok = outcome.summary?.transactionType !== "failed" && outcome.summary?.rejectReason === undefined;
console.log(`      ${ok ? "finalized" : `REJECTED: ${JSON.stringify(outcome.summary?.rejectReason ?? outcome.summary, bigints)}`}`);
const after = some(await view("getAgentWallet", tokenIdHex));
console.log(`\nagentWallet is now ${after ?? "(none)"}\n`);
if (!ok) process.exit(1);
