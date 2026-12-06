import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WalletApi } from "@concordium/browser-wallet-api-helpers";
import type { RelationshipStatus } from "@coin/authority/browser";
import type { ChainConfig } from "../chain/config.js";
import { explorerInstance, explorerTransaction } from "../chain/config.js";
import type { ChainSource } from "../chain/source.js";
import { type WalletState, isRejection, readError } from "../chain/wallet-state.js";
import { domainFor, loadDomainNames } from "../chain/domains.js";
import type { Pending, Relationship } from "./store.js";

/**
 * # The dashboard, on the real contract
 *
 * Reads poll; writes go through the wallet and are not believed until the chain
 * finalizes them. That second half is the part worth being strict about: an app
 * that shows "Stopped" when a dialog closed has told the owner their agent is
 * stopped when it may still be spending.
 *
 * So every write runs: sign → finalize → **re-read** → render. The screen's
 * state always comes from the contract, never from what we asked for.
 */

/** Re-read this often. Fast enough to see a lease lapse, cheap enough to leave on. */
const POLL_MS = 6_000;

export interface ChainStore {
  readonly relationships: readonly Relationship[];
  readonly now: Date;
  readonly wallet: WalletState;
  readonly pending: Pending;
  readonly loading: boolean;
  /**
   * Reading real chain data for a configured owner, with no wallet connected.
   *
   * Everything on screen is true. Nothing on screen can be acted on until a
   * wallet signs, and the app says so rather than offering buttons that fail.
   */
  readonly readOnly: boolean;
  /** The account whose relationships are on screen, read-only or not. */
  readonly viewing: string | null;
  /** A transport failure. Never "no relationships" — those are different. */
  readonly error: string | null;
  connect(): void;
  revoke(id: bigint): void;
  renew(id: bigint): void;
  refresh(): void;
  explorerTransaction(hash: string): string;
  explorerInstance(): string;
}

export function useChainStore(config: ChainConfig): ChainStore {
  const api = useRef<WalletApi | null>(null);
  const sourceRef = useRef<ChainSource | null>(null);

  /**
   * Build the chain source, loading the Concordium SDK the first time.
   *
   * Lazy because the SDK is roughly a megabyte and the demo store needs none
   * of it. Nothing here runs until a wallet account exists, so in demo mode the
   * import never happens at all.
   */
  const getSource = useCallback(async (): Promise<ChainSource> => {
    if (sourceRef.current === null) {
      const { ChainSource: Ctor } = await import("../chain/runtime.js");
      sourceRef.current = new Ctor(config);
    }
    return sourceRef.current;
  }, [config]);

  const [wallet, setWallet] = useState<WalletState>({ kind: "unknown" });
  const [statuses, setStatuses] = useState<readonly RelationshipStatus[]>([]);
  const [now, setNow] = useState(() => new Date());
  const [pending, setPending] = useState<Pending>({ kind: "idle" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Look for the wallet without asking for anything. Detection is not
  // connection: an app that wants a key before it has shown you anything is an
  // app you close.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { detect } = await import("../chain/runtime.js");
      const found = await detect();
      if (cancelled) return;
      api.current = found;
      setWallet(found === null ? { kind: "absent" } : { kind: "available" });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // One second, so a lease visibly drains. Lapsing is computed, not stored —
  // the contract derives it from block time, and so does this.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const account = wallet.kind === "connected" ? wallet.account : null;
  // Who we are *reading*. Signing still requires `account`; this is only the
  // address whose relationships are on screen.
  const viewing = account ?? config.viewOwner ?? null;
  const readOnly = account === null && viewing !== null;

  const load = useCallback(
    async (owner: string) => {
      setLoading(true);
      try {
        await loadDomainNames();
        const next = await (await getSource()).load(owner);
        setStatuses(next);
        setError(null);
      } catch (cause) {
        // A failed read leaves the last good answer on screen and says so.
        // Blanking the dashboard would make an unreachable node look exactly
        // like an owner who has no agents.
        setError(`Could not read the contract: ${readError(cause)}`);
      } finally {
        setLoading(false);
      }
    },
    [getSource],
  );

  useEffect(() => {
    if (viewing === null) return;
    void load(viewing);
    const timer = window.setInterval(() => void load(viewing), POLL_MS);
    return () => window.clearInterval(timer);
  }, [viewing, load]);

  const connect = useCallback(() => {
    void (async () => {
      const { connect: connectWallet, detect } = await import("../chain/runtime.js");
      let current = api.current;
      if (current === null) {
        current = await detect();
        api.current = current;
      }
      if (current === null) {
        setWallet({ kind: "absent" });
        return;
      }
      setWallet(await connectWallet(current, config));
    })();
  }, [config]);

  /**
   * Sign, wait for finality, then re-read.
   *
   * The re-read is not belt and braces. `awaitFinalization` returning `false`
   * only means we stopped waiting, and a finalized transaction can still have
   * been rejected by the contract. The relationship itself is the only thing
   * that settles what happened, so it is what we ask.
   */
  const write = useCallback(
    (what: string, run: (wallet: WalletApi, account: string) => Promise<string>) => {
      void (async () => {
        const current = api.current;
        if (current === null || account === null) {
          setPending({ kind: "failed", what, error: "Connect your wallet first." });
          return;
        }
        setPending({ kind: "signing", what });
        let hash: string;
        try {
          hash = await run(current, account);
        } catch (cause) {
          setPending(
            isRejection(cause)
              ? { kind: "idle" } // They said no. That is not an error to report back at them.
              : { kind: "failed", what, error: readError(cause) },
          );
          return;
        }

        setPending({ kind: "finalizing", what, hash });
        try {
          await (await getSource()).awaitFinalization(hash);
        } catch {
          // Fall through to the re-read, which is the authority either way.
        }
        await load(account);
        setPending({ kind: "done", what, hash });
      })();
    },
    [account, getSource, load],
  );

  const revoke = useCallback(
    (id: bigint) => {
      write("Stopping this agent", async (w, a) => (await getSource()).revoke(w, a, id));
    },
    [getSource, write],
  );

  const renew = useCallback(
    (id: bigint) => {
      const found = statuses.find((s) => s.id === id);
      const leaseSeconds = found === undefined ? 24 * 60 * 60 : leaseLength(found);
      write("Renewing", async (w, a) => (await getSource()).renew(w, a, id, leaseSeconds));
    },
    [getSource, statuses, write],
  );

  const refresh = useCallback(() => {
    if (viewing !== null) void load(viewing);
  }, [viewing, load]);

  const relationships = useMemo(
    () => statuses.map((status) => toRelationship(status, now)),
    [statuses, now],
  );

  return {
    relationships,
    now,
    wallet,
    pending,
    loading,
    readOnly,
    viewing,
    error,
    connect,
    revoke,
    renew,
    refresh,
    // Pure string building from configuration, so a contract link never pulls
    // the SDK across the dynamic-import boundary.
    explorerTransaction: (hash) => explorerTransaction(config, hash),
    explorerInstance: () => explorerInstance(config),
  };
}

/**
 * The lease the terms grant, which is what a renewal restores.
 *
 * The contract stores the expiry, not the length, so the length has to come
 * from somewhere. Until the app reads the terms document it uses the window
 * between period start and lease expiry as the best available estimate, capped
 * at the contract's own maximum so a renewal can never be refused for asking
 * too much.
 */
function leaseLength(status: RelationshipStatus): number {
  const MAX = 7 * 24 * 60 * 60;
  const seconds = Math.round((status.leaseExpiry.getTime() - status.periodStart.getTime()) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return 24 * 60 * 60;
  return Math.min(seconds, MAX);
}

/**
 * A contract status, as the screens want it.
 *
 * The three fields the contract does not hold — the shop's domain, the shop's
 * name, the agent's name — are presentation, and the contract stores only a
 * hash of the domain on purpose. Until the app loads the terms document they
 * are shown as what they honestly are: a hash, shortened.
 */
function toRelationship(status: RelationshipStatus, now: Date): Relationship {
  const lapsed =
    status.state === "Active" && status.live && status.leaseExpiry.getTime() <= now.getTime();
  return {
    status: lapsed
      ? { ...status, live: false, reason: "LeaseExpired", now }
      : { ...status, now },
    leaseSeconds: leaseLength(status),
    // A known domain is shown by name; an unknown one stays a hash, because a
    // made-up label would be worse than an honest hash. See chain/domains.ts.
    shopDomain: domainFor(status.shopDomainHash) ?? shortHash(status.shopDomainHash),
    shopName: domainFor(status.shopDomainHash) ?? shortHash(status.shopDomainHash),
    agentName: "your agent",
    categories: [],
  };
}

function shortHash(hash: string): string {
  return hash.length <= 12 ? hash : `${hash.slice(0, 8)}…`;
}
