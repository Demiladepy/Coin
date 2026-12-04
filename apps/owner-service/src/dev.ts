import type { RelationshipStatus } from "@coin/authority";
import type { RenewerDeps } from "@coin/renewer";

export const DEV_RENEWER = "2yxPwev4mVd8yUYUTKWXFR5rcBGB1hjgiD9eAzjn93frm9Jr4P";
const DEV_OWNER = "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX";
const DEV_AGENT = "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE";
const DEV_SHOP = "2y57FyMyqAfY7X1SuSWJ5VMt1Z3ZgxbKt9w5mGoTwqA7YcpbXr";

export interface DevWorld {
  readonly deps: RenewerDeps;
  /** Push the clock forward, so a lease that had hours left is suddenly due. */
  advance(seconds: number): void;
  /** What the owner would do in the app. */
  revoke(id: bigint): void;
  /** What the owner would do with `set_renewer`. */
  setRenewer(id: bigint, renewer: string | null): void;
  spend(id: bigint, amount: bigint): void;
  drain(microCcd: bigint): void;
  leaseExpiryOf(id: bigint): Date;
}

/**
 * The service against an in-memory contract.
 *
 * The same reason the shop and the gate have one: the renewal loop is a thing
 * you want to watch happen — a lease running down, a renewal landing, the
 * owner revoking and the service taking itself off the list — and waiting for
 * real leases to expire on testnet is not a demo, it is an afternoon.
 *
 * It is not a simulation of the contract. It answers `status` and accepts
 * `renew`, which is all the service ever asks of a chain.
 */
export function devWorld(options: { ids?: readonly bigint[]; leaseSeconds?: number } = {}): DevWorld {
  const leaseSeconds = options.leaseSeconds ?? 2 * 60 * 60;
  let now = new Date();
  let fuel = 10_000_000n;

  const relationships = new Map<string, RelationshipStatus>();
  for (const id of options.ids ?? [1n, 2n]) {
    relationships.set(id.toString(), {
      id,
      live: true,
      reason: "Live",
      state: "Active",
      owner: DEV_OWNER,
      renewer: DEV_RENEWER,
      agent: DEV_AGENT,
      shop: DEV_SHOP,
      facilitator: null,
      shopDomainHash: "a".repeat(64),
      policyHash: "b".repeat(64),
      consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      tokenId: "CCD",
      decimals: 6,
      cap: 60_000_000n,
      spentThisPeriod: 0n,
      remaining: 60_000_000n,
      periodStart: now,
      periodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      leaseExpiry: new Date(now.getTime() + leaseSeconds * 1000),
      now,
      settledCount: 0n,
      totalSettled: 0n,
    });
  }

  function patch(id: bigint, changes: Partial<RelationshipStatus>): void {
    const key = id.toString();
    const current = relationships.get(key);
    if (current === undefined) return;
    relationships.set(key, { ...current, ...changes });
  }

  return {
    deps: {
      async status(id) {
        const found = relationships.get(id.toString());
        if (found === undefined) return null;
        // The contract stamps every answer with the block time.
        return { ...found, now };
      },
      async renew(id, seconds) {
        const found = relationships.get(id.toString());
        if (found === undefined) throw new Error(`relationship ${id} not found`);
        if (found.state !== "Active") throw new Error(`relationship ${id} is ${found.state}`);
        // A renewal costs fuel, like the real one.
        fuel -= 500_000n;
        patch(id, { leaseExpiry: new Date(now.getTime() + seconds * 1000) });
        return { transactionHash: `dev-${id}-${now.getTime()}` };
      },
      async balance() {
        return fuel;
      },
      now: () => now,
    },
    advance(seconds) {
      now = new Date(now.getTime() + seconds * 1000);
    },
    revoke(id) {
      patch(id, { state: "Revoked", live: false, reason: "RevokedByOwner" });
    },
    setRenewer(id, renewer) {
      patch(id, { renewer });
    },
    spend(id, amount) {
      const found = relationships.get(id.toString());
      if (found === undefined) return;
      const spent = found.spentThisPeriod + amount;
      patch(id, {
        spentThisPeriod: spent,
        remaining: found.cap > spent ? found.cap - spent : 0n,
      });
    },
    drain(microCcd) {
      fuel = microCcd;
    },
    leaseExpiryOf(id) {
      const found = relationships.get(id.toString());
      if (found === undefined) throw new Error(`relationship ${id} not found`);
      return found.leaseExpiry;
    },
  };
}
