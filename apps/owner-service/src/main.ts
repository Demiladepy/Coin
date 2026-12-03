import { readFileSync } from "node:fs";
import { InMemoryLedger, Renewer, readStanding } from "@coin/renewer";
import { ConfigError, readConfig, readStandings } from "./config.js";
import { chainDeps } from "./chain.js";
import { DEV_RENEWER, devWorld } from "./dev.js";
import { FileLedger } from "./ledger.js";
import { renderTick } from "./report.js";

/**
 * # The owner's renewal service
 *
 * `--dev` runs the whole loop against an in-memory contract, so the behaviour
 * can be watched in thirty seconds instead of a week of real leases. Anything
 * else needs a deployed contract, a funded renewer account and a key outside
 * the repository.
 *
 * `--once` does one tick and exits, which is what a cron would want.
 */
async function main(): Promise<void> {
  const once = process.argv.includes("--once");
  if (process.argv.includes("--dev") || process.env["COIN_MODE"] === "dev") {
    await dev();
    return;
  }

  let config;
  try {
    config = readConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`${error.message}\n\nSee apps/owner-service/.env.example, or run with --dev.`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  const standings = readStandings(readFileSync(config.standingsPath, "utf8"), config.standingsPath);
  const ledger = new FileLedger(config.ledgerPath);
  // Before the key is loaded: a service that cannot write its ledger must not
  // start renewing on a count it is going to forget.
  ledger.check();

  const { deps, account } = chainDeps(config);
  const service = new Renewer({
    deps,
    renewerAccount: account,
    fuelFloorMicroCcd: config.fuelFloorMicroCcd,
    ledger,
  });
  for (const standing of standings) service.watch(standing);

  console.log(
    `Renewing for ${standings.length} relationship${standings.length === 1 ? "" : "s"} on ${config.network}, every ${config.intervalSeconds}s.`,
  );
  console.log(`Renewer: ${account}. Contract: ${config.contract}. Ledger: ${config.ledgerPath}.`);

  for (;;) {
    console.log(renderTick(await service.tick()));
    if (service.watching.length === 0) {
      console.log("Nothing left to watch. Every instruction has finished or been voided.");
      return;
    }
    if (once) return;
    await sleep(config.intervalSeconds * 1000);
  }
}

/**
 * The loop, visible.
 *
 * A two-hour lease with a thirty-minute window, a clock that jumps, and four
 * things happening in order: a renewal, a hold because the agent is spending
 * fast, a hold because the fuel ran out, and the service dropping a
 * relationship the owner revoked.
 */
async function dev(): Promise<void> {
  const world = devWorld({ ids: [1n, 2n], leaseSeconds: 2 * 60 * 60 });
  const service = new Renewer({
    deps: world.deps,
    renewerAccount: DEV_RENEWER,
    fuelFloorMicroCcd: 2_000_000n,
    ledger: new InMemoryLedger(),
  });
  service.watch(
    readStanding({ relationshipId: 1, leaseSeconds: 2 * 60 * 60, renewWithinSeconds: 30 * 60, maxRenewals: 3 }),
  );
  service.watch(
    readStanding({
      relationshipId: 2,
      leaseSeconds: 2 * 60 * 60,
      renewWithinSeconds: 30 * 60,
      maxRenewals: 3,
      pauseAboveSpentFraction: 0.8,
    }),
  );

  const script: readonly { readonly say: string; readonly then?: () => void }[] = [
    { say: "Both leases have two hours left. Nothing is due." },
    { say: "Ninety minutes pass. Both are inside the window.", then: () => world.advance(90 * 60) },
    {
      say: "Agent 2 spends 85% of its budget. The owner said to pause above 80%.",
      then: () => {
        world.advance(90 * 60);
        world.spend(2n, 51_000_000n);
      },
    },
    {
      say: "The renewer account runs down to 1.5 CCD, under the 2 CCD floor.",
      then: () => {
        world.advance(90 * 60);
        world.drain(1_500_000n);
      },
    },
    {
      say: "Topped up. Relationship 1 renews again.",
      then: () => world.drain(10_000_000n),
    },
    {
      say: "The owner revokes relationship 1 in the app.",
      then: () => world.revoke(1n),
    },
    {
      say: "The owner rotates the renewer key away from relationship 2.",
      then: () => world.setRenewer(2n, "2yWkbp92JL9LYVmxgP1QfTDsJs9sMLAWJBYMy8md3SQz5ErzEd"),
    },
  ];

  console.log("The renewal service, against an in-memory contract. No chain, no key.\n");
  for (const [index, step] of script.entries()) {
    step.then?.();
    console.log(`${index + 1}. ${step.say}`);
    console.log(renderTick(await service.tick()));
    console.log("");
  }
  console.log(
    service.watching.length === 0
      ? "Nothing left to watch — which is the point: the owner took both away and the service agreed."
      : `Still watching ${service.watching.length}.`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

await main();
