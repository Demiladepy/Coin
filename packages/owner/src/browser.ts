/**
 * The part of this package a browser can load: everything except hashing.
 *
 * Preparing a relationship hashes its terms, which needs `node:crypto`; that
 * happens when the owner commits, next to the wallet. Showing them the sentence
 * they are agreeing to, and drawing the coin, does not.
 */
export type { RelationshipChoices } from "./choices.js";

export { SetupError, actionWords, parseMajorUnits, writePolicy, writeStatement } from "./statement.js";

export {
  EXPIRING_FRACTION,
  EXPIRING_SECONDS,
  type CoinFace,
  type CoinView,
  type CoinViewOptions,
  viewCoin,
} from "./coin.js";
