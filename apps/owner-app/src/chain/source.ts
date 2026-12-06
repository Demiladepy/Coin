import type { WalletApi } from "@concordium/browser-wallet-api-helpers";
import type { RelationshipStatus } from "@coin/authority/browser";
import { CONTRACT_NAME, decodeStatusResponse } from "@coin/contract-client/browser";
import {
  AccountTransactionType,
  CcdAmount,
  ContractAddress,
  ContractName,
  Energy,
  EntrypointName,
  ReceiveName,
  ReturnValue,
  TransactionHash,
  deserializeReceiveReturnValue,
  serializeUpdateContractParameters,
} from "@concordium/web-sdk";
import { ConcordiumGRPCWebClient } from "@concordium/web-sdk/grpc";
import type { ChainConfig } from "./config.js";
import { MODULE_SCHEMA_BASE64, moduleSchemaBytes } from "./schema.js";

/**
 * # The owner app, on the real contract
 *
 * Reads are free `invokeContract` calls over gRPC-web. Writes go to the
 * Concordium browser wallet, which serializes the parameters from the module
 * schema and asks the owner to sign.
 *
 * The split matters: **this app holds no key.** `@coin/contract-client`'s
 * `CoinContractClient` signs with one, which is right for the shop's spend
 * recorder and the watcher — both servers with a key in a file — and wrong
 * here. The owner's authority lives in their wallet and stays there.
 *
 * The decoding is shared, from `@coin/contract-client/browser`, so the owner
 * app and the shop read the contract's answers through the same code. Two
 * decoders could drift into two different beliefs about what a relationship
 * says.
 *
 * **Unverified against a node.** The contract is not deployed yet. Everything
 * here type-checks against the SDK's published types and the decoding it
 * depends on is tested; the transport is not.
 */

/** Energy ceiling for a read. Views are tiny; deliberately generous. */
const READ_ENERGY = 30_000n;
/** Energy for an owner's write. `revoke` and `renew` touch one relationship. */
const WRITE_ENERGY = 10_000n;
/** The contract caps `view_ids` at 500 per call regardless of what we ask. */
const MAX_IDS = 500;

export class ChainSource {
  private readonly grpc: ConcordiumGRPCWebClient;
  private readonly contract: ContractAddress.Type;
  private readonly contractName = ContractName.fromString(CONTRACT_NAME);

  constructor(private readonly config: ChainConfig) {
    this.grpc = new ConcordiumGRPCWebClient(`https://${config.grpcHost}`, config.grpcPort);
    this.contract = ContractAddress.create(config.contractIndex, config.contractSubindex);
  }

  // -- reads -----------------------------------------------------------------

  /** `status(id)`. `null` when the contract rejects — no such relationship. */
  async status(id: bigint): Promise<RelationshipStatus | null> {
    const json = await this.invoke("status", { id: Number(id) });
    return json === null ? null : decodeStatusResponse(json);
  }

  /** `resolve(agent, shop)`, the same view the shop's tenth rule calls. */
  async resolve(agent: string, shop: string): Promise<RelationshipStatus | null> {
    const json = await this.invoke("resolve", { agent, shop });
    return json === null ? null : decodeStatusResponse(json);
  }

  /**
   * `view_ids(from, limit)` — every relationship id the contract holds.
   *
   * Not this owner's: **the contract has no per-owner index**, deliberately. An
   * index would be state the contract has to keep correct on every write, and
   * the thing it would buy is a faster dashboard, which is the least important
   * thing in the system. So the app reads the ids, reads each relationship, and
   * keeps the ones that name this owner.
   *
   * That is N+1 reads. Fine for an owner with a handful of shops, and the
   * honest answer for more is an indexer reading the contract's events, which
   * is a service and not a contract change.
   */
  async viewIds(from = 0n, limit = MAX_IDS): Promise<readonly bigint[]> {
    const json = await this.invoke("view_ids", {
      // The schema wants a JSON *number* for a u64, not a decimal string.
      // A string parses as valid JSON and then fails inside the serializer
      // with a message that reaches the screen, so this is checked by a test
      // rather than left to the next person to rediscover in a browser.
      from: Number(from),
      limit: Math.min(limit, MAX_IDS),
    });
    if (!Array.isArray(json)) return [];
    const out: bigint[] = [];
    for (const item of json) {
      try {
        out.push(BigInt(String(item)));
      } catch {
        // One unreadable id must not cost the owner their other relationships.
      }
    }
    return out;
  }

  /**
   * Every relationship belonging to this owner.
   *
   * A read that fails is skipped rather than thrown, for the same reason: one
   * unavailable relationship should not blank the dashboard. A total failure
   * still throws, because an empty dashboard and an unreachable node must not
   * look alike.
   */
  async load(owner: string): Promise<readonly RelationshipStatus[]> {
    const ids = await this.viewIds();
    const results = await Promise.allSettled(ids.map(async (id) => this.status(id)));
    const out: RelationshipStatus[] = [];
    for (const result of results) {
      if (result.status !== "fulfilled" || result.value === null) continue;
      if (result.value.owner === owner) out.push(result.value);
    }
    return out;
  }

  // -- writes, through the wallet --------------------------------------------

  /**
   * Stop an agent. Terminal: the contract has no un-revoke, by design.
   *
   * Returns the transaction hash as soon as the wallet accepts it. That is
   * **not** finalized — {@link awaitFinalization} is what the caller runs next,
   * so that "Stopped" on screen means the chain agrees rather than that a
   * dialog closed.
   */
  async revoke(wallet: WalletApi, account: string, id: bigint): Promise<string> {
    return this.update(wallet, account, "revoke", { id: Number(id) });
  }

  /** Push the lease back out. It replaces the lease, measured from now. */
  async renew(
    wallet: WalletApi,
    account: string,
    id: bigint,
    leaseSeconds: number,
  ): Promise<string> {
    return this.update(wallet, account, "renew", {
      id: Number(id),
      lease_seconds: leaseSeconds,
    });
  }

  /**
   * Wait until the chain has it, not merely the wallet.
   *
   * Concordium finalizes in about ten seconds and finality is deterministic —
   * there is no reorg to wait out — so this is a real end rather than a
   * confidence threshold. `false` means we stopped waiting, never that it
   * failed: the caller re-reads the relationship to find out which.
   */
  async awaitFinalization(hash: string, timeoutMs = 120_000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    const parsed = TransactionHash.fromHexString(hash);
    while (Date.now() < deadline) {
      try {
        const status = await this.grpc.getBlockItemStatus(parsed);
        if (status.status === "finalized") return true;
      } catch {
        // The node has not seen it yet. Normal for a second or two.
      }
      await sleep(2_000);
    }
    return false;
  }

  // -- plumbing ---------------------------------------------------------------

  /**
   * One contract view.
   *
   * A contract rejection returns `null` — the contract answering "no such
   * thing". A transport failure throws. The difference is the point: a node
   * outage must never look like a relationship that does not exist, because one
   * of those means show an error and the other means show an empty dashboard.
   */
  private async invoke(entrypoint: string, params: unknown): Promise<unknown | null> {
    const entry = EntrypointName.fromString(entrypoint);
    const result = await this.grpc.invokeContract({
      contract: this.contract,
      method: ReceiveName.create(this.contractName, entry),
      parameter: serializeUpdateContractParameters(
        this.contractName,
        entry,
        params,
        moduleSchemaBytes(),
      ),
      energy: Energy.create(READ_ENERGY),
    });

    if (result.tag !== "success" || result.returnValue === undefined) return null;

    // `toBuffer` hands back a view, which may be a window onto a larger buffer;
    // the deserializer wants the bytes themselves.
    const bytes = ReturnValue.toBuffer(result.returnValue);
    return deserializeReceiveReturnValue(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      moduleSchemaBytes(),
      this.contractName,
      entry,
    );
  }

  /**
   * One contract update, signed by the owner's wallet.
   *
   * The parameters go over as a plain object with the schema beside them, so
   * the **wallet** serializes and can therefore show the owner what they are
   * signing. Handing it pre-encoded bytes would be asking for a signature over
   * something the wallet cannot read, which is the shape of every blind-signing
   * incident there has ever been.
   */
  private async update(
    wallet: WalletApi,
    account: string,
    entrypoint: string,
    // Not Record<string, string>: the module schema distinguishes a JSON
    // number from a JSON string, and every u64 in this contract is a number.
    // Typing these as strings is what let `id: id.toString()` compile and then
    // fail inside the serializer at signing time.
    params: Record<string, string | number>,
  ): Promise<string> {
    return wallet.sendTransaction(
      account,
      AccountTransactionType.Update,
      {
        amount: CcdAmount.zero(),
        address: this.contract,
        receiveName: ReceiveName.create(this.contractName, EntrypointName.fromString(entrypoint)),
        maxContractExecutionEnergy: Energy.create(WRITE_ENERGY),
      },
      params,
      MODULE_SCHEMA_BASE64,
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
