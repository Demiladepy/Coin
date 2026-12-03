/**
 * The browser-safe half of the contract client.
 *
 * `client.ts` signs transactions with a local key, which is the right shape for
 * the shop's spend recorder and the watcher — both of which run on a server and
 * hold one. The owner app holds no key at all: the owner's authority lives in
 * their wallet, and the wallet does the signing.
 *
 * So the app needs the *decoding* and none of the signing, and importing the
 * barrel would drag the signing in behind it. Same split as
 * `@coin/owner/browser` and `@coin/authority/browser`.
 */
export {
  DecodeError,
  decodeStatusResponse,
  asBigInt,
  asEnumTag,
  asOptionalAccount,
  asTimestamp,
} from "./decode.js";

export { CONTRACT_NAME } from "./names.js";

export {
  MODULE_SCHEMA_BASE64,
  MODULE_SCHEMA_BYTE_LENGTH,
  moduleSchemaBytes,
} from "./schema.js";
