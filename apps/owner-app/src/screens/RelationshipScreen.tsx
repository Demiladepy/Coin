import { useEffect, useRef, useState } from "react";
import { formatAmount } from "@coin/authority/browser";
import { type CoinFace, viewCoin } from "@coin/owner/browser";
import { Coin } from "../components/Coin.js";
import { StopSheet } from "../components/StopSheet.js";
import { ArrowLeft } from "../components/icons.js";
import type { Relationship } from "../data/store.js";
import { compactLease, dateWords, shortenHash } from "../format.js";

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
 * The coin answers the question; the facts below are the receipt. Stop is the
 * last thing on the page so a thumb lands on it without scrolling past
 * anything, and it is the only red in the product.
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

  const remaining = formatAmount(status.remaining, status);
  const cap = formatAmount(status.cap, status);

  return (
    <>
      <button type="button" className="backlink" onClick={onBack}>
        <ArrowLeft size={16} /> All your agents
      </button>

      <div className="stage">
        <Coin
          view={view}
          size={184}
          primary={remaining.replace(` ${status.tokenId}`, "")}
          secondary={`of ${cap} left`}
        />
        {/* The domain is the identity, so it is the heading. The sentence
            `viewCoin` writes is still here — as the line underneath, where it
            reads as a sentence instead of wrapping to three lines of display
            type. */}
        <h1>{relationship.shopDomain}</h1>
        <p className="stage__state">
          <span className={`dot dot--${view.face}`} />
          {view.face === "live" || view.face === "expiring"
            ? `Allowed · ${compactLease(status.leaseExpiry, now)}`
            : view.face === "pending"
              ? "Waiting for the shop"
              : "Stopped"}
        </p>
        <p className="lede">{view.face === "live" ? view.detail : view.headline}</p>
      </div>

      <dl className="facts">
        <div>
          <dt>Spent this period</dt>
          <dd className="num">{formatAmount(status.spentThisPeriod, status)}</dd>
        </div>
        <div>
          <dt>{view.face === "void" ? "Unspent" : "Left to spend"}</dt>
          <dd className="num">{remaining}</dd>
        </div>
        {view.face === "void" ? null : (
          <div>
            <dt>Budget starts again</dt>
            <dd className="num">{dateWords(status.periodEnd)}</dd>
          </div>
        )}
        <div>
          <dt>{view.face === "void" ? "Permission ended" : "Permission lapses"}</dt>
          <dd className="num">{dateWords(status.leaseExpiry)}</dd>
        </div>
        <div>
          <dt>May buy</dt>
          <dd>{relationship.categories.join(", ")}</dd>
        </div>
        <div>
          <dt>May not</dt>
          <dd>change the delivery address</dd>
        </div>
        <div>
          <dt>Payments settled</dt>
          <dd className="num">{String(status.settledCount)}</dd>
        </div>
        <div>
          <dt>Agent</dt>
          <dd className="mono">{status.agent}</dd>
        </div>
        <div>
          <dt>Terms</dt>
          <dd className="mono" title={status.policyHash}>
            {shortenHash(status.policyHash)}
          </dd>
        </div>
      </dl>

      {view.canStop ? (
        <>
          <button type="button" className="btn btn--danger" onClick={() => setConfirming(true)}>
            Stop this agent
          </button>
          {view.canRenew ? (
            <button type="button" className="btn btn--secondary" onClick={() => onRenew(status.id)}>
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
          {view.canRenew ? (
            <button type="button" className="btn btn--primary" onClick={() => onRenew(status.id)}>
              Start it again for another {Math.round(relationship.leaseSeconds / 3600)} hours
            </button>
          ) : (
            <button type="button" className="btn" disabled>
              Already stopped
            </button>
          )}
          <p className="note">
            {status.state === "Revoked"
              ? "You stopped this. Nothing brings it back — set up a new relationship instead."
              : status.state === "Ended"
                ? "The shop closed this relationship."
                : "This lapsed on its own because nothing renewed it. That is how it is meant to fail."}
          </p>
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
