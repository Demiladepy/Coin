// The wine shop, as a Vercel serverless function.
//
// It reads the relationship from Concordium testnet contract 13270,0 on every
// request. Not a fixture, not a cached copy, not dev mode: the thing the
// dashboard at /owner shows and the thing this function enforces are the same
// row in the same contract, and `/coin/live` prints it so the two can be held
// side by side and caught disagreeing.
//
// The function holds no key. Every chain call it makes is an `invokeContract`
// read, which needs no account and no funds — so what a judge runs here is
// what a shop would run, not a privileged version of it.
//
// `POST /orders` answers 503 until a facilitator key is configured. A shop with
// no facilitator cannot take money, and a faked settlement would make
// everything else on this page worthless.
import { randomBytes } from "node:crypto";
import { createLiveApp } from "../apps/wine-shop/dist/live.js";
import { createDevApp } from "../apps/wine-shop/dist/dev.js";
// Both written by the scripts that did the real work: `scripts/deploy.mjs` and
// `scripts/anchor-consent.mjs`. Imported rather than read from disk because
// this file is bundled, and a bundle has no `docs/` beside it.
import terms from "../docs/terms.json" with { type: "json" };
import live from "../docs/LIVE.json" with { type: "json" };

const contract = process.env.COIN_CONTRACT ?? live.contract;

// Per-instance and ephemeral on purpose. An action token is a receipt for a
// lease the chain already granted; it is re-checked against the chain on every
// guarded route, so a token that dies with the instance costs nothing and a
// long-lived secret baked into a public bundle would cost everything.
const secret = randomBytes(32).toString("hex");

const app =
  contract === undefined || contract === ""
    ? createDevApp()
    : createLiveApp({
        contract,
        terms,
        secret,
        grpc: process.env.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000",
        network: process.env.COIN_NETWORK ?? "testnet",
        // So /coin/console can print an id a viewer can paste into an
        // explorer, and can ask /coin/would-you-allow about the right agent
        // without the viewer assembling a query string.
        relationshipId: String(live.relationshipId),
        // Every 64-hex value in LIVE.json, so the landing page can link one
        // explorer transaction per claim it makes.
        tx: Object.fromEntries(
          Object.entries(live).filter(
            ([, v]) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v),
          ),
        ),
      });

export default app;
