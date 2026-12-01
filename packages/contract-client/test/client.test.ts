import { describe, expect, it } from "vitest";
import { AccountAddress, ContractAddress } from "@concordium/web-sdk";
import { CONTRACT_NAME, CoinContractClient, CoinContractError, parseAccount, parseContractAddress } from "../src/index.js";

/**
 * A real address, derived rather than written down.
 *
 * Concordium account addresses carry a checksum, and the readable-looking
 * strings in the x402 specification's own examples do not pass it — nor did the
 * ones used as fixtures elsewhere in this repo, because those are only ever
 * shape-checked. Anything handed to `AccountAddress.fromBase58` has to be real.
 */
const AGENT = AccountAddress.fromBuffer(new Uint8Array(32).fill(1).buffer).toString();

describe("parseContractAddress", () => {
  it("reads the form that goes in .env", () => {
    const address = parseContractAddress("9001,0");
    expect(ContractAddress.toSerializable(address)).toEqual({ index: "9001", subindex: "0" });
  });

  it("tolerates whitespace around it", () => {
    expect(ContractAddress.toSerializable(parseContractAddress("  9001 , 0 "))).toEqual({
      index: "9001",
      subindex: "0",
    });
  });

  it("handles an index beyond what a double could hold", () => {
    const huge = (2n ** 63n).toString();
    expect(ContractAddress.toSerializable(parseContractAddress(`${huge},0`)).index).toBe(huge);
  });

  it("refuses anything else, with a message that says the right form", () => {
    for (const bad of ["", "9001", "9001;0", "a,b", "9001,0,0", "-1,0", "9001."]) {
      expect(() => parseContractAddress(bad), bad).toThrow(CoinContractError);
    }
    expect(() => parseContractAddress("9001")).toThrow(/index.*subindex/);
  });
});

describe("parseAccount", () => {
  it("reads a base58 account address", () => {
    expect(parseAccount(AGENT).toString()).toBe(AGENT);
  });

  it("trims, because .env values pick up spaces", () => {
    expect(parseAccount(`  ${AGENT}\n`).toString()).toBe(AGENT);
  });

  it("refuses a non-address and names what it was reading", () => {
    expect(() => parseAccount("nope", "shop")).toThrow(CoinContractError);
    expect(() => parseAccount("nope", "shop")).toThrow(/shop address/);
  });
});

describe("the client's shape", () => {
  const config = {
    grpc: {} as never,
    contract: ContractAddress.create(9001n, 0n),
    moduleSchema: new ArrayBuffer(0),
  };

  it("names the contract the module actually defines", () => {
    expect(CONTRACT_NAME).toBe("coin_relationships");
  });

  it("refuses to write without a signer, instead of failing at the node", async () => {
    // A shop that only checks authority holds no key at all, and should find
    // that out here rather than from a transaction error.
    const readOnly = new CoinContractClient(config);
    await expect(readOnly.revoke(7n)).rejects.toThrow(CoinContractError);
    await expect(readOnly.revoke(7n)).rejects.toThrow(/reads only/);
  });

  it("refuses to record a spend without a signer", async () => {
    const readOnly = new CoinContractClient(config);
    await expect(
      readOnly.recordSpend({
        relationshipId: 7n,
        amount: 1_800n,
        policyHash: "a".repeat(64),
        paymentRef: "tx",
        expectedSettledCount: 3n,
      }),
    ).rejects.toThrow(/reads only/);
  });
});
