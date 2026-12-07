export { type Canonical, CanonicalError, b64url, canonicalize, fromB64url, utf8 } from "./canonical.js";

export {
  ALGORITHM,
  type GeneratedKey,
  type PublicKeyJwk,
  type ReceiptSigner,
  type ReceiptVerifier,
  digest,
  generateReceiptKey,
  receiptKeyFromSeed,
  keyIdOf,
  signerFromPem,
  verifierFromJwk,
} from "./keys.js";

export {
  type ClaimedKid,
  type DocumentTyp,
  JWS_ALGORITHM,
  type JwsFailure,
  type JwsHeader,
  type JwsResult,
  type KidParts,
  OFFER_TYP,
  type ParsedJws,
  RECEIPT_TYP,
  claimedKid,
  compact,
  didWebKid,
  openCompact,
  readKid,
} from "./jws.js";

export {
  DID_PATH,
  type DidDocument,
  type VerificationMethod,
  didWeb,
  didWebDocument,
  resolveKid,
} from "./did.js";

export {
  EXTENSION_NAME,
  PAYLOAD_VERSION,
  type Artifact,
  type OfferExtras,
  type OfferPayload,
  type ReceiptExtras,
  type ReceiptPayload,
  type Verified,
  type VerifyFailure,
  receiptAnswersOffer,
  signOffer,
  signReceipt,
  verifyOffer,
  verifyReceipt,
} from "./documents.js";

export {
  type BookConfig,
  type HeldOffer,
  type HeldReceipt,
  InMemoryStore,
  MAX_OFFER_SECONDS,
  type OfferDraft,
  ReceiptBook,
  type ReceiptDraft,
  type ReceiptStore,
} from "./book.js";
