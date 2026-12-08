// Reading one of this project's key files, with the checks that matter.
//
// `scripts\save-key.ps1` writes a small JSON file per role:
//
//   { role, address, network, signKey, verifyKey, savedAt }
//
// It is not a Concordium Wallet export, so `@coin/contract-client`'s
// `loadSigner` (which parses a wallet export) does not read it. The scripts in
// here build their signer from `signKey` directly. This module is the one
// place that does it, so the three rules below are enforced once rather than
// copied five times and forgotten in the sixth:
//
//   1. A key file may not live inside the repository. The submission needs a
//      public repo, and a key under the working tree is one `git add -A` from
//      being public forever.
//   2. The file's own `network` must be the network this process is for. A
//      mainnet key loaded by a testnet service is a real transaction signed by
//      accident.
//   3. No error below quotes the file's contents. Error strings end up in
//      logs, in a shared terminal, and in a hackathon video.
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

export class KeyFileError extends Error {}

/**
 * @param {string} path  Path to the key file.
 * @param {{ network: string, refuseInside?: string, expectAccount?: string }} options
 * @returns {{ address: string, signKey: string, verifyKey: string | undefined }}
 */
export function readAccountKey(path, options) {
  const full = resolve(path);
  const forbidden = resolve(options.refuseInside ?? process.cwd());
  const inside = relative(forbidden, full);
  // On Windows `relative` returns an absolute path when the two are on
  // different drives, which is the one case where "does not start with .."
  // is not enough to mean "inside".
  const absoluteish = /^[a-zA-Z]:[/\\]/.test(inside) || inside.startsWith("\\\\");
  if (inside !== "" && !inside.startsWith("..") && !absoluteish) {
    throw new KeyFileError(
      `the key file at ${full} is inside ${forbidden}, which is a git repository that has to be public; move the key outside the working tree and point the *_KEY_FILE variable at it there`,
    );
  }

  let raw;
  try {
    raw = JSON.parse(readFileSync(full, "utf8"));
  } catch {
    // Deliberately not including the parse error: a JSON parser quotes the
    // text it choked on, and the text is a private key.
    throw new KeyFileError(
      `the file at ${full} is not readable as JSON; write it with scripts\\save-key.ps1`,
    );
  }

  const signKey = raw.signKey ?? raw.accountKeys?.keys?.["0"]?.keys?.["0"]?.signKey;
  const verifyKey = raw.verifyKey ?? raw.accountKeys?.keys?.["0"]?.keys?.["0"]?.verifyKey;
  const address = raw.address ?? raw.value?.address;

  if (typeof signKey !== "string" || !/^[0-9a-fA-F]{64}$/.test(signKey)) {
    throw new KeyFileError(`the file at ${full} has no 64-character hex signKey in it`);
  }
  if (typeof address !== "string" || address === "") {
    throw new KeyFileError(`the file at ${full} names no account address`);
  }
  const network = raw.network ?? raw.environment;
  if (network !== undefined && network !== options.network) {
    throw new KeyFileError(
      `the key at ${full} is a ${network} key and this is configured for ${options.network}; refusing to sign`,
    );
  }
  if (options.expectAccount !== undefined && options.expectAccount !== address) {
    throw new KeyFileError(
      `the key at ${full} belongs to ${address}, not the ${options.expectAccount} this service was told to use`,
    );
  }

  return { address, signKey, verifyKey: typeof verifyKey === "string" ? verifyKey : undefined };
}
