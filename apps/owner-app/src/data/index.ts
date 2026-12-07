import { useMemo } from "react";
import type { WalletState } from "../chain/wallet-state.js";
import { type AppConfig, readConfig } from "../chain/config.js";
import { useChainStore } from "./chain-store.js";
import { type DemoStore, type Pending, type Relationship, useDemoStore } from "./store.js";

/**
 * # One interface, two sources
 *
 * The screens do not know whether they are looking at a contract or at a
 * variable, and they should not: every screen reads `RelationshipStatus`, which
 * is the shape the contract's own `resolve` view returns.
 *
 * What the screens *do* know is **which source is live**, because the app says
 * so on every page. A demo that silently invents data is how a project ends up
 * claiming something it cannot do, and this one's entire argument is that the
 * enforcement is real and outside the agent.
 */

export interface Store {
  readonly relationships: readonly Relationship[];
  readonly now: Date;
  readonly source: "demo" | "chain";
  /** `"<index>,<subindex>"`, or undefined when there is no contract behind this. */
  readonly contractAddress?: string | undefined;
  /** Why we are on the demo store, when we are. Empty on chain. */
  readonly sourceNote: string;
  readonly wallet: WalletState;
  readonly pending: Pending;
  readonly loading: boolean;
  /** Real chain data, no wallet connected, nothing here can be acted on yet. */
  readonly readOnly: boolean;
  /** Whose relationships are on screen. */
  readonly viewing: string | null;
  /** A transport failure. Never "no relationships" — those are not the same. */
  readonly error: string | null;
  connect(): void;
  revoke(id: bigint): void;
  renew(id: bigint): void;
  /**
   * `null` when this source cannot create one.
   *
   * On chain that is the honest answer today: `create` carries a consent anchor
   * and a policy hash, and until setup runs Verify & Access there is nothing
   * truthful to anchor. See docs/01-findings.md #6. The demo store creates
   * freely, and says it is the demo store.
   */
  create(draft: Parameters<DemoStore["create"]>[0]): bigint | null;
  refresh(): void;
  explorerInstance(): string | null;
  explorerTransaction(hash: string): string | null;
}

export function useStore(): Store {
  const config = useMemo<AppConfig>(
    () => readConfig(import.meta.env as Record<string, string | undefined>),
    [],
  );
  // Both hooks run on every render. React requires it, and it costs nothing:
  // the idle one holds a few seed objects and a one-second timer.
  const demo = useDemoStore();
  const chain = useChainStore(
    useMemo(
      () =>
        config.kind === "chain"
          ? config
          : // A parked configuration for the hook to hold while the demo store
            // is the one on screen. Nothing reads from it: `useChainStore` only
            // fetches once a wallet account exists, and in demo mode nothing
            // ever calls `connect`.
            {
              kind: "chain" as const,
              contractIndex: 0n,
              contractSubindex: 0n,
              grpcHost: "localhost",
              grpcPort: 20000,
              network: "testnet" as const,
              explorer: "https://ccdexplorer.io/testnet",
              viewOwner: null,
            },
      [config],
    ),
  );

  return useMemo<Store>(() => {
    if (config.kind === "chain") {
      return {
        relationships: chain.relationships,
        now: chain.now,
        source: "chain",
        contractAddress: `${config.contractIndex},${config.contractSubindex}`,
        sourceNote: "",
        wallet: chain.wallet,
        pending: chain.pending,
        loading: chain.loading,
        readOnly: chain.readOnly,
        viewing: chain.viewing,
        error: chain.error,
        connect: chain.connect,
        revoke: chain.revoke,
        renew: chain.renew,
        create: () => null,
        refresh: chain.refresh,
        explorerInstance: () => chain.explorerInstance(),
        explorerTransaction: (hash) => chain.explorerTransaction(hash),
      };
    }
    return {
      relationships: demo.relationships,
      now: demo.now,
      source: "demo",
      sourceNote: config.reason,
      wallet: { kind: "unknown" },
      pending: { kind: "idle" },
      loading: false,
      readOnly: false,
      viewing: null,
      error: null,
      connect: () => {},
      revoke: demo.revoke,
      renew: demo.renew,
      create: demo.create,
      refresh: () => {},
      explorerInstance: () => null,
      explorerTransaction: () => null,
    };
  }, [config, chain, demo]);
}

export type { Pending, Relationship } from "./store.js";
