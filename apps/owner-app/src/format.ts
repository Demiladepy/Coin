/** `3kBx…UuN` — enough of an account to recognise, short enough to read. */
export function shortenAccount(account: string): string {
  return account.length <= 12 ? account : `${account.slice(0, 4)}…${account.slice(-3)}`;
}

/** `7f3a9c1e…f815c2e` — a hash the owner can compare against the shop's copy. */
export function shortenHash(hash: string): string {
  return hash.length <= 20 ? hash : `${hash.slice(0, 8)}…${hash.slice(-7)}`;
}

/**
 * `Thu 18 Dec, 14:05` — a date a human reads, in their own zone and their own
 * clock convention. `hour: "numeric"` rather than `"2-digit"`, so a 12-hour
 * locale does not get a leading zero on `04:51 PM`.
 */
export function dateWords(when: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(when);
}

/**
 * `4 min left`, `20 hr left`, `3 days left`.
 *
 * The list needs the lease in a few characters: the long form wrapped to two
 * lines and made every row a different height. The relationship screen still
 * uses the full sentence, where there is room for it.
 */
export function compactLease(expiry: Date, now: Date): string {
  const seconds = Math.max(0, Math.floor((expiry.getTime() - now.getTime()) / 1000));
  if (seconds === 0) return "lapsed";
  if (seconds < 60) return `${seconds}s left`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hr left`;
  return `${Math.floor(hours / 24)} days left`;
}
