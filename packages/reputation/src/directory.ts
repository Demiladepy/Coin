import { DID_PATH, type PublicKeyJwk, resolveKid } from "@coin/receipts";
import type { KeyDirectory } from "./types.js";

/**
 * A directory that resolves each shop's `did:web`, over HTTPS.
 *
 * This is where trust enters, and it enters at the smallest point available:
 * a shop's key comes from the shop's own domain, over TLS, at a path the shop
 * controls. No registry, nobody to ask permission from, and nothing that can
 * vouch for a shop it does not host.
 *
 * `did:web:<domain>` resolves to `https://<domain>/.well-known/did.json`,
 * which is what upstream's offer-and-receipt extension points at for signer
 * authorization — and the distinction it draws is the one that matters here.
 * A verified signature says a key signed the document. It does not say the key
 * was allowed to sign for that shop. The DID document is what says that, and
 * resolving it is the only reason this class exists.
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

  async resolve(domain: string, kid: string): Promise<PublicKeyJwk | null> {
    if (!isPlausibleDomain(domain)) return null;

    const now = this.options.now?.() ?? Date.now();
    const cacheMs = this.options.cacheMs ?? 5 * 60 * 1000;
    // Keyed by kid as well as domain: a shop that rotates serves a document
    // naming a different key, and a cache keyed only by domain would answer
    // for the new kid with the old key and call it a forgery.
    const key = `${domain}#${kid}`;
    const held = this.cache.get(key);
    if (held !== undefined && now - held.at < cacheMs) return held.jwk;

    const jwk = await this.read(domain, kid);
    this.cache.set(key, { jwk, at: now });
    return jwk;
  }

  private async read(domain: string, kid: string): Promise<PublicKeyJwk | null> {
    const get = this.options.fetch ?? globalThis.fetch;
    if (get === undefined) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 5_000);
    try {
      const response = await get(`https://${domain}${DID_PATH}`, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      return resolveKid(body, kid, domain);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * A directory of keys the reader already holds. Pinned, so nothing is fetched.
 *
 * The `kid` is ignored here on purpose: pinning a key for a domain is a
 * reader saying "this is the key I will accept from this shop", which is a
 * stronger statement than anything a document could make. A receipt signed by
 * some other key of that shop's then fails on the key id at verification,
 * which is the right outcome and the right place for it.
 */
export class PinnedKeyDirectory implements KeyDirectory {
  constructor(private readonly keys: ReadonlyMap<string, PublicKeyJwk>) {}

  async resolve(domain: string): Promise<PublicKeyJwk | null> {
    return this.keys.get(domain) ?? null;
  }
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
