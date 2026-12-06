// Walk Coin's live consent chain, as a stranger would.
//
//   node scripts/check-live-consent.mjs
//
// No keys. No node. No Coin server. It reads the relationship contract through
// a public Concordium node and the anchor through the public explorer, and
// refuses at the first link that does not hold.

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ContractName, ContractAddress, EntrypointName, ReceiveName,
  serializeUpdateContractParameters, deserializeReceiveReturnValue } from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";
import { checkConsent, CcdScanReader, CONSENT_MESSAGES, recordHash, hashConsent,
  explorerTransactionUrl } from "../packages/consent/dist/index.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const proof = JSON.parse(readFileSync(resolve(REPO, "docs/consent-proof.json"), "utf8"));
const SCHEMA = readFileSync(resolve(REPO, "contracts/coin-relationships/concordium-out/schema.bin"));
const NAME = ContractName.fromString("coin_relationships");
const [ci, cs] = proof.contract.split(",").map(Number);

const client = new ConcordiumGRPCNodeClient("grpc.testnet.concordium.com", 20000, credentials.createSsl());
const ep = EntrypointName.fromString("status");
const r = await client.invokeContract({
  contract: ContractAddress.create(ci, cs),
  method: ReceiveName.create(NAME, ep),
  parameter: serializeUpdateContractParameters(NAME, ep, { id: proof.relationshipId }, SCHEMA),
});
if (r.tag !== "success") { console.log("could not read the contract"); process.exit(1); }
const status = deserializeReceiveReturnValue(r.returnValue.buffer, SCHEMA, NAME, ep);

console.log(`\n  Four links, each read from somewhere public.\n`);
console.log(`  1. the contract      ${proof.contract} relationship ${proof.relationshipId}`);
console.log(`     consent_anchor    ${status.consent_anchor}`);
console.log(`  2. the document      hashes to ${hashConsent(proof.consent)}`);
console.log(`     "${proof.consent.statement}"`);
console.log(`  3. the record        hashes to ${recordHash(proof.record)}`);
console.log(`     proves            ${proof.record.statements.join(", ")}`);
console.log(`     about             ${proof.record.subject}`);
console.log(`     attested by       ${proof.record.verifier}`);
console.log(`  4. the anchor        ${proof.consent.verification.anchor}`);
console.log(`     ${explorerTransactionUrl(proof.consent.verification.anchor, "testnet")}`);

const reader = new CcdScanReader("testnet");
const refusal = await checkConsent({
  consent: proof.consent, record: proof.record,
  anchoredConsentHash: status.consent_anchor, reader,
});
console.log(refusal === null
  ? `\n  ACCEPTED — every link holds.\n`
  : `\n  REFUSED  ${refusal}: ${CONSENT_MESSAGES[refusal]}\n`);

console.log(`  And the near misses, which must all refuse:`);
for (const [name, patch] of [
  ["the statement edited after signing", { consent: { ...proof.consent, statement: proof.consent.statement + " " } }],
  ["a record about a different person", { record: { ...proof.record, subject: proof.consent.agent } }],
  ["an extra predicate added to the record", { record: { ...proof.record, statements: [...proof.record.statements, "income:over_100k"] } }],
]) {
  const out = await checkConsent({
    consent: proof.consent, record: proof.record,
    anchoredConsentHash: status.consent_anchor, reader, ...patch,
  });
  console.log(`   ${(out ?? "ACCEPTED — BUG").padEnd(20)} ${name}`);
}
console.log();
process.exit(refusal === null ? 0 : 1);
