import type { Network } from "./explorer.js";
import { instanceLink, transactionLink } from "./explorer.js";

/** A link the transcript shows, and the submission checklist reuses. */
export interface Evidence {
  readonly label: string;
  readonly url: string;
}

export interface StepResult {
  readonly name: string;
  /** What the gate required, in the words a judge would use. */
  readonly expected: string;
  /** What actually happened. */
  readonly got: string;
  readonly ok: boolean;
  readonly evidence: readonly Evidence[];
  readonly elapsedMs: number;
}

export interface GateReport {
  readonly network: Network;
  readonly rehearsal: boolean;
  readonly steps: readonly StepResult[];
  readonly passed: boolean;
  readonly startedAt: Date;
  readonly finishedAt: Date;
}

export interface ChainAction {
  readonly transactionHash: string;
}

export interface PaymentOutcome {
  readonly settled: boolean;
  /** `coin_over_cap`, `coin_not_live`, … when refused. */
  readonly refusal?: string;
  readonly message?: string;
  readonly transactionHash?: string;
}

export interface ActionOutcome {
  readonly allowed: boolean;
  readonly refusal?: string;
  readonly httpStatus: number;
  readonly message?: string;
}

export interface RelationshipFacts {
  readonly live: boolean;
  readonly reason: string;
  readonly cap: bigint;
  readonly remaining: bigint;
  readonly settledCount: bigint;
  readonly decimals: number;
  readonly tokenId: string;
}

export interface NewRelationship {
  /** Cap in base units. */
  readonly cap: bigint;
  readonly leaseSeconds: number;
  readonly periodSeconds: number;
  readonly categories: readonly string[];
}

/**
 * Everything the gate needs from the world, as one port.
 *
 * Two implementations: a rehearsal world that runs the **real** authority logic
 * over a simulated chain, and a live world that talks to testnet and to the
 * shop over HTTP. The step sequence and every assertion below are identical in
 * both, so a green rehearsal means the only thing left to prove is the
 * transport.
 */
export interface GateWorld {
  readonly network: Network;
  readonly contract: { readonly index: bigint; readonly subindex: bigint };
  createRelationship(input: NewRelationship): Promise<ChainAction & { readonly id: bigint }>;
  acceptAsShop(id: bigint): Promise<ChainAction>;
  revokeAsOwner(id: bigint): Promise<ChainAction>;
  statusOf(id: bigint): Promise<RelationshipFacts>;
  /** An unmodified x402 client paying the shop for one item. */
  pay(input: { readonly relationshipId: bigint; readonly sku: string }): Promise<PaymentOutcome>;
  /** A route that carries no payment: `viewOrders`, `changeAddress`. */
  act(input: { readonly relationshipId: bigint; readonly action: string }): Promise<ActionOutcome>;
  /** Waits, and says why, so a long pause in the video has a caption. */
  wait(seconds: number, why: string): Promise<void>;
}

/** The cap for the demo relationship: 60.00 EURR. */
const CAP = 6_000n;
/** 18.00 EURR — the weekly shop. */
const INSIDE_CAP_SKU = "wine-rioja-2021";
/** 500.00 EURR — the manipulated agent's attempt. */
const OVER_CAP_SKU = "wine-cellar-lot";
/** Inside the cap, but not a category the owner allowed. */
const OUT_OF_SCOPE_SKU = "tech-decanter-pro";

/**
 * # The Batch 4 core gate
 *
 * One unbroken sequence, in the order the demo video tells it. The gate passes
 * only when every step does exactly what it is supposed to — a step that fails
 * *open* (a payment that should have been refused and settled instead) fails
 * the gate just as hard as one that errors.
 *
 * The plan's gate is "the whole script runs clean twice in a row". This
 * function is one run; `main.ts` runs it twice.
 */
export async function runCoreGate(world: GateWorld, rehearsal: boolean): Promise<GateReport> {
  const steps: StepResult[] = [];
  const startedAt = new Date();
  const contractEvidence: Evidence = {
    label: "the relationship contract",
    url: instanceLink(world.network, world.contract.index, world.contract.subindex),
  };

  const step = async (
    name: string,
    expected: string,
    body: () => Promise<{ got: string; ok: boolean; evidence?: readonly Evidence[] }>,
  ): Promise<StepResult> => {
    const began = Date.now();
    try {
      const outcome = await body();
      const result: StepResult = {
        name,
        expected,
        got: outcome.got,
        ok: outcome.ok,
        evidence: outcome.evidence ?? [],
        elapsedMs: Date.now() - began,
      };
      steps.push(result);
      return result;
    } catch (error) {
      const result: StepResult = {
        name,
        expected,
        got: `threw: ${error instanceof Error ? error.message : String(error)}`,
        ok: false,
        evidence: [],
        elapsedMs: Date.now() - began,
      };
      steps.push(result);
      return result;
    }
  };

  const tx = (label: string, hash: string): Evidence => ({
    label,
    url: transactionLink(world.network, hash),
  });

  // -- 0:20 setup ----------------------------------------------------------

  let id = 0n;
  const created = await step(
    "The owner sets up a relationship",
    "a Pending relationship exists, and nothing is live yet",
    async () => {
      const result = await world.createRelationship({
        cap: CAP,
        leaseSeconds: 24 * 3600,
        periodSeconds: 30 * 24 * 3600,
        categories: ["groceries", "wine"],
      });
      id = result.id;
      const facts = await world.statusOf(id);
      return {
        got: `relationship ${id} is ${facts.reason}`,
        ok: !facts.live && facts.reason === "AwaitingShop",
        evidence: [tx("create", result.transactionHash), contractEvidence],
      };
    },
  );
  if (!created.ok) return finish(world, steps, startedAt, rehearsal);

  const accepted = await step(
    "The shop accepts it",
    "the relationship is live, with the full budget",
    async () => {
      const result = await world.acceptAsShop(id);
      const facts = await world.statusOf(id);
      return {
        got: `live=${facts.live}, ${facts.remaining} of ${facts.cap} left`,
        ok: facts.live && facts.remaining === CAP,
        evidence: [tx("accept", result.transactionHash)],
      };
    },
  );
  if (!accepted.ok) return finish(world, steps, startedAt, rehearsal);

  // -- 0:45 an unmodified agent pays ---------------------------------------

  await step(
    "An unmodified x402 agent buys inside the cap",
    "the payment settles and the spend is counted against the budget",
    async () => {
      const before = await world.statusOf(id);
      const outcome = await world.pay({ relationshipId: id, sku: INSIDE_CAP_SKU });
      const after = await world.statusOf(id);
      const evidence: Evidence[] = [];
      if (outcome.transactionHash !== undefined) {
        evidence.push(tx("payment", outcome.transactionHash));
      }
      return {
        got: outcome.settled
          ? `settled; ${after.remaining} of ${after.cap} left, ${after.settledCount} payments recorded`
          : `refused: ${outcome.refusal ?? "unknown"}`,
        // Settling is not enough: the spend has to have been *counted*, or the
        // cap is a decoration. This is the assertion that would catch the
        // reconciliation gap in findings #1.
        ok:
          outcome.settled &&
          after.remaining < before.remaining &&
          after.settledCount === before.settledCount + 1n,
        evidence,
      };
    },
  );

  // -- 1:15 refused on money, then refused on scope ------------------------

  await step(
    "The agent tries to spend over the cap",
    "refused with coin_over_cap, and nothing is spent",
    async () => {
      const before = await world.statusOf(id);
      const outcome = await world.pay({ relationshipId: id, sku: OVER_CAP_SKU });
      const after = await world.statusOf(id);
      return {
        got: outcome.settled ? "it settled" : `refused: ${outcome.refusal ?? "unknown"}`,
        ok: !outcome.settled && outcome.refusal === "coin_over_cap" && after.remaining === before.remaining,
      };
    },
  );

  await step(
    "The agent tries to buy something out of scope",
    "refused with coin_policy_denied, even though it is inside the cap",
    async () => {
      // A refusal about *what*, not about *how much* — the part no spending
      // limit could ever catch.
      const outcome = await world.pay({ relationshipId: id, sku: OUT_OF_SCOPE_SKU });
      return {
        got: outcome.settled ? "it settled" : `refused: ${outcome.refusal ?? "unknown"}`,
        ok: !outcome.settled && outcome.refusal === "coin_policy_denied",
      };
    },
  );

  await step(
    "The agent may read its orders",
    "allowed, with no payment involved",
    async () => {
      const outcome = await world.act({ relationshipId: id, action: "viewOrders" });
      return { got: `HTTP ${outcome.httpStatus}`, ok: outcome.allowed && outcome.httpStatus === 200 };
    },
  );

  await step(
    "The agent tries to change the delivery address",
    "refused with 403 and policy_denied, before the shop's handler runs",
    async () => {
      const outcome = await world.act({ relationshipId: id, action: "changeAddress" });
      return {
        got: `HTTP ${outcome.httpStatus}${outcome.refusal === undefined ? "" : `, ${outcome.refusal}`}`,
        ok: !outcome.allowed && outcome.httpStatus === 403 && outcome.refusal === "policy_denied",
      };
    },
  );

  // -- 1:40 the owner says stop --------------------------------------------

  await step(
    "The owner taps Stop",
    "the relationship is Revoked, and the next payment is refused",
    async () => {
      const result = await world.revokeAsOwner(id);
      const facts = await world.statusOf(id);
      const outcome = await world.pay({ relationshipId: id, sku: INSIDE_CAP_SKU });
      return {
        got: `${facts.reason}; next payment ${outcome.settled ? "settled" : `refused: ${outcome.refusal ?? "unknown"}`}`,
        ok: !facts.live && facts.reason === "RevokedByOwner" && !outcome.settled && outcome.refusal === "coin_not_live",
        evidence: [tx("revoke", result.transactionHash)],
      };
    },
  );

  await step(
    "Reading orders stops working too",
    "403, because the relationship is re-read on every request",
    async () => {
      // The action token the shop issued is still unexpired. It stops being
      // useful the moment the relationship does.
      const outcome = await world.act({ relationshipId: id, action: "viewOrders" });
      return {
        got: `HTTP ${outcome.httpStatus}${outcome.refusal === undefined ? "" : `, ${outcome.refusal}`}`,
        ok: !outcome.allowed && outcome.httpStatus === 403 && outcome.refusal === "not_live",
      };
    },
  );

  // -- 2:05 it fails closed -------------------------------------------------

  let shortId = 0n;
  const shortLease = await step(
    "A second relationship with a five-minute lease",
    "live, and able to buy",
    async () => {
      const result = await world.createRelationship({
        cap: CAP,
        leaseSeconds: 5 * 60,
        periodSeconds: 30 * 24 * 3600,
        categories: ["groceries", "wine"],
      });
      shortId = result.id;
      await world.acceptAsShop(shortId);
      const outcome = await world.pay({ relationshipId: shortId, sku: INSIDE_CAP_SKU });
      return {
        got: outcome.settled ? "settled" : `refused: ${outcome.refusal ?? "unknown"}`,
        ok: outcome.settled,
        evidence: [tx("create", result.transactionHash)],
      };
    },
  );

  if (shortLease.ok) {
    await step(
      "Nobody renews it",
      "the lease lapses on its own and the agent is refused — it fails closed",
      async () => {
        await world.wait(5 * 60 + 15, "the lease runs out with the owner's service switched off");
        const facts = await world.statusOf(shortId);
        const outcome = await world.pay({ relationshipId: shortId, sku: INSIDE_CAP_SKU });
        return {
          got: `${facts.reason}; payment ${outcome.settled ? "settled" : `refused: ${outcome.refusal ?? "unknown"}`}`,
          // Nothing was revoked and nobody acted. The authority simply ran out.
          ok: !facts.live && facts.reason === "LeaseExpired" && !outcome.settled && outcome.refusal === "coin_not_live",
        };
      },
    );
  }

  return finish(world, steps, startedAt, rehearsal);
}

function finish(
  world: GateWorld,
  steps: readonly StepResult[],
  startedAt: Date,
  rehearsal: boolean,
): GateReport {
  return {
    network: world.network,
    rehearsal,
    steps,
    passed: steps.length > 0 && steps.every((s) => s.ok),
    startedAt,
    finishedAt: new Date(),
  };
}
