import type { WalletApi } from "@concordium/browser-wallet-api-helpers";
import { detectConcordiumProvider } from "@concordium/browser-wallet-api-helpers";
import { type ChainConfig, chainMatches } from "./config.js";
import { type WalletState, readError } from "./wallet-state.js";

/**
 * Talking to the Concordium browser wallet.
 *
 * The owner's authority is a key, and the key lives in their wallet. This app
 * never holds one — it asks the wallet to sign and waits.
 *
 * The *states* live in `wallet-state.ts`, which imports nothing from the SDK,
 * so the UI can render them without loading this.
 */

/** How long to wait for the extension to inject itself before giving up. */
export const DETECT_TIMEOUT_MS = 2_000;

/**
 * Find the wallet without asking for anything.
 *
 * Detection is not connection: this must not raise a permission prompt on page
 * load. An app that asks for a key before it has shown you anything is an app
 * you close.
 */
export async function detect(timeoutMs = DETECT_TIMEOUT_MS): Promise<WalletApi | null> {
  try {
    return await detectConcordiumProvider(timeoutMs);
  } catch {
    return null;
  }
}

/**
 * Ask the wallet for an account, and check the chain before saying yes.
 *
 * `requestAccounts` is what shows the permission dialog. The chain check comes
 * after it, because the genesis hash is only readable once connected, and
 * before any write, because a revoke signed against the wrong chain costs real
 * money and does nothing we expect.
 */
export async function connect(api: WalletApi, config: ChainConfig): Promise<WalletState> {
  let account: string | undefined;
  try {
    const accounts = await api.requestAccounts();
    account = accounts[0] ?? (await api.getMostRecentlySelectedAccount());
  } catch (error) {
    return { kind: "failed", error: readError(error) };
  }

  if (account === undefined || account === "") {
    // They closed the dialog, or shared no account. Not an error: they said no,
    // and the app should go back to offering rather than complaining.
    return { kind: "available" };
  }

  let genesis: string | undefined;
  try {
    genesis = await api.getSelectedChain();
  } catch {
    genesis = undefined;
  }

  if (!chainMatches(config, genesis)) {
    return { kind: "wrong-chain", account, genesis: genesis ?? "unknown", wanted: config.network };
  }
  return { kind: "connected", account, genesis: genesis ?? "" };
}
