import type { Store } from "../data/index.js";
import { accountWords, walletAdvice } from "../chain/wallet-state.js";

/**
 * # What this app is looking at, said plainly, on every screen
 *
 * Coin's claim is that the enforcement is real, outside the agent, and on a
 * chain. An app that renders invented relationships without saying so would be
 * undermining exactly that claim in the one place a judge will look first.
 *
 * So: demo data is labelled demo data, with the reason. On chain, the contract
 * is a link anyone can open, and the wallet's state is never hidden behind a
 * spinner — "not installed" and "wrong network" are things a person can fix.
 */
export function SourceBar({ store }: { readonly store: Store }) {
  if (store.source === "demo") {
    return (
      <div className="srcbar srcbar--demo">
        <span className="srcbar__dot" />
        <span className="srcbar__text">
          <strong>Demo data.</strong> Nothing here is on a chain
          {store.sourceNote === "" ? "" : ` — ${store.sourceNote}`}.
        </span>
      </div>
    );
  }

  const instance = store.explorerInstance();
  const advice = walletAdvice(store.wallet);
  const connected = store.wallet.kind === "connected";

  // Reading the chain with no wallet. Everything on screen is true and none of
  // it can be acted on, so the bar says both halves rather than looking broken.
  if (store.readOnly) {
    const who = store.viewing;
    return (
      <div className="srcbar srcbar--chain">
        <span className="srcbar__dot" />
        <span className="srcbar__text">
          <strong>Live on Concordium testnet.</strong>{" "}
          {instance === null ? null : (
            <a href={instance} target="_blank" rel="noreferrer noopener">
              read the contract yourself
            </a>
          )}{" "}
          · read-only, connect a wallet to revoke or renew
          {store.error === null ? null : <span className="srcbar__err"> · {store.error}</span>}
        </span>
        {who === null ? null : (
          <span className="srcbar__acct mono">
            {who.slice(0, 6)}…{who.slice(-4)}
          </span>
        )}
        {store.wallet.kind === "absent" ? null : (
          <button type="button" className="srcbar__btn" onClick={store.connect}>
            Connect wallet
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`srcbar srcbar--${connected ? "chain" : "waiting"}`}>
      <span className="srcbar__dot" />
      <span className="srcbar__text">
        {connected ? (
          <>
            <strong>On chain.</strong>{" "}
            {instance === null ? null : (
              <a href={instance} target="_blank" rel="noreferrer noopener">
                the relationship contract
              </a>
            )}
            {store.error === null ? null : <span className="srcbar__err"> · {store.error}</span>}
          </>
        ) : (
          <>{advice === "" ? "Looking for your wallet…" : advice}</>
        )}
      </span>
      {connected ? (
        <span className="srcbar__acct mono">{accountWords(store.wallet)}</span>
      ) : store.wallet.kind === "absent" ? (
        <a
          className="srcbar__btn"
          href="https://chrome.google.com/webstore/detail/concordium-wallet/mnnkpffndmickbiakofclnpoiajlegmg"
          target="_blank"
          rel="noreferrer noopener"
        >
          Get the wallet
        </a>
      ) : (
        <button type="button" className="srcbar__btn" onClick={store.connect}>
          Connect wallet
        </button>
      )}
    </div>
  );
}

/**
 * What a write is doing.
 *
 * `signing` and `finalizing` are separate on purpose: they fail differently and
 * they take different amounts of time. "Waiting for your wallet" is the owner's
 * turn; "waiting for the chain" is nobody's, and takes about ten seconds.
 */
export function PendingBar({ store }: { readonly store: Store }) {
  const { pending } = store;
  if (pending.kind === "idle") return null;

  if (pending.kind === "failed") {
    return (
      <div className="pendbar pendbar--failed">
        <strong>{pending.what} failed.</strong> {pending.error}
      </div>
    );
  }

  if (pending.kind === "done") {
    const link = pending.hash === null ? null : store.explorerTransaction(pending.hash);
    return (
      <div className="pendbar pendbar--done">
        <strong>{pending.what} — done.</strong>{" "}
        {link === null ? null : (
          <a href={link} target="_blank" rel="noreferrer noopener">
            see the transaction
          </a>
        )}
      </div>
    );
  }

  return (
    <div className="pendbar pendbar--busy">
      <span className="pendbar__spin" />
      {pending.kind === "signing"
        ? `${pending.what} — waiting for your wallet`
        : `${pending.what} — waiting for the chain to finalize it`}
    </div>
  );
}
