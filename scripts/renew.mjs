// The renewal key, doing the one thing it may do, and then failing at
// everything else.
//
//   node scripts/renew.mjs            read-only: who may renew, and until when
//   node scripts/renew.mjs --send           renew the lease
//   node scripts/renew.mjs --send --limits  and then prove the key's limits
//
// Why this script exists at all.
//
// A lease that has to be renewed by a human is a lease that lapses at 3am on a
// Saturday. So an owner names a *renewer*: a key that lives on an always-online
// server and may replace the lease with a fresh one. That key is, by
// construction, the key most likely to be compromised, which is the whole
// reason the contract treats it as its own role rather than as a second owner.
//
// The claim is that the renewer may extend and may do nothing else. This sends
// a real `renew`, then sends a real `revoke` and a real `set_renewer` from the
// same key and shows both rejected `Unauthorized`. Two refusals on a public
// explorer are worth more than one success, because anybody can build the
// success.
//
// Nothing here can widen authority. `renew` *replaces* the lease measured from
// now and the contract caps it at MAX_LEASE_SECONDS, so no number passed here
// grants more future authority than the owner's own ceiling. The cap, the
// policy and the agent are untouched by every path in this file.

import { readFileSync } from "node:fs";
import { resolve, dirname, isAbsolute, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AccountAddress, CcdAmount, ContractName, ContractAddress, Energy,
  EntrypointName, ReceiveName, TransactionExpiry,
  AccountTransactionType, buildAccountSigner, signTransaction,
  serializeUpdateContractParameters, deserializeReceiveReturnValue,
} from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";
import { env as readEnv, REPO } from "./_env.mjs";

const SCHEMA = readFileSync(resolve(REPO, "contracts/coin-relationships/concordium-out/schema.bin"));
const NAME = ContractName.fromString("coin_relationships");
const E = readEnv();
const need = (k) => {
  const v = E[k];
  if (!v) {
    console.error(`${k} is not set. See .env.example.`);
    process.exit(1);
  }
  return v;
};

const send = process.argv.includes("--send");
// The two refusals are separate because they *send a revoke*. It is a revoke
// that cannot work -- that is the point of sending it -- but a script that
// puts "revoke" on a live relationship should say so in its own flag rather
// than hide it inside "--send".
const limits = process.argv.includes("--limits");
// Seven days, which is what the relationship was created with. Passed rather
// than hardcoded in the contract so an owner who wants to tighten can renew
// with a shorter window.
const LEASE_SECONDS = Number(E.COIN_LEASE_SECONDS ?? 7 * 24 * 60 * 60);

const REJECTS = [
  "ParseParams", "LogFull", "LogMalformed", "NotFound", "Unauthorized",
  "ContractSenderNotAllowed", "NotPending", "NotActive", "LeaseExpired",
  "OverCap", "InvalidTerms", "LeaseTooLong", "PolicyMismatch",
  "RolesMustDiffer", "FacilitatorCannotBeAgent", "RenewerCannotBeAgent",
  "PairAlreadyActive", "Overflow", "SettledCountMismatch",
];
// concordium-std maps the nth error variant to reject code -(n+1). A reader
// should not have to count variants in lib.rs to learn that -5 is the contract
// refusing a key that is not allowed to do this.
const rejectName = (code) => REJECTS[-code - 1] ?? `unknown(${code})`;
const link = (h) => `https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${h}`;

function signerFor(keyPath) {
  const abs = isAbsolute(keyPath) ? keyPath : resolve(REPO, keyPath);
  // A key inside the working tree is a key one `git add -A` away from a public
  // repository. Refused rather than warned about.
  if (!relative(REPO, abs).startsWith("..")) {
    console.error(`the key file is inside this repository: ${abs}`);
    process.exit(1);
  }
  const raw = JSON.parse(readFileSync(abs, "utf8"));
  return buildAccountSigner({
    accountKeys: {
      keys: { 0: { keys: { 0: { signKey: raw.signKey, verifyKey: raw.verifyKey ?? "" } }, threshold: 1 } },
      threshold: 1,
    },
  });
}

const [host, port] = (E.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000").split(":");
const client = new ConcordiumGRPCNodeClient(host, Number(port ?? 20000), credentials.createSsl());
const [ci, cs] = need("COIN_CONTRACT").split(",").map(Number);
const CONTRACT = ContractAddress.create(ci, cs);
const AGENT = need("COIN_AGENT_ACCOUNT");
const SHOP = need("WINE_SHOP_ACCOUNT");

async function view(entrypoint, params) {
  const ep = EntrypointName.fromString(entrypoint);
  const r = await client.invokeContract({
    contract: CONTRACT,
    method: ReceiveName.create(NAME, ep),
    parameter: serializeUpdateContractParameters(NAME, ep, params, SCHEMA),
  });
  if (r.tag !== "success" || !r.returnValue) return null;
  return deserializeReceiveReturnValue(r.returnValue.buffer, SCHEMA, NAME, ep);
}

async function call(sender, keyFile, entrypoint, params, energy = 60_000) {
  const ep = EntrypointName.fromString(entrypoint);
  const senderAddr = AccountAddress.fromBase58(sender);
  const nonce = (await client.getNextAccountNonce(senderAddr)).nonce;
  const tx = {
    header: { expiry: TransactionExpiry.futureMinutes(30), nonce, sender: senderAddr },
    payload: {
      amount: CcdAmount.zero(),
      address: CONTRACT,
      receiveName: ReceiveName.create(NAME, ep),
      message: serializeUpdateContractParameters(NAME, ep, params, SCHEMA),
      maxContractExecutionEnergy: Energy.create(energy),
    },
    type: AccountTransactionType.Update,
  };
  const hash = await client.sendAccountTransaction(tx, await signTransaction(tx, signerFor(keyFile)));
  const done = await client.waitForTransactionFinalization(hash);
  return {
    hash: hash.toString(),
    failed: done.summary.transactionType === "failed",
    reason: done.summary.rejectReason?.rejectReason,
  };
}

// --- who may renew, and until when -----------------------------------------

const found = await view("resolve", { agent: AGENT, shop: SHOP });
const st = found?.Some?.[0] ?? found;
if (st === undefined || st === null) {
  console.error("no relationship for this pair on chain");
  process.exit(1);
}
const ID = Number(st.id);
// Rust Options come through the schema as {"Some":[x]} or {"None":[]}, and
// treating the wrapper as a string gives "[object Object]" and a comparison
// that fails for the wrong reason.
const renewer = Array.isArray(st.renewer?.Some) ? String(st.renewer.Some[0]) : null;
// Rust enums come through the schema as {"Active":[]}, not as a string, and
// interpolating one gives "[object Object]".
const tag = (v) => (typeof v === "string" ? v : Object.keys(v ?? {})[0] ?? "unknown");

console.log(`
relationship    ${ID}
owner           ${st.owner}
renewer         ${renewer ?? "(none: only the owner may renew)"}
status          ${tag(st.status)}
lease expires   ${st.lease_expiry}
`);

if (renewer === null) {
  console.log("Nothing to demonstrate: no renewal key is named. The owner would");
  console.log("set one with set_renewer, which only the owner may call.\n");
  process.exit(0);
}

const keyFile = E.COIN_RENEWER_KEY_FILE ?? E.WINE_SHOP_KEY_FILE ?? "";
if (keyFile === "") {
  console.error("set COIN_RENEWER_KEY_FILE to the renewal key's file, outside this repository");
  process.exit(1);
}

if (!send) {
  console.log(`Dry run. Re-run with --send to renew for ${LEASE_SECONDS / 86_400} days and`);
  console.log("prove the renewal key cannot revoke or re-point itself.\n");
  process.exit(0);
}

// --- 1. the thing it may do -------------------------------------------------

console.log(`== 1. The renewal key replaces the lease (${LEASE_SECONDS / 86_400} days from now)`);
const renewed = await call(renewer, keyFile, "renew", { id: ID, lease_seconds: LEASE_SECONDS });
console.log(`   ${renewed.failed ? `REJECTED ${rejectName(renewed.reason)}` : "finalized"}  ${renewed.hash}`);
console.log(`   ${link(renewed.hash)}`);

const after = await view("status", { id: ID });
const now = after?.Some?.[0] ?? after;
console.log(`   lease expires now ${now?.lease_expiry}\n`);

// --- 2 and 3. the things it may not ----------------------------------------
//
// Sent for real rather than dry-run. A rejected transaction is a public,
// permanent artifact that a reader can check without running anything; an
// invokeContract that returned a failure is a claim about a simulation.

if (!limits) {
  console.log("Lease renewed. Add --limits to also send the two calls this key");
  console.log("may not make, so their refusals are on a public explorer too.\n");
  process.exit(renewed.failed ? 1 : 0);
}

console.log("== 2. The same key tries to revoke the relationship");
const revoked = await call(renewer, keyFile, "revoke", { id: ID, reason: "RevokedByOwner" });
console.log(`   ${revoked.failed ? `REJECTED ${rejectName(revoked.reason)}` : "ALLOWED -- this is a bug"}  ${revoked.hash}`);
console.log(`   ${link(revoked.hash)}\n`);

console.log("== 3. The same key tries to point the renewer role at itself");
const repointed = await call(renewer, keyFile, "set_renewer", { id: ID, renewer: { Some: [renewer] } });
console.log(`   ${repointed.failed ? `REJECTED ${rejectName(repointed.reason)}` : "ALLOWED -- this is a bug"}  ${repointed.hash}`);
console.log(`   ${link(repointed.hash)}\n`);

const ok = !renewed.failed && revoked.failed && repointed.failed;
console.log(
  ok
    ? "The renewal key extended the lease and could do nothing else. That is the claim.\n"
    : "Something did not go as claimed. Read the three transactions above before trusting this.\n",
);
process.exit(ok ? 0 : 1);
