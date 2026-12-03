import { createHash, randomBytes } from "node:crypto";

/**
 * The off-chain half of a relationship.
 *
 * The chain stores only `sha256` of this document. Owner and shop each hold a
 * copy, and every payment is checked against the copy whose hash matches the
 * one on chain — so neither side can quietly change the terms after the fact.
 *
 * Keeping the document off-chain is deliberate: a shopping policy is private
 * business between an owner and a shop.
 */
export interface CoinTerms {
  readonly version: 1;
  /**
   * 32 random bytes, hex.
   *
   * Without this the hash would be brute-forceable. The rest of this document
   * is low-entropy — "EUR 60 a month, groceries and wine, vinoteca.example" is
   * maybe thirty bits — so hashing it alone would not keep it private. The salt
   * is what makes the privacy claim true. See docs/01-findings.md #5.
   */
  readonly salt: string;
  /** The sentence the human actually consented to, in plain language. */
  readonly statement: string;
  readonly owner: string;
  readonly agent: string;
  readonly shop: {
    readonly account: string;
    /** Bare hostname, lower-case, no port and no trailing dot. */
    readonly domain: string;
  };
  readonly token: {
    /** Registered PLT symbol, or `"CCD"`. Must match the x402 `asset`. */
    readonly id: string;
    readonly decimals: number;
  };
  /** Cap per period in base units, as a decimal string. */
  readonly cap: string;
  readonly periodSeconds: number;
  readonly leaseSeconds: number;
  /** The Cedar policy that decides which actions are allowed. */
  readonly cedarPolicy: string;
  /**
   * The agent's entry in Concordium's CIS-8004 Agent Registry, when it has one.
   *
   * Named here, inside the document the human consents to and the chain
   * hashes, rather than discovered from the payment — and that placement is
   * the whole value of it.
   *
   * Registration is open and free. "The account paying me belongs to some
   * registered active agent" is a check an attacker passes by registering an
   * agent of their own. What cannot be forged is a token id that was written
   * into these terms before the owner signed them and then committed on chain
   * as `policy_hash`: a shop can later ask the registry whether that exact
   * agent is still active, still owned by this owner, and still paying from
   * this account, and nobody can swap the question afterwards.
   *
   * Optional because a relationship can be set up with an unregistered agent.
   * A shop that insists on registration refuses those; one that does not, does
   * not. Either way the shop says which it is rather than inferring it.
   */
  readonly agentRegistry?: {
    /** CIS-8004 token id, decimal u64 as a string. */
    readonly tokenId: string;
  };
}

export class TermsError extends Error {}

/** A fresh 32-byte salt, hex. */
export function createSalt(): string {
  return randomBytes(32).toString("hex");
}

const HEX64 = /^[0-9a-f]{64}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;
const U64 = /^(0|[1-9][0-9]{0,19})$/;

/**
 * Canonical JSON, so that two independent implementations hash the same bytes.
 *
 * RFC 8785 in the small: object keys sorted by UTF-16 code unit (JavaScript's
 * default sort), no insignificant whitespace, `undefined` members dropped.
 *
 * Numbers are restricted to safe integers on purpose. Floating-point
 * formatting differs between languages, and a hash that depends on how a
 * language prints `0.1` is a hash that will one day disagree with itself. Every
 * amount in these terms is a decimal **string** for the same reason.
 */
export function canonicalJson(value: unknown): string {
  const write = (v: unknown): string => {
    if (v === null) return "null";
    switch (typeof v) {
      case "string":
        return JSON.stringify(v);
      case "boolean":
        return v ? "true" : "false";
      case "number": {
        if (!Number.isInteger(v) || !Number.isSafeInteger(v)) {
          throw new TermsError(
            `canonicalJson accepts only safe integers, got ${String(v)}; use a decimal string`,
          );
        }
        return String(v);
      }
      case "object": {
        if (Array.isArray(v)) return `[${v.map(write).join(",")}]`;
        const o = v as Record<string, unknown>;
        const keys = Object.keys(o)
          .filter((k) => o[k] !== undefined)
          .sort();
        return `{${keys.map((k) => `${JSON.stringify(k)}:${write(o[k])}`).join(",")}}`;
      }
      default:
        throw new TermsError(`canonicalJson cannot encode ${typeof v}`);
    }
  };
  return write(value);
}

/**
 * Reject a terms document the contract or the facilitator could not honour.
 *
 * Mirrors the contract's `check_terms`, so an owner app finds out here rather
 * than in a failed transaction.
 */
export function assertValidTerms(terms: CoinTerms): void {
  if (terms.version !== 1) throw new TermsError(`unsupported terms version ${terms.version}`);
  if (!HEX64.test(terms.salt)) throw new TermsError("salt must be 32 bytes of lower-case hex");
  if (terms.statement.trim() === "") throw new TermsError("statement must not be empty");
  if (!DECIMAL.test(terms.cap)) throw new TermsError("cap must be a decimal string in base units");
  if (BigInt(terms.cap) <= 0n) throw new TermsError("cap must be greater than zero");
  if (!Number.isInteger(terms.token.decimals) || terms.token.decimals < 0 || terms.token.decimals > 30) {
    throw new TermsError("token.decimals must be an integer between 0 and 30");
  }
  // These three bounds are the contract's, repeated here so the owner app can
  // show a useful message instead of a rejected transaction.
  if (!Number.isInteger(terms.periodSeconds) || terms.periodSeconds < 60 || terms.periodSeconds > 366 * 24 * 60 * 60) {
    throw new TermsError("periodSeconds must be between 60 and 366 days");
  }
  if (!Number.isInteger(terms.leaseSeconds) || terms.leaseSeconds < 1 || terms.leaseSeconds > 7 * 24 * 60 * 60) {
    throw new TermsError("leaseSeconds must be between 1 second and 7 days");
  }
  if (terms.shop.domain !== normaliseDomain(terms.shop.domain)) {
    throw new TermsError(`shop.domain must be normalised, e.g. "${normaliseDomain(terms.shop.domain)}"`);
  }
  if (terms.cedarPolicy.trim() === "") throw new TermsError("cedarPolicy must not be empty");
  if (terms.agentRegistry !== undefined && !U64.test(terms.agentRegistry.tokenId)) {
    throw new TermsError("agentRegistry.tokenId must be a decimal u64");
  }
}

/**
 * The 32-byte commitment the chain stores as `policy_hash`.
 *
 * Returned as lower-case hex, which is how `HashSha2256` renders in the
 * contract's schema.
 */
export function policyHash(terms: CoinTerms): string {
  assertValidTerms(terms);
  return sha256Hex(canonicalJson(terms));
}

/**
 * The commitment the chain stores as `shop_domain_hash`.
 *
 * Over the normalised bare hostname, so that `https://Vinoteca.Example:443/x`
 * and `http://vinoteca.example/y` agree.
 */
export function domainHash(domain: string): string {
  return sha256Hex(normaliseDomain(domain));
}

/** Lower-case bare hostname: no scheme, no port, no trailing dot, no path. */
export function normaliseDomain(input: string): string {
  let host = input.trim().toLowerCase();
  if (host.includes("://")) {
    try {
      host = new URL(host).hostname;
    } catch {
      throw new TermsError(`cannot read a hostname from ${JSON.stringify(input)}`);
    }
  } else {
    const slash = host.indexOf("/");
    if (slash >= 0) host = host.slice(0, slash);
    // Strip a port, but leave an IPv6 literal's colons alone.
    if (!host.startsWith("[")) {
      const colon = host.lastIndexOf(":");
      if (colon >= 0) host = host.slice(0, colon);
    }
  }
  while (host.endsWith(".")) host = host.slice(0, -1);
  if (host === "") throw new TermsError(`cannot read a hostname from ${JSON.stringify(input)}`);
  return host;
}

/** Hostname of a resource URL, normalised the same way. */
export function domainOfUrl(url: string): string {
  return normaliseDomain(new URL(url).hostname);
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}
