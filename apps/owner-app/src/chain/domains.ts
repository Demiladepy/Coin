/**
 * Putting a name back on a domain hash.
 *
 * The contract stores `sha256(domain)` and not the domain, deliberately: the
 * relationship should not publish who you shop with. That is the right call
 * and we are not changing it — but it means the dashboard has a hash where a
 * person expects a shop.
 *
 * A hash cannot be reversed. It *can* be matched forwards: hash the domains
 * this owner already knows about and see which one fits. That is exactly what
 * the shop does when it checks a relationship names it, and it is why the
 * privacy claim survives — a stranger who does not already know the domain
 * learns nothing from the chain.
 *
 * So: a short list, hashed in the browser, matched by value. Anything not on
 * the list stays a hash, because inventing a label for it would be a lie.
 */

/** Domains this build knows how to name. Order is irrelevant. */
export const KNOWN_DOMAINS: readonly string[] = ["vinoteca.example", "localhost:4021"];

let table: Map<string, string> | null = null;

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Build the hash → domain table once.
 *
 * `crypto.subtle` is async and only available over https or on localhost,
 * which covers every context this app runs in. A failure here is not worth an
 * error on screen: the dashboard falls back to the shortened hash, which is
 * what it showed before this file existed.
 */
export async function loadDomainNames(extra: readonly string[] = []): Promise<void> {
  if (table !== null) return;
  const next = new Map<string, string>();
  for (const domain of [...KNOWN_DOMAINS, ...extra]) {
    try {
      next.set(await sha256Hex(domain), domain);
    } catch {
      // No subtle crypto. Leave it out; the hash is still shown.
    }
  }
  table = next;
}

/** The domain behind a hash, when this build happens to know it. */
export function domainFor(hash: string): string | null {
  return table?.get(hash.toLowerCase()) ?? null;
}
