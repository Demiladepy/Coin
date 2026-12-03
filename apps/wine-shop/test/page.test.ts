import { describe, expect, it } from "vitest";
import type { CoinDecision } from "@coin/shop";
import { DecisionLog } from "@coin/shop";
import type { ShopIdentity } from "../src/catalogue.js";
import { decisionsPayload, esc, phaseWords, renderShopPage } from "../src/page.js";

const shop: ShopIdentity = {
  account: "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW",
  domain: "vinoteca.example",
  asset: "EURR",
  assetDecimals: 2,
  network: "ccd:4221332d34e1694168c2a0c0b3fd0f27",
};

function decision(overrides: Partial<CoinDecision> = {}): CoinDecision {
  return {
    at: new Date("2026-12-03T14:05:09.000Z"),
    phase: "verify",
    action: "pay",
    agent: "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN",
    allowed: true,
    refusal: null,
    message: "allowed: pay, 4200 left after this",
    amount: 1800n,
    relationshipId: 7n,
    ...overrides,
  };
}

function page(decisions: readonly CoinDecision[] = []) {
  const log = new DecisionLog();
  for (const d of [...decisions].reverse()) log.record(d);
  return renderShopPage({
    shop,
    contractAddress: "1234,0",
    decisions: log.entries,
    counts: log.counts,
    live: true,
  });
}

describe("escaping", () => {
  it("escapes the five characters that matter", () => {
    expect(esc(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });

  it("escapes & first, so an escape is not double-escaped into nonsense", () => {
    expect(esc("&lt;")).toBe("&amp;lt;");
  });
});

describe("the shop page", () => {
  it("names the shop, the account and the contract", () => {
    const html = page();
    expect(html).toContain("vinoteca.example");
    expect(html).toContain(shop.account);
    expect(html).toContain("1234,0");
  });

  it("says plainly when there is no contract configured", () => {
    const html = renderShopPage({
      shop,
      contractAddress: null,
      decisions: [],
      counts: { allowed: 0, refused: 0 },
      live: false,
    });
    expect(html).toContain("no contract configured");
    expect(html).toContain("No facilitator configured");
  });

  it("shows an empty door rather than an empty box", () => {
    expect(page()).toContain("Nothing has knocked yet");
  });

  it("renders a refusal with its code and its reason", () => {
    const html = page([
      decision({
        allowed: false,
        refusal: "over_cap",
        message: "this would take the agent past its 60.00 EURR cap",
        amount: 50_000n,
      }),
    ]);
    expect(html).toContain("Refused");
    expect(html).toContain("over_cap");
    expect(html).toContain("past its 60.00 EURR cap");
    expect(html).toContain("500.00 EURR");
  });

  it("names nobody rather than inventing somebody", () => {
    expect(page([decision({ agent: null, allowed: false, refusal: "bad_token" })])).toContain(
      "unknown agent",
    );
  });

  /**
   * The page whose job is to display refusals is the page an attacker can write
   * to: the action name and the policy context arrive from the agent being
   * refused. A refusal message is partly their text.
   */
  it("cannot be injected through an action name", () => {
    const html = page([decision({ action: "<script>alert(1)</script>" })]);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("cannot be injected through a refusal message", () => {
    const html = page([
      decision({
        allowed: false,
        refusal: "policy_denied",
        message: `"><img src=x onerror=alert(1)>`,
      }),
    ]);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
  });

  it("cannot be injected through the shop's own domain", () => {
    const html = renderShopPage({
      shop: { ...shop, domain: "</title><script>x</script>" },
      contractAddress: null,
      decisions: [],
      counts: { allowed: 0, refused: 0 },
      live: false,
    });
    expect(html).not.toContain("</title><script>");
  });

  it("counts allowed and refused in the tally", () => {
    const html = page([decision(), decision({ allowed: false, refusal: "over_cap" })]);
    expect(html).toMatch(/id="n-allowed">1</);
    expect(html).toMatch(/id="n-refused">1</);
  });

  it("lists the two items that exist to be refused", () => {
    const html = page();
    expect(html).toContain("Cellar lot, 24 bottles");
    expect(html).toContain("Smart decanter");
    // 50_000n at 2 decimals.
    expect(html).toContain("500.00 EURR");
  });
});

describe("the decisions payload", () => {
  it("renders bigints as strings, with the words beside them", () => {
    const body = decisionsPayload([decision()], { allowed: 1, refused: 0 }, shop) as {
      decisions: { amount: string; amountWords: string; relationshipId: string }[];
    };
    expect(body.decisions[0]?.amount).toBe("1800");
    expect(body.decisions[0]?.amountWords).toBe("18.00 EURR");
    expect(body.decisions[0]?.relationshipId).toBe("7");
  });

  it("keeps null amounts null, because an action moves no money", () => {
    const body = decisionsPayload([decision({ phase: "action", amount: null })], {
      allowed: 1,
      refused: 0,
    }, shop) as { decisions: { amount: null; amountWords: null }[] };
    expect(body.decisions[0]?.amount).toBeNull();
    expect(body.decisions[0]?.amountWords).toBeNull();
  });

  it("formats a zero-decimal asset without a stray point", () => {
    const body = decisionsPayload([decision({ amount: 7n })], { allowed: 1, refused: 0 }, {
      ...shop,
      asset: "CCD",
      assetDecimals: 0,
    }) as { decisions: { amountWords: string }[] };
    expect(body.decisions[0]?.amountWords).toBe("7 CCD");
  });

  it("formats native CCD at six decimals", () => {
    const body = decisionsPayload([decision({ amount: 10_000_000n })], { allowed: 1, refused: 0 }, {
      ...shop,
      asset: "CCD",
      assetDecimals: 6,
    }) as { decisions: { amountWords: string }[] };
    expect(body.decisions[0]?.amountWords).toBe("10.000000 CCD");
  });

  it("pads an amount smaller than one unit", () => {
    const body = decisionsPayload([decision({ amount: 5n })], { allowed: 1, refused: 0 }, shop) as {
      decisions: { amountWords: string }[];
    };
    expect(body.decisions[0]?.amountWords).toBe("0.05 EURR");
  });
});

describe("phase words", () => {
  it("spells out that a record refusal is money already moved", () => {
    expect(phaseWords("record")).toBe("booking the spend");
    expect(phaseWords("verify")).toBe("before verifying");
    expect(phaseWords("settle")).toBe("before the money moved");
    expect(phaseWords("action")).toBe("action, no payment");
  });
});
