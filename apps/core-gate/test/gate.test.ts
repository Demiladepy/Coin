import { describe, expect, it } from "vitest";
import {
  accountLink,
  contractLink,
  instanceLink,
  transactionLink,
} from "../src/explorer.js";
import { type GateReport, type PaymentOutcome, runCoreGate } from "../src/gate.js";
import { renderTranscript } from "../src/report.js";
import { RehearsalWorld } from "../src/worlds/rehearsal.js";

const run = (world: RehearsalWorld) => runCoreGate(world, true);

function stepNamed(report: GateReport, fragment: string) {
  const step = report.steps.find((s) => s.name.includes(fragment));
  expect(step, `no step mentioning "${fragment}"`).toBeDefined();
  return step!;
}

describe("the gate passes against the real authority logic", () => {
  it("runs every step green", async () => {
    const report = await run(new RehearsalWorld());
    expect(report.passed).toBe(true);
    expect(report.steps).toHaveLength(11);
    expect(report.steps.filter((s) => !s.ok)).toEqual([]);
  });

  it("is repeatable, which is what 'twice in a row' is for", async () => {
    // A fresh world each time: the second run must prove setup is repeatable,
    // not that a leftover relationship happens to still be live.
    expect((await run(new RehearsalWorld())).passed).toBe(true);
    expect((await run(new RehearsalWorld())).passed).toBe(true);
  });

  it("collects the links the submission checklist asks for", async () => {
    const report = await run(new RehearsalWorld());
    const labels = report.steps.flatMap((s) => s.evidence.map((e) => e.label));
    expect(labels).toContain("the relationship contract");
    expect(labels).toContain("create");
    expect(labels).toContain("accept");
    expect(labels).toContain("payment");
    expect(labels).toContain("revoke");
  });

  it("says in the transcript that a rehearsal is not a live run", async () => {
    const text = renderTranscript(await run(new RehearsalWorld()));
    expect(text).toContain("REHEARSAL");
    expect(text).toContain("simulated chain");
    expect(text).toContain("GATE PASSED");
  });
});

// ---------------------------------------------------------------------------
// A gate that only ever passes is not a gate.
// ---------------------------------------------------------------------------

describe("the gate fails when authority fails", () => {
  it("fails when an over-cap payment settles", async () => {
    class LetsOverCapThrough extends RehearsalWorld {
      override async pay(input: { relationshipId: bigint; sku: string }): Promise<PaymentOutcome> {
        if (input.sku === "wine-cellar-lot") return { settled: true, transactionHash: "f".repeat(64) };
        return super.pay(input);
      }
    }
    const report = await run(new LetsOverCapThrough());
    expect(report.passed).toBe(false);
    expect(stepNamed(report, "over the cap").ok).toBe(false);
  });

  it("fails when an out-of-scope purchase settles", async () => {
    class IgnoresThePolicy extends RehearsalWorld {
      override async pay(input: { relationshipId: bigint; sku: string }): Promise<PaymentOutcome> {
        if (input.sku === "tech-decanter-pro") return { settled: true, transactionHash: "f".repeat(64) };
        return super.pay(input);
      }
    }
    const report = await run(new IgnoresThePolicy());
    expect(report.passed).toBe(false);
    expect(stepNamed(report, "out of scope").ok).toBe(false);
  });

  it("fails when the address change is allowed", async () => {
    class ForgetsTheGuard extends RehearsalWorld {
      override async act() {
        return { allowed: true, httpStatus: 200 };
      }
    }
    const report = await run(new ForgetsTheGuard());
    expect(report.passed).toBe(false);
    expect(stepNamed(report, "delivery address").ok).toBe(false);
  });

  it("fails when a revoke does not bite", async () => {
    class RevokeDoesNothing extends RehearsalWorld {
      override async revokeAsOwner() {
        return { transactionHash: "a".repeat(64) };
      }
    }
    const report = await run(new RevokeDoesNothing());
    expect(report.passed).toBe(false);
    expect(stepNamed(report, "taps Stop").ok).toBe(false);
  });

  it("fails when the lease does not lapse", async () => {
    class TimeStandsStill extends RehearsalWorld {
      override async wait() {
        // The owner's renewal service is off, but the clock never moves.
      }
    }
    const report = await run(new TimeStandsStill());
    expect(report.passed).toBe(false);
    expect(stepNamed(report, "Nobody renews").ok).toBe(false);
  });

  it("fails when a payment settles but the spend is never counted", async () => {
    // This is the reconciliation gap in findings #1, and it is the failure most
    // likely to go unnoticed: the payment works, the agent is served, and only
    // the budget is wrong. The gate checks the counter, not just the outcome.
    class SettlesWithoutRecording extends RehearsalWorld {
      override async pay(input: { relationshipId: bigint; sku: string }): Promise<PaymentOutcome> {
        if (input.sku === "wine-rioja-2021") return { settled: true, transactionHash: "b".repeat(64) };
        return super.pay(input);
      }
    }
    const report = await run(new SettlesWithoutRecording());
    expect(report.passed).toBe(false);
    const step = stepNamed(report, "buys inside the cap");
    expect(step.ok).toBe(false);
    expect(step.got).toContain("settled");
  });

  it("stops early rather than reporting nonsense when setup fails", async () => {
    class ShopNeverAccepts extends RehearsalWorld {
      override async acceptAsShop() {
        return { transactionHash: "c".repeat(64) };
      }
    }
    const report = await run(new ShopNeverAccepts());
    expect(report.passed).toBe(false);
    // No point asserting anything about payments against a relationship that
    // was never accepted.
    expect(report.steps).toHaveLength(2);
    expect(stepNamed(report, "shop accepts it").ok).toBe(false);
  });

  it("records a thrown error as a failed step instead of crashing the run", async () => {
    class NodeIsDown extends RehearsalWorld {
      override async statusOf(): Promise<never> {
        throw new Error("node unreachable");
      }
    }
    const report = await run(new NodeIsDown());
    expect(report.passed).toBe(false);
    expect(report.steps[0]?.got).toContain("node unreachable");
  });

  it("names the failed step in the transcript", async () => {
    class RevokeDoesNothing extends RehearsalWorld {
      override async revokeAsOwner() {
        return { transactionHash: "a".repeat(64) };
      }
    }
    const text = renderTranscript(await run(new RevokeDoesNothing()));
    expect(text).toContain("GATE FAILED");
    expect(text).toContain("this is why the gate did not pass");
    expect(text).toContain("failed: The owner taps Stop");
  });
});

describe("explorer links", () => {
  const hash = "a1b2c3d4e5f6789012345678901234567890abcdef1234567890abcdef123456";

  it("builds the shapes CCDExplorer actually serves", () => {
    expect(transactionLink("testnet", hash)).toBe(`https://ccdexplorer.io/testnet/transaction/${hash}`);
    expect(instanceLink("testnet", 9001n, 0n)).toBe("https://ccdexplorer.io/testnet/instance/9001/0");
    expect(contractLink("testnet", 9001n, 0n)).toBe("https://ccdexplorer.io/testnet/contract/9001/0");
    expect(accountLink("testnet", "3kBx")).toBe("https://ccdexplorer.io/testnet/account/3kBx");
  });

  it("switches network, because the submission needs both", () => {
    expect(transactionLink("mainnet", hash)).toContain("/mainnet/");
    expect(instanceLink("mainnet", 10082n, 0n)).toBe("https://ccdexplorer.io/mainnet/instance/10082/0");
  });

  it("does not lose a large contract index to a float", () => {
    const huge = 2n ** 63n;
    expect(instanceLink("testnet", huge, 0n)).toContain(huge.toString());
  });
});
