/**
 * `1800` with 2 decimals and `EURR` → `"18.00 EURR"`.
 *
 * Deliberately in a file of its own with no imports: the owner app renders this
 * in a browser, and everything else in this package reaches for Cedar's WASM or
 * `node:crypto` somewhere down the chain.
 */
export function formatAmount(amount: bigint, token: { decimals: number; tokenId: string }): string {
  const { decimals, tokenId } = token;
  const negative = amount < 0n;
  const value = negative ? -amount : amount;
  const body = (() => {
    if (decimals === 0) return value.toString();
    const s = value.toString().padStart(decimals + 1, "0");
    return `${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals)}`;
  })();
  return `${negative ? "-" : ""}${body} ${tokenId}`;
}
