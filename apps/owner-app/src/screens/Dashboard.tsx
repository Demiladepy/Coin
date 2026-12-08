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
  /** Whether the rows came off a chain, or are the demo store's seeds. */
  readonly source: "demo" | "chain";
  /** `<index>,<subindex>`, when there is a contract behind the rows. */
  readonly contractAddress?: string | undefined;
  /** A public explorer's page for that contract. */
  readonly contractUrl?: string | null | undefined;
  /** Which account's relationships these are. */
  readonly viewing?: string | null | undefined;
  /**
   * Why setup cannot finish, when it cannot.
   *
   * Passed down rather than looked up here so that the dashboard and the setup
   * screen give a reader the same sentence. The whole value of saying it is
   * that it is said *before* the click, not after three screens of work.
   */
  readonly createBlocked?: string | undefined;
}

/**
 * Every relationship the owner has, led by the facts behind them.
 *
 * The list is the old one: a grouped card with hairline dividers, urgent rows
 * first, because someone opening this is usually looking for something to
 * stop. What is new is the band above it. A page that claims the limits are
 * enforced somewhere the agent cannot reach has to say where that is, and a
 * reader should be able to leave for a public explorer from the same box they
 * read the numbers in — the shop's own page carries the same band for the same
 * reason, so the two sides of one relationship look like one product.
 */
export function Dashboard({
  relationships,
  now,
  onOpen,
  onNew,
  source,
  contractAddress,
  contractUrl,
  viewing,
  createBlocked,
}: DashboardProps) {
  const ordered = [...relationships].sort(byUrgency(now));
  const liveOnes = relationships.filter((r) => r.status.live);
  const allowed = totalAllowed(liveOnes);
  // Standing and ended, split rather than merely sorted. Six rows against one
  // shop domain with the live one buried among them read as a wall of
  // failures. Ended relationships are not failures: the contract keeps each
  // entry, with its reason, precisely so a shop asking about this pair gets an
  // answer instead of "not found".
  const standing = ordered.filter((r) => r.status.live || r.status.state === "Pending");
  const ended = ordered.filter((r) => !r.status.live && r.status.state !== "Pending");

  const row = (relationship: Relationship) => {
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
        {relationship.status.live || relationship.status.state === "Pending" ? (
          <span className="group__amount num">
            {/* The unit once, on the quiet line: repeating it on both squeezed
                the domain into an ellipsis. */}
            {formatAmount(relationship.status.remaining, relationship.status).replace(
              ` ${relationship.status.tokenId}`,
              "",
            )}
            <small>of {formatAmount(relationship.status.cap, relationship.status)}</small>
          </span>
        ) : (
          /* An ended relationship still has a `remaining` on chain, and
             printing it put "60.000000 of 60.000000 CCD" beside a row that
             cannot spend anything, which reads as a full budget. The cap it
             had is worth keeping; the balance is not. */
          <span className="group__amount group__amount--spent num">
            none
            <small>cap was {formatAmount(relationship.status.cap, relationship.status)}</small>
          </span>
        )}
        <ChevronRight className="chev" />
      </button>
    );
  };

  return (
    <>
      <header className="topbar">
        <span className="wordmark">
          <Mark />
          Coin
        </span>
        <span className="pill pill--muted num">
          {liveOnes.length} of {relationships.length} active
        </span>
      </header>

      <h1>Your agents</h1>
      <p className="lede">What each one may still do, and how to stop it.</p>

      <section className="band">
        <div className="band__cell">
          <span className="band__k">Enforced by</span>
          <span className="band__v mono">
            {contractAddress === undefined ? "nothing on a chain" : contractAddress}
          </span>
        </div>
        <div className="band__cell">
          <span className="band__k">Active now</span>
          <span className="band__v num">
            {liveOnes.length}
            <small>of {relationships.length}</small>
          </span>
        </div>
        <div className="band__cell">
          <span className="band__k">Still allowed</span>
          <span className="band__v num">{allowed ?? "several assets"}</span>
        </div>
        <div className="band__cell">
          <span className="band__k">Checked by</span>
          <span className="band__v">
            {contractUrl === null || contractUrl === undefined ? (
              source === "demo" ? (
                "nobody, because this is demo data"
              ) : (
                "the contract, on every read"
              )
            ) : (
              <a href={contractUrl} target="_blank" rel="noreferrer noopener">
                anyone, on CCDScan
              </a>
            )}
          </span>
        </div>
      </section>

      <div className="split">
        <div className="split__main">
          {ordered.length === 0 ? (
            <p className="empty">
              No agent has permission to buy anything yet. Setting one up takes a spending limit, a
              shop, and the shop agreeing to it.
            </p>
          ) : standing.length === 0 ? (
            <p className="empty">
              Nothing is allowed to spend right now. Every relationship below has ended.
            </p>
          ) : (
            <div className="group">{standing.map(row)}</div>
          )}

          {ended.length === 0 ? null : (
            <>
              <h2 className="listhead">
                Ended
                <span className="listhead__note">
                  kept on chain, with the reason, so a shop asking about this pair gets an answer
                </span>
              </h2>
              <div className="group group--quiet">{ended.map(row)}</div>
            </>
          )}
        </div>

        <aside className="split__rail">
          {/*
            Setup used to be the loudest thing on this page and it cannot
            finish on chain, which is the worst combination available: the most
            prominent control led to a dead end three screens later. It is
            still here, because the terms document and the policy it writes are
            real and worth reading, and it now says what it is before the
            click rather than after.
          */}
          <div className="rail__card">
            <h2 className="rail__title">Add another</h2>
            <p className="rail__note">
              {createBlocked === undefined
                ? "A spending limit, a shop, and the shop agreeing to it."
                : "Setup writes the real terms document and the real Cedar policy, and then stops: the relationship commits a consent anchor and setup has no Verify & Access proof to anchor yet."}
            </p>
            <button
              type="button"
              className={`btn ${createBlocked === undefined ? "btn--primary" : "btn--quiet"} btn--wide`}
              onClick={onNew}
            >
              <span>{createBlocked === undefined ? "Set up a relationship" : "Walk it anyway"}</span>
              <span className="key">N</span>
            </button>
          </div>

          <div className="rail__card rail__card--quiet">
            <h2 className="rail__title">What this page is</h2>
            <p className="rail__note">
              A reader of the contract. It holds no key, so nothing on screen can be changed from
              here without your wallet signing for it.
            </p>
            {viewing === null || viewing === undefined ? null : (
              <p className="rail__kv">
                <span className="rail__k">Owner</span>
                <span className="mono">{viewing}</span>
              </p>
            )}
            <p className="rail__links">
              <a href="/" rel="noreferrer">
                The shop's side of this relationship
              </a>
              <a href="https://github.com/Demiladepy/Coin" target="_blank" rel="noreferrer noopener">
                Source, and what is not finished
              </a>
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}

/**
 * What is still spendable across every live relationship, or null.
 *
 * Null when the live ones are not all in one asset. Adding base units across
 * two tokens would produce a number that is wrong in a way nobody would catch,
 * and the honest alternative — a figure per asset — is more arithmetic than
 * this line is worth.
 */
export function totalAllowed(live: readonly Relationship[]): string | null {
  const first = live[0];
  if (first === undefined) return "nothing";
  if (live.some((r) => r.status.tokenId !== first.status.tokenId)) return null;
  const sum = live.reduce((total, r) => total + r.status.remaining, 0n);
  return formatAmount(sum, first.status);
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
