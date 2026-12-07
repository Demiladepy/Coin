import type { RelationshipStatus } from "@coin/authority/browser";
import { formatAmount } from "@coin/authority/browser";
import { viewCoin } from "@coin/owner/browser";
import type { Relationship } from "../data/store.js";
import { Coin } from "../components/Coin.js";
import { ChevronRight, Mark } from "../components/icons.js";
import { compactLease } from "../format.js";

export interface DashboardProps {
  readonly relationships: readonly Relationship[];
  readonly now: Date;
  readonly onOpen: (id: bigint) => void;
  readonly onNew: () => void;
}

/**
 * Every relationship the owner has.
 *
 * One grouped card with hairline dividers, the way the reference groups a list:
 * the card is the container for the interaction, and the divider does the work
 * the ruled ledger row used to. The ones about to lapse come first — someone
 * opening this is usually looking for something to stop.
 */
export function Dashboard({ relationships, now, onOpen, onNew }: DashboardProps) {
  const ordered = [...relationships].sort(byUrgency(now));
  const live = relationships.filter((r) => r.status.live).length;

  return (
    <>
      <header className="topbar">
        <span className="wordmark">
          <Mark />
          Coin
        </span>
        <span className="pill pill--muted num">
          {live} of {relationships.length} active
        </span>
      </header>

      <h1>Your agents</h1>
      <p className="lede">What each one may still do, and how to stop it.</p>

      <div style={{ marginBlock: "var(--space-6)" }}>
        {ordered.length === 0 ? (
          <p className="empty">
            No agent has permission to buy anything yet. Setting one up takes a spending limit, a
            shop, and the shop agreeing to it.
          </p>
        ) : (
          <div className="group">
            {ordered.map((relationship) => {
              const view = viewCoin(relationship.status, {
                now,
                leaseSeconds: relationship.leaseSeconds,
                shopDomain: relationship.shopDomain,
              });
              return (
                <button
                  key={String(relationship.status.id)}
                  type="button"
                  className="group__row"
                  onClick={() => onOpen(relationship.status.id)}
                >
                  <Coin view={view} size={44} />
                  <span className="group__body">
                    <span className="group__title">{relationship.shopDomain}</span>
                    <span className="group__meta">
                      <span className={`dot dot--${view.face}`} />
                      {stateWords(
                        view.face,
                        compactLease(relationship.status.leaseExpiry, now),
                        relationship.status,
                      )}
                    </span>
                  </span>
                  <span className="group__amount num">
                    {/* The unit once, on the quiet line: repeating it on both
                        squeezed the domain into an ellipsis. */}
                    {formatAmount(relationship.status.remaining, relationship.status).replace(
                      ` ${relationship.status.tokenId}`,
                      "",
                    )}
                    <small>of {formatAmount(relationship.status.cap, relationship.status)}</small>
                  </span>
                  <ChevronRight className="chev" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      <button type="button" className="btn btn--primary btn--wide" onClick={onNew}>
        <span>Set up a new relationship</span>
        <span className="key">N</span>
      </button>
    </>
  );
}

/**
 * The state in words. The dot is decoration; this is the state.
 *
 * A stopped relationship says *why* and names its id. "Stopped" alone made a
 * list of past relationships read as a row of failures, which is the opposite
 * of what they are: each one ended because the owner replaced it or withdrew
 * it, and the contract keeps the entry precisely so a shop looking the pair up
 * learns the reason instead of "not found".
 */
function stateWords(face: string, lease: string, status: RelationshipStatus): string {
  switch (face) {
    case "live":
    case "expiring":
      return `Allowed · ${lease} · #${status.id}`;
    case "pending":
      return `Waiting for the shop · #${status.id}`;
    default:
      return `${stoppedWords(status.reason)} · #${status.id}`;
  }
}

function stoppedWords(reason: RelationshipStatus["reason"]): string {
  switch (reason) {
    case "RevokedByOwner":
      return "Stopped · you revoked it";
    case "EndedByShop":
      return "Stopped · the shop ended it";
    case "LeaseExpired":
      return "Stopped · the lease ran out";
    case "AcceptWindowClosed":
      return "Never started · the shop did not accept in time";
    default:
      return "Stopped";
  }
}

function byUrgency(now: Date) {
  return (a: Relationship, b: Relationship): number => {
    const rank = (r: Relationship) => (r.status.live ? 0 : r.status.state === "Pending" ? 2 : 3);
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    if (rank(a) === 0) {
      return (
        a.status.leaseExpiry.getTime() - now.getTime() - (b.status.leaseExpiry.getTime() - now.getTime())
      );
    }
    return Number(b.status.id - a.status.id);
  };
}
