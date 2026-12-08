// Is x402 settlement actually ready, or does it only look ready?
//
// Four checks, in the order they would fail. Nothing here moves money and
// nothing here signs anything: the point is to find out whether the next
// deploy would work, before the deploy rather than after it.
//
//   1. The settings are present and consistent     (no network, no key file)
//   2. The facilitator accepts the key             (one GET, Authorization)
//   3. It supports exact-on-Concordium for this network
//   4. The chain agrees the recorder may book a spend for this relationship
//
// Check 4 is the one nobody expects to fail and the one that matters: the
// contract only lets the facilitator account the shop named at accept call
// `record_spend`, so a correct key for the wrong account means every payment
// settles and no cap is ever debited.
//
//   node scripts/check-settlement.mjs
//
// Reads .env if present. Prints no key material, ever, including on failure.
import { readFileSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { planSettlement } from "../apps/wine-shop/dist/settlement.js";
import { env, REPO } from "./_env.mjs";

let failed = 0;
const ok = (what) => console.log(`  PASS  ${what}`);
const no = (what, detail) => {
  failed += 1;
  console.log(`  FAIL  ${what}`);
  if (detail !== undefined) console.log(`        ${detail}`);
};

const E = env();
const live = JSON.parse(readFileSync(resolve(REPO, "docs/LIVE.json"), "utf8"));
const terms = JSON.parse(readFileSync(resolve(REPO, "docs/terms.json"), "utf8"));

console.log("\n1. The settings\n");
const plan = planSettlement(E);
if (plan.ready) {
  ok("every setting settlement needs is present");
} else {
  for (const m of plan.missing) no(`${m.name} is not set`, m.why);
}
// http is a key in the clear -- unless it never leaves the machine. A
// facilitator on 127.0.0.1 is the supported way to run one (x402's own docs:
// "anyone can run a facilitator"), and demanding TLS on loopback would push
// people towards a self-signed certificate, which is worse.
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|\[::1\]|localhost)(:\d+)?(\/|$)/;
if (
  plan.facilitatorUrl !== null &&
  !plan.facilitatorUrl.startsWith("https://") &&
  !LOOPBACK.test(plan.facilitatorUrl)
) {
  no("the facilitator URL is not https", `an API key sent over ${plan.facilitatorUrl} is a key in the clear`);
}
if (plan.facilitatorUrl !== null && LOOPBACK.test(plan.facilitatorUrl)) {
  console.log("  NOTE  the facilitator is on this machine (scripts/facilitator.mjs), not a hosted one");
}
if (plan.recorderKeyFile !== null) {
  const full = resolve(plan.recorderKeyFile);
  const inside = relative(REPO, full);
  if (inside !== "" && !inside.startsWith("..") && !isAbsolute(inside)) {
    no("the recorder key file is inside this repository", `${full} would be committed; move it outside the working tree`);
  } else if (!existsSync(full)) {
    no("the recorder key file does not exist", `nothing at ${full}`);
  } else {
    ok("the recorder key file is outside this repository and readable");
  }
}

console.log("\n2. The facilitator, with the key\n");
let supported = null;
if (!plan.facilitatorKeyPresent || plan.facilitatorUrl === null) {
  no("not attempted", "no key or no URL to try it against");
} else {
  const url = `${plan.facilitatorUrl.replace(/\/$/, "")}/supported`;
  try {
    const response = await fetch(url, {
      // Both, for the same reason payments.ts sends both: Concordium's hosted
      // facilitator wants `x-api-key` and answers a bearer with a bare 401, so
      // a correct key sent the wrong way is indistinguishable from a bad key.
      headers: {
        "x-api-key": E.COIN_FACILITATOR_API_KEY,
        Authorization: `Bearer ${E.COIN_FACILITATOR_API_KEY}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) {
      no(`the facilitator refused the key (${response.status})`, "the key is wrong, expired, or for another environment. Rotate it and try again.");
    } else if (!response.ok) {
      no(`the facilitator answered ${response.status}`, `GET ${url}`);
    } else {
      supported = await response.json();
      ok(`the facilitator accepted the key (${url})`);
    }
  } catch (error) {
    no("could not reach the facilitator", `${url} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log("\n3. exact, on this network\n");
if (supported === null) {
  no("not attempted", "the facilitator did not answer");
} else {
  const kinds = supported.kinds ?? supported.supported ?? [];
  const network = E.COIN_NETWORK_CAIP2 ?? `ccd:${live.genesis ?? "4221332d34e1694168c2a0c0b3fd0f27"}`;
  const match = kinds.find(
    (k) => String(k.scheme ?? "") === "exact" && String(k.network ?? "").includes("ccd"),
  );
  if (match === undefined) {
    no("the facilitator does not advertise exact on a ccd network", `it advertises: ${JSON.stringify(kinds).slice(0, 300)}`);
  } else if (String(match.network) !== network) {
    no("the facilitator is on a different network", `it says ${match.network}, this shop is configured for ${network}`);
  } else {
    ok(`exact on ${match.network}`);
  }
}

console.log("\n4. The chain, on who may book a spend\n");
const { ContractName, ContractAddress, EntrypointName, ReceiveName, serializeUpdateContractParameters, deserializeReceiveReturnValue } =
  await import("@concordium/web-sdk");
const { ConcordiumGRPCNodeClient, credentials } = await import("@concordium/web-sdk/nodejs");
try {
  const SCHEMA = readFileSync(resolve(REPO, "contracts/coin-relationships/concordium-out/schema.bin"));
  const NAME = ContractName.fromString("coin_relationships");
  const [ci, cs] = live.contract.split(",").map(Number);
  const [host, port] = (E.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000").split(":");
  const grpc = new ConcordiumGRPCNodeClient(host, Number(port), credentials.createSsl());
  const ep = EntrypointName.fromString("status");
  const result = await grpc.invokeContract({
    contract: ContractAddress.create(ci, cs),
    method: ReceiveName.create(NAME, ep),
    parameter: serializeUpdateContractParameters(NAME, ep, { id: live.relationshipId }, SCHEMA),
  });
  if (result.tag !== "success") throw new Error(`status invoke failed: ${result.tag}`);
  const row = deserializeReceiveReturnValue(result.returnValue.buffer, SCHEMA, NAME, ep);
  // `facilitator` is a Rust Option through the schema: {"Some": ["<addr>"]}
  // or {"None": []}. Unwrapped explicitly, because treating the wrapper as a
  // string gives "[object Object]" and a comparison that fails for the wrong
  // reason -- which on this particular check would read as "your key is for
  // the wrong account" when the truth is "this script cannot parse".
  const option = row?.facilitator ?? null;
  const named = Array.isArray(option?.Some) ? String(option.Some[0]) : null;
  if (option !== null && named === null) {
    no("this relationship names no facilitator", "nobody may book a spend against it, so no payment could ever debit the cap");
  }
  if (named === null) {
    if (option === null) no("could not read the relationship's facilitator", "the status view returned a shape this script did not expect");
  } else if (plan.recorderAccount === null) {
    no("no recorder account configured", `the chain expects ${named} to book spends for relationship ${live.relationshipId}`);
  } else if (named !== plan.recorderAccount) {
    no(
      "the configured recorder is not the account the chain will accept",
      `relationship ${live.relationshipId} names ${named}; COIN_SPEND_RECORDER_ACCOUNT is ${plan.recorderAccount}. ` +
        "Every payment would settle and record_spend would be rejected, so the cap would never move.",
    );
  } else {
    ok(`relationship ${live.relationshipId} names ${named}, which is the configured recorder`);
  }
  if (terms.shop?.account !== undefined && named !== null && named !== terms.shop.account) {
    console.log(`  NOTE  the shop account in docs/terms.json is ${terms.shop.account}, the named facilitator is ${named}`);
  }
} catch (error) {
  no("could not ask the chain", error instanceof Error ? error.message : String(error));
}

console.log("");
if (failed === 0) {
  console.log("Settlement is ready. POST /orders will take money and book it.\n");
  process.exit(0);
}
console.log(`${failed} check${failed === 1 ? "" : "s"} failed. POST /orders will keep answering 503, which is the right answer.\n`);
process.exit(1);
