import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CoinContractError, loadSigner } from "../src/index.js";

const SECRET = "deadbeef".repeat(8);
const outside = mkdtempSync(join(tmpdir(), "coin-keys-"));
const repo = mkdtempSync(join(tmpdir(), "coin-repo-"));

afterAll(() => {
  rmSync(outside, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

function writeExport(dir: string, name: string, overrides: Record<string, unknown> = {}): string {
  const path = join(dir, name);
  writeFileSync(
    path,
    JSON.stringify({
      type: "concordium-browser-wallet-account",
      v: 0,
      environment: "testnet",
      value: {
        accountKeys: { keys: { 0: { keys: { 0: { signKey: SECRET, verifyKey: SECRET } }, threshold: 1 } }, threshold: 1 },
        address: "2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX",
        credentials: { 0: "a".repeat(96) },
      },
      ...overrides,
    }),
    "utf8",
  );
  return path;
}

describe("loadSigner", () => {
  it("loads a wallet export from outside the repository", () => {
    const signer = loadSigner(writeExport(outside, "renewer.export.json"), {
      network: "testnet",
      refuseInside: repo,
    });
    expect(signer.address.address).toBe("2xBpaHottqhwFZURMZW4uZduQvpxNDSy46iXMYs9kceNGaPpZX");
  });

  it("refuses a key file inside the repository, because the repo has to be public", () => {
    const path = writeExport(repo, "oops.export.json");
    expect(() => loadSigner(path, { network: "testnet", refuseInside: repo })).toThrow(
      /inside .*has to be public/s,
    );
  });

  it("refuses a key file nested deeper inside the repository", () => {
    const path = writeExport(repo, "nested.json");
    expect(() => loadSigner(path, { network: "testnet", refuseInside: join(repo, "..") })).toThrow(
      CoinContractError,
    );
  });

  it("refuses a mainnet key when configured for testnet", () => {
    const path = writeExport(outside, "mainnet.json", { environment: "mainnet" });
    expect(() => loadSigner(path, { network: "testnet", refuseInside: repo })).toThrow(
      /mainnet key and this is configured for testnet/,
    );
  });

  it("refuses an account the caller did not expect", () => {
    const path = writeExport(outside, "other.json");
    expect(() =>
      loadSigner(path, { network: "testnet", refuseInside: repo, expectAccount: "2xdTv8awN1BjgYEw8W1BVXVtiEwG2b29U8KoZQqJrDuEqddseE" }),
    ).toThrow(/not the 2xdTv/);
  });

  it("never puts key material in an error message", () => {
    const garbage = join(outside, "garbage.json");
    writeFileSync(garbage, `{"signKey":"${SECRET}" oops`, "utf8");
    let message = "";
    try {
      loadSigner(garbage, { network: "testnet", refuseInside: repo });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("not a Concordium wallet export");
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain("deadbeef");
  });

  it("says which file it could not read, and does not invent a reason", () => {
    expect(() => loadSigner(join(outside, "absent.json"), { network: "testnet", refuseInside: repo })).toThrow(
      /could not read the key file/,
    );
  });
});
