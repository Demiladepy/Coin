/**
 * The contract's module schema, re-exported from `@coin/contract-client`.
 *
 * This file used to hold its own copy of the base64. The copy drifted: the
 * contract gained a `consent_anchor` field, `scripts/gen-schema.mjs` updated
 * the package's copy, and this one silently kept the old 6,571-byte schema.
 * Nothing failed at build time, because stale base64 is still valid base64 —
 * it would have failed in front of a judge, decoding a status view.
 *
 * So there is one generated artifact and everything else points at it.
 */
export { MODULE_SCHEMA_BASE64, MODULE_SCHEMA_BYTE_LENGTH, moduleSchemaBytes } from "@coin/contract-client/browser";
