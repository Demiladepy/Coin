/**
 * The chain layer, behind one dynamic import.
 *
 * Everything reachable from here pulls in `@concordium/web-sdk` — about a
 * megabyte of JavaScript. The demo store needs none of it, and the demo store
 * is what a fresh clone and a first look both run.
 *
 * So the app reaches this module with `await import()`, and only once a
 * contract is configured and the owner has asked to connect. A conference
 * connection should not have to fetch a chain SDK to show someone a dashboard.
 *
 * The wallet's *states* and the explorer links are deliberately not here:
 * `wallet-state.ts` and `config.ts` are SDK-free so the UI can render both
 * without crossing this boundary.
 */
export { ChainSource } from "./source.js";
export { DETECT_TIMEOUT_MS, connect, detect } from "./wallet.js";
