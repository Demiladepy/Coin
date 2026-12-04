import { createHash } from "node:crypto";
import { canonicalJson } from "@coin/policy";

/**
 * The link from a consent document to the identity event behind it.
 *
 * All three fields or none. An anchor with no record hash cannot be checked
 * against anything; a record hash with no anchor is a hash of a file we hold;
 * either without the verifier account means a reader cannot tell whose
 * transaction should have written it. Making it one optional member rather
 * than three optional fields is what stops a half-filled consent existing.
 */
export interface VerificationReference {
  /** Transaction hash of the on-chain anchor, lower-case hex. */
  readonly anchor: string;
  /** SHA-256 of the verification record the anchor carries. */
  readonly recordHash: string;
  /** The account that wrote the anchor — the verifier, not the owner. */
  readonly verifier: string;
}

/**
 * The owner's consent, in the shape Concordium's Human Consent Request
 * anchors.
 *
 * Human Consent Request is an identity proof with consent wording attached,
 * anchored on chain with the same audit-anchor pattern as Verify and Access.
 * Concordium confirmed that the wording itself "is defined by the use-case,
 * and is not visible on chain", so the wording is Coin's to choose and the
 * anchor is a hash of this document.
 *
 * `verification` is what makes that anchor mean anything. Without it the
 * anchor is a hash of a sentence Coin wrote and proves only that Coin can
 * hash. With it, the consent names a finalised transaction that a reader can
 * open in a block explorer.
 */
export interface ConsentDocument {
  readonly version: 1;
  /** What the human was shown and agreed to, word for word. */
  readonly statement: string;
  readonly owner: string;
  readonly agent: string;
  readonly shop: string;
  /** The terms this consent is for. */
  readonly policyHash: string;
  /** RFC 3339, when the human said yes. */
  readonly agreedAt: string;
  /** The identity event behind the consent, when there is one. */
  readonly verification?: VerificationReference;
}

/**
 * The anchor the relationship contract stores as `consent_anchor`.
 *
 * Uses the same `canonicalJson` as the terms hash rather than a second
 * implementation: two ways to canonicalise is two ways to disagree.
 */
export function hashConsent(consent: ConsentDocument): string {
  return createHash("sha256").update(canonicalJson(consent), "utf8").digest("hex");
}
