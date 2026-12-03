import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { AccountAddress, buildAccountSigner, parseWallet } from "@concordium/web-sdk";
import { CoinContractError, type CoinSigner } from "./client.js";

/**
 * # Loading a signing key
 *
 * Node only. This file is deliberately absent from `@coin/contract-client/browser`:
 * a browser gets its signatures from a wallet the person controls, and nothing
 * in this project ever puts a private key in a page.
 *
 * Three rules are enforced here rather than written in a README, because a
 * README does not stop a commit:
 *
 * 1. **A key file may not live inside the repository.** The submission needs a
 *    public repo. A key under the working tree is one `git add -A` from being
 *    public forever, and that is not a mistake you get to undo.
 * 2. **The export's network must be the one you meant.** A mainnet key loaded
 *    by a testnet service is a real transaction signed by accident.
 * 3. **Key material never reaches a message.** Every error below names the
 *    path and the problem and nothing else — no contents, no fragments, no
 *    "expected ... got ...". An error string ends up in logs, in a terminal
 *    someone is screen-sharing, and in a hackathon video.
 */

export interface LoadSignerOptions {
  /** `"testnet"` or `"mainnet"`. Compared against the export's own environment. */
  readonly network: string;
  /**
   * The directory a key file may not be inside. Defaults to the working
   * directory, which for every script in this project is the repository root.
   */
  readonly refuseInside?: string;
  /** The account the caller expects. A mismatch is a misconfiguration, not a detail. */
  readonly expectAccount?: string;
}

/**
 * Read a Concordium wallet export and build a signer from it.
 *
 * The file is the one the Concordium Wallet exports for an account — the JSON
 * with `type`, `v`, `environment` and `value`. Nothing here writes it, moves
 * it, or copies it anywhere.
 */
export function loadSigner(path: string, options: LoadSignerOptions): CoinSigner {
  const full = resolve(path);
  const forbidden = resolve(options.refuseInside ?? process.cwd());
  const inside = relative(forbidden, full);
  if (inside !== "" && !inside.startsWith("..") && !isAbsoluteish(inside)) {
    throw new CoinContractError(
      `the key file at ${full} is inside ${forbidden}, which is a git repository that has to be public; move the key outside the working tree and point COIN_*_KEY at it there`,
    );
  }

  let text: string;
  try {
    text = readFileSync(full, "utf8");
  } catch (error) {
    throw new CoinContractError(
      `could not read the key file at ${full}: ${error instanceof Error ? error.message : "unreadable"}`,
    );
  }

  let wallet: ReturnType<typeof parseWallet>;
  try {
    wallet = parseWallet(text);
  } catch {
    // Deliberately not including the parse error: a JSON parser quotes the
    // text it choked on, and the text is a private key.
    throw new CoinContractError(
      `the file at ${full} is not a Concordium wallet export; export the account from the wallet and use that file`,
    );
  }

  if (wallet.environment !== options.network) {
    throw new CoinContractError(
      `the key at ${full} is a ${wallet.environment} key and this is configured for ${options.network}; refusing to sign`,
    );
  }

  const address = wallet.value.address;
  if (options.expectAccount !== undefined && options.expectAccount !== address) {
    throw new CoinContractError(
      `the key at ${full} belongs to ${address}, not the ${options.expectAccount} this service was told to use`,
    );
  }

  let signer: CoinSigner["signer"];
  try {
    signer = buildAccountSigner(wallet);
  } catch {
    throw new CoinContractError(`the wallet export at ${full} has no usable keys in it`);
  }

  return { address: AccountAddress.fromBase58(address), signer };
}

/**
 * `path.relative` on Windows returns an absolute path when the two paths are on
 * different drives, which is the one case where "does not start with `..`" is
 * not enough to mean "inside".
 */
function isAbsoluteish(value: string): boolean {
  return /^[a-zA-Z]:[\/]/.test(value) || value.startsWith("\\\\");
}
