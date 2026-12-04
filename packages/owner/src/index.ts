export type { RelationshipChoices } from "./choices.js";

export { SetupError, actionWords, parseMajorUnits, writePolicy, writeStatement } from "./statement.js";

export {
  type CreateParams,
  type PreparedRelationship,
  prepareRelationship,
} from "./setup.js";

// Re-exported so callers that only know about setting up a relationship do not
// have to learn a second package to hash the consent it produced.
export { hashConsent } from "@coin/consent";
export type { ConsentDocument, VerificationReference } from "@coin/consent";

export {
  EXPIRING_FRACTION,
  EXPIRING_SECONDS,
  type CoinFace,
  type CoinView,
  type CoinViewOptions,
  viewCoin,
} from "./coin.js";
