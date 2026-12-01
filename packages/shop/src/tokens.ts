import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A short-lived bearer token the shop issues after a successful payment, so the
 * agent can use non-payment routes without paying a micro-fee for each one.
 *
 * This is the `auth-hints` shape from x402's own extension
 * (`specs/extensions/extension-auth-hints.md`): an `oauth2`/`Bearer` method,
 * discovered from the 402 response, presented in the `Authorization` header
 * alongside the payment. The facilitator is not involved in authentication, so
 * this stays entirely between shop and agent.
 *
 * The token is the shop's own assertion about who it just took money from. It
 * carries no authority of its own: every request still re-reads the
 * relationship from the chain, so revoking kills the token's usefulness
 * immediately even though the token itself is still unexpired.
 */
export interface ActionToken {
  readonly relationshipId: bigint;
  readonly agent: string;
  readonly shop: string;
  readonly expiresAt: Date;
}

/** Never longer than this, whatever the lease says. */
export const MAX_TOKEN_SECONDS = 15 * 60;

export function issueActionToken(
  secret: string,
  token: { relationshipId: bigint; agent: string; shop: string; leaseExpiry: Date; now?: Date },
): string {
  if (secret.length < 32) throw new Error("the shop's token secret must be at least 32 characters");
  const now = token.now ?? new Date();
  // Expires with the lease, and in any case soon. A token that outlived the
  // lease would be a way to act after authority lapsed.
  const ceiling = new Date(now.getTime() + MAX_TOKEN_SECONDS * 1000);
  const expiresAt = token.leaseExpiry < ceiling ? token.leaseExpiry : ceiling;

  const body = {
    v: 1,
    r: token.relationshipId.toString(),
    a: token.agent,
    s: token.shop,
    e: expiresAt.toISOString(),
  };
  const payload = b64url(JSON.stringify(body));
  return `${payload}.${sign(secret, payload)}`;
}

export type TokenFailure = "missing" | "malformed" | "bad_signature" | "expired";

export type TokenResult =
  | { readonly ok: true; readonly token: ActionToken }
  | { readonly ok: false; readonly failure: TokenFailure };

export function verifyActionToken(secret: string, raw: string | undefined, now = new Date()): TokenResult {
  if (raw === undefined || raw.trim() === "") return { ok: false, failure: "missing" };

  const bearer = raw.startsWith("Bearer ") ? raw.slice("Bearer ".length).trim() : raw.trim();
  const dot = bearer.lastIndexOf(".");
  if (dot <= 0) return { ok: false, failure: "malformed" };

  const payload = bearer.slice(0, dot);
  const signature = bearer.slice(dot + 1);
  if (!constantTimeEquals(signature, sign(secret, payload))) {
    return { ok: false, failure: "bad_signature" };
  }

  let body: Record<string, unknown>;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)) {
      return { ok: false, failure: "malformed" };
    }
    body = decoded as Record<string, unknown>;
  } catch {
    return { ok: false, failure: "malformed" };
  }

  const relationshipId = body["r"];
  const agent = body["a"];
  const shop = body["s"];
  const expiry = body["e"];
  if (
    body["v"] !== 1 ||
    typeof relationshipId !== "string" ||
    !/^(0|[1-9][0-9]*)$/.test(relationshipId) ||
    typeof agent !== "string" ||
    agent === "" ||
    typeof shop !== "string" ||
    shop === "" ||
    typeof expiry !== "string"
  ) {
    return { ok: false, failure: "malformed" };
  }

  const expiresAt = new Date(expiry);
  if (Number.isNaN(expiresAt.getTime())) return { ok: false, failure: "malformed" };
  if (expiresAt.getTime() <= now.getTime()) return { ok: false, failure: "expired" };

  return {
    ok: true,
    token: { relationshipId: BigInt(relationshipId), agent, shop, expiresAt },
  };
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function b64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

/** Compares without leaking where two strings first differ. */
function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
