import type { RelationshipStatus } from "@coin/authority/browser";
import { formatAmount } from "@coin/authority/browser";

/**
 * Which face the coin shows. The coin's state *is* the product's state, so one
 * glance tells the owner what each agent may still do.
 */
export type CoinFace =
  /** Heads, live. The agent may act. */
  | "live"
  /** Heads, but the rim is nearly out. Renew or it stops by itself. */
  | "expiring"
  /** Heads, waiting for the shop to accept. Nothing is live yet. */
  | "pending"
  /** Tails, stamped void. Revoked, ended, or the lease ran out. */
  | "void";

export interface CoinView {
  readonly face: CoinFace;
  /**
   * How much lease is left, 0 to 1. The rim drains like a clock as expiry
   * nears; a renewal refills it.
   */
  readonly rim: number;
  /**
   * How much of the budget is spent, 0 to 1. This is the face fill.
   */
  readonly fill: number;
  /**
   * The one line the owner reads. Carries the state **in words**, never in
   * colour alone — "Allowed at vinoteca.example until 14:05".
   */
  readonly headline: string;
  /** "EUR 18.00 of EUR 60.00 spent, EUR 42.00 left." */
  readonly detail: string;
  /** Plain language, no units or jargon: "stops in 3 hours". */
  readonly leaseWords: string;
  /** Whether the Stop button does anything. */
  readonly canStop: boolean;
  /** Whether renewing would do anything. */
  readonly canRenew: boolean;
  /**
   * True when the big flip animation should play: the coin turning to tails and
   * being stamped void. The only big animation in the product.
   */
  readonly justVoided: boolean;
}

export interface CoinViewOptions {
  /** Defaults to now. */
  readonly now?: Date;
  /**
   * The lease length the terms grant, in seconds, used as the rim's full
   * scale. Without it the rim is scaled against whatever remains of a day,
   * which still drains correctly but refills to less than full.
   */
  readonly leaseSeconds?: number;
  /** The previous face, so a transition into `void` can be animated once. */
  readonly previousFace?: CoinFace;
  /** Shop domain, for the headline. Falls back to the shop's account. */
  readonly shopDomain?: string;
  /** For formatting times in the owner's own locale and zone. */
  readonly timeZone?: string;
  readonly locale?: string;
}

/** Below this much lease left, the coin warns rather than reassures. */
export const EXPIRING_FRACTION = 0.15;
/** ...or below this long, whichever comes first. */
export const EXPIRING_SECONDS = 60 * 60;

/**
 * Turn the contract's answer into the coin.
 *
 * Pure, and the single place the owner app decides what the owner is told, so
 * the web app, the phone layout and the video overlay cannot disagree about
 * what a relationship currently means.
 */
export function viewCoin(status: RelationshipStatus, options: CoinViewOptions = {}): CoinView {
  const now = options.now ?? new Date();
  const where = options.shopDomain ?? shorten(status.shop);

  const leaseSecondsLeft = Math.max(0, Math.floor((status.leaseExpiry.getTime() - now.getTime()) / 1000));
  const scale = options.leaseSeconds ?? Math.max(leaseSecondsLeft, 1);
  const rim = clamp01(leaseSecondsLeft / scale);

  const fill = status.cap > 0n ? clamp01(Number(status.spentThisPeriod) / Number(status.cap)) : 0;
  const spent = formatAmount(status.spentThisPeriod, status);
  const cap = formatAmount(status.cap, status);
  const left = formatAmount(status.remaining, status);

  const face = chooseFace(status, leaseSecondsLeft, rim);
  const leaseWords = describeLease(status, leaseSecondsLeft);

  const headline = writeHeadline(status, face, where, now, options);
  const detail =
    face === "void" || face === "pending"
      ? `${spent} of ${cap} was spent this period.`
      : `${spent} of ${cap} spent, ${left} left.`;

  return {
    face,
    rim,
    fill,
    headline,
    detail,
    leaseWords,
    canStop: status.state === "Pending" || status.state === "Active",
    canRenew: status.state === "Active",
    justVoided: face === "void" && options.previousFace !== undefined && options.previousFace !== "void",
  };
}

function chooseFace(status: RelationshipStatus, secondsLeft: number, rim: number): CoinFace {
  if (status.state === "Revoked" || status.state === "Ended") return "void";
  if (!status.live) {
    // Active but lapsed, or pending past its accept window.
    return status.state === "Pending" && status.reason === "AwaitingShop" ? "pending" : "void";
  }
  if (status.state === "Pending") return "pending";
  if (rim <= EXPIRING_FRACTION || secondsLeft <= EXPIRING_SECONDS) return "expiring";
  return "live";
}

function writeHeadline(
  status: RelationshipStatus,
  face: CoinFace,
  where: string,
  now: Date,
  options: CoinViewOptions,
): string {
  switch (face) {
    case "void":
      switch (status.reason) {
        case "RevokedByOwner":
          return `Stopped. Your agent can no longer buy at ${where}.`;
        case "EndedByShop":
          return `Closed by ${where}. Your agent can no longer buy there.`;
        case "LeaseExpired":
          return `Lapsed. Your agent stopped buying at ${where} because nothing renewed it.`;
        case "AcceptWindowClosed":
          return `${where} never accepted this, so it has expired.`;
        default:
          return `Not allowed at ${where}.`;
      }
    case "pending":
      return `Waiting for ${where} to accept. Your agent cannot buy anything yet.`;
    case "expiring":
      return `Allowed at ${where}, but ${describeLease(status, secondsBetween(now, status.leaseExpiry))}.`;
    case "live":
      return `Allowed at ${where} until ${clockTime(status.leaseExpiry, options)}.`;
  }
}

function describeLease(status: RelationshipStatus, secondsLeft: number): string {
  if (status.state === "Revoked") return "stopped by you";
  if (status.state === "Ended") return "closed by the shop";
  if (secondsLeft <= 0) return "already lapsed";
  if (secondsLeft < 60) return `stops in ${secondsLeft} second${secondsLeft === 1 ? "" : "s"}`;
  const minutes = Math.floor(secondsLeft / 60);
  if (minutes < 60) return `stops in ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `stops in ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `stops in ${days} day${days === 1 ? "" : "s"}`;
}

/** `"14:05"`, in the owner's zone. */
function clockTime(when: Date, options: CoinViewOptions): string {
  try {
    return new Intl.DateTimeFormat(options.locale, {
      hour: "numeric",
      minute: "2-digit",
      ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
    }).format(when);
  } catch {
    return when.toISOString().slice(11, 16);
  }
}

function secondsBetween(from: Date, to: Date): number {
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 1000));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** `3kBx…UuN`, for when there is no domain to show. */
function shorten(account: string): string {
  return account.length <= 12 ? account : `${account.slice(0, 4)}…${account.slice(-3)}`;
}
