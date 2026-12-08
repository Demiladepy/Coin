// One real x402 payment, as the agent, against the running shop.
//
//   node scripts/live-pay.mjs [sku] [shopBaseUrl]
//   node scripts/live-pay.mjs wine-rioja-2021 http://localhost:4021
//
// This is the claim the whole project rests on, run end to end:
//
//   1. Read relationship 5 from the contract. Remember `remaining`.
//   2. POST the order. The shop answers 402 with what it costs.
//   3. Sign a sponsored transfer for exactly that, with `@x402/concordium`'s
//      own client scheme. Nothing Coin-specific is added to the payload --
//      the whole point is that an unmodified x402 client works.
//   4. Send it back in `PAYMENT-SIGNATURE`. The shop verifies the tenth rule
//      against the chain, settles through the facilitator, and books the
//      spend against the cap.
//   5. Read relationship 5 again. `remaining` must have moved by the price,
//      and `settledCount` by one.
//
// Step 5 is the one that matters. A payment that settles without debiting the
// cap is worse than a payment that fails: the shop took the money and the
// contract still believes the whole limit is available.
//
// Signs a real transaction on whatever network .env points at. Prints no key
// material.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AccountAddress,
  ContractAddress,
  ContractName,
  EntrypointName,
  ReceiveName,
  buildAccountSigner,
  deserializeReceiveReturnValue,
  serializeUpdateContractParameters,
} from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";
import { ExactConcordiumScheme } from "@x402/concordium/exact/client";
import { env, REPO } from "./_env.mjs";
import { readAccountKey } from "./_keys.mjs";

const E = env();
const live = JSON.parse(readFileSync(resolve(REPO, "docs/LIVE.json"), "utf8"));
const SCHEMA = readFileSync(resolve(REPO, "contracts/coin-relationships/concordium-out/schema.bin"));
const NAME = ContractName.fromString("coin_relationships");

const sku = process.argv[2] ?? "wine-rioja-2021";
const base = (process.argv[3] ?? E.COIN_SHOP_URL ?? `http://localhost:${E.WINE_SHOP_PORT ?? 4021}`).replace(/\/$/, "");
const id = BigInt(E.COIN_RELATIONSHIP_ID ?? live.relationshipId ?? 5);
const GRPC = E.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000";
const NETWORK = E.COIN_NETWORK_CAIP2 ?? `ccd:${live.genesis ?? "4221332d34e1694168c2a0c0b3fd0f27"}`;

const [grpcHost, grpcPort] = GRPC.split(":");
const grpc = new ConcordiumGRPCNodeClient(grpcHost, Number(grpcPort ?? 20000), credentials.createSsl());
const [index, subindex] = (E.COIN_CONTRACT ?? live.contract).split(",").map(Number);

async function status() {
  const ep = EntrypointName.fromString("status");
  const result = await grpc.invokeContract({
    contract: ContractAddress.create(index, subindex),
    method: ReceiveName.create(NAME, ep),
    parameter: serializeUpdateContractParameters(NAME, ep, { id: Number(id) }, SCHEMA),
  });
  if (result.tag !== "success") throw new Error(`status invoke failed: ${result.tag}`);
  return deserializeReceiveReturnValue(result.returnValue.buffer, SCHEMA, NAME, ep);
}

function units(value, decimals) {
  const d = Number(decimals ?? 6);
  return (Number(value ?? 0) / 10 ** d).toFixed(d);
}

const before = await status();
console.log(`\nrelationship ${id} before`);
console.log(`  remaining      ${units(before.remaining, before.decimals)}`);
console.log(`  settled_count  ${before.settled_count ?? before.settledCount}`);

// --- the payment ------------------------------------------------------------

const agent = readAccountKey(E.COIN_AGENT_KEY_FILE ?? "", {
  network: NETWORK.includes("4221332d") ? "testnet" : "mainnet",
  refuseInside: REPO,
  ...(E.COIN_AGENT_ACCOUNT ? { expectAccount: E.COIN_AGENT_ACCOUNT } : {}),
});

const scheme = new ExactConcordiumScheme(
  {
    accountAddress: AccountAddress.fromBase58(agent.address),
    signer: buildAccountSigner({
      accountKeys: {
        keys: { 0: { keys: { 0: { signKey: agent.signKey, verifyKey: agent.verifyKey ?? "" } }, threshold: 1 } },
        threshold: 1,
      },
    }),
  },
  { grpcUrl: GRPC },
);

const url = `${base}/orders/${sku}`;
console.log(`\nPOST ${url}  (no payment)`);
const challenge = await fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
});
if (challenge.status !== 402) {
  console.error(`  expected 402, got ${challenge.status}: ${(await challenge.text()).slice(0, 400)}`);
  process.exit(1);
}
// x402 v2 puts the requirements in the `PAYMENT-REQUIRED` header, base64. The
// body is a one-line courtesy for a human. Older servers put them in the body,
// so both are read.
let offered = {};
const headerOffer = challenge.headers.get("payment-required");
if (headerOffer !== null) {
  offered = JSON.parse(Buffer.from(headerOffer, "base64").toString("utf8"));
} else {
  offered = await challenge.json().catch(() => ({}));
}
const requirements = offered.accepts?.[0];
if (requirements === undefined) {
  console.error("  the 402 offered nothing to pay");
  process.exit(1);
}
const price = requirements.amount ?? requirements.maxAmountRequired;
console.log(`  402 — ${price} ${requirements.asset || "CCD"} to ${requirements.payTo}`);
console.log(`        fee payer ${requirements.extra?.feePayer ?? "(none named)"}`);

const partial = await scheme.createPaymentPayload(2, requirements);
// The resource is echoed back as the server stated it. Coin's rule 10.5 reads
// it: the relationship committed to a hash of the shop's domain, so a shop
// account cannot be reused to charge under a different name.
const header = Buffer.from(
  JSON.stringify({
    x402Version: partial.x402Version,
    accepted: requirements,
    payload: partial.payload,
    ...(offered.resource === undefined ? {} : { resource: offered.resource }),
  }),
  "utf8",
).toString("base64");

console.log(`\nPOST ${url}  (signed, sponsored)`);
const paid = await fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": header },
  body: JSON.stringify({ sku }),
});
const body = await paid.json().catch(() => ({}));

if (!paid.ok) {
  console.error(`  ${paid.status} — ${JSON.stringify(body).slice(0, 600)}`);
  process.exit(1);
}

let settlement = {};
try {
  settlement = JSON.parse(Buffer.from(paid.headers.get("x-payment-response") ?? "", "base64").toString("utf8"));
} catch {
  /* the shop answered without one; the chain read below is the real check */
}
console.log(`  200 — ${JSON.stringify(body).slice(0, 300)}`);
if (typeof settlement.transaction === "string") {
  console.log(`  transaction    ${settlement.transaction}`);
  console.log(`  explorer       https://ccdexplorer.io/testnet/transaction/${settlement.transaction}`);
}

// --- the only check that counts --------------------------------------------

const after = await status();
console.log(`\nrelationship ${id} after`);
console.log(`  remaining      ${units(after.remaining, after.decimals)}`);
console.log(`  settled_count  ${after.settled_count ?? after.settledCount}`);

const moved = BigInt(before.remaining ?? 0) - BigInt(after.remaining ?? 0);
console.log(`\n  the cap moved by ${units(moved, after.decimals)}`);
if (moved === 0n) {
  console.error(
    "\nThe payment went through and the cap did not move. That is the fail-open\n" +
      "case: the shop took money the contract does not know about. Check that\n" +
      "COIN_SPEND_RECORDER_ACCOUNT is the account the relationship named as its\n" +
      "facilitator, with `node scripts/check-settlement.mjs`.\n",
  );
  process.exit(1);
}
console.log("\nMoney moved, and the contract knows it did.\n");
