/**
 * # What state the owner's wallet is in
 *
 * Split from `wallet.ts` on purpose: **this module imports nothing from the
 * Concordium SDK**, so the screens can render a wallet's state, and the advice
 * that goes with it, without pulling a megabyte of chain code into the bundle.
 * `wallet.ts` is the half that actually talks to the extension, and it lives
 * behind a dynamic import.
 *
 * Every state below is one the owner can really be in, and each has something
 * true to say. "Not installed" and "wrong network" are failures a person can
 * fix; they must not look like the app being broken.
 */
export type WalletState =
  /** Haven't looked yet. */
  | { readonly kind: "unknown" }
  /** Looked, and the extension is not there. */
  | { readonly kind: "absent" }
  /** There, but no account shared with this site yet. */
  | { readonly kind: "available" }
  /** Connected, and on the chain the app is configured for. */
  | { readonly kind: "connected"; readonly account: string; readonly genesis: string }
  /**
   * Connected to the wrong chain. Its own state rather than an error, because
   * the owner fixes it in the wallet, not here.
   */
  | {
      readonly kind: "wrong-chain";
      readonly account: string;
      readonly genesis: string;
      readonly wanted: string;
    }
  | { readonly kind: "failed"; readonly error: string };

/** What a person should do next, for each state. Empty when nothing to do. */
export function walletAdvice(state: WalletState): string {
  switch (state.kind) {
    case "absent":
      return "The Concordium Wallet for Web is not installed in this browser.";
    case "available":
      return "Connect the wallet that holds your owner account.";
    case "wrong-chain":
      return `Your wallet is on another network. Switch it to ${state.wanted}.`;
    case "failed":
      return state.error;
    default:
      return "";
  }
}

/** The account, shortened the way the rest of the app shortens accounts. */
export function accountWords(state: WalletState): string | null {
  if (state.kind !== "connected" && state.kind !== "wrong-chain") return null;
  const a = state.account;
  return a.length <= 14 ? a : `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/**
 * A wallet rejection in words the owner will recognise.
 *
 * The wallet throws a bare string for a user rejection, which would otherwise
 * surface as "[object Object]" at the worst possible moment.
 */
export function readError(error: unknown): string {
  if (typeof error === "string" && error.trim() !== "") return error;
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "the wallet refused without saying why";
}

/** Whether a failure was the owner declining, rather than something breaking. */
export function isRejection(error: unknown): boolean {
  return /reject|denied|declin|cancel|closed/i.test(readError(error));
}
