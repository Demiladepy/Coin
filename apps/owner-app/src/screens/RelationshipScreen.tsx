import { useEffect, useRef, useState } from "react";
import { formatAmount } from "@coin/authority/browser";
import { type CoinFace, viewCoin } from "@coin/owner/browser";
import { Coin } from "../components/Coin.js";
import { StopSheet } from "../components/StopSheet.js";
import type { Relationship } from "../data/store.js";
import { dateWords, shortenAccount, shortenHash } from "../format.js";

export interface RelationshipScreenProps {
  readonly relationship: Relationship;
  readonly now: Date;
  readonly onBack: () => void;
  readonly onRevoke: (id: bigint) => void;
  readonly onRenew: (id: bigint) => void;
}

/**
 * One relationship, and the button that ends it.
 *
 * The coin is the whole answer and the facts below are the receipt. Stop is the
 * hero: full width, thumb height, and the last thing on the screen so the
 * owner's thumb lands on it without scrolling past anything.
 */
export function RelationshipScreen({
  relationship,
  now,
  onBack,
  onRevoke,
  onRenew,
}: RelationshipScreenProps) {
  const [confirming, setConfirming] = useState(false);
  const previousFace = useRef<CoinFace | undefined>(undefined);

  const { status } = relationship;
  const view = viewCoin(status, {
    now,
    leaseSeconds: relationship.leaseSeconds,
    shopDomain: relationship.shopDomain,
    ...(previousFace.current === undefined ? {} : { previousFace: previousFace.current }),
  });

  useEffect(() => {
    previousFace.current = view.face;
  }, [view.face]);

  return (
    <>
      <button type="button" className="back" onClick={onBack}>
        <span aria-hidden="true">←</span> All your agents
      </button>

      <div className="stage">
        <Coin
          view={view}
          size={300}
          shopDomain={relationship.shopDomain}
          agentLabel={shortenAccount(status.agent)}
        />
        <h1 className="stage__headline">{view.headline}</h1>
        <p className="stage__detail">{view.detail}</p>
      </div>

      <dl className="facts">
        <div className="facts__row">
          <dt>Spent this period</dt>
          <dd className="amount">{formatAmount(status.spentThisPeriod, status)}</dd>
        </div>
        <div className="facts__row">
          {/* "Left to spend" on a stopped relationship invites exactly the wrong
              question. Nothing is left to spend; the money is simply unspent. */}
          <dt>{view.face === "void" ? "Unspent" : "Left to spend"}</dt>
          <dd className="amount">{formatAmount(status.remaining, status)}</dd>
        </div>
        {view.face === "void" ? null : (
          <div className="facts__row">
            <dt>Budget starts again</dt>
            <dd className="when">{dateWords(status.periodEnd)}</dd>
          </div>
        )}
        <div className="facts__row">
          <dt>{view.face === "void" ? "Permission ended" : "Permission lapses"}</dt>
          <dd className="when">{dateWords(status.leaseExpiry)}</dd>
        </div>
        <div className="facts__row">
          <dt>May buy</dt>
          <dd>{relationship.categories.join(", ")}</dd>
        </div>
        <div className="facts__row">
          <dt>May not</dt>
          <dd>change the delivery address</dd>
        </div>
        <div className="facts__row">
          <dt>Shop</dt>
          <dd className="account">{status.shop}</dd>
        </div>
        <div className="facts__row">
          <dt>Agent</dt>
          <dd className="account">{status.agent}</dd>
        </div>
        <div className="facts__row">
          <dt>Payments settled</dt>
          <dd className="amount">{String(status.settledCount)}</dd>
        </div>
        <div className="facts__row">
          <dt>Terms</dt>
          <dd className="account" title={status.policyHash}>
            {shortenHash(status.policyHash)}
          </dd>
        </div>
      </dl>

      {view.canStop ? (
        <>
          <button type="button" className="stop" onClick={() => setConfirming(true)}>
            Stop this agent
          </button>
          {view.canRenew ? (
            <button type="button" className="secondary" onClick={() => onRenew(status.id)}>
              Renew for another {Math.round(relationship.leaseSeconds / 3600)} hours
            </button>
          ) : null}
          <p className="note">
            {view.face === "pending"
              ? "You can withdraw this request before the shop accepts it."
              : "Stopping takes effect at once. Your agent keeps running — it just cannot buy here."}
          </p>
        </>
      ) : (
        <>
          <button type="button" className="stop" disabled>
            Already stopped
          </button>
          <p className="note">
            {status.state === "Revoked"
              ? "You stopped this. Nothing can bring it back — set up a new relationship instead."
              : status.state === "Ended"
                ? "The shop closed this relationship."
                : "This lapsed on its own because nothing renewed it. That is how it is meant to fail."}
          </p>
          {view.canRenew ? (
            <button type="button" className="secondary" onClick={() => onRenew(status.id)}>
              Start it again for another {Math.round(relationship.leaseSeconds / 3600)} hours
            </button>
          ) : null}
        </>
      )}

      {confirming ? (
        <StopSheet
          shopDomain={relationship.shopDomain}
          spent={formatAmount(status.spentThisPeriod, status)}
          onConfirm={() => {
            setConfirming(false);
            onRevoke(status.id);
          }}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </>
  );
}
