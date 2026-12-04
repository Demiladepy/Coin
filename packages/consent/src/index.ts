export { ANCHOR_LABEL, anchorBytes, anchorText, readAnchorText, recordHashOfAnchor } from "./anchor.js";
export { CCDSCAN, CcdScanReader, explorerTransactionUrl, readTransaction } from "./ccdscan.js";
export { CONSENT_MESSAGES, checkConsent } from "./check.js";
export type { AnchorTransaction, ChainReader, ConsentCheck, ConsentRefusal } from "./check.js";
export { hashConsent } from "./document.js";
export type { ConsentDocument, VerificationReference } from "./document.js";
export { ConsentError, isRecordHash, recordHash, verificationRecord } from "./record.js";
export type { VerificationRecord } from "./record.js";
