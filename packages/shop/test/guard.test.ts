import { describe, expect, it } from "vitest";
import { ACTIONS } from "@coin/policy";
import type { MinimalRequest } from "../src/index.js";
import {
  MAX_TOKEN_SECONDS,
  checkCoinAction,
  coinGuard,
  issueActionToken,
  verifyActionToken,
} from "../src/index.js";
import {
  AGENT,
  LEASE_EXPIRY,
  NOW,
  SECRET,
  SHOP,
  fakeDeps,
  status,
  terms,
} from "./helpers.js";

function token(overrides: { relationshipId?: bigint; leaseExpiry?: Date; now?: Date; secret?: string } = {}) {
  return issueActionToken(overrides.secret ?? SECRET, {
    relationshipId: overrides.relationshipId ?? 7n,
    agent: AGENT,
    shop: SHOP,
    leaseExpiry: overrides.leaseExpiry ?? LEASE_EXPIRY,
    ...(overrides.now === undefined ? {} : { now: overrides.now }),
  });
}

describe("action tokens", () => {
  it("round-trips", () => {
    const result = verifyActionToken(SECRET, token(), NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token.relationshipId).toBe(7n);
    expect(result.token.agent).toBe(AGENT);
    expect(result.token.shop).toBe(SHOP);
  });

  it("accepts a bare token or a Bearer header", () => {
    const t = token();
    expect(verifyActionToken(SECRET, t, NOW).ok).toBe(true);
    expect(verifyActionToken(SECRET, `Bearer ${t}`, NOW).ok).toBe(true);
  });

  it("never outlives the lease", () => {
    // A token valid past the lease would be a way to act after authority lapsed.
    const soon = new Date(NOW.getTime() + 30_000);
    const result = verifyActionToken(SECRET, token({ leaseExpiry: soon, now: NOW }), NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token.expiresAt.getTime()).toBe(soon.getTime());
  });

  it("is capped well below a long lease", () => {
    const farOff = new Date(NOW.getTime() + 7 * 24 * 3600 * 1000);
    const result = verifyActionToken(SECRET, token({ leaseExpiry: farOff, now: NOW }), NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token.expiresAt.getTime()).toBe(NOW.getTime() + MAX_TOKEN_SECONDS * 1000);
  });

  it("rejects a token signed with another secret", () => {
    const other = "a-different-secret-also-32-characters-long";
    expect(verifyActionToken(SECRET, token({ secret: other }), NOW)).toEqual({
      ok: false,
      failure: "bad_signature",
    });
  });

  it("rejects a tampered payload", () => {
    const t = token();
    const [payload, signature] = t.split(".");
    const forged = Buffer.from(
      JSON.stringify({ v: 1, r: "999", a: AGENT, s: SHOP, e: LEASE_EXPIRY.toISOString() }),
      "utf8",
    ).toString("base64url");
    expect(payload).toBeDefined();
    expect(verifyActionToken(SECRET, `${forged}.${signature}`, NOW)).toEqual({
      ok: false,
      failure: "bad_signature",
    });
  });

  it("rejects an expired token", () => {
    const later = new Date(LEASE_EXPIRY.getTime() + 1000);
    expect(verifyActionToken(SECRET, token(), later)).toEqual({ ok: false, failure: "expired" });
  });

  it("reports a missing or malformed token distinctly", () => {
    expect(verifyActionToken(SECRET, undefined, NOW)).toEqual({ ok: false, failure: "missing" });
    expect(verifyActionToken(SECRET, "   ", NOW)).toEqual({ ok: false, failure: "missing" });
    expect(verifyActionToken(SECRET, "no-dot-here", NOW)).toEqual({ ok: false, failure: "malformed" });
  });

  it("refuses to issue with a weak secret", () => {
    expect(() => issueActionToken("short", { relationshipId: 1n, agent: AGENT, shop: SHOP, leaseExpiry: LEASE_EXPIRY })).toThrow();
  });
});

describe("checkCoinAction — the tenth rule for non-payment routes", () => {
  const config = (deps = fakeDeps()) => ({ deps, secret: SECRET });

  it("allows viewing orders", async () => {
    const decision = await checkCoinAction(config(), {
      action: ACTIONS.viewOrders,
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(true);
  });

  it("refuses changing the delivery address — the 1:15 beat, with no payment involved", async () => {
    const decision = await checkCoinAction(config(), {
      action: ACTIONS.changeAddress,
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.refusal).toBe("policy_denied");
    expect(decision.httpStatus).toBe(403);
    expect(decision.message).toContain("changeAddress");
  });

  it("asks for authentication when there is no token", async () => {
    const decision = await checkCoinAction(config(), {
      action: ACTIONS.viewOrders,
      authorization: undefined,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.refusal).toBe("no_token");
    expect(decision.httpStatus).toBe(401);
  });

  it("re-reads the relationship, so a revoke bites while the token is still unexpired", async () => {
    const deps = fakeDeps();
    const good = await checkCoinAction(config(deps), {
      action: ACTIONS.viewOrders,
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(good.allowed).toBe(true);

    deps.setStatus(status({ live: false, reason: "RevokedByOwner", state: "Revoked" }));

    const after = await checkCoinAction(config(deps), {
      action: ACTIONS.viewOrders,
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(after.allowed).toBe(false);
    if (after.allowed) return;
    expect(after.refusal).toBe("not_live");
    expect(after.message).toContain("withdrawn");
  });

  it("refuses a token issued under a different relationship", async () => {
    // Otherwise a token from a revoked relationship would be honoured against
    // its replacement.
    const decision = await checkCoinAction(config(), {
      action: ACTIONS.viewOrders,
      authorization: `Bearer ${token({ relationshipId: 99n })}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.refusal).toBe("wrong_relationship");
  });

  it("refuses when the pair has no relationship at all", async () => {
    const decision = await checkCoinAction(config(fakeDeps({ initial: null })), {
      action: ACTIONS.viewOrders,
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.refusal).toBe("no_relationship");
  });

  it("refuses when the shop's terms no longer match the chain", async () => {
    const decision = await checkCoinAction(
      config(fakeDeps({ storedTerms: terms({ salt: "d".repeat(64) }) })),
      { action: ACTIONS.viewOrders, authorization: `Bearer ${token()}`, now: NOW },
    );
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.refusal).toBe("policy_hash_mismatch");
  });

  it("refuses when the shop has lost its terms", async () => {
    const decision = await checkCoinAction(config(fakeDeps({ storedTerms: null })), {
      action: ACTIONS.viewOrders,
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.refusal).toBe("policy_unavailable");
  });

  it("defaults to deny for a route nobody wrote a rule for", async () => {
    const decision = await checkCoinAction(config(), {
      action: "exportCustomerList",
      authorization: `Bearer ${token()}`,
      now: NOW,
    });
    expect(decision.allowed).toBe(false);
  });
});

describe("the Express adapter", () => {
  function fakeRes() {
    const sent: { code?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
    const res = {
      status(code: number) {
        sent.code = code;
        return res;
      },
      json(body: unknown) {
        sent.body = body;
        return body;
      },
      setHeader(name: string, value: string) {
        sent.headers[name] = value;
        return undefined;
      },
    };
    return { res, sent };
  }

  it("calls next and attaches the relationship when allowed", async () => {
    const { res, sent } = fakeRes();
    const req: MinimalRequest = { headers: { authorization: `Bearer ${token()}` } };
    let nexted = false;
    await coinGuard({ deps: fakeDeps(), secret: SECRET }, ACTIONS.viewOrders)(
      req,
      res,
      () => {
        nexted = true;
      },
    );
    expect(nexted).toBe(true);
    expect(req.coin?.action).toBe(ACTIONS.viewOrders);
    expect(sent.code).toBeUndefined();
  });

  it("answers 403 with the reason when the policy refuses", async () => {
    const { res, sent } = fakeRes();
    await coinGuard({ deps: fakeDeps(), secret: SECRET }, ACTIONS.changeAddress)(
      { headers: { authorization: `Bearer ${token()}` } },
      res,
      () => {
        throw new Error("next should not be called");
      },
    );
    expect(sent.code).toBe(403);
    expect((sent.body as { refusal: string }).refusal).toBe("policy_denied");
  });

  it("answers 401 with a WWW-Authenticate challenge when the token is missing", async () => {
    const { res, sent } = fakeRes();
    await coinGuard({ deps: fakeDeps(), secret: SECRET }, ACTIONS.viewOrders)(
      { headers: {} },
      res,
      () => {
        throw new Error("next should not be called");
      },
    );
    expect(sent.code).toBe(401);
    expect(sent.headers["WWW-Authenticate"]).toContain("Bearer");
  });
});
