/**
 * The shop, against the real contract, as a long-running process.
 *
 * Needs no key and no funded account: every chain call is an `invokeContract`
 * read. What it does need is the contract address and the terms document whose
 * hash the relationship on chain committed to, because a shop that cannot
 * reproduce the policy hash cannot check it.
 *
 *   node dist/live-main.js
 *
 * Reads COIN_CONTRACT from the environment, or falls back to docs/LIVE.json —
 * which is written by the scripts that sent the transactions, so it is a record
 * rather than a configuration file.
 */

import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createLiveApp, readTerms } from "./live.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function contractAddress(): string {
  const fromEnv = process.env["COIN_CONTRACT"];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  const live = JSON.parse(readFileSync(resolve(REPO, "docs/LIVE.json"), "utf8")) as {
    contract?: string;
  };
  if (live.contract === undefined) {
    throw new Error("set COIN_CONTRACT, or run scripts/deploy.mjs to write docs/LIVE.json");
  }
  return live.contract;
}

const contract = contractAddress();
const terms = readTerms(resolve(REPO, "docs/terms.json"));
// Ephemeral, and per process. An action token is a receipt for a lease the
// chain already granted, and the guard re-reads the chain on every request, so
// nothing is lost by letting the secret die with the process.
const secret = randomBytes(32).toString("hex");

const app = createLiveApp({
  contract,
  terms,
  secret,
  ...(process.env["CONCORDIUM_GRPC"] === undefined ? {} : { grpc: process.env["CONCORDIUM_GRPC"] }),
  ...(process.env["COIN_NETWORK"] === undefined ? {} : { network: process.env["COIN_NETWORK"] }),
});

const port = Number(process.env["WINE_SHOP_PORT"] ?? 4021);
app.listen(port, () => {
  const base = `http://localhost:${port}`;
  console.log(`\n[coin] LIVE — reading contract ${contract} on Concordium ${process.env["COIN_NETWORK"] ?? "testnet"}.`);
  console.log(`[coin] No key, no funded account. Every chain call is a read.`);
  console.log(`[coin] POST /orders answers 503 until a facilitator is configured.\n`);
  console.log(`  The relationship, from chain   curl ${base}/coin/live`);
  console.log(`  An action token for it         curl ${base}/coin/action-token`);
  console.log(`  Then the action it allows      curl -H "authorization: Bearer <token>" ${base}/orders`);
  console.log(`  And the one it forbids         curl -X POST -H "authorization: Bearer <token>" ${base}/orders/ord_1/address`);
  console.log(`\n  Watch ${base}/ while you run those.\n`);
});
