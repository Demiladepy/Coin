import { recordHashOfAnchor } from "./anchor.js";
import { hashConsent, type ConsentDocument } from "./document.js";
import { recordHash, type VerificationRecord } from "./record.js";

/** One transaction, as much of it as this check needs. */
export interface AnchorTransaction {
  readonly hash: string;
  /** Null for transactions with no account sender, e.g. chain updates. */
  readonly sender: string | null;
  readonly finalized: boolean;
  readonly succeeded: boolean;
  /** Concordium's account-transaction type name, e.g. `REGISTER_DATA`. */
  readonly kind: string | null;
  /** The `DataRegistered` payload, hex, when the transaction registered data. */
  readonly dataHex: string | null;
  /** Block time, RFC 3339, when known. */
  readonly at: string | null;
}

/**
 * Somewhere to read a transaction from.
 *
 * Returns null when the chain has no such transaction, and throws when it
 * could not be asked. Those are different facts and the check keeps them
 * apart: "no such transaction" is an answer, "I could not look" is not.
 */
export interface ChainReader {
  transaction(hash: string): Promise<AnchorTransaction | null>;
}

export type ConsentRefusal =
  | "consent_mismatch"
  | "no_verification"
  | "wrong_subject"
  | "wrong_verifier"
  | "record_mismatch"
  | "anchor_missing"
  | "anchor_unfinalised"
  | "anchor_failed"
  | "anchor_wrong_kind"
  | "anchor_wrong_sender"
  | "anchor_unreadable"
  | "anchor_names_another_record"
  | "anchored_after_consent"
  | "unreachable";

export const CONSENT_MESSAGES: Readonly<Record<ConsentRefusal, string>> = {
  consent_mismatch: "this consent document is not the one the contract anchored",
  no_verification: "this consent names no identity proof",
  wrong_subject: "the verification was about a different account than the owner",
  wrong_verifier: "the verification record names a different verifier than the consent does",
  record_mismatch: "the verification record is not the one this consent names",
  anchor_missing: "the chain has no such transaction",
  anchor_unfinalised: "the anchor transaction is not finalised",
  anchor_failed: "the anchor transaction did not succeed",
  anchor_wrong_kind: "the anchor transaction did not register data",
  anchor_wrong_sender: "the anchor was written by a different account than the verifier",
  anchor_unreadable: "the anchor's data is not a Coin verification anchor",
  anchor_names_another_record: "the anchor names a different verification record",
  anchored_after_consent: "the identity proof was anchored after the consent it supposedly backs",
  unreachable: "the chain could not be read",
};

export interface ConsentCheck {
  readonly consent: ConsentDocument;
  /** The verification record the owner's side holds. */
  readonly record: VerificationRecord;
  /** `consent_anchor` as the relationship contract stores it. */
  readonly anchoredConsentHash: string;
  readonly reader: ChainReader;
}

/**
 * Walk the chain from the relationship to the identity event, and refuse at
 * the first link that does not hold.
 *
 * Ordered so that each step only runs once the previous one has established
 * what it is about. The document is matched to the contract before anything
 * is read from it, and the record is matched to the document before a
 * transaction is fetched — so a wrong document never causes a network call,
 * and a reader never sees a hash the contract has not committed to.
 *
 * Returns null when every link holds.
 */
export async function checkConsent(input: ConsentCheck): Promise<ConsentRefusal | null> {
  const { consent, record } = input;

  // 1. Is this the document the contract committed to? Everything below is
  //    read out of it, so nothing else means anything until this holds.
  if (hashConsent(consent) !== input.anchoredConsentHash.toLowerCase()) return "consent_mismatch";

  const verification = consent.verification;
  if (verification === undefined) return "no_verification";

  // 2. Is the record about the right person, and from the right verifier?
  if (record.subject !== consent.owner) return "wrong_subject";
  if (record.verifier !== verification.verifier) return "wrong_verifier";

  // 3. Is it the record this consent names? Checked before the network call,
  //    so a mismatched record cannot be used to probe the chain.
  if (recordHash(record) !== verification.recordHash.toLowerCase()) return "record_mismatch";

  let anchor: AnchorTransaction | null;
  try {
    anchor = await input.reader.transaction(verification.anchor);
  } catch {
    return "unreachable";
  }
  if (anchor === null) return "anchor_missing";

  // 4. Is the anchor a real, settled, successful data registration by the
  //    verifier? Finalisation first: an unfinalised transaction can still
  //    disappear, and an anchor that can disappear anchors nothing.
  if (!anchor.finalized) return "anchor_unfinalised";
  if (!anchor.succeeded) return "anchor_failed";
  if (anchor.kind !== "REGISTER_DATA") return "anchor_wrong_kind";
  if (anchor.sender !== verification.verifier) return "anchor_wrong_sender";

  // 5. Does it carry this record's hash?
  if (anchor.dataHex === null) return "anchor_unreadable";
  const named = recordHashOfAnchor(anchor.dataHex);
  if (named === null) return "anchor_unreadable";
  if (named !== verification.recordHash.toLowerCase()) return "anchor_names_another_record";

  // 6. Did it happen before the consent it backs?
  //
  //    A proof anchored afterwards cannot have been what the human was shown,
  //    and this is the one check that catches a consent assembled later out of
  //    parts that are each individually genuine. Unknown block times do not
  //    fail it: the chain not telling us when is not evidence of anything.
  if (anchor.at !== null) {
    const anchored = Date.parse(anchor.at);
    const agreed = Date.parse(consent.agreedAt);
    if (!Number.isNaN(anchored) && !Number.isNaN(agreed) && anchored > agreed) {
      return "anchored_after_consent";
    }
  }

  return null;
}
