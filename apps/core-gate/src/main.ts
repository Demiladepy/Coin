import { runCoreGate } from "./gate.js";
import { renderTranscript } from "./report.js";
import { RehearsalWorld } from "./worlds/rehearsal.js";

/**
 * The plan's gate is "the whole script runs clean **twice in a row**", because a
 * run that only passes once has usually left state behind. Each run gets a
 * fresh world, so the second run proves setup is repeatable rather than that a
 * leftover relationship happens to still be live.
 */
async function main(): Promise<void> {
  const rehearsal = process.argv.includes("--rehearsal") || process.env["COIN_MODE"] === "dev";
  if (!rehearsal) {
    console.error(
      "The live gate needs a deployed contract and funded accounts. Run with --rehearsal until then.",
    );
    process.exitCode = 2;
    return;
  }

  for (const attempt of [1, 2]) {
    const report = await runCoreGate(new RehearsalWorld(), true);
    console.log(renderTranscript(report));
    if (!report.passed) {
      console.error(`Run ${attempt} failed. The gate needs two clean runs in a row.`);
      process.exitCode = 1;
      return;
    }
    console.log(`Run ${attempt} of 2 clean.`);
  }
  console.log("Both runs clean. Gate passed.");
}

await main();
