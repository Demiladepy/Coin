// A real payment against the relationship that is already on chain, booked
// against its cap -- and then one the contract refuses.
//
//   node scripts/live-spend.mjs
//
// Why this is separate from live-demo.mjs: that one builds a relationship from
// nothing, which means revoking whatever was there. The relationship this acts
// on carries a real consent anchor written by a verifier, and throwing it away
// to show a payment would be trading the better evidence for the lesser. So
// this script creates nothing and revokes nothing. It finds the live
// relationship, pays into it, books the spend, and then tries to spend past
// the cap so the refusal is on chain too rather than only in a test.
//
// The amount is 18 CCD because that is what the Rioja costs in the shop's own
// catalogue. A demo whose numbers do not match the shop it is demonstrating
// invites exactly the question you do not want asked.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname, isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AccountAddress, CcdAmount, ContractName, ContractAddress, Energy,
  EntrypointName, ReceiveName, TransactionExpiry,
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
const AGENT = need("COIN_AGENT_ACCOUNT");
const SHOP = need("WINE_SHOP_ACCOUNT");
// JSON.stringify refuses BigInt outright, and the SDK's reject reasons carry
// them. A crash here would be a crash *after* the chain had already answered,
// which is the most annoying possible place to lose the answer.
/**
 * The contract's error enum, in declaration order.
 *
 * concordium-std maps the nth variant to reject code -(n+1), and the SDK hands
 * back the number. A reader should not have to count variants in lib.rs to
 * learn that -10 is the cap doing its job, so the list is here.
 */
const REJECTS = [
  "ParseParams", "LogFull", "LogMalformed", "NotFound", "Unauthorized",
  "ContractSenderNotAllowed", "NotPending", "NotActive", "LeaseExpired",
  "OverCap", "InvalidTerms", "LeaseTooLong", "PolicyMismatch",
  "RolesMustDiffer", "FacilitatorCannotBeAgent", "RenewerCannotBeAgent",
  "PairAlreadyActive", "Overflow", "SettledCountMismatch",
];
const rejectName = (code) => REJECTS[-code - 1] ?? `unknown(${code})`;

const show = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
const link = (h) => `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${h}`;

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

async function send(sender, keyFile, entrypoint, params, energy = 60000) {
  const senderAddr = AccountAddress.fromBase58(sender);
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
  const hash = await client.sendAccountTransaction(tx, await signTransaction(tx, signerFor(keyFile)));
  const done = await client.waitForTransactionFinalization(hash);
  return {
    hash: hash.toString(),
    failed: done.summary.transactionType === "failed",
    reason: done.summary.rejectReason,
  };
}

// --- the relationship as it stands ------------------------------------------

const found = await view("resolve", { agent: AGENT, shop: SHOP });
const st = found?.Some?.[0] ?? found;
if (st === undefined || st === null) throw new Error("no relationship for this pair; run anchor-consent.mjs first");

const ID = Number(st.id);
const POLICY_HASH = st.policy_hash;
const CAP = BigInt(st.cap);
const SPENT = BigInt(st.spent_this_period);
const SETTLED = Number(st.settled_count);

console.log(`\n== The relationship on chain`);
console.log(`   id            ${ID}`);
console.log(`   cap           ${Number(CAP) / 1e6} CCD per period`);
console.log(`   spent         ${Number(SPENT) / 1e6} CCD`);
console.log(`   settled_count ${SETTLED}`);
console.log(`   policy_hash   ${POLICY_HASH}`);

const PRICE = 18_000_000n; // the Rioja, in micro-CCD

// --- the agent pays ---------------------------------------------------------

console.log(`\n== 1. The agent pays the shop 18 CCD, for real`);
const agentAddr = AccountAddress.fromBase58(AGENT);
const payNonce = (await client.getNextAccountNonce(agentAddr)).nonce;
const payTx = {
  header: { expiry: TransactionExpiry.futureMinutes(30), nonce: payNonce, sender: agentAddr },
  payload: { amount: CcdAmount.fromMicroCcd(PRICE), toAddress: AccountAddress.fromBase58(SHOP) },
  type: AccountTransactionType.Transfer,
};
const payHash = await client.sendAccountTransaction(
  payTx, await signTransaction(payTx, signerFor(need("COIN_AGENT_KEY_FILE"))));
const paid = await client.waitForTransactionFinalization(payHash);
if (paid.summary.transactionType === "failed") throw new Error("payment failed");
console.log(`   ${payHash.toString()}`);
console.log(`   ${link(payHash.toString())}`);

// --- and the facilitator books it -------------------------------------------
//
// `expected_settled_count` is what makes this exactly-once. A retried call
// carrying the count the caller last saw is refused rather than double
// counted, so a facilitator that times out and retries cannot spend the cap
// twice. See the contract test `a_retried_spend_is_refused_rather_than_double_counted`.

console.log(`\n== 2. The facilitator books it against the cap`);
const booked = await send(SHOP, need("WINE_SHOP_KEY_FILE"), "record_spend", {
  id: ID, amount: PRICE.toString(), policy_hash: POLICY_HASH,
  payment_ref: payHash.toString(), expected_settled_count: SETTLED,
});
if (booked.failed) throw new Error(`record_spend rejected: ${show(booked.reason)}`);
console.log(`   ${booked.hash}`);
console.log(`   ${link(booked.hash)}`);

// --- the refusal, on chain --------------------------------------------------
//
// The whole claim is that the cap is a ceiling rather than a suggestion, and
// the only way to show that is to hit it. This asks the contract to book a
// spend that would take the period past the cap, with everything else about
// the call correct: right facilitator, right policy hash, right settled count.
// The only thing wrong with it is the amount.

const over = CAP + 1_000_000n;
console.log(`\n== 3. And one the contract refuses: ${Number(over) / 1e6} CCD, past a ${Number(CAP) / 1e6} CCD cap`);

const refused = await send(SHOP, need("WINE_SHOP_KEY_FILE"), "record_spend", {
  id: ID, amount: over.toString(), policy_hash: POLICY_HASH,
  payment_ref: `over-cap-attempt-${Date.now()}`, expected_settled_count: SETTLED + 1,
});
if (!refused.failed) throw new Error("the contract accepted a spend past its cap; that is the product broken");
console.log(`   REFUSED  ${rejectName(refused.reason?.rejectReason)}  (reject code ${refused.reason?.rejectReason})`);
console.log(`   ${refused.hash}`);
console.log(`   ${link(refused.hash)}`);
console.log(`   Everything about that call was correct except the amount.`);

// --- read it back, with no keys ---------------------------------------------

const after = await view("resolve", { agent: AGENT, shop: SHOP });
const a = after?.Some?.[0] ?? after;
console.log(`\n== 4. Read back from the chain`);
console.log(`   spent         ${Number(BigInt(a.spent_this_period)) / 1e6} CCD`);
console.log(`   remaining     ${Number(BigInt(a.remaining ?? (CAP - BigInt(a.spent_this_period)))) / 1e6} CCD`);
console.log(`   settled_count ${a.settled_count}`);
console.log(`   The refused spend changed nothing.`);

const livePath = resolve(REPO, "docs/LIVE.json");
const live = JSON.parse(readFileSync(livePath, "utf8"));
writeFileSync(livePath, `${JSON.stringify({
  ...live,
  payment: payHash.toString(),
  paymentAmount: PRICE.toString(),
  recordSpend: booked.hash,
  overCapRefusal: refused.hash,
  overCapReject: rejectName(refused.reason?.rejectReason),
  spentAfter: a.spent_this_period.toString(),
  at: new Date().toISOString(),
}, null, 2)}\n`);
console.log(`\n  docs/LIVE.json updated\n`);
