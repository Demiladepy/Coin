import { useCallback, useEffect, useMemo, useState } from "react";
import type { RelationshipReason, RelationshipState, RelationshipStatus } from "@coin/authority/browser";

/**
 * Relationships, held in memory.
 *
 * This stands in for the contract until the testnet deployment and wallet are
 * wired. It is deliberately the *only* file in the app that invents data: every
 * screen reads `RelationshipStatus`, the same shape the contract's `resolve` and
 * `status` views return, so swapping this for the real client changes nothing
 * above it.
 */

export interface Relationship {
  readonly status: RelationshipStatus;
  /** The lease the terms grant, which is the rim's full scale. */
  readonly leaseSeconds: number;
  readonly shopDomain: string;
  readonly shopName: string;
  readonly agentName: string;
  readonly categories: readonly string[];
}

const OWNER = "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3";

function at(offsetSeconds: number): Date {
  return new Date(Date.now() + offsetSeconds * 1000);
}

interface Seed {
  id: bigint;
  agent: string;
  shop: string;
  shopDomain: string;
  shopName: string;
  agentName: string;
  tokenId: string;
  decimals: number;
  cap: bigint;
  spent: bigint;
  periodSeconds: number;
  leaseSeconds: number;
  leaseIn: number;
  state: RelationshipState;
  reason: RelationshipReason;
  live: boolean;
  settledCount: bigint;
  categories: readonly string[];
}

function build(seed: Seed): Relationship {
  return {
    leaseSeconds: seed.leaseSeconds,
    shopDomain: seed.shopDomain,
    shopName: seed.shopName,
    agentName: seed.agentName,
    categories: seed.categories,
    status: {
      id: seed.id,
      live: seed.live,
      reason: seed.reason,
      state: seed.state,
      owner: OWNER,
      renewer: null,
      agent: seed.agent,
      shop: seed.shop,
      facilitator: null,
      shopDomainHash: "b".repeat(64),
      policyHash: "7f3a9c1e5d84b20f6a1c93e7d5802bb4ac16e9f380d7512c6b4ea9d03f815c2e",
      consentAnchor: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      tokenId: seed.tokenId,
      decimals: seed.decimals,
      cap: seed.cap,
      spentThisPeriod: seed.spent,
      remaining: seed.cap - seed.spent,
      periodStart: at(-11 * 24 * 3600),
      periodEnd: at(seed.periodSeconds - 11 * 24 * 3600),
      leaseExpiry: at(seed.leaseIn),
      now: new Date(),
      settledCount: seed.settledCount,
      totalSettled: seed.spent,
    },
  };
}

const SEEDS: Seed[] = [
  {
    id: 7n,
    agent: "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN",
    shop: "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW",
    shopDomain: "vinoteca.example",
    shopName: "Vinoteca",
    agentName: "Weekly shop",
    tokenId: "EURR",
    decimals: 2,
    cap: 6_000n,
    spent: 1_800n,
    periodSeconds: 30 * 24 * 3600,
    leaseSeconds: 24 * 3600,
    leaseIn: 20 * 3600,
    state: "Active",
    reason: "Live",
    live: true,
    settledCount: 3n,
    categories: ["groceries", "wine"],
  },
  {
    // The second relationship from the demo: a five-minute lease, so the rim
    // runs out on camera while nobody does anything.
    id: 8n,
    agent: "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN",
    shop: "4Qd5qTJ9ZvRj7Y4oVnK2hXc8fWbA3mLpS6tNxE1uGyHrD2kVmP",
    shopDomain: "panaderia.example",
    shopName: "Panadería",
    agentName: "Bread run",
    tokenId: "EURR",
    decimals: 2,
    cap: 1_500n,
    spent: 450n,
    periodSeconds: 7 * 24 * 3600,
    leaseSeconds: 5 * 60,
    leaseIn: 4 * 60 + 40,
    state: "Active",
    reason: "Live",
    live: true,
    settledCount: 1n,
    categories: ["groceries"],
  },
  {
    id: 6n,
    agent: "3zRk8nQp2WvYmL5tXc9hBdF4sJ7aEuN1oKgTyHrVxZ3bMwQpS6",
    shop: "4TbnK9xWq2mVzR7cYd4hJ8fLpA3sGuE6tNyX1oMrZvD5kQwBmP",
    shopDomain: "ferreteria.example",
    shopName: "Ferretería",
    agentName: "Workshop supplies",
    tokenId: "EURR",
    decimals: 2,
    cap: 25_000n,
    spent: 24_100n,
    periodSeconds: 30 * 24 * 3600,
    leaseSeconds: 3 * 24 * 3600,
    leaseIn: 90 * 60,
    state: "Active",
    reason: "Live",
    live: true,
    settledCount: 11n,
    categories: ["tools", "hardware"],
  },
  {
    id: 5n,
    agent: "3mWq7xKp4ZvRn9Yt2cJd6hBfL8sA1uGeN5oTyXrHzV3bMkQpS7",
    shop: "4RcpM8wXq3nVzT6cYe5hK9fLqB4sHuF7tNzY2oNsZwE6kRxCmQ",
    shopDomain: "libreria.example",
    shopName: "Librería",
    agentName: "Reading list",
    tokenId: "EURR",
    decimals: 2,
    cap: 4_000n,
    spent: 1_250n,
    periodSeconds: 30 * 24 * 3600,
    leaseSeconds: 24 * 3600,
    // While Pending this is the shop's deadline to accept, not a lease.
    leaseIn: 40 * 60,
    state: "Pending",
    reason: "AwaitingShop",
    live: false,
    settledCount: 0n,
    categories: ["books"],
  },
];

/**
 * What a write is doing right now.
 *
 * The demo store goes straight to `done`, because nothing has to be signed or
 * finalized. The chain store passes through `signing` and `finalizing`, and the
 * screens render the same states for both — so the demo rehearses the real
 * flow's shape instead of pretending writes are instant.
 */
export type Pending =
  | { readonly kind: "idle" }
  /** Waiting for the owner at their wallet. */
  | { readonly kind: "signing"; readonly what: string }
  /** Signed and submitted; waiting for the chain. */
  | { readonly kind: "finalizing"; readonly what: string; readonly hash: string }
  | { readonly kind: "done"; readonly what: string; readonly hash: string | null }
  | { readonly kind: "failed"; readonly what: string; readonly error: string };

export interface DemoStore {
  readonly relationships: readonly Relationship[];
  readonly now: Date;
  /** The owner taps Stop. Terminal: nothing brings it back. */
  revoke(id: bigint): void;
  /** Push the lease back out to its full length. */
  renew(id: bigint): void;
  /** A new relationship, waiting for the shop to accept. */
  create(draft: {
    shopDomain: string;
    shopName: string;
    shopAccount: string;
    agentAccount: string;
    agentName: string;
    capBaseUnits: bigint;
    decimals: number;
    tokenId: string;
    periodSeconds: number;
    leaseSeconds: number;
    categories: readonly string[];
  }): bigint;
}

export function useDemoStore(): DemoStore {
  const [relationships, setRelationships] = useState<readonly Relationship[]>(() => SEEDS.map(build));
  const [now, setNow] = useState(() => new Date());
  const [nextId, setNextId] = useState(9n);

  // One second is the right beat: the five-minute lease has to visibly drain,
  // and nothing here is expensive enough to need a slower tick.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // A lapsed lease is not a stored state change — the contract computes it from
  // block time — so it is computed here too, from the same inputs.
  const withLapsed = useMemo(
    () =>
      relationships.map((r) => {
        if (r.status.state !== "Active" || !r.status.live) return withNow(r, now);
        if (r.status.leaseExpiry.getTime() > now.getTime()) return withNow(r, now);
        return {
          ...r,
          status: { ...r.status, live: false, reason: "LeaseExpired" as RelationshipReason, now },
        };
      }),
    [relationships, now],
  );

  const revoke = useCallback((id: bigint) => {
    setRelationships((current) =>
      current.map((r) =>
        r.status.id === id
          ? {
              ...r,
              status: {
                ...r.status,
                live: false,
                state: "Revoked" as RelationshipState,
                reason: "RevokedByOwner" as RelationshipReason,
              },
            }
          : r,
      ),
    );
  }, []);

  const renew = useCallback((id: bigint) => {
    setRelationships((current) =>
      current.map((r) =>
        r.status.id === id && (r.status.state === "Active" || r.status.state === "Pending")
          ? {
              ...r,
              status: {
                ...r.status,
                live: r.status.state === "Active",
                reason: r.status.state === "Active" ? ("Live" as RelationshipReason) : r.status.reason,
                leaseExpiry: new Date(Date.now() + r.leaseSeconds * 1000),
              },
            }
          : r,
      ),
    );
  }, []);

  const create = useCallback<DemoStore["create"]>(
    (draft) => {
      const id = nextId;
      setNextId((n) => n + 1n);
      setRelationships((current) => [
        build({
          id,
          agent: draft.agentAccount,
          shop: draft.shopAccount,
          shopDomain: draft.shopDomain,
          shopName: draft.shopName,
          agentName: draft.agentName,
          tokenId: draft.tokenId,
          decimals: draft.decimals,
          cap: draft.capBaseUnits,
          spent: 0n,
          periodSeconds: draft.periodSeconds,
          leaseSeconds: draft.leaseSeconds,
          leaseIn: 3600,
          state: "Pending",
          reason: "AwaitingShop",
          live: false,
          settledCount: 0n,
          categories: draft.categories,
        }),
        ...current,
      ]);
      return id;
    },
    [nextId],
  );

  return { relationships: withLapsed, now, revoke, renew, create };
}

function withNow(r: Relationship, now: Date): Relationship {
  return { ...r, status: { ...r.status, now } };
}
