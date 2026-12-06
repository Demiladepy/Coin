import { describe, expect, it } from "vitest";
import {
  DEFAULT_GRPC,
  MAINNET_GENESIS,
  TESTNET_GENESIS,
  chainMatches,
  explorerInstance,
  explorerTransaction,
  networkWords,
  parseContractAddress,
  parseGrpc,
  readConfig,
} from "../src/chain/config.js";
import {
  type WalletState,
  accountWords,
  isRejection,
  readError,
  walletAdvice,
} from "../src/chain/wallet-state.js";
import { MODULE_SCHEMA_BYTE_LENGTH, moduleSchemaBytes } from "../src/chain/schema.js";

const CHAIN = {
  kind: "chain" as const,
  contractIndex: 1234n,
  contractSubindex: 0n,
  grpcHost: "grpc.testnet.concordium.com",
  grpcPort: 20000,
  network: "testnet" as const,
  explorer: "https://ccdexplorer.io/testnet",
              viewOwner: null,
};

describe("parseContractAddress", () => {
  it("reads <index>,<subindex>", () => {
    expect(parseContractAddress("1234,0")).toEqual({ index: 1234n, subindex: 0n });
    expect(parseContractAddress(" 10082 , 1 ")).toEqual({ index: 10082n, subindex: 1n });
  });

  it("refuses anything else rather than guessing", () => {
    for (const bad of ["", "1234", "1234,", "a,b", "1234,0,0", "-1,0", "1234;0"]) {
      expect(parseContractAddress(bad)).toBeNull();
    }
  });

  it("handles an index past Number.MAX_SAFE_INTEGER", () => {
    const huge = "9007199254740993";
    expect(parseContractAddress(`${huge},0`)?.index).toBe(BigInt(huge));
  });
});

describe("parseGrpc", () => {
  it("reads host and port", () => {
    expect(parseGrpc("grpc.testnet.concordium.com:20000")).toEqual({
      host: "grpc.testnet.concordium.com",
      port: 20000,
    });
  });

  it("tolerates a scheme and a trailing slash", () => {
    expect(parseGrpc("https://node.example:443/")).toEqual({ host: "node.example", port: 443 });
  });

  /**
   * A bare host would have to be given a default port, and a wrong port is a
   * connection that hangs. A hang during a demo is indistinguishable from a bug
   * in the thing being demonstrated.
   */
  it("refuses a bare host rather than defaulting its port", () => {
    expect(parseGrpc("grpc.testnet.concordium.com")).toBeNull();
  });

  it("refuses an impossible port", () => {
    expect(parseGrpc("host:0")).toBeNull();
    expect(parseGrpc("host:70000")).toBeNull();
  });
});

describe("readConfig", () => {
  it("falls back to the demo store, with a reason, when no contract is set", () => {
    const config = readConfig({});
    expect(config.kind).toBe("demo");
    if (config.kind !== "demo") return;
    expect(config.reason).toContain("VITE_COIN_CONTRACT");
  });

  /**
   * A misconfigured app that still renders beats a blank page: the owner sees
   * the demo and a line saying why, instead of a white screen and a console
   * error nobody is watching during a presentation.
   */
  it("falls back rather than throwing on a malformed contract", () => {
    const config = readConfig({ VITE_COIN_CONTRACT: "nonsense" });
    expect(config.kind).toBe("demo");
    if (config.kind !== "demo") return;
    expect(config.reason).toContain("nonsense");
  });

  it("falls back on a malformed gRPC address", () => {
    const config = readConfig({ VITE_COIN_CONTRACT: "1,0", VITE_CONCORDIUM_GRPC: "no-port" });
    expect(config.kind).toBe("demo");
  });

  it("goes on chain with a contract, defaulting the node and the network", () => {
    const config = readConfig({ VITE_COIN_CONTRACT: "1234,0" });
    expect(config).toMatchObject({
      kind: "chain",
      contractIndex: 1234n,
      contractSubindex: 0n,
      grpcHost: DEFAULT_GRPC.split(":")[0],
      grpcPort: 20000,
      network: "testnet",
    });
  });

  it("takes mainnet only when asked for it exactly", () => {
    expect(readConfig({ VITE_COIN_CONTRACT: "1,0", VITE_COIN_NETWORK: "mainnet" })).toMatchObject({
      network: "mainnet",
      explorer: "https://ccdexplorer.io/mainnet",
    });
    // Anything else is testnet. Defaulting an unknown value to mainnet would
    // put a typo on the network where transactions cost real money.
    expect(readConfig({ VITE_COIN_CONTRACT: "1,0", VITE_COIN_NETWORK: "Mainnet " })).toMatchObject({
      network: "testnet",
    });
  });
});

describe("chainMatches", () => {
  it("accepts the testnet genesis the wallet reports", () => {
    expect(chainMatches(CHAIN, `${TESTNET_GENESIS}3809612cb13d000d5c2e00e85f50f796`)).toBe(true);
    expect(chainMatches(CHAIN, TESTNET_GENESIS.toUpperCase())).toBe(true);
  });

  /**
   * The check that stops a revoke being signed against the wrong chain — a
   * transaction that costs real money and does nothing we expect.
   */
  it("refuses mainnet when configured for testnet", () => {
    expect(chainMatches(CHAIN, MAINNET_GENESIS)).toBe(false);
  });

  it("refuses an unknown chain rather than assuming the right one", () => {
    expect(chainMatches(CHAIN, undefined)).toBe(false);
    expect(chainMatches(CHAIN, "")).toBe(false);
  });
});

describe("explorer links", () => {
  it("points at the instance and the transaction", () => {
    expect(explorerInstance(CHAIN)).toBe("https://ccdexplorer.io/testnet/instance/1234/0");
    expect(explorerTransaction(CHAIN, "abc123")).toBe(
      "https://ccdexplorer.io/testnet/transaction/abc123",
    );
  });

  it("says 'no chain' for the demo store", () => {
    expect(networkWords({ kind: "demo", reason: "x" })).toBe("no chain");
    expect(networkWords(CHAIN)).toBe("testnet");
  });
});

describe("wallet states", () => {
  const cases: ReadonlyArray<[WalletState, RegExp | null]> = [
    [{ kind: "unknown" }, null],
    [{ kind: "absent" }, /not installed/i],
    [{ kind: "available" }, /connect/i],
    [{ kind: "connected", account: "a", genesis: "g" }, null],
    [{ kind: "wrong-chain", account: "a", genesis: "g", wanted: "testnet" }, /switch it to testnet/i],
    [{ kind: "failed", error: "the node is on fire" }, /on fire/],
  ];

  it("has something true to say for every state a person can be in", () => {
    for (const [state, expected] of cases) {
      const advice = walletAdvice(state);
      if (expected === null) expect(advice).toBe("");
      else expect(advice).toMatch(expected);
    }
  });

  it("shortens an account the way the rest of the app does", () => {
    expect(accountWords({ kind: "connected", account: "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN", genesis: "" })).toBe(
      "3kBx2h…9UuN",
    );
    expect(accountWords({ kind: "connected", account: "short", genesis: "" })).toBe("short");
    expect(accountWords({ kind: "absent" })).toBeNull();
  });
});

describe("wallet errors", () => {
  /** The wallet throws a bare string for a rejection, which would otherwise
   *  surface as "[object Object]" at the worst possible moment. */
  it("reads a bare string, an Error, and neither", () => {
    expect(readError("User rejected")).toBe("User rejected");
    expect(readError(new Error("boom"))).toBe("boom");
    expect(readError({})).toMatch(/without saying why/);
    expect(readError(new Error(""))).toMatch(/without saying why/);
  });

  it("tells a refusal apart from a failure, so we do not scold the owner", () => {
    expect(isRejection("User rejected the request")).toBe(true);
    expect(isRejection("Request was cancelled")).toBe(true);
    expect(isRejection(new Error("the node is unreachable"))).toBe(false);
  });
});

describe("the inlined schema", () => {
  it("decodes to exactly the bytes cargo-concordium emitted", () => {
    expect(moduleSchemaBytes().byteLength).toBe(MODULE_SCHEMA_BYTE_LENGTH);
  });

  it("starts with the schema version marker", () => {
    // `//8D` base64 is ff ff 03: the V3 module-schema magic.
    expect(new Uint8Array(moduleSchemaBytes()).slice(0, 3)).toEqual(
      new Uint8Array([0xff, 0xff, 0x03]),
    );
  });
});
