import { formatAmount } from "@coin/authority/browser";
import { viewCoin } from "@coin/owner/browser";
import type { Relationship } from "../data/store.js";
import { Coin } from "../components/Coin.js";
import { shortenAccount } from "../format.js";

export interface DashboardProps {
  readonly relationships: readonly Relationship[];
  readonly now: Date;
  readonly onOpen: (id: bigint) => void;
  readonly onNew: () => void;
}

/**
 * Every relationship the owner has, as a ledger.
 *
 * Ruled rows rather than cards: a ledger's own device is the rule, and each row
 * is a button, so the container earns its interactivity instead of being a box
 * because boxes are easy. The live ones come first — an owner opening this is
 * usually looking for something to stop.
 */
export function Dashboard({ relationships, now, onOpen, onNew }: DashboardProps) {
  const ordered = [...relationships].sort(byUrgency(now));
  const liveCount = relationships.filter((r) => r.status.live).length;

  return (
    <>
      <header className="masthead">
        <h1>Your agents</h1>
        <span className="masthead__count">
          {liveCount} of {relationships.length} active
        </span>
      </header>

      {ordered.length === 0 ? (
        <p className="ledger__empty">
          No agent has permission to buy anything yet. Setting one up takes a spending limit, a
          shop, and the shop agreeing to it.
        </p>
      ) : (
        <ul className="ledger">
          {ordered.map((relationship) => {
            const view = viewCoin(relationship.status, {
              now,
              leaseSeconds: relationship.leaseSeconds,
              shopDomain: relationship.shopDomain,
            });
            return (
              <li key={String(relationship.status.id)}>
                <button
                  type="button"
                  className="ledger__row"
                  onClick={() => onOpen(relationship.status.id)}
                >
                  <Coin
                    view={view}
                    size={56}
                    shopDomain={relationship.shopDomain}
                    agentLabel={shortenAccount(relationship.status.agent)}
                  />
                  <span className="ledger__entry">
                    <span className="ledger__where">
                      {relationship.shopDomain}
                      <span className="ledger__agent"> · {relationship.agentName}</span>
                    </span>
                    <span className="ledger__amount">
                      <span className="ledger__left">
                        {formatAmount(relationship.status.remaining, relationship.status)}
                      </span>{" "}
                      <span className="ledger__of">
                        left of {formatAmount(relationship.status.cap, relationship.status)}
                      </span>
                    </span>
                    <span className="ledger__state">
                      <span className={`dot dot--${view.face}`} aria-hidden="true" />
                      {stateWords(view.face, view.leaseWords)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <button type="button" className="secondary" style={{ marginBlockStart: "1.5rem" }} onClick={onNew}>
        Set up a new relationship
      </button>
    </>
  );
}

/** The state in words, because the dot is never the only carrier. */
function stateWords(face: string, leaseWords: string): string {
  switch (face) {
    case "live":
      return `Allowed — ${leaseWords}`;
    case "expiring":
      return `Allowed — ${leaseWords}`;
    case "pending":
      return "Waiting for the shop";
    default:
      return `Stopped — ${leaseWords}`;
  }
}

/**
 * What the owner most likely came to deal with, first: the lease about to
 * lapse, then the budget nearly gone, then everything still fine, then the
 * relationships that are already over.
 */
function byUrgency(now: Date) {
  return (a: Relationship, b: Relationship): number => {
    const rank = (r: Relationship) => {
      if (!r.status.live) return r.status.state === "Pending" ? 2 : 3;
      return 0;
    };
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (rank(a) === 0) {
      const left = (r: Relationship) => r.status.leaseExpiry.getTime() - now.getTime();
      return left(a) - left(b);
    }
    return Number(b.status.id - a.status.id);
  };
}
