import { describe, expect, it } from "vitest";
import type { CoinDecision } from "@coin/shop";
import { DecisionLog } from "@coin/shop";
import type { ShopIdentity } from "../src/catalogue.js";
import type { ProofSnapshot, ShopPageModel } from "../src/page.js";
import { decisionsPayload, esc, phaseWords, renderShopPage } from "../src/page.js";
import { ccdScanContractUrl, leaseWords, proofOf, proofReader } from "../src/live.js";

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

const proof: ProofSnapshot = {
  contract: "1234,0",
  relationshipId: "7",
  state: "Active",
  live: true,
  reason: "active",
  remaining: "24.00 EURR",
  cap: "60.00 EURR",
  spent: "36.00 EURR",
  used: 0.6,
  leaseWords: "6 days left",
  policyHash: "a".repeat(64),
  consentAnchor: "b".repeat(64),
  readAt: "2026-12-07T10:00:00.000Z",
  contractUrl: "https://testnet.ccdscan.io/contracts?x=1",
};

function page(decisions: readonly CoinDecision[] = []) {
  const log = new DecisionLog();
  for (const d of [...decisions].reverse()) log.record(d);
  return renderShopPage({
    proof,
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
      proof: null,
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
      proof: null,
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

describe("the proof strip", () => {
  it("shows the relationship the shop enforces, with somewhere to check it", () => {
    const html = page();
    expect(html).toContain("The relationship this shop enforces");
    expect(html).toContain("24.00 EURR");
    expect(html).toContain("left of <span id=\"pf-cap\">60.00 EURR</span>");
    expect(html).toContain("6 days left");
    expect(html).toContain("https://testnet.ccdscan.io/contracts?x=1");
    // The bar is spend, not budget: it grows as authority is used up.
    expect(html).toContain("inline-size:60%");
  });

  it("commits to the hashes, because they are what makes the rest checkable", () => {
    const html = page();
    expect(html).toContain("a".repeat(64));
    expect(html).toContain("b".repeat(64));
  });

  it("says there is nothing on chain rather than showing an empty strip", () => {
    const html = renderShopPage({
      proof: null,
      shop,
      contractAddress: null,
      decisions: [],
      counts: { allowed: 0, refused: 0 },
      live: false,
    });
    expect(html).toContain("every number on this page is invented");
    // No meter, because there is no cap on chain to draw one against.
    expect(html).not.toContain('id="pf-fill"');
    // The shop still says who it is: that half is not the chain's to supply.
    expect(html).toContain(shop.account);
  });

  it("links the owner's side, so the two pages are one product", () => {
    expect(page()).toContain('href="/owner"');
  });
});

describe("the lease, in words", () => {
  const at = new Date("2026-12-07T12:00:00.000Z");

  it("counts days ahead", () => {
    expect(leaseWords(new Date("2026-12-13T12:00:00.000Z"), at)).toBe("6 days left");
  });

  it("says one day without pluralising it", () => {
    expect(leaseWords(new Date("2026-12-08T12:00:00.000Z"), at)).toBe("1 day left");
  });

  it("floors rather than rounds, so it never overstates a deadline", () => {
    // Six days and twenty hours. The owner app's compactLease says the same.
    expect(leaseWords(new Date("2026-12-14T08:00:00.000Z"), at)).toBe("6 days left");
  });

  it("drops to hours and then minutes as it gets close", () => {
    expect(leaseWords(new Date("2026-12-07T15:00:00.000Z"), at)).toBe("3 hours left");
    expect(leaseWords(new Date("2026-12-07T12:20:00.000Z"), at)).toBe("20 minutes left");
  });

  it("does not round a lapsed lease into the future", () => {
    expect(leaseWords(new Date("2026-12-05T12:00:00.000Z"), at)).toBe("ran out 2 days ago");
    expect(leaseWords(new Date("2026-12-07T11:59:59.000Z"), at)).toBe("ran out 1 minute ago");
  });
});

describe("the snapshot the strip is built from", () => {
  const status = {
    id: 5n,
    agent: "3buWsU2Sg83ouiiod9v6hhbpmnAGwUBZ7EtcMMeCHLNyJKaxwN",
    shop: shop.account,
    owner: "4keU5xbgWdA6QdTsTBAUPV48cVgFjtmJJf8ujmJb32e2K7Xk6Y",
    state: "Active",
    live: true,
    reason: "active",
    cap: 60_000_000n,
    spentThisPeriod: 36_000_000n,
    remaining: 24_000_000n,
    tokenId: "CCD",
    decimals: 6,
    policyHash: "c".repeat(64),
    consentAnchor: "d".repeat(64),
    leaseExpiry: new Date("2026-12-13T12:00:00.000Z"),
    periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    settledCount: 2n,
  };

  it("formats with the token's own decimals and nothing else", () => {
    const p = proofOf(status as never, "13270,0", new Date("2026-12-07T12:00:00.000Z"));
    expect(p.remaining).toBe("24.000000 CCD");
    expect(p.cap).toBe("60.000000 CCD");
    expect(p.spent).toBe("36.000000 CCD");
    expect(p.used).toBeCloseTo(0.6, 4);
    expect(p.leaseWords).toBe("6 days left");
    expect(p.relationshipId).toBe("5");
  });

  it("divides by a zero cap without producing NaN on the page", () => {
    const p = proofOf({ ...status, cap: 0n, spentThisPeriod: 0n } as never, "13270,0");
    expect(p.used).toBe(0);
  });

  it("points at the explorer, not at anything this project serves", () => {
    expect(ccdScanContractUrl("13270,0")).toContain("dcontractAddressIndex=13270");
    expect(ccdScanContractUrl("13270,0")).toContain("dcontractAddressSubIndex=0");
    expect(ccdScanContractUrl("13270,0")).toMatch(/^https:\/\/testnet\.ccdscan\.io\//);
  });
});

describe("the strip's reader", () => {
  const status = {
    id: 5n,
    agent: "a",
    shop: shop.account,
    owner: "o",
    state: "Active",
    live: true,
    reason: "Live",
    cap: 60_000_000n,
    spentThisPeriod: 0n,
    remaining: 60_000_000n,
    tokenId: "CCD",
    decimals: 6,
    policyHash: "c".repeat(64),
    consentAnchor: "d".repeat(64),
    leaseExpiry: new Date("2026-12-13T12:00:00.000Z"),
    periodEnd: new Date("2026-12-31T00:00:00.000Z"),
    settledCount: 0n,
  };

  function reader(ttl: number) {
    let reads = 0;
    const read = proofReader(
      {
        deps: {
          resolve: async () => {
            reads += 1;
            return status as never;
          },
        } as never,
      },
      { contract: "13270,0", terms: { agent: "a", shop: { account: shop.account } } } as never,
      ttl,
    );
    return { read, reads: () => reads };
  }

  it("does not turn a polling page into a chain read per poll", async () => {
    const { read, reads } = reader(3000);
    await read();
    await read();
    await read();
    expect(reads()).toBe(1);
  });

  it("collapses a burst of simultaneous polls into one read", async () => {
    const { read, reads } = reader(3000);
    await Promise.all([read(), read(), read()]);
    expect(reads()).toBe(1);
  });

  it("reads again once the hold has lapsed", async () => {
    const { read, reads } = reader(0);
    await read();
    await read();
    expect(reads()).toBe(2);
  });

  it("stamps readAt with when the chain answered, not when it was asked", async () => {
    const { read } = reader(10_000);
    const first = await read();
    await new Promise((done) => setTimeout(done, 20));
    const second = await read();
    // Same object, same timestamp: the age counter is counting from the read,
    // which is the claim the strip makes.
    expect(second?.readAt).toBe(first?.readAt);
  });
});

describe("when there is no snapshot, the page says which of three things happened", () => {
  function render(over: Partial<ShopPageModel>) {
    return renderShopPage({
      proof: null,
      shop,
      contractAddress: "13270,0",
      decisions: [],
      counts: { allowed: 0, refused: 0 },
      live: true,
      ...over,
    });
  }

  it("calls its numbers invented only when there is no contract at all", () => {
    expect(render({ contractAddress: null })).toContain("every number on this page is invented");
  });

  it("does not call real data invented when the read merely failed", () => {
    const html = render({ proofError: "14 UNAVAILABLE: No connection established" });
    expect(html).not.toContain("invented");
    expect(html).toContain("failed to ask");
    expect(html).toContain("nothing here has been refused");
    expect(html).toContain("14 UNAVAILABLE: No connection established");
  });

  it("says the chain answered none when the chain answered none", () => {
    const html = render({});
    expect(html).not.toContain("invented");
    expect(html).not.toContain("failed to ask");
    expect(html).toContain("The chain answered; the answer was none.");
  });

  it("escapes whatever the transport put in the error", () => {
    expect(render({ proofError: "<img src=x onerror=alert(1)>" })).not.toContain("<img src=x");
  });
});
