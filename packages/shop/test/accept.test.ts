import { describe, expect, it } from "vitest";
import type { ChainReader, ConsentDocument, VerificationRecord } from "@coin/consent";
import { anchorBytes, hashConsent, recordHash, verificationRecord } from "@coin/consent";
import type { AgentRecord } from "@coin/registry";
import { PinnedAgentRegistry } from "@coin/registry";
import type { CoinTerms } from "@coin/policy";
import { domainHash, policyHash } from "@coin/policy";
import { ACCEPT_MESSAGES, checkAccept, type AcceptConfig } from "../src/accept.js";
import { AGENT, CAP, DOMAIN, OWNER, SHOP, TESTNET, status, terms } from "./helpers.js";

const VERIFIER = "3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8";
const TX = "f05c49d701a8a9358d4f83df59f2168bdf6d29f13b232e6c185889be769acd4e";
const NOW = new Date("2026-12-01T12:00:00.000Z");
const DEADLINE = new Date("2026-12-01T13:00:00.000Z");
const TOKEN_ID = "484";

const record: VerificationRecord = verificationRecord({
  session: "sess-01",
  subject: OWNER,
  verifier: VERIFIER,
  network: TESTNET,
  statements: ["age:over_18"],
  provedAt: "2026-12-01T11:58:00.000Z",
});

function registered(over: Partial<CoinTerms> = {}): CoinTerms {
  return terms({ agentRegistry: { tokenId: TOKEN_ID }, ...over });
}

function consentFor(t: CoinTerms, verified: boolean): ConsentDocument {
  return {
    version: 1,
    statement: t.statement,
    owner: t.owner,
    agent: t.agent,
    shop: t.shop.account,
    policyHash: policyHash(t),
    agreedAt: "2026-12-01T12:00:00.000Z",
    ...(verified
      ? { verification: { anchor: TX, recordHash: recordHash(record), verifier: VERIFIER } }
      : {}),
  };
}

function pending(t: CoinTerms, consent: ConsentDocument) {
  return status({
    state: "Pending",
    live: false,
    reason: "AwaitingShop",
    policyHash: policyHash(t),
    consentAnchor: hashConsent(consent),
    cap: BigInt(t.cap),
    // Before accept the contract parks the deadline in `leaseExpiry`.
    leaseExpiry: DEADLINE,
  });
}

const goodAnchor: ChainReader = {
  async transaction() {
    return {
      hash: TX,
      sender: VERIFIER,
      finalized: true,
      succeeded: true,
      kind: "REGISTER_DATA",
      dataHex: Buffer.from(anchorBytes(recordHash(record))).toString("hex"),
      at: "2026-12-01T11:59:00.000Z",
    };
  },
};

function agent(over: Partial<AgentRecord> = {}): AgentRecord {
  return {
    network: "testnet",
    tokenAddress: "Mf22soLh1NuZYFgBK8iSs",
    tokenId: TOKEN_ID,
    owner: OWNER,
    wallet: AGENT,
    status: "Active",
    cardUrl: null,
    cardHash: null,
    registeredAt: null,
    ...over,
  };
}

function config(over: Partial<AcceptConfig> = {}): AcceptConfig {
  return {
    shop: SHOP,
    domain: DOMAIN,
    asset: "EURR",
    assetDecimals: 2,
    network: TESTNET,
    requireVerifiedConsent: true,
    requireRegisteredAgent: true,
    chain: goodAnchor,
    registry: new PinnedAgentRegistry(new Map([[`testnet:${TOKEN_ID}`, agent()]])),
    ...over,
  };
}

/**
 * Drop a key rather than set it to undefined.
 *
 * `exactOptionalPropertyTypes` is on, so "no consent was handed over" and
 * "a consent of undefined was handed over" are different types — which is the
 * point of the setting, and means a test for the absent case has to produce
 * a genuinely absent key.
 */
function without<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  const { [key]: _dropped, ...rest } = value;
  return rest;
}

/** The whole thing in order, with everything in place. */
function request(over: Partial<Parameters<typeof checkAccept>[0]> = {}) {
  const t = registered();
  const consent = consentFor(t, true);
  return { status: pending(t, consent), terms: t, consent, record, now: NOW, ...over };
}

describe("the gate at the door", () => {
  it("accepts a relationship that is everything it claims to be", async () => {
    const decision = await checkAccept(request(), config());
    expect(decision.accept).toBe(true);
    if (decision.accept) expect(decision.terms.agentRegistry?.tokenId).toBe(TOKEN_ID);
  });

  it("refuses a relationship addressed to another shop", async () => {
    const r = request();
    const decision = await checkAccept({ ...r, status: { ...r.status, shop: AGENT } }, config());
    expect(decision).toMatchObject({ accept: false, refusal: "wrong_shop" });
  });

  it("refuses one that is not waiting to be accepted", async () => {
    const r = request();
    for (const state of ["Active", "Revoked", "Ended"] as const) {
      const decision = await checkAccept({ ...r, status: { ...r.status, state } }, config());
      expect(decision).toMatchObject({ accept: false, refusal: "not_pending" });
    }
  });

  it("refuses after the accept window has closed", async () => {
    const decision = await checkAccept(
      { ...request(), now: new Date(DEADLINE.getTime() + 1) },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "accept_window_closed" });
  });

  it("accepts right up to the deadline", async () => {
    const decision = await checkAccept({ ...request(), now: DEADLINE }, config());
    expect(decision.accept).toBe(true);
  });

  it("refuses terms that do not hash to the ones on chain", async () => {
    const r = request();
    const tampered = { ...r.terms, cap: "999999" };
    const decision = await checkAccept({ ...r, terms: tampered }, config());
    expect(decision).toMatchObject({ accept: false, refusal: "terms_mismatch" });
  });

  it("refuses terms written for a different domain", async () => {
    const t = registered({ shop: { account: SHOP, domain: "elsewhere.example" } });
    const consent = consentFor(t, true);
    const s = { ...pending(t, consent), shopDomainHash: domainHash("elsewhere.example") };
    const decision = await checkAccept({ status: s, terms: t, consent, record, now: NOW }, config());
    expect(decision).toMatchObject({ accept: false, refusal: "domain_mismatch" });
  });

  it("refuses an asset the shop cannot take, and says which it does take", async () => {
    const t = registered({ token: { id: "USDC", decimals: 6 } });
    const consent = consentFor(t, true);
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "wrong_asset" });
    if (!decision.accept) expect(decision.message).toContain("EURR");
  });

  it("refuses when the shop and the terms disagree about decimals", async () => {
    const t = registered({ token: { id: "EURR", decimals: 6 } });
    const consent = consentFor(t, true);
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "wrong_decimals" });
  });

  it("refuses when the terms and the chain disagree about the limit", async () => {
    const r = request();
    const decision = await checkAccept(
      { ...r, status: { ...r.status, cap: CAP + 1n } },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "cap_mismatch" });
  });

  it("refuses a limit larger than the shop will stand behind", async () => {
    const decision = await checkAccept(request(), config({ maxCap: CAP - 1n }));
    expect(decision).toMatchObject({ accept: false, refusal: "cap_mismatch" });
    if (!decision.accept) expect(decision.message).toContain("larger");
  });
});

describe("the gate on consent", () => {
  it("refuses a consent document the chain never anchored, however lax the shop", async () => {
    // Not a matter of policy: the document is simply not the one the owner
    // signed, and a shop that shrugs at that has no consent at all.
    const r = request();
    const forged = { ...r.consent, statement: "anything at all" };
    for (const requireVerifiedConsent of [true, false]) {
      const decision = await checkAccept(
        { ...r, consent: forged },
        config({ requireVerifiedConsent }),
      );
      expect(decision).toMatchObject({ accept: false, refusal: "consent_consent_mismatch" });
    }
  });

  it("refuses a missing consent when the shop insists", async () => {
    const r = request();
    const decision = await checkAccept(without(r, "consent"), config());
    expect(decision).toMatchObject({ accept: false, refusal: "consent_unavailable" });
  });

  it("accepts a missing consent when the shop does not insist", async () => {
    const r = request();
    const decision = await checkAccept(
      without(r, "consent"),
      config({ requireVerifiedConsent: false }),
    );
    expect(decision.accept).toBe(true);
  });

  it("refuses an honest consent that names no proof, when the shop insists", async () => {
    const t = registered();
    const consent = consentFor(t, false);
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "consent_no_verification" });
  });

  it("accepts that same consent when the shop does not insist", async () => {
    const t = registered();
    const consent = consentFor(t, false);
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config({ requireVerifiedConsent: false }),
    );
    expect(decision.accept).toBe(true);
  });

  it("passes a broken anchor through as the consent refusal it is", async () => {
    const elsewhere: ChainReader = {
      async transaction() {
        return {
          hash: TX,
          sender: OWNER, // not the verifier
          finalized: true,
          succeeded: true,
          kind: "REGISTER_DATA",
          dataHex: Buffer.from(anchorBytes(recordHash(record))).toString("hex"),
          at: "2026-12-01T11:59:00.000Z",
        };
      },
    };
    const decision = await checkAccept(request(), config({ chain: elsewhere }));
    expect(decision).toMatchObject({ accept: false, refusal: "consent_anchor_wrong_sender" });
  });

  it("refuses rather than accepts when the chain cannot be read", async () => {
    const offline: ChainReader = {
      async transaction() {
        throw new Error("offline");
      },
    };
    const decision = await checkAccept(request(), config({ chain: offline }));
    expect(decision).toMatchObject({ accept: false, refusal: "consent_unreachable" });
  });

  it("refuses when a shop that insists has no chain reader at all", async () => {
    const decision = await checkAccept(request(), without(config(), "chain"));
    expect(decision).toMatchObject({ accept: false, refusal: "consent_unreachable" });
  });
});

describe("the gate on the Agent Registry", () => {
  it("refuses an unregistered agent when the shop insists", async () => {
    const t = terms(); // no agentRegistry
    const consent = consentFor(t, true);
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "registry_not_registered" });
  });

  it("accepts an unregistered agent when the shop does not insist", async () => {
    const t = terms();
    const consent = consentFor(t, true);
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config({ requireRegisteredAgent: false }),
    );
    expect(decision.accept).toBe(true);
  });

  it("refuses when the registry names a different owner", async () => {
    const registry = new PinnedAgentRegistry(
      new Map([[`testnet:${TOKEN_ID}`, agent({ owner: AGENT })]]),
    );
    const decision = await checkAccept(request(), config({ registry }));
    expect(decision).toMatchObject({ accept: false, refusal: "registry_wrong_owner" });
  });

  it("refuses a revoked registry entry", async () => {
    const registry = new PinnedAgentRegistry(
      new Map([[`testnet:${TOKEN_ID}`, agent({ status: "Revoked" })]]),
    );
    const decision = await checkAccept(request(), config({ registry }));
    expect(decision).toMatchObject({ accept: false, refusal: "registry_revoked" });
  });

  it("refuses when a shop that insists has no registry at all", async () => {
    const decision = await checkAccept(request(), without(config(), "registry"));
    expect(decision).toMatchObject({ accept: false, refusal: "registry_unreachable" });
  });
});

describe("the order the gate asks in", () => {
  it("never touches the network for a relationship addressed elsewhere", async () => {
    let asked = 0;
    const counting: ChainReader = {
      async transaction() {
        asked += 1;
        throw new Error("should not be asked");
      },
    };
    const r = request();
    await checkAccept({ ...r, status: { ...r.status, shop: AGENT } }, config({ chain: counting }));
    expect(asked).toBe(0);
  });

  it("checks the terms against the chain before reading anything out of them", async () => {
    // Terms in the wrong asset AND not matching the chain: the hash mismatch
    // is the honest answer, because until it holds we do not know what we are
    // looking at.
    const r = request();
    const tampered = { ...r.terms, token: { id: "USDC", decimals: 6 } };
    const decision = await checkAccept({ ...r, terms: tampered }, config());
    expect(decision).toMatchObject({ accept: false, refusal: "terms_mismatch" });
  });

  it("asks about the human before asking about the agent", async () => {
    const t = terms(); // unregistered agent
    const consent = consentFor(t, false); // and no proof
    const decision = await checkAccept(
      { status: pending(t, consent), terms: t, consent, record, now: NOW },
      config(),
    );
    expect(decision).toMatchObject({ accept: false, refusal: "consent_no_verification" });
  });

  it("has a message for every local refusal", () => {
    for (const key of [
      "not_pending", "accept_window_closed", "wrong_shop", "terms_mismatch",
      "domain_mismatch", "wrong_asset", "wrong_decimals", "cap_mismatch",
      "consent_unavailable",
    ]) {
      expect(ACCEPT_MESSAGES[key]).toBeTypeOf("string");
    }
  });
});
