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

import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createLiveApp, readTerms } from "./live.js";
import { policyHash } from "@coin/policy";
import { planSettlement } from "./settlement.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Merge the repository's `.env` into the environment, real environment first.
 *
 * Without this, `pnpm start:live` starts a shop that cannot settle and says
 * so, while `node scripts/check-settlement.mjs` — which does read `.env` —
 * says everything is ready. Two tools disagreeing about the same machine is
 * the kind of thing that eats an hour on the day of a demo.
 */
function loadEnvFile(): void {
  const path = resolve(REPO, ".env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (match === null) continue;
    const [, name, value] = match;
    if (name === undefined || value === undefined) continue;
    if (process.env[name] === undefined || process.env[name] === "") {
      process.env[name] = value.replace(/^["']|["']$/g, "").trim();
    }
  }
}

loadEnvFile();

/** Every hash docs/LIVE.json records, for the landing page's proof links. */
function txTable(): Record<string, string> {
  const path = resolve(REPO, "docs/LIVE.json");
  if (!existsSync(path)) return {};
  const live = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(live)) {
    // A transaction hash is 64 hex characters. Filtering on the shape rather
    // than on a list of names means a hash a future script writes is linked
    // without this file having to learn its name.
    if (typeof v === "string" && /^[0-9a-f]{64}$/.test(v)) out[k] = v;
  }
  return out;
}

/** The relationship id docs/LIVE.json records, for the console's ribbon. */
function relationshipId(): string | undefined {
  const path = resolve(REPO, "docs/LIVE.json");
  if (!existsSync(path)) return undefined;
  const live = JSON.parse(readFileSync(path, "utf8")) as { relationshipId?: unknown };
  return live.relationshipId === undefined ? undefined : String(live.relationshipId);
}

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
const termsPath = resolve(REPO, "docs/terms.json");
const terms = readTerms(termsPath);
// Ephemeral, and per process. An action token is a receipt for a lease the
// chain already granted, and the guard re-reads the chain on every request, so
// nothing is lost by letting the secret die with the process.
const secret = randomBytes(32).toString("hex");

/**
 * The demo's one button that spends money.
 *
 * It shells out to `scripts/live-pay.mjs` rather than reimplementing it,
 * because a demo that runs a *different* code path from the one the README
 * tells a judge to run is a demo that can pass while the real path is broken.
 * That is finding 31, and it cost a day. The script is the only payer.
 *
 * Offered only where settlement is configured. The public deployment holds no
 * key, so there is nothing to mount and its console shows no such button.
 */
function payHandler(): ((req: unknown, res: ExpressLikeResponse) => void) | undefined {
  if (!planSettlement(process.env).ready) return undefined;
  return (_req, res) => {
    execFile(
      process.execPath,
      [resolve(REPO, "scripts/live-pay.mjs")],
      { cwd: REPO, timeout: 240_000, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        const text = `${stdout}${stderr}`.trim();
        res
          .status(error === null ? 200 : 502)
          .type("text/plain")
          .send(
            text === ""
              ? "the payer produced no output, which should not happen"
              : text,
          );
      },
    );
  };
}

/** The slice of Express's response this file actually uses. */
interface ExpressLikeResponse {
  status(code: number): ExpressLikeResponse;
  type(value: string): ExpressLikeResponse;
  send(body: string): unknown;
}

const app = createLiveApp({
  contract,
  terms,
  termsPath,
  secret,
  ...(relationshipId() === undefined ? {} : { relationshipId: relationshipId() as string }),
  tx: txTable(),
  ...(process.env["CONCORDIUM_GRPC"] === undefined ? {} : { grpc: process.env["CONCORDIUM_GRPC"] }),
  ...(process.env["COIN_NETWORK"] === undefined ? {} : { network: process.env["COIN_NETWORK"] }),
  ...(payHandler() === undefined ? {} : { payHandler: payHandler() as never }),
});

const port = Number(process.env["WINE_SHOP_PORT"] ?? 4021);
app.listen(port, () => {
  const base = `http://localhost:${port}`;
  console.log(`\n[coin] LIVE. Reading contract ${contract} on Concordium ${process.env["COIN_NETWORK"] ?? "testnet"}.`);
  // Say which of the two shops this actually is. The line below used to
  // announce the 503 unconditionally, including on a process that was fully
  // configured and about to take money -- a banner that is wrong half the
  // time is worse than no banner, because it is the first thing a reader
  // believes.
  const settlement = planSettlement(process.env);
  if (settlement.ready) {
    console.log(`[coin] Settlement is ON. POST /orders will take money and book it against the cap.`);
    console.log(`[coin] ${settlement.summary}`);
    console.log(`[coin] Check it end to end:  node scripts/check-settlement.mjs\n`);
  } else {
    console.log(`[coin] No key, no funded account. Every chain call is a read.`);
    console.log(`[coin] POST /orders answers 503: ${settlement.summary}\n`);
  }
  console.log(`  The relationship, from chain   curl ${base}/coin/live`);
  console.log(`  An action token for it         curl ${base}/coin/action-token`);
  console.log(`  Then the action it allows      curl -H "authorization: Bearer <token>" ${base}/orders`);
  console.log(`  And the one it forbids         curl -X POST -H "authorization: Bearer <token>" ${base}/orders/ord_1/address`);
  console.log(`\n  Watch ${base}/ while you run those.\n`);

  // Ask our own front door what the chain says, and compare it with the
  // document we just read. If the two disagree, every beat in the demo
  // refuses with `policy_hash_mismatch` and the refusal is correct, which
  // makes it the most confusing failure available: the guard looks broken
  // while it is in fact doing its job. It has cost a recording take once.
  // Now the process says so in its first second.
  void (async () => {
    try {
      const response = await fetch(`${base}/coin/live`);
      const body = (await response.json()) as { relationship?: { policyHash?: string } };
      const onChain = body.relationship?.policyHash;
      const ours = policyHash(readTerms(termsPath));
      if (onChain === undefined || onChain === ours) return;
      console.log(`[coin] STOP. docs/terms.json does not hash to the policy on chain.`);
      console.log(`[coin]   this file  ${ours}`);
      console.log(`[coin]   the chain  ${onChain}`);
      console.log(`[coin]   Every action will refuse with policy_hash_mismatch, correctly.`);
      console.log(`[coin]   Usually the relationship was replaced after this file was read.`);
      console.log(`[coin]   Restart this process, or run scripts/anchor-consent.mjs again.\n`);
    } catch {
      // The page's own strip already reports an unreachable node. This check
      // is a convenience and must never be why the shop fails to start.
    }
  })();
});
