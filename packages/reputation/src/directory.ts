import type { PublicKeyJwk } from "@coin/receipts";
import type { KeyDirectory } from "./types.js";

/**
 * A directory that asks each shop for its own key, over HTTPS.
 *
 * This is where trust enters, and it enters at the smallest point available:
 * a shop's key comes from the shop's own domain, over TLS, at a path the shop
 * controls. No registry, nobody to ask permission from, and nothing that can
 * vouch for a shop it does not host.
 *
 * `https` is required rather than preferred. Fetching a signing key over plain
 * HTTP means anyone on the path chooses which keys you believe, which would
 * make every signature below it decorative.
 */
export class HttpsKeyDirectory implements KeyDirectory {
  private readonly cache = new Map<string, { jwk: PublicKeyJwk | null; at: number }>();

  constructor(
    private readonly options: {
      /** Defaults to `globalThis.fetch`. */
      readonly fetch?: typeof fetch;
      /** How long to keep an answer. Defaults to five minutes. */
      readonly cacheMs?: number;
      readonly timeoutMs?: number;
      readonly now?: () => number;
    } = {},
  ) {}

  async resolve(domain: string): Promise<PublicKeyJwk | null> {
    if (!isPlausibleDomain(domain)) return null;

    const now = this.options.now?.() ?? Date.now();
    const cacheMs = this.options.cacheMs ?? 5 * 60 * 1000;
    const held = this.cache.get(domain);
    if (held !== undefined && now - held.at < cacheMs) return held.jwk;

    const jwk = await this.read(domain);
    this.cache.set(domain, { jwk, at: now });
    return jwk;
  }

  private async read(domain: string): Promise<PublicKeyJwk | null> {
    const get = this.options.fetch ?? globalThis.fetch;
    if (get === undefined) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 5_000);
    try {
      const response = await get(`https://${domain}/coin/receipt-key`, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      return readJwk(body);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

/** A directory of keys the reader already holds. Pinned, so nothing is fetched. */
export class PinnedKeyDirectory implements KeyDirectory {
  constructor(private readonly keys: ReadonlyMap<string, PublicKeyJwk>) {}

  async resolve(domain: string): Promise<PublicKeyJwk | null> {
    return this.keys.get(domain) ?? null;
  }
}

function readJwk(body: unknown): PublicKeyJwk | null {
  if (typeof body !== "object" || body === null) return null;
  const key = (body as { publicKey?: unknown }).publicKey;
  if (typeof key !== "object" || key === null) return null;
  const candidate = key as { kty?: unknown; crv?: unknown; x?: unknown };
  if (candidate.kty !== "OKP" || candidate.crv !== "Ed25519" || typeof candidate.x !== "string") {
    return null;
  }
  return { kty: "OKP", crv: "Ed25519", x: candidate.x };
}

/**
 * Enough of a check to keep a hostile domain string out of a URL.
 *
 * A receipt's `domain` comes from a document somebody else signed, and it ends
 * up in a fetch, so a value like `evil.test/../..` or one with a userinfo
 * section must not get that far.
 */
export function isPlausibleDomain(domain: string): boolean {
  return /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/.test(domain);
}
