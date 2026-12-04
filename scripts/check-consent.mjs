#!/usr/bin/env node
/**
 * Walk the chain from a relationship's consent to the identity event behind it.
 *
 *   node scripts/check-consent.mjs [anchorTxHash] [mainnet|testnet]
 *
 * Reads the real Concordium chain through the public explorer API. No node, no
 * account, no keys. With no arguments it runs against a genuine mainnet
 * REGISTER_DATA transaction from 2021 — which is the right shape and the wrong
 * record, so the check reaches the chain and then refuses. That refusal is the
 * point: every link is compared against a hash committed before the lookup.
 */
import {
  anchorBytes,
  anchorText,
  CONSENT_MESSAGES,
  CcdScanReader,
  checkConsent,
  explorerTransactionUrl,
  hashConsent,
  recordHash,
  verificationRecord,
} from "@coin/consent";

const SOMEBODY_ELSES_ANCHOR = "f05c49d701a8a9358d4f83df59f2168bdf6d29f13b232e6c185889be769acd4e";
const anchor = process.argv[2] ?? SOMEBODY_ELSES_ANCHOR;
const network = process.argv[3] ?? (anchor === SOMEBODY_ELSES_ANCHOR ? "mainnet" : "testnet");

const ok = (s) => console.log(`  \u2713 ${s}`);
const no = (s) => console.log(`  \u2717 ${s}`);

// The owner's side. No personal data anywhere in it — that is the whole
// bargain of a zero-knowledge proof, and an audit record that leaks the
// subject would have thrown the proof away.
const record = verificationRecord({
  session: "demo-session-01",
  subject: "2wkBET2rRgE8pahuaczxKbmv7ciehqsne57F9gtzf1PVdr2VP3",
  verifier: "3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8",
  network: "ccd:4221332d34e1694168c2a0c0b3fd0f27",
  statements: ["age:over_18", "residence:eu"],
  provedAt: "2026-12-01T11:58:00.000Z",
});

const consent = {
  version: 1,
  statement: "EUR 60 a month at vinoteca.example, groceries and wine only.",
  owner: record.subject,
  agent: "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN",
  shop: "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW",
  policyHash: "b".repeat(64),
  agreedAt: "2026-12-01T12:00:00.000Z",
  verification: { anchor, recordHash: recordHash(record), verifier: record.verifier },
};

console.log("\nThe verification record — the owner's side, kept off chain");
ok(`proved ${record.statements.join(", ")} about ${record.subject.slice(0, 12)}\u2026`);
ok(`no name, no date of birth, no document number: ${record.statements.length} predicates and nothing else`);
ok(`SHA-256 ${recordHash(record)}`);

console.log("\nThe anchor those bytes would become");
ok(`${anchorText(recordHash(record))}`);
ok(`${anchorBytes(recordHash(record)).length} bytes of a 256-byte RegisterData payload`);

console.log("\nThe consent the contract anchors");
ok(`sha256(consent) = ${hashConsent(consent)}`);
ok("the verification reference is inside it, so the chain records which kind of consent this was");

console.log(`\nThe check, against ${network}`);
console.log(`  \u2192 ${explorerTransactionUrl(anchor, network)}`);

const verdict = await checkConsent({
  consent,
  record,
  anchoredConsentHash: hashConsent(consent),
  reader: new CcdScanReader({ network }),
});

if (verdict === null) {
  ok("every link holds: contract \u2192 consent \u2192 anchor \u2192 record");
} else {
  no(`${verdict}: ${CONSENT_MESSAGES[verdict]}`);
}

if (anchor === SOMEBODY_ELSES_ANCHOR) {
  console.log("\nThat refusal is the expected result, and it is the demonstration.");
  console.log("The transaction is real, finalised, a REGISTER_DATA, and carries a label:sha256");
  console.log("anchor \u2014 the right shape in every respect. It is not this consent's anchor,");
  console.log("and the check stops at the first link that does not hold, not the last. Nothing");
  console.log("about a consent is taken on the word of the document.");
}
process.exit(verdict === null ? 0 : 1);
