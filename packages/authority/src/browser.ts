/**
 * The part of this package a browser can load.
 *
 * The main entry point reaches the tenth rule, which reaches Cedar's WASM and
 * `node:crypto`. The owner app needs none of that — only the shape of a
 * relationship and a way to print an amount — so the boundary is declared here
 * as a subpath export rather than left to tree-shaking, which a dev server does
 * not do.
 */
export type {
  AgentRegistryRef,
  CoinRefusal,
  RelationshipReason,
  RelationshipState,
  RelationshipStatus,
} from "./types.js";

export { formatAmount } from "./format.js";
