// An x402 facilitator for Concordium testnet, run locally.
//
// ## Why this file exists
//
// For most of this build the x402 settlement path was "blocked on a key from
// Concordium". It was not. x402's own documentation says, in as many words,
// that anyone can run a facilitator (docs.x402.org/dev-tools/facilitators,
// read 8 December 2026), and `@x402/concordium` -- already a dependency here
// -- ships the implementation as `exact/facilitator`. Nothing below is a fork
// or a reimplementation of the protocol: it is upstream's own scheme
// implementation and upstream's own `x402Facilitator`, with an HTTP shell
// around them and a bearer check on the door.
//
// So pointing COIN_FACILITATOR_URL at a hosted facilitator and pointing it at
// this one are the same change to the shop: one environment variable. The
// shop has no code path for the difference, and does not know which it got.
//
// ## What the sponsor account is for
//
// In x402's sponsored-transaction flow the payer signs a transfer and the
// facilitator's sponsor account pays the energy for it. That is the whole
// point of the scheme for an agent: the agent holds the spending asset and no
// fee-paying asset at all. The sponsor therefore needs testnet CCD, and it
// should not be the shop's own account -- a shop that sponsors its own
// incoming payments is the shop verifying itself, which is the conflation
// this whole project is about. This says so out loud at boot and keeps
// running, because on testnet you may have exactly one funded account and a
// refusal here would be theatre.
//
// ## Endpoints
//
//   GET  /supported   what this facilitator will verify and settle
//   POST /verify      the nine rules, against a signed payload
//   POST /settle      sponsor, submit, wait for finalization
//   GET  /healthz     no auth, for a process manager
//
// All but /healthz need `Authorization: Bearer <COIN_FACILITATOR_API_KEY>`.
//
//   node scripts/facilitator.mjs
//
// Prints no key material, ever, including on failure.
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { x402Facilitator } from "@x402/core/facilitator";
import { ExactConcordiumScheme } from "@x402/concordium/exact/facilitator";
import { toConcordiumFacilitatorSigner } from "@x402/concordium";
import { env, REPO } from "./_env.mjs";
import { readAccountKey } from "./_keys.mjs";

const E = env();
const live = JSON.parse(readFileSync(resolve(REPO, "docs/LIVE.json"), "utf8"));
const terms = JSON.parse(readFileSync(resolve(REPO, "docs/terms.json"), "utf8"));

const NETWORK = E.COIN_NETWORK_CAIP2 ?? `ccd:${live.genesis ?? "4221332d34e1694168c2a0c0b3fd0f27"}`;
const GRPC = E.CONCORDIUM_GRPC ?? "grpc.testnet.concordium.com:20000";
const PORT = Number(E.COIN_FACILITATOR_PORT ?? 4030);

function die(lines) {
  console.error(`\nfacilitator: ${lines.join("\n")}\n`);
  process.exit(1);
}

// The sponsor account.
let sponsorAccount = E.COIN_FACILITATOR_SPONSOR_ACCOUNT ?? "";
let sponsorKeyFile = E.COIN_FACILITATOR_SPONSOR_KEY_FILE ?? "";
let borrowedSponsor = false;
if (sponsorAccount === "" || sponsorKeyFile === "") {
  // Falling back to the owner account rather than refusing. On testnet the
  // faucet works once per account and only before that account has any
  // incoming transaction, so "create a fresh funded account" is not always
  // something you can do in the next ten minutes. The owner is the least
  // wrong account to borrow: it is not the payer and it is not the payee, so
  // sponsoring with it does not make anybody verify their own payment. It is
  // still the human's authority key doing a service's job, which is why this
  // says so every time it starts.
  sponsorAccount = E.COIN_OWNER_ACCOUNT ?? "";
  sponsorKeyFile = E.COIN_OWNER_KEY_FILE ?? "";
  borrowedSponsor = true;
}
if (sponsorAccount === "" || sponsorKeyFile === "") {
  die([
    "COIN_FACILITATOR_SPONSOR_ACCOUNT and COIN_FACILITATOR_SPONSOR_KEY_FILE are",
    "  not set, and there is no COIN_OWNER_ACCOUNT to borrow.",
    "  The sponsor is a funded Concordium testnet account that pays the energy for",
    "  each payment, so the agent never has to hold CCD. Create one in the wallet,",
    "  claim the faucet BEFORE sending it anything, export it to a file outside this",
    "  repository, and point those two at it. See .env.example.",
  ]);
}

const apiKey = E.COIN_FACILITATOR_API_KEY ?? "";
if (apiKey.length < 8) {
  die([
    "COIN_FACILITATOR_API_KEY is unset or shorter than 8 characters.",
    "  This process can move money on behalf of whoever holds that string. Even for",
    "  a facilitator on 127.0.0.1, give it a real one:",
    "    node -p \"require('node:crypto').randomBytes(32).toString('hex')\"",
  ]);
}

let sponsor;
try {
  // readAccountKey refuses a key file inside the working tree, and refuses a
  // mainnet key in a testnet process. Both of those are one slip away from
  // being irreversible, so they are checks rather than documentation.
  sponsor = readAccountKey(sponsorKeyFile, {
    network: NETWORK.includes("4221332d") ? "testnet" : "mainnet",
    refuseInside: REPO,
    expectAccount: sponsorAccount,
  });
} catch (error) {
  die([error instanceof Error ? error.message : String(error)]);
}

const [grpcHost, grpcPort] = GRPC.split(":");
const signer = toConcordiumFacilitatorSigner(sponsorAccount, sponsor.signKey, {
  host: grpcHost,
  port: Number(grpcPort ?? 20000),
  // Concordium's public testnet node terminates TLS on 20000.
  useTls: E.CONCORDIUM_GRPC_TLS !== "false",
  network: NETWORK,
});

const facilitator = new x402Facilitator().register(NETWORK, new ExactConcordiumScheme({ signer }));

// A constant-time compare, because `===` on a secret leaks its prefix to
// anyone who can time the endpoint.
function authorised(header) {
  const given = /^Bearer\s+(.+)$/i.exec(header ?? "")?.[1] ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(apiKey);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // A facilitator payload is a signed transaction and some requirements.
    // Anything past 256 KiB is not that.
    if (size > 262_144) throw new Error("request body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const path = url.pathname.replace(/\/$/, "") || "/";

    if (path === "/healthz") {
      return send(res, 200, { ok: true, network: NETWORK, sponsor: sponsorAccount });
    }

    if (!authorised(req.headers.authorization)) {
      // No hint about which part was wrong.
      return send(res, 401, { error: "unauthorized" });
    }

    try {
      if (req.method === "GET" && path === "/supported") {
        return send(res, 200, facilitator.getSupported());
      }
      if (req.method === "POST" && (path === "/verify" || path === "/settle")) {
        const body = await readJson(req);
        const payload = body.paymentPayload ?? body.payload ?? body.x402Payload;
        const requirements = body.paymentRequirements ?? body.requirements;
        if (payload === undefined || requirements === undefined) {
          return send(res, 400, { error: "expected paymentPayload and paymentRequirements" });
        }
        const started = Date.now();
        const result =
          path === "/verify"
            ? await facilitator.verify(payload, requirements)
            : await facilitator.settle(payload, requirements);
        console.log(
          `[facilitator] ${path.slice(1)} ${JSON.stringify({
            ok: result.isValid ?? result.success ?? null,
            reason: result.invalidReason ?? result.errorReason ?? null,
            tx: result.transaction ?? null,
            ms: Date.now() - started,
          })}`,
        );
        return send(res, 200, result);
      }
      return send(res, 404, {
        error: "no such endpoint",
        endpoints: ["/supported", "/verify", "/settle", "/healthz"],
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[facilitator] ${path} failed: ${detail}`);
      return send(res, 500, { error: detail });
    }
  })();
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`
x402 facilitator, upstream's own implementation, on this machine.

  listening   http://127.0.0.1:${PORT}
  network     ${NETWORK}
  node        ${GRPC}
  sponsor     ${sponsorAccount}
  shop        ${terms.shop?.account ?? "(docs/terms.json names no shop account)"}

Point the shop at it:

  COIN_FACILITATOR_URL=http://127.0.0.1:${PORT}

Then check the whole path, end to end:

  node scripts/check-settlement.mjs
`);
  if (borrowedSponsor) {
    console.warn(
      [
        "NOTE: no sponsor account is configured, so this is sponsoring with the",
        "      OWNER key (COIN_OWNER_ACCOUNT). That key is the human's authority",
        "      over every relationship; a facilitator should have its own funded",
        "      account and nothing else. Set COIN_FACILITATOR_SPONSOR_ACCOUNT and",
        "      COIN_FACILITATOR_SPONSOR_KEY_FILE as soon as you have one.",
        "",
      ].join("\n"),
    );
  }
  if (terms.shop?.account === sponsorAccount) {
    console.warn(
      [
        "WARNING: the sponsor account is also the shop account. The party being",
        "         paid is paying the fee to settle its own payment. It works, and",
        "         it is worth saying out loud in the demo rather than hiding.",
        "",
      ].join("\n"),
    );
  }
});
