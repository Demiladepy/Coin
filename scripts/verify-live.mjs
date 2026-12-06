// Read the live relationship back off chain. No keys needed.
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ContractName, ContractAddress, EntrypointName, ReceiveName,
  serializeUpdateContractParameters, deserializeReceiveReturnValue } from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCHEMA = readFileSync(resolve(REPO, "contracts/coin-relationships/concordium-out/schema.bin"));
const NAME = ContractName.fromString("coin_relationships");
const live = JSON.parse(readFileSync(resolve(REPO, "docs/LIVE.json"), "utf8"));
const [ci, cs] = live.contract.split(",").map(Number);
const client = new ConcordiumGRPCNodeClient("grpc.testnet.concordium.com", 20000, credentials.createSsl());

const ep = EntrypointName.fromString("status");
const r = await client.invokeContract({
  contract: ContractAddress.create(ci, cs),
  method: ReceiveName.create(NAME, ep),
  parameter: serializeUpdateContractParameters(NAME, ep, { id: live.relationshipId }, SCHEMA),
});
if (r.tag !== "success") { console.log("invoke failed", r); process.exit(1); }
const out = deserializeReceiveReturnValue(r.returnValue.buffer, SCHEMA, NAME, ep);
console.log(JSON.stringify(out, (k, v) => typeof v === "bigint" ? v.toString() : v, 2));
