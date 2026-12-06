/**
 * # Where the app gets its relationships
 *
 * Two sources, chosen by configuration, never by a toggle in the UI:
 *
 * - **demo** — the in-memory store. What a fresh clone runs, so `pnpm dev`
 *   works with no chain, no wallet and no contract.
 * - **chain** — the deployed contract, read over gRPC-web, written through the
 *   Concordium browser wallet.
 *
 * The app says which one it is on, always and plainly. A demo that silently
 * invents data is how a project ends up claiming something it cannot do, and
 * this one's whole argument is that the enforcement is real.
 */

/** Concordium's own testnet gRPC-web node. Chain methods only. */
export const DEFAULT_GRPC = "grpc.testnet.concordium.com:20000";

/** First 32 hex of the testnet genesis hash, as x402 and CCDExplorer use it. */
export const TESTNET_GENESIS = "4221332d34e1694168c2a0c0b3fd0f27";
export const MAINNET_GENESIS = "9dd9ca4d19e9393877d2c44b70f89acb";

export interface ChainConfig {
  readonly kind: "chain";
  readonly contractIndex: bigint;
  readonly contractSubindex: bigint;
  readonly grpcHost: string;
  readonly grpcPort: number;
  readonly network: "testnet" | "mainnet";
  readonly explorer: string;
  /**
   * An owner account to read without a wallet.
   *
   * Signing needs a wallet; reading does not. A judge opening the deployed app
   * has no Concordium wallet and would otherwise see an empty dashboard and
   * have no way to tell an empty contract from an un-connected one. With this
   * set the app shows that owner's real relationships straight away, read-only,
   * and says on screen that it is doing so.
   */
  readonly viewOwner: string | null;
}

export interface DemoConfig {
  readonly kind: "demo";
  /** Why we are not on chain, in words the owner could read. */
  readonly reason: string;
}

export type AppConfig = ChainConfig | DemoConfig;

/** The subset of `import.meta.env` this reads, so it can be tested. */
export interface RawEnv {
  readonly VITE_COIN_CONTRACT?: string | undefined;
  readonly VITE_CONCORDIUM_GRPC?: string | undefined;
  readonly VITE_COIN_NETWORK?: string | undefined;
  readonly VITE_COIN_VIEW_OWNER?: string | undefined;
}

/**
 * Read the configuration, falling back to the demo store rather than throwing.
 *
 * A misconfigured app that still renders is worth more than a blank page: the
 * owner sees the demo and a line saying why, instead of a white screen and a
 * console error nobody is looking at during a presentation.
 */
export function readConfig(env: RawEnv): AppConfig {
  const contract = (env.VITE_COIN_CONTRACT ?? "").trim();
  if (contract === "") {
    return { kind: "demo", reason: "VITE_COIN_CONTRACT is not set" };
  }

  const parsed = parseContractAddress(contract);
  if (parsed === null) {
    return {
      kind: "demo",
      reason: `VITE_COIN_CONTRACT should be "<index>,<subindex>", got "${contract}"`,
    };
  }

  const grpc = parseGrpc((env.VITE_CONCORDIUM_GRPC ?? "").trim() || DEFAULT_GRPC);
  if (grpc === null) {
    return {
      kind: "demo",
      reason: `VITE_CONCORDIUM_GRPC should be "<host>:<port>", got "${String(env.VITE_CONCORDIUM_GRPC)}"`,
    };
  }

  const network = (env.VITE_COIN_NETWORK ?? "testnet").trim() === "mainnet" ? "mainnet" : "testnet";

  return {
    kind: "chain",
    contractIndex: parsed.index,
    contractSubindex: parsed.subindex,
    grpcHost: grpc.host,
    grpcPort: grpc.port,
    network,
    explorer: `https://ccdexplorer.io/${network}`,
    viewOwner: (env.VITE_COIN_VIEW_OWNER ?? "").trim() || null,
  };
}

/** `"1234,0"` → `{ index: 1234n, subindex: 0n }`. `null` when it is not that. */
export function parseContractAddress(
  text: string,
): { readonly index: bigint; readonly subindex: bigint } | null {
  const match = /^(\d+)\s*,\s*(\d+)$/.exec(text.trim());
  if (match === null) return null;
  try {
    return { index: BigInt(match[1] ?? ""), subindex: BigInt(match[2] ?? "") };
  } catch {
    return null;
  }
}

/**
 * `"host:port"` → its parts.
 *
 * A bare host is rejected rather than defaulted: a wrong port is a connection
 * that hangs, and a hang during a demo is indistinguishable from a bug in the
 * thing being demonstrated.
 */
export function parseGrpc(text: string): { readonly host: string; readonly port: number } | null {
  const match = /^(?:(?:https?|grpc):\/\/)?([^:/\s]+):(\d{1,5})\/?$/.exec(text.trim());
  if (match === null) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host: match[1] ?? "", port };
}

/**
 * Whether the chain the wallet is on is the chain the app is configured for.
 *
 * The wallet reports a genesis hash. Signing a revoke against mainnet while
 * believing it is testnet would be a transaction that costs real money and
 * does nothing we expect, so this is checked before the first write rather
 * than discovered afterwards.
 */
export function chainMatches(config: ChainConfig, walletGenesis: string | undefined): boolean {
  if (walletGenesis === undefined || walletGenesis === "") return false;
  const expected = config.network === "mainnet" ? MAINNET_GENESIS : TESTNET_GENESIS;
  return walletGenesis.toLowerCase().startsWith(expected);
}

/**
 * CCDExplorer links, built from configuration alone.
 *
 * Deliberately not methods on `ChainSource`: the source pulls in the whole
 * Concordium SDK, and a link is a string. Keeping these here is what lets the
 * app show the contract without loading a megabyte to do it.
 */
export function explorerInstance(config: ChainConfig): string {
  return `${config.explorer}/instance/${config.contractIndex}/${config.contractSubindex}`;
}

export function explorerTransaction(config: ChainConfig, hash: string): string {
  return `${config.explorer}/transaction/${hash}`;
}

export function networkWords(config: AppConfig): string {
  return config.kind === "demo" ? "no chain" : config.network;
}
