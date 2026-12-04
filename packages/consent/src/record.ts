import { createHash } from "node:crypto";
import { canonicalJson } from "@coin/policy";

/**
 * # What a human consented to, and the proof that a human did
 *
 * Concordium's Verify and Access pattern has three pieces, and the names
 * matter because the shape of this package follows them:
 *
 * - the **VAR** (Verification Audit Record) is the service provider's private
 *   record that a check happened. It carries no personal data — only that a
 *   proof was made, of what, and when.
 * - the **VAA** (Verification Audit Anchor) is a transaction the provider
 *   writes on chain carrying a hash of the VAR. It is the notarised timestamp.
 * - the auditor's job is to hash the VAR and compare it to the anchor.
 *
 * In Coin the provider is Coin. The owner proving they are a real verified
 * person before authorising an agent *is* a verification flow, so Coin keeps a
 * VAR, anchors it, and then names that anchor inside the consent document
 * whose hash the relationship contract stores.
 *
 * That gives one chain a stranger can walk end to end:
 *
 * ```
 *   contract.consent_anchor  ==  sha256(consent document)
 *   consent.verificationAnchor  ->  a finalised REGISTER_DATA transaction
 *   that transaction's data     ==  "coin-vaa-1:" + sha256(verification record)
 *   the verification record     ->  says this owner proved these statements
 * ```
 *
 * Break any link and the check fails. Nothing in it is a string Coin asked a
 * reader to believe — see docs/01-findings.md #6 for what this replaced.
 */

/**
 * The record that a verification happened. Coin's VAR.
 *
 * **No personal data, by construction.** `statements` holds what was proved,
 * not what it was proved about: `"age:over_18"`, never a date of birth;
 * `"residence:eu"`, never an address. A zero-knowledge proof that leaks its
 * subject into an audit record has wasted the proof, and this record is hashed
 * on chain where it could never be withdrawn.
 */
export interface VerificationRecord {
  readonly version: 1;
  /** Opaque id for the proof session. Not derived from the person. */
  readonly session: string;
  /** The Concordium account the proof was bound to — the owner's. */
  readonly subject: string;
  /** The account that writes the anchor. Coin's verifier, not the owner's. */
  readonly verifier: string;
  /** CAIP-2 identifier of the chain the anchor is written to. */
  readonly network: string;
  /**
   * What was proved, as predicate names. Sorted and deduplicated on
   * construction so two records of the same facts hash alike.
   */
  readonly statements: readonly string[];
  /** RFC 3339, when the proof was accepted. */
  readonly provedAt: string;
  /** Which identity provider issued the credential, when the proof says. */
  readonly idProvider?: string;
}

export class ConsentError extends Error {}

const HEX64 = /^[0-9a-f]{64}$/;
/** Deliberately narrow: a predicate name, never a value. */
const STATEMENT = /^[a-z][a-z0-9_]*:[a-z0-9_]+$/;

/**
 * Build a record, refusing anything that would put a person into it.
 *
 * The validation here is not politeness. This document's hash goes on a public
 * chain and stays there; a free-text field somebody later writes a name into
 * would be a privacy failure that cannot be undone.
 */
export function verificationRecord(input: {
  readonly session: string;
  readonly subject: string;
  readonly verifier: string;
  readonly network: string;
  readonly statements: readonly string[];
  readonly provedAt: Date | string;
  readonly idProvider?: string;
}): VerificationRecord {
  if (input.session.trim() === "") throw new ConsentError("the session id must not be empty");
  if (input.subject === input.verifier) {
    throw new ConsentError("the verifier must not be the subject: nobody verifies themselves");
  }
  if (input.statements.length === 0) {
    throw new ConsentError("a record with no statements records that nothing was proved");
  }
  for (const statement of input.statements) {
    if (!STATEMENT.test(statement)) {
      throw new ConsentError(
        `"${statement}" is not a predicate name like "age:over_18" — a verification record must not carry values`,
      );
    }
  }
  const provedAt = typeof input.provedAt === "string" ? new Date(input.provedAt) : input.provedAt;
  if (Number.isNaN(provedAt.getTime())) throw new ConsentError("provedAt is not a time");

  return {
    version: 1,
    session: input.session,
    subject: input.subject,
    verifier: input.verifier,
    network: input.network,
    statements: [...new Set(input.statements)].sort(),
    provedAt: provedAt.toISOString(),
    ...(input.idProvider === undefined ? {} : { idProvider: input.idProvider }),
  };
}

/**
 * The hash the anchor carries.
 *
 * Concordium's documentation tells an auditor to "run the VAR through a
 * hashing algorithm and compare" but never says which algorithm, which
 * encoding, or where in the transaction the result sits — see
 * docs/01-findings.md #26. So Coin states it: SHA-256 over the same canonical
 * JSON the terms use, hex, lower case.
 */
export function recordHash(record: VerificationRecord): string {
  return createHash("sha256").update(canonicalJson(record), "utf8").digest("hex");
}

export function isRecordHash(value: unknown): value is string {
  return typeof value === "string" && HEX64.test(value);
}
