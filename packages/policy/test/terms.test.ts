import { describe, expect, it } from "vitest";
import type { CoinTerms } from "../src/index.js";
import {
  TermsError,
  canonicalJson,
  createSalt,
  domainHash,
  domainOfUrl,
  normaliseDomain,
  policyHash,
} from "../src/index.js";
import { wineShopTerms } from "./fixtures.js";

describe("canonicalJson", () => {
  it("sorts object keys so member order cannot change the hash", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalJson({ a: 2, b: 1 })).toBe(canonicalJson({ b: 1, a: 2 }));
  });

  it("sorts nested keys too", () => {
    expect(canonicalJson({ z: { d: 1, c: 2 } })).toBe('{"z":{"c":2,"d":1}}');
  });

  it("drops undefined members rather than encoding them", () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it("keeps array order, which is meaningful", () => {
    expect(canonicalJson([3, 1, 2])).toBe("[3,1,2]");
  });

  it("refuses non-integer numbers, because float formatting is not portable", () => {
    expect(() => canonicalJson({ a: 0.1 })).toThrow(TermsError);
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(TermsError);
    expect(() => canonicalJson({ a: Number.MAX_VALUE })).toThrow(TermsError);
  });

  it("refuses values it cannot encode", () => {
    expect(() => canonicalJson({ a: 1n })).toThrow(TermsError);
    expect(() => canonicalJson({ a: () => 1 })).toThrow(TermsError);
  });
});

describe("policyHash", () => {
  it("is 32 bytes of lower-case hex, matching the contract's HashSha2256", () => {
    expect(policyHash(wineShopTerms())).toMatch(/^[0-9a-f]{64}$/);
  });

  it("does not depend on the order the document was built in", () => {
    const a = wineShopTerms();
    // The same terms, every key written in the opposite order, nested objects
    // included. Two implementations that build the document differently must
    // still commit to the same bytes.
    const reordered: CoinTerms = {
      cedarPolicy: a.cedarPolicy,
      leaseSeconds: a.leaseSeconds,
      periodSeconds: a.periodSeconds,
      cap: a.cap,
      token: { decimals: a.token.decimals, id: a.token.id },
      shop: { domain: a.shop.domain, account: a.shop.account },
      agent: a.agent,
      owner: a.owner,
      statement: a.statement,
      salt: a.salt,
      version: a.version,
    };
    expect(policyHash(reordered)).toBe(policyHash(a));
  });

  it("changes when any term changes", () => {
    const base = policyHash(wineShopTerms());
    expect(policyHash(wineShopTerms({ cap: "6001" }))).not.toBe(base);
    expect(policyHash(wineShopTerms({ periodSeconds: 60 }))).not.toBe(base);
    expect(policyHash(wineShopTerms({ leaseSeconds: 3600 }))).not.toBe(base);
    expect(policyHash(wineShopTerms({ cedarPolicy: "permit (principal, action, resource);" }))).not.toBe(base);
    expect(policyHash(wineShopTerms({ statement: "something else" }))).not.toBe(base);
  });

  it("differs for the same terms under a different salt — the point of the salt", () => {
    const a = policyHash(wineShopTerms({ salt: "a".repeat(64) }));
    const b = policyHash(wineShopTerms({ salt: "b".repeat(64) }));
    expect(a).not.toBe(b);
  });

  it("refuses a document the contract would reject", () => {
    expect(() => policyHash(wineShopTerms({ cap: "0" }))).toThrow(TermsError);
    expect(() => policyHash(wineShopTerms({ cap: "-1" }))).toThrow(TermsError);
    expect(() => policyHash(wineShopTerms({ cap: "6000.5" }))).toThrow(TermsError);
    // The contract's own bounds: period 60s..366d, lease 1s..7d.
    expect(() => policyHash(wineShopTerms({ periodSeconds: 59 }))).toThrow(TermsError);
    expect(() => policyHash(wineShopTerms({ leaseSeconds: 7 * 24 * 60 * 60 + 1 }))).toThrow(TermsError);
    expect(() => policyHash(wineShopTerms({ salt: "short" }))).toThrow(TermsError);
    expect(() => policyHash(wineShopTerms({ cedarPolicy: "   " }))).toThrow(TermsError);
    expect(() => policyHash(wineShopTerms({ statement: "" }))).toThrow(TermsError);
  });

  it("refuses an unnormalised shop domain, so the domain hash cannot disagree", () => {
    expect(() => policyHash(wineShopTerms({ shop: { account: "x", domain: "Vinoteca.Example" } }))).toThrow(
      TermsError,
    );
  });
});

describe("createSalt", () => {
  it("returns 32 bytes of hex and does not repeat itself", () => {
    const a = createSalt();
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(createSalt());
  });
});

describe("domain handling", () => {
  it("normalises case, scheme, port, path and trailing dots to one form", () => {
    for (const input of [
      "vinoteca.example",
      "Vinoteca.Example",
      "VINOTECA.EXAMPLE.",
      "https://vinoteca.example",
      "https://Vinoteca.Example:443/shop/wine?x=1",
      "vinoteca.example:8080",
      "vinoteca.example/shop",
    ]) {
      expect(normaliseDomain(input), input).toBe("vinoteca.example");
    }
  });

  it("hashes every spelling of a host to the same value", () => {
    const expected = domainHash("vinoteca.example");
    expect(domainHash("HTTPS://Vinoteca.Example:443/wine")).toBe(expected);
    expect(domainOfUrl("https://Vinoteca.Example:443/wine")).toBe("vinoteca.example");
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });

  it("gives different hosts different hashes", () => {
    expect(domainHash("vinoteca.example")).not.toBe(domainHash("evil.example"));
    // A subdomain is a different host, not the same shop.
    expect(domainHash("vinoteca.example")).not.toBe(domainHash("shop.vinoteca.example"));
  });

  it("refuses input with no hostname in it", () => {
    expect(() => normaliseDomain("")).toThrow(TermsError);
    expect(() => normaliseDomain("   ")).toThrow(TermsError);
    expect(() => normaliseDomain("/just/a/path")).toThrow(TermsError);
  });
});
