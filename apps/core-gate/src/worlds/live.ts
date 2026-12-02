import { ExactConcordiumScheme } from "@x402/concordium/exact/client";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import type { AccountSigner } from "@concordium/web-sdk";
import { AccountAddress, ContractAddress } from "@concordium/web-sdk";
import { CoinContractClient } from "@coin/contract-client";
import type {
  ActionOutcome,
  ChainAction,
  GateWorld,
  NewRelationship,
  PaymentOutcome,
  RelationshipFacts,
} from "../gate.js";
import type { Network } from "../explorer.js";

export interface LiveWorldConfig {
  readonly network: Network;
  /** The deployed relationship contract. */
  readonly contract: ContractAddress.Type;
  /** `https://vinoteca.example` — where the demo shop is listening. */
  readonly shopBaseUrl: string;
  /** Signs `create`, `renew`, `revoke`. */
  readonly owner: { readonly address: AccountAddress.Type; readonly signer: AccountSigner };
  /** Signs `accept` and `end`. */
  readonly shop: { readonly address: AccountAddress.Type; readonly signer: AccountSigner };
  /** The agent's account. Holds stablecoins and no CCD, so every payment is sponsored. */
  readonly agent: { readonly address: AccountAddress.Type; readonly signer: AccountSigner };
  /** gRPC, for both the contract client and the x402 client. */
  readonly grpcUrl: string;
  readonly ownerClient: CoinContractClient;
  readonly shopClient: CoinContractClient;
  readonly readClient: CoinContractClient;
}

/**
 * # The live world
 *
 * The same gate, against testnet and the running shop.
 *
 * **Unverified.** Nothing here has run: the contract is not deployed, the
 * accounts do not exist, and there is no PLT to pay with. It type-checks
 * against the real SDK and the real `@x402/concordium` client, which is as far
 * as correctness can be taken without a chain. The rehearsal world proves the
 * sequence and the authority logic; this proves the transport, and only once
 * someone runs it.
 *
 * ## On "an unmodified agent"
 *
 * `pay` speaks the x402 protocol directly: request, read the `402`, build a
 * payment payload with `@x402/concordium`'s own client scheme, retry with the
 * `PAYMENT-SIGNATURE` header. That is the protocol an unmodified client
 * follows, and it carries no Coin identifier — the whole point of resolving by
 * `(sender, payTo)`.
 *
 * It is not, however, *literally* a third-party client binary. The demo video
 * should run x402's own example client against the same shop to make the
 * "bring the agent you already run" claim on camera; the gate's job is to prove
 * the protocol, not to prove provenance.
 */
export class LiveWorld implements GateWorld {
  readonly network: Network;
  readonly contract: { readonly index: bigint; readonly subindex: bigint };

  private readonly agentScheme: ExactConcordiumScheme;
  /** The action token from the last successful payment, for non-payment routes. */
  private actionToken: string | undefined;

  constructor(private readonly config: LiveWorldConfig) {
    this.network = config.network;
    const serializable = ContractAddress.toSerializable(config.contract);
    this.contract = { index: BigInt(serializable.index), subindex: BigInt(serializable.subindex) };
    this.agentScheme = new ExactConcordiumScheme(
      { accountAddress: config.agent.address, signer: config.agent.signer },
      { grpcUrl: config.grpcUrl },
    );
  }

  async createRelationship(_input: NewRelationship): Promise<ChainAction & { id: bigint }> {
    // The owner app builds the terms document and the consent anchor; the gate
    // only needs the transaction and the id. Wiring this means calling
    // `prepareRelationship` from `@coin/owner` and `create` on the contract,
    // which needs the owner's identity to exist first.
    throw new Error(
      "create is not wired yet: it needs an owner identity, a treasury account, and a deployed contract",
    );
  }

  async acceptAsShop(id: bigint): Promise<ChainAction> {
    throw new Error(`accept for relationship ${id} needs the shop's account to exist`);
  }

  async revokeAsOwner(id: bigint): Promise<ChainAction> {
    const { transactionHash } = await this.config.ownerClient.revoke(id);
    return { transactionHash };
  }

  async statusOf(id: bigint): Promise<RelationshipFacts> {
    const status = await this.config.readClient.status(id);
    if (status === null) throw new Error(`the contract has no relationship ${id}`);
    return {
      live: status.live,
      reason: status.reason,
      cap: status.cap,
      remaining: status.remaining,
      settledCount: status.settledCount,
      decimals: status.decimals,
      tokenId: status.tokenId,
    };
  }

  async pay(input: { relationshipId: bigint; sku: string }): Promise<PaymentOutcome> {
    const url = `${this.config.shopBaseUrl}/orders/${input.sku}`;

    // 1. Ask, and be told what it costs.
    const challenge = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    if (challenge.status !== 402) {
      return { settled: false, refusal: `unexpected_${challenge.status}`, message: await text(challenge) };
    }
    const required = (await challenge.json()) as { accepts?: PaymentRequirements[] };
    const requirements = required.accepts?.[0];
    if (requirements === undefined) {
      return { settled: false, refusal: "no_requirements", message: "the 402 offered nothing to pay" };
    }

    // 2. Sign a sponsored transaction for exactly that. No Coin identifier is
    //    added, and none is needed.
    const partial = await this.agentScheme.createPaymentPayload(2, requirements);
    const payload: PaymentPayload = {
      x402Version: partial.x402Version,
      accepted: requirements,
      payload: partial.payload,
    };
    const header = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");

    // 3. Pay.
    const paid = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": header },
      body: JSON.stringify({ sku: input.sku }),
    });

    if (paid.ok) {
      const body = (await paid.json()) as Record<string, unknown>;
      const settlement = readCoin(paid.headers.get("x-payment-response"));
      this.actionToken = settlement?.actionToken;
      return {
        settled: true,
        ...(typeof settlement?.transaction === "string" ? { transactionHash: settlement.transaction } : {}),
        ...(typeof body["ordered"] === "string" ? { message: `ordered ${String(body["ordered"])}` } : {}),
      };
    }

    const body = (await paid.json().catch(() => ({}))) as Record<string, unknown>;
    const reason = typeof body["invalidReason"] === "string" ? body["invalidReason"] : undefined;
    const message = typeof body["invalidMessage"] === "string" ? body["invalidMessage"] : await textOf(body);
    return {
      settled: false,
      ...(reason === undefined ? { refusal: `http_${paid.status}` } : { refusal: reason }),
      ...(message === undefined ? {} : { message }),
    };
  }

  async act(input: { relationshipId: bigint; action: string }): Promise<ActionOutcome> {
    const route =
      input.action === "viewOrders"
        ? { method: "GET", path: "/orders" }
        : input.action === "changeAddress"
          ? { method: "POST", path: "/orders/ord_1/address" }
          : { method: "POST", path: `/orders/ord_1/${input.action}` };

    const response = await fetch(`${this.config.shopBaseUrl}${route.path}`, {
      method: route.method,
      headers: {
        "content-type": "application/json",
        ...(this.actionToken === undefined ? {} : { authorization: `Bearer ${this.actionToken}` }),
      },
      ...(route.method === "POST" ? { body: JSON.stringify({ address: "somewhere else" }) } : {}),
    });

    if (response.ok) return { allowed: true, httpStatus: response.status };
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      allowed: false,
      httpStatus: response.status,
      ...(typeof body["refusal"] === "string" ? { refusal: body["refusal"] } : {}),
      ...(typeof body["error"] === "string" ? { message: body["error"] } : {}),
    };
  }

  /** Real time, because the lease is a real clock. */
  async wait(seconds: number, why: string): Promise<void> {
    console.log(`  … waiting ${seconds}s — ${why}`);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

function readCoin(header: string | null): Record<string, string> | undefined {
  if (header === null) return undefined;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    if (decoded === null || typeof decoded !== "object") return undefined;
    const responses = (decoded as { extensionResponses?: Record<string, unknown> }).extensionResponses;
    const coin = responses?.["coin-authority"];
    const settlement = decoded as { transaction?: unknown };
    const out: Record<string, string> = {};
    if (typeof settlement.transaction === "string") out["transaction"] = settlement.transaction;
    if (coin !== null && typeof coin === "object") {
      const token = (coin as { actionToken?: unknown }).actionToken;
      if (typeof token === "string") out["actionToken"] = token;
    }
    return out;
  } catch {
    return undefined;
  }
}

async function text(response: Response): Promise<string> {
  return response.text().catch(() => "");
}

async function textOf(body: Record<string, unknown>): Promise<string | undefined> {
  const error = body["error"];
  return typeof error === "string" ? error : undefined;
}
