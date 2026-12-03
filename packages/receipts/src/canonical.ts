/**
 * # Canonical bytes
 *
 * A signature is over bytes, so two parties who disagree about which bytes
 * disagree about everything. `JSON.stringify` is not a canonical form: key
 * order follows insertion order, and a receipt that round-trips through a
 * database or a different language comes back with its keys shuffled and its
 * signature broken.
 *
 * So: keys sorted, no floats, no `undefined`, no cycles, and the result
 * encoded once. Everything about the encoding is deliberately boring.
 */

export class CanonicalError extends Error {}

export type Canonical =
  | string
  | boolean
  | null
  | number
  | readonly Canonical[]
  | { readonly [key: string]: Canonical };

/**
 * JSON with sorted keys.
 *
 * Numbers must be safe integers. A float in a signed document is a trap:
 * `0.1 + 0.2` does not round-trip, and an amount expressed as a float is an
 * amount somebody will dispute. Amounts in this project are strings of base
 * units for exactly this reason.
 */
export function canonicalize(value: Canonical): string {
  return write(value, new Set());
}

function write(value: Canonical, seen: Set<object>): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new CanonicalError(
        `${value} is not a safe integer; signed documents carry amounts as decimal strings`,
      );
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new CanonicalError("this document refers to itself");
    seen.add(value);
    const out = `[${value.map((entry) => write(entry, seen)).join(",")}]`;
    seen.delete(value);
    return out;
  }
  if (typeof value === "object") {
    const record = value as Record<string, Canonical>;
    if (seen.has(record)) throw new CanonicalError("this document refers to itself");
    seen.add(record);
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = record[key];
      if (entry === undefined) {
        // Not silently dropped: a field the signer meant to include and a
        // field they meant to omit must not produce the same bytes.
        throw new CanonicalError(`"${key}" is undefined; omit the key or give it null`);
      }
      parts.push(`${JSON.stringify(key)}:${write(entry, seen)}`);
    }
    seen.delete(record);
    return `{${parts.join(",")}}`;
  }
  throw new CanonicalError(`cannot sign a ${typeof value}`);
}

export function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function fromB64url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new CanonicalError("not base64url");
  }
  return new Uint8Array(Buffer.from(text, "base64url"));
}

export function utf8(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "utf8"));
}
