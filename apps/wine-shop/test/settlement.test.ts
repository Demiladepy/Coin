/**
 * The rule under test is one sentence: a facilitator key alone must never be
 * enough. A shop that can take money but cannot book it has a cap that is
 * never debited, which is worse than a shop that takes no money at all.
 */
import { describe, expect, it } from "vitest";
import { planSettlement, settlementPayload } from "../src/settlement.js";

const FULL = {
  COIN_FACILITATOR_URL: "https://x402.testnet.concordium.com",
  COIN_FACILITATOR_API_KEY: "sk-not-a-real-key",
  COIN_SPEND_RECORDER_ACCOUNT: "35P5nr88KTfAhVUatdS9SNVvxcDWibDFD4vLDAbF4rJzS9qybC",
  COIN_SPEND_RECORDER_KEY_FILE: "C:/Users/User/coin-keys/shop.export.json",
};

const names = (env: Record<string, string | undefined>) =>
  planSettlement(env).missing.map((m) => m.name);

describe("whether settlement is ready", () => {
  it("is ready when money can move and be booked", () => {
    const plan = planSettlement(FULL);
    expect(plan.ready).toBe(true);
    expect(plan.missing).toEqual([]);
  });

  it("is NOT ready on a facilitator key alone", () => {
    const keyOnly = {
      COIN_FACILITATOR_URL: FULL.COIN_FACILITATOR_URL,
      COIN_FACILITATOR_API_KEY: FULL.COIN_FACILITATOR_API_KEY,
    };
    expect(planSettlement(keyOnly).ready).toBe(false);
    expect(names(keyOnly)).toContain("COIN_SPEND_RECORDER_KEY_FILE");
    expect(names(keyOnly)).toContain("COIN_SPEND_RECORDER_ACCOUNT");
  });

  it("says why, in words a reader can act on, when only the key is set", () => {
    const plan = planSettlement({
      COIN_FACILITATOR_URL: FULL.COIN_FACILITATOR_URL,
      COIN_FACILITATOR_API_KEY: FULL.COIN_FACILITATOR_API_KEY,
    });
    expect(plan.summary).toContain("although a facilitator key is set");
    expect(plan.summary).toContain("a cap that is never debited");
  });

  it("leads with the facilitator key when that is what is missing", () => {
    const { COIN_FACILITATOR_API_KEY: _drop, ...rest } = FULL;
    const plan = planSettlement(rest);
    expect(plan.ready).toBe(false);
    expect(plan.missing[0]?.name).toBe("COIN_FACILITATOR_API_KEY");
    expect(plan.summary).toContain("has no x402 facilitator key");
  });

  it("treats an empty string and whitespace as unset", () => {
    expect(names({ ...FULL, COIN_FACILITATOR_API_KEY: "" })).toContain("COIN_FACILITATOR_API_KEY");
    expect(names({ ...FULL, COIN_SPEND_RECORDER_ACCOUNT: "   " })).toContain(
      "COIN_SPEND_RECORDER_ACCOUNT",
    );
  });

  it("names every missing setting at once, not the first one", () => {
    expect(names({}).length).toBe(4);
  });

  it("trims, so a trailing space in a .env is not a different URL", () => {
    expect(planSettlement({ ...FULL, COIN_FACILITATOR_URL: " https://x.example " }).facilitatorUrl).toBe(
      "https://x.example",
    );
  });
});

describe("what /coin/settlement serves", () => {
  it("never carries the key, only whether there is one", () => {
    const body = JSON.stringify(settlementPayload(planSettlement(FULL)));
    expect(body).not.toContain(FULL.COIN_FACILITATOR_API_KEY);
    expect(body).toContain('"keyConfigured":true');
  });

  it("never carries the recorder key file's contents or a key", () => {
    const payload = settlementPayload(planSettlement(FULL)) as {
      spendRecorder: { keyFileConfigured: boolean; account: string };
    };
    expect(payload.spendRecorder.keyFileConfigured).toBe(true);
    // The account is public and the point; the path is not served at all.
    expect(JSON.stringify(payload)).not.toContain("coin-keys");
  });

  it("names the facilitator, because which one this shop trusts is the question", () => {
    const payload = settlementPayload(planSettlement(FULL)) as {
      facilitator: { url: string };
    };
    expect(payload.facilitator.url).toBe("https://x402.testnet.concordium.com");
  });

  it("says it contacted nothing, so a pass here is not mistaken for a working key", () => {
    const payload = settlementPayload(planSettlement(FULL)) as { note: string };
    expect(payload.note).toContain("Nothing here was contacted");
    expect(payload.note).toContain("check-settlement");
  });
});
