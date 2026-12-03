import { AccountAddress } from "@concordium/web-sdk";
import { ConcordiumGRPCNodeClient, credentials } from "@concordium/web-sdk/nodejs";
import { CoinContractClient, loadSigner, parseContractAddress } from "@coin/contract-client";
import type { RenewerDeps } from "@coin/renewer";
import { moduleSchemaBytes } from "./schema.js";
import type { ServiceConfig } from "./config.js";

/**
 * The service, wired to a real node.
 *
 * Two things here are deliberate and worth saying out loud:
 *
 * - The client is built with a signer, which means this process holds a key.
 *   It is the renew-only key, and the contract is what makes that true — this
 *   file cannot grant itself more. But it is still a key on an always-online
 *   machine, which is why `loadSigner` refuses to read one out of the repo.
 * - `balance` reads the renewer's own account, not the owner's. The service
 *   does not have, and must not have, any authority over the owner's funds;
 *   when it runs low it says so and stops writing. Topping it up is a thing a
 *   person does.
 */
export function chainDeps(config: ServiceConfig): { readonly deps: RenewerDeps; readonly account: string } {
  const grpc = new ConcordiumGRPCNodeClient(
    config.grpcHost,
    config.grpcPort,
    // Concordium's public nodes terminate TLS on the gRPC port.
    credentials.createSsl(),
  );

  const signer = loadSigner(config.keyPath, {
    network: config.network,
    expectAccount: config.renewerAccount,
  });

  const client = new CoinContractClient({
    grpc,
    contract: parseContractAddress(config.contract),
    moduleSchema: moduleSchemaBytes(),
    signer,
    // Short, because a renewal is written against a lease we just read.
    finalizationTimeoutMs: 120_000,
  });

  const address = AccountAddress.fromBase58(config.renewerAccount);

  return {
    account: config.renewerAccount,
    deps: {
      status: (id) => client.status(id),
      renew: (id, leaseSeconds) => client.renew(id, leaseSeconds),
      async balance() {
        const info = await grpc.getAccountInfo(address);
        return info.accountAmount.microCcdAmount;
      },
    },
  };
}
