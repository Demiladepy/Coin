// Deploy coin_relationships to Concordium, with no concordium-client.
//
//   node scripts/deploy.mjs                 # testnet, owner key from .env
//   node scripts/deploy.mjs --dry-run       # check everything, send nothing
//
// Reads the owner key from the path in .env. That path must be outside this
// repository; the script refuses otherwise rather than trusting .gitignore.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AccountAddress, CcdAmount, ContractName, Energy, ModuleReference,
  Parameter, TransactionExpiry, AccountTransactionType,
  buildAccountSigner, signTransaction,
} from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";

const DRY = process.argv.includes("--dry-run");
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WASM = resolve(REPO, "contracts/coin-relationships/concordium-out/module.wasm.v1");
const CONTRACT_NAME = "coin_relationships";

// --- .env -------------------------------------------------------------------

function readEnv(path = resolve(REPO, ".env")) {
  if (!existsSync(path)) throw new Error("No .env. Run scripts\save-key.ps1 first.");
  const out = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}
const env = readEnv();

function need(key) {
  const v = env[key];
  if (!v) throw new Error(`${key} is empty in .env`);
  return v;
}

// --- the key, with the repo-containment rule enforced here ------------------

function loadSigner(keyFilePath, expectAccount) {
  const abs = isAbsolute(keyFilePath) ? keyFilePath : resolve(REPO, keyFilePath);
  const rel = relative(REPO, abs);
  if (!rel.startsWith("..") && !isAbsolute(rel)) {
    throw new Error(`Refusing to read a key from inside the repository: ${rel}`);
  }
  if (!existsSync(abs)) throw new Error(`Key file not found: ${abs}`);

  const raw = JSON.parse(readFileSync(abs, "utf8"));
  const signKey = raw.signKey ?? raw.accountKeys?.keys?.["0"]?.keys?.["0"]?.signKey;
  const verifyKey = raw.verifyKey ?? raw.accountKeys?.keys?.["0"]?.keys?.["0"]?.verifyKey;
  if (!signKey) throw new Error(`No signKey in ${abs}`);
  if (raw.address && expectAccount && raw.address !== expectAccount) {
    throw new Error(`Key file is for a different account than .env names.`);
  }
  if (raw.network && raw.network !== "testnet") {
    throw new Error(`Key file says network "${raw.network}", this script is testnet only.`);
  }

  // buildAccountSigner takes the wallet-export shape; ours is flatter.
  return buildAccountSigner({
    accountKeys: { keys: { 0: { keys: { 0: { signKey, verifyKey } }, threshold: 1 } }, threshold: 1 },
  });
}

// --- go ---------------------------------------------------------------------

const sender = AccountAddress.fromBase58(need("COIN_OWNER_ACCOUNT"));
const signer = loadSigner(need("COIN_OWNER_KEY_FILE"), need("COIN_OWNER_ACCOUNT"));
const [host, port] = (env.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000").split(":");
const client = new ConcordiumGRPCNodeClient(host, Number(port), credentials.createSsl());

console.log(`\n  node       ${host}:${port}`);
console.log(`  sender     ${sender.address}`);

const info = await client.getAccountInfo(sender);
console.log(`  balance    ${Number(info.accountAmount.microCcdAmount) / 1e6} CCD`);

const wasm = readFileSync(WASM);
console.log(`  module     ${wasm.length} bytes`);

if (DRY) { console.log(`\n  --dry-run: nothing sent.\n`); process.exit(0); }

// 1. deploy the module
console.log(`\n== Deploying module`);
let nonce = (await client.getNextAccountNonce(sender)).nonce;
const deployTx = {
  header: { expiry: TransactionExpiry.futureMinutes(30), nonce, sender },
  payload: { source: wasm },
  type: AccountTransactionType.DeployModule,
};
const deployHash = await client.sendAccountTransaction(deployTx, await signTransaction(deployTx, signer));
console.log(`   tx ${deployHash.toString()}`);
const deployed = await client.waitForTransactionFinalization(deployHash);
if (deployed.summary.transactionType === "failed") {
  throw new Error(`Deploy failed: ${JSON.stringify(deployed.summary.rejectReason)}`);
}
const moduleRef = deployed.summary.moduleDeployed?.contents
  ?? deployed.summary.events?.[0]?.contents;
console.log(`   module ref ${moduleRef}`);
console.log(`   https://testnet.ccdscan.io/transactions?dcount=1&dentity=transaction&dhash=${deployHash.toString()}`);

// 2. initialise it
console.log(`\n== Initialising ${CONTRACT_NAME}`);
nonce = (await client.getNextAccountNonce(sender)).nonce;
const initTx = {
  header: { expiry: TransactionExpiry.futureMinutes(30), nonce, sender },
  payload: {
    amount: CcdAmount.zero(),
    moduleRef: ModuleReference.fromHexString(moduleRef.toString()),
    initName: ContractName.fromString(CONTRACT_NAME),
    param: Parameter.empty(),
    maxContractExecutionEnergy: Energy.create(60000),
  },
  type: AccountTransactionType.InitContract,
};
const initHash = await client.sendAccountTransaction(initTx, await signTransaction(initTx, signer));
console.log(`   tx ${initHash.toString()}`);
const inited = await client.waitForTransactionFinalization(initHash);
if (inited.summary.transactionType === "failed") {
  throw new Error(`Init failed: ${JSON.stringify(inited.summary.rejectReason)}`);
}
const addr = inited.summary.contractInitialized.address;
const contract = `${addr.index},${addr.subindex}`;
console.log(`   contract ${contract}`);
console.log(`   https://testnet.ccdscan.io/contracts?dcount=1&dentity=contract&dcontractAddressIndex=${addr.index}&dcontractAddressSubIndex=${addr.subindex}`);

// 3. write it back
const envPath = resolve(REPO, ".env");
const text = readFileSync(envPath, "utf8");
writeFileSync(envPath, text.replace(/^COIN_CONTRACT=.*$/m, `COIN_CONTRACT=${contract}`), "utf8");
console.log(`\n  COIN_CONTRACT=${contract} written to .env\n`);
