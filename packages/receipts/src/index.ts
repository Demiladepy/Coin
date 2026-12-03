export { type Canonical, CanonicalError, b64url, canonicalize, fromB64url, utf8 } from "./canonical.js";

export {
  ALGORITHM,
  type GeneratedKey,
  type PublicKeyJwk,
  type ReceiptSigner,
  type ReceiptVerifier,
  digest,
  generateReceiptKey,
  keyIdOf,
  signerFromPem,
  verifierFromJwk,
} from "./keys.js";

export {
  OFFER_VERSION,
  type Offer,
  type Receipt,
  type Signed,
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
  InMemoryStore,
  MAX_OFFER_SECONDS,
  type OfferDraft,
  ReceiptBook,
  type ReceiptDraft,
  type ReceiptStore,
} from "./book.js";
