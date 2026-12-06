// The whole thing, against the real chain: create -> accept -> spend -> read.
//
//   node scripts/live-demo.mjs
//
// Prints a transaction hash for every step. Nothing here is mocked.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
import {
  AccountAddress, CcdAmount, ContractName, ContractAddress, Energy,
  EntrypointName, Parameter, ReceiveName, TransactionExpiry,
  AccountTransactionType, buildAccountSigner, signTransaction,
  serializeUpdateContractParameters, deserializeReceiveReturnValue,
} from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA = readFileSync(resolve(REPO, "contracts/coin-relationships/concordium-out/schema.bin"));
const NAME = ContractName.fromString("coin_relationships");

const env = Object.fromEntries(
  readFileSync(resolve(REPO, ".env"), "utf8").split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l)).filter(Boolean)
    .map((m) => [m[1], m[2].trim()]));

const need = (k) => { if (!env[k]) throw new Error(`${k} empty in .env`); return env[k]; };
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");

function signerFor(keyPath) {
  const abs = isAbsolute(keyPath) ? keyPath : resolve(REPO, keyPath);
  if (!relative(REPO, abs).startsWith("..")) throw new Error("key inside the repo");
  const raw = JSON.parse(readFileSync(abs, "utf8"));
  return buildAccountSigner({
    accountKeys: { keys: { 0: { keys: { 0: { signKey: raw.signKey, verifyKey: raw.verifyKey } }, threshold: 1 } }, threshold: 1 },
  });
}

const [host, port] = (env.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000").split(":");
const client = new ConcordiumGRPCNodeClient(host, Number(port), credentials.createSsl());
const [ci, cs] = need("COIN_CONTRACT").split(",").map(Number);
const CONTRACT = ContractAddress.create(ci, cs);

const OWNER = need("COIN_OWNER_ACCOUNT");
const AGENT = need("COIN_AGENT_ACCOUNT");
const SHOP = need("WINE_SHOP_ACCOUNT");
const TOKEN_ID = need("COIN_AGENT_TOKEN_ID");
const DOMAIN = env.WINE_SHOP_DOMAIN || "vinoteca.example";

async function send(sender, keyFile, entrypoint, params, energy = 30000) {
  const senderAddr = AccountAddress.fromBase58(sender);
  const signer = signerFor(keyFile);
  const param = serializeUpdateContractParameters(
    NAME, EntrypointName.fromString(entrypoint), params, SCHEMA);
  const nonce = (await client.getNextAccountNonce(senderAddr)).nonce;
  const tx = {
    header: { expiry: TransactionExpiry.futureMinutes(30), nonce, sender: senderAddr },
    payload: {
      amount: CcdAmount.zero(), address: CONTRACT,
      receiveName: ReceiveName.create(NAME, EntrypointName.fromString(entrypoint)),
      message: param, maxContractExecutionEnergy: Energy.create(energy),
    },
    type: AccountTransactionType.Update,
  };
  const hash = await client.sendAccountTransaction(tx, await signTransaction(tx, signer));
  const done = await client.waitForTransactionFinalization(hash);
  if (done.summary.transactionType === "failed") {
    throw new Error(`${entrypoint} rejected: ${JSON.stringify(done.summary.rejectReason)}`);
  }
  return { hash: hash.toString(), summary: done.summary };
}

const link = (h) => `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${h}`;

// --- the terms the human signs ---------------------------------------------

const terms = {
  version: 1, salt: randomBytes(32).toString("hex"),
  statement: `Buy wine from ${DOMAIN}, up to 60 CCD a month.`,
  owner: OWNER, agent: AGENT,
  shop: { account: SHOP, domain: DOMAIN },
  token: { id: "CCD", decimals: 6 },
  cap: "60000000", periodSeconds: 2592000, leaseSeconds: 604800,
  cedarPolicy: `permit(principal, action == Action::"pay", resource) when { resource.category == "wine" };`,
  agentRegistry: { tokenId: TOKEN_ID },
};

const { policyHash, canonicalJson } = await import("../packages/policy/dist/index.js");
const POLICY_HASH = policyHash(terms);
const CONSENT_ANCHOR = createHash("sha256").update(canonicalJson({
  version: 1, statement: terms.statement, owner: OWNER, agent: AGENT,
  shop: SHOP, policyHash: POLICY_HASH, agreedAt: new Date().toISOString(),
}), "utf8").digest("hex");

console.log(`\n  contract   ${ci},${cs}`);
console.log(`  owner      ${OWNER}`);
console.log(`  agent      ${AGENT}`);
console.log(`  shop       ${SHOP}`);
console.log(`  policy     ${POLICY_HASH}`);
console.log(`  consent    ${CONSENT_ANCHOR}`);


async function view(entrypoint, params) {
  const r = await client.invokeContract({
    contract: CONTRACT,
    method: ReceiveName.create(NAME, EntrypointName.fromString(entrypoint)),
    parameter: serializeUpdateContractParameters(
      NAME, EntrypointName.fromString(entrypoint), params, SCHEMA),
  });
  if (r.tag !== "success" || !r.returnValue) return null;
  return deserializeReceiveReturnValue(
    r.returnValue.buffer, SCHEMA, NAME, EntrypointName.fromString(entrypoint));
}

// The (agent, shop) pair can hold only one relationship that might still go
// live. A rerun therefore revokes the previous one first -- which is itself
// the revoke path, exercised against the real chain.
async function clearPair() {
  const existing = await view("resolve", { agent: AGENT, shop: SHOP });
  const id = existing?.Some?.[0]?.id ?? existing?.id;
  if (id === undefined || id === null) return;
  console.log(`
== 0. Revoking the previous relationship ${id}`);
  try {
    const r = await send(OWNER, need("COIN_OWNER_KEY_FILE"), "revoke", { id: Number(id) }, 30000);
    console.log(`   ${r.hash}`);
    console.log(`   ${link(r.hash)}`);
  } catch (e) {
    console.log(`   already terminal (${String(e.message).slice(0, 60)})`);
  }
}
await clearPair();

// --- 1. the owner creates ---------------------------------------------------

console.log(`\n== 1. Owner creates the relationship`);
const created = await send(OWNER, need("COIN_OWNER_KEY_FILE"), "create", {
  agent: AGENT, shop: SHOP,
  renewer: { Some: [env.COIN_RENEWER_ACCOUNT || SHOP] },
  agent_registry: { registry: { index: 12802, subindex: 0 }, entry_id: TOKEN_ID },
  shop_domain_hash: sha(DOMAIN),
  terms: {
    token_id: "CCD", decimals: 6, cap: terms.cap,
    period_seconds: terms.periodSeconds,
    lease_seconds: terms.leaseSeconds,
    policy_hash: POLICY_HASH,
  },
  consent_anchor: CONSENT_ANCHOR,
  accept_window_seconds: 86400,
}, 60000);
console.log(`   ${created.hash}`);
console.log(`   ${link(created.hash)}`);

// find the id from the event
const resolved = await view("resolve", { agent: AGENT, shop: SHOP });
const RELATIONSHIP_ID = Number(resolved?.Some?.[0]?.id ?? resolved?.id ?? 0);
console.log(`   relationship id ${RELATIONSHIP_ID}`);

// --- 2. the shop accepts ----------------------------------------------------

console.log(`\n== 2. Shop accepts (the second signature)`);
const accepted = await send(SHOP, need("WINE_SHOP_KEY_FILE"), "accept", {
  id: RELATIONSHIP_ID, facilitator: SHOP, policy_hash: POLICY_HASH,
}, 60000);
console.log(`   ${accepted.hash}`);
console.log(`   ${link(accepted.hash)}`);

// --- 3. the agent actually pays the shop ------------------------------------

console.log(`
== 3. The agent pays the shop, for real`);
const agentAddr = AccountAddress.fromBase58(AGENT);
const payNonce = (await client.getNextAccountNonce(agentAddr)).nonce;
const payTx = {
  header: { expiry: TransactionExpiry.futureMinutes(30), nonce: payNonce, sender: agentAddr },
  payload: { amount: CcdAmount.fromMicroCcd(12500000n), toAddress: AccountAddress.fromBase58(SHOP) },
  type: AccountTransactionType.Transfer,
};
const payHash = await client.sendAccountTransaction(
  payTx, await signTransaction(payTx, signerFor(need("COIN_AGENT_KEY_FILE"))));
const paid = await client.waitForTransactionFinalization(payHash);
if (paid.summary.transactionType === "failed") throw new Error("payment failed");
console.log(`   12.5 CCD  ${payHash.toString()}`);
console.log(`   ${link(payHash.toString())}`);

// --- 4. and the spend is booked against the cap -----------------------------

console.log(`
== 4. The spend is booked against the cap`);
const spent = await send(env.COIN_SPEND_RECORDER_ACCOUNT || SHOP,
  env.COIN_SPEND_RECORDER_KEY_FILE || need("WINE_SHOP_KEY_FILE"), "record_spend", {
  id: RELATIONSHIP_ID, amount: "12500000", policy_hash: POLICY_HASH,
  payment_ref: payHash.toString(), expected_settled_count: 0,
}, 60000);
console.log(`   ${spent.hash}`);
console.log(`   ${link(spent.hash)}`);


console.log(`\n  Contract: https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=${ci}&dcontractAddressSubIndex=${cs}\n`);

writeFileSync(resolve(REPO, "docs/LIVE.json"), JSON.stringify({
  network: "testnet", contract: `${ci},${cs}`, relationshipId: RELATIONSHIP_ID,
  owner: OWNER, agent: AGENT, shop: SHOP, agentTokenId: TOKEN_ID,
  policyHash: POLICY_HASH, consentAnchor: CONSENT_ANCHOR,
  create: created.hash, accept: accepted.hash, payment: payHash.toString(), recordSpend: spent.hash,
  at: new Date().toISOString(),
}, null, 2) + "\n");
console.log(`  Written to docs/LIVE.json\n`);
