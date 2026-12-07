import {
  AccountAddress,
  type AccountSigner,
  type AccountTransaction,
  type AccountTransactionHeader,
  AccountTransactionType,
  CcdAmount,
  type ConcordiumGRPCClient,
  ContractAddress,
  ContractName,
  Energy,
  EntrypointName,
  ReceiveName,
  ReturnValue,
  TransactionExpiry,
  type TransactionHash,
  type UpdateContractInput,
  deserializeReceiveReturnValue,
  serializeUpdateContractParameters,
  signTransaction,
} from "@concordium/web-sdk";
import type { RelationshipStatus, SpendRecord } from "@coin/authority";
import { decodeStatusResponse } from "./decode.js";
import { CONTRACT_NAME } from "./names.js";

export { CONTRACT_NAME };

export class CoinContractError extends Error {}

export interface CoinSigner {
  readonly address: AccountAddress.Type;
  readonly signer: AccountSigner;
}

export interface CoinContractConfig {
  readonly grpc: ConcordiumGRPCClient;
  readonly contract: ContractAddress.Type;
  /**
   * The module schema, as emitted by
   * `cargo concordium build --schema-out concordium-out/schema.bin`.
   */
  readonly moduleSchema: ArrayBuffer;
  /**
   * Signs `record_spend` and `revoke`. Reads need no signer, so a shop that only
   * checks authority can leave this out and hold no key at all.
   */
  readonly signer?: CoinSigner;
  /** Energy ceiling for an update. Generous: these entrypoints are small. */
  readonly energy?: bigint;
  /** How long to wait for finalization. Concordium finalizes in ~10 seconds. */
  readonly finalizationTimeoutMs?: number;
}

/**
 * The relationship contract, over gRPC.
 *
 * Reads are free `invokeContract` calls — the shop's facilitator makes one per
 * payment, so they are on the hot path and deliberately do nothing but one
 * round trip and a decode. Writes are ordinary account transactions.
 *
 * Verified against testnet contract `13270,0` on 6 December 2026: deploy,
 * create, accept, record_spend and the `status`/`resolve` views have all run
 * against a real node. See `docs/LIVE.json` for the transaction hashes.
 */
export class CoinContractClient {
  private readonly contractName = ContractName.fromString(CONTRACT_NAME);
  private readonly energy: Energy.Type;
  private readonly finalizationTimeoutMs: number;

  constructor(private readonly config: CoinContractConfig) {
    this.energy = Energy.create(config.energy ?? 30_000n);
    this.finalizationTimeoutMs = config.finalizationTimeoutMs ?? 120_000;
  }

  // -- reads ---------------------------------------------------------------

  /**
   * `resolve(agent, shop)` — the entrypoint the tenth rule calls.
   *
   * Returns `null` when the contract rejects, which is what it does when the
   * pair has no relationship. A rejection is the contract answering; a thrown
   * error means we could not ask. The distinction matters: the tenth rule turns
   * `null` into a refusal, so a node outage must not quietly look like one.
   */
  async resolve(agent: string, shop: string): Promise<RelationshipStatus | null> {
    return this.view("resolve", { agent, shop });
  }

  /** `status(id)`, for the owner's dashboard and the watcher. */
  async status(id: bigint): Promise<RelationshipStatus | null> {
    // A JSON number, not a decimal string: the module schema distinguishes
    // the two and rejects a string for a u64. Sending a string parses as
    // valid JSON and then fails inside the serializer, which is why this
    // compiled fine and would only have failed against a real node.
    return this.view("status", { id: Number(id) });
  }

  private async view(entrypoint: string, params: unknown): Promise<RelationshipStatus | null> {
    const method = ReceiveName.create(this.contractName, EntrypointName.fromString(entrypoint));
    const parameter = this.serialize(entrypoint, params);

    const result = await this.config.grpc.invokeContract({
      contract: this.config.contract,
      method,
      parameter,
      energy: this.energy,
    });

    if (result.tag !== "success") return null;
    if (result.returnValue === undefined) {
      throw new CoinContractError(`${entrypoint} succeeded but returned nothing`);
    }

    // `toBuffer` hands back a Uint8Array view, which may be a window onto a
    // larger buffer; the deserializer wants the bytes themselves.
    const bytes = ReturnValue.toBuffer(result.returnValue);
    const json: unknown = deserializeReceiveReturnValue(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      this.config.moduleSchema,
      this.contractName,
      EntrypointName.fromString(entrypoint),
    );
    return decodeStatusResponse(json);
  }

  // -- writes --------------------------------------------------------------

  /**
   * `record_spend`, after settlement.
   *
   * `expectedSettledCount` is what makes a retry safe: the contract refuses a
   * call whose count is stale, so a caller that timed out can try again and
   * find out which of the two things happened rather than double-counting.
   *
   * Success is confirmed by reading the relationship back and checking the
   * count advanced, rather than by parsing a rejection reason out of the
   * transaction summary. That is deliberate — it verifies the thing we actually
   * care about, and it does not depend on the shape of a reject reason.
   */
  async recordSpend(
    record: SpendRecord,
  ): Promise<{ readonly transactionHash: string; readonly remaining: bigint }> {
    const hash = await this.send("record_spend", {
      id: Number(record.relationshipId),
      amount: record.amount.toString(),
      policy_hash: record.policyHash,
      payment_ref: record.paymentRef,
      expected_settled_count: Number(record.expectedSettledCount),
    });

    const after = await this.status(record.relationshipId);
    if (after === null) {
      throw new CoinContractError(`recorded a spend but relationship ${record.relationshipId} vanished`);
    }
    if (after.settledCount <= record.expectedSettledCount) {
      throw new CoinContractError(
        `record_spend did not take effect: settled count is still ${after.settledCount}`,
      );
    }
    return { transactionHash: hash, remaining: after.remaining };
  }

  /** `revoke` — owner only, and the one the watcher calls. */
  async revoke(id: bigint): Promise<{ readonly transactionHash: string }> {
    const hash = await this.send("revoke", { id: Number(id) });
    const after = await this.status(id);
    if (after !== null && after.state !== "Revoked") {
      throw new CoinContractError(`revoke did not take effect: relationship ${id} is ${after.state}`);
    }
    return { transactionHash: hash };
  }

  /** `renew` — owner, or the renewer the owner named. */
  async renew(id: bigint, leaseSeconds: number): Promise<{ readonly transactionHash: string }> {
    const hash = await this.send("renew", { id: Number(id), lease_seconds: leaseSeconds });
    return { transactionHash: hash };
  }

  private async send(entrypoint: string, params: unknown): Promise<string> {
    const signer = this.config.signer;
    if (signer === undefined) {
      throw new CoinContractError(
        `${entrypoint} needs a signer; this client was built for reads only`,
      );
    }

    const { nonce } = await this.config.grpc.getNextAccountNonce(signer.address);
    const payload: UpdateContractInput = {
      amount: CcdAmount.zero(),
      address: this.config.contract,
      receiveName: ReceiveName.create(this.contractName, EntrypointName.fromString(entrypoint)),
      message: this.serialize(entrypoint, params),
      maxContractExecutionEnergy: this.energy,
    };
    const header: AccountTransactionHeader = {
      sender: signer.address,
      nonce,
      // Short, because these are written immediately after an event. A long
      // expiry would let a stale `record_spend` land after a revoke.
      expiry: TransactionExpiry.futureMinutes(2),
    };
    const transaction: AccountTransaction = {
      header,
      payload,
      type: AccountTransactionType.Update,
    };

    const signature = await signTransaction(transaction, signer.signer);
    const hash: TransactionHash.Type = await this.config.grpc.sendAccountTransaction(
      transaction,
      signature,
    );
    await this.config.grpc.waitForTransactionFinalization(hash, this.finalizationTimeoutMs);
    return hash.toString();
  }

  private serialize(entrypoint: string, params: unknown) {
    try {
      return serializeUpdateContractParameters(
        this.contractName,
        EntrypointName.fromString(entrypoint),
        params,
        this.config.moduleSchema,
      );
    } catch (error) {
      throw new CoinContractError(
        `could not serialize the parameter for ${entrypoint}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** `"9001,0"` → a contract address, as it appears in `.env`. */
export function parseContractAddress(text: string): ContractAddress.Type {
  const match = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(text);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    throw new CoinContractError(`"${text}" is not a contract address; write it as "<index>,<subindex>"`);
  }
  return ContractAddress.create(BigInt(match[1]), BigInt(match[2]));
}

/** Base58 account address, with a readable error instead of a raw throw. */
export function parseAccount(text: string, what = "account"): AccountAddress.Type {
  try {
    return AccountAddress.fromBase58(text.trim());
  } catch {
    throw new CoinContractError(`"${text}" is not a Concordium ${what} address`);
  }
}
