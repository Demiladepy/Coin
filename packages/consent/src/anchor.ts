import { isRecordHash } from "./record.js";

/**
 * The bytes Coin writes on chain, and how to read them back.
 *
 * A Concordium `RegisterData` transaction carries up to 256 bytes. The
 * convention already in use on the chain is a CBOR text string of the form
 * `label:hex` — the oldest data registrations on mainnet look exactly like
 * that. Coin follows it rather than inventing a container:
 *
 * ```
 *   coin-vaa-1:<64 hex characters>
 * ```
 *
 * 75 characters, well inside the limit, and legible in a block explorer
 * without any Coin software. That last part is deliberate. An anchor a person
 * can only read with our tool is an anchor they have to take on trust.
 */
export const ANCHOR_LABEL = "coin-vaa-1" as const;

/** CBOR major type 3 — a text string. */
const TEXT_MAJOR = 0x60;

/** The anchor's text form: what a block explorer shows. */
export function anchorText(recordHash: string): string {
  if (!isRecordHash(recordHash)) {
    throw new Error("an anchor carries a 32-byte SHA-256 in lower-case hex");
  }
  return `${ANCHOR_LABEL}:${recordHash}`;
}

/**
 * The anchor as CBOR bytes, ready for `RegisterData`.
 *
 * Only the lengths this can actually produce are implemented. A general CBOR
 * encoder would be more code and more to get wrong, for a string whose length
 * is always 75.
 */
export function anchorBytes(recordHash: string): Uint8Array {
  const text = new TextEncoder().encode(anchorText(recordHash));
  if (text.length >= 24 && text.length < 256) {
    return Uint8Array.from([TEXT_MAJOR | 24, text.length, ...text]);
  }
  throw new Error(`unexpected anchor length ${text.length}`);
}

/**
 * Read the text out of a `DataRegistered` event's hex.
 *
 * Accepts the CBOR text string Coin writes, and also bare UTF-8, because the
 * chain does not require CBOR and an anchor written by other tooling may not
 * use it. Anything else is null: this is parsing a value a stranger put on a
 * public chain, so every length byte is checked against what is actually
 * there rather than trusted.
 */
export function readAnchorText(dataHex: string): string | null {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(dataHex) || dataHex.length === 0) return null;
  const bytes = Uint8Array.from(dataHex.match(/../g)!.map((b) => parseInt(b, 16)));

  const decode = (from: number, length: number): string | null => {
    if (from + length !== bytes.length) return null;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(from, from + length));
    } catch {
      return null;
    }
  };

  // CBOR first, then the bytes as they stand.
  //
  // The two cannot be told apart by their first byte, which is a trap worth
  // naming: CBOR's text-string headers are 0x60–0x7f, and those are also the
  // ASCII characters "`" through DEL — so `coin-vaa-1:…` begins with 0x63 and
  // reads as a perfectly plausible CBOR header announcing three characters.
  // The declared length disagreeing with the bytes actually present is what
  // separates them, and it is reliable here because this string's length is
  // fixed.
  return asCbor(bytes, decode) ?? decode(0, bytes.length);
}

function asCbor(
  bytes: Uint8Array,
  decode: (from: number, length: number) => string | null,
): string | null {
  const head = bytes[0]!;
  if ((head & 0xe0) !== TEXT_MAJOR) return null;
  const short = head & 0x1f;
  if (short < 24) return decode(1, short);
  if (short === 24 && bytes.length >= 2) return decode(2, bytes[1]!);
  if (short === 25 && bytes.length >= 3) return decode(3, (bytes[1]! << 8) | bytes[2]!);
  return null;
}

/** The record hash an anchor names, or null when it is not one of ours. */
export function recordHashOfAnchor(dataHex: string): string | null {
  const text = readAnchorText(dataHex);
  if (text === null) return null;
  const prefix = `${ANCHOR_LABEL}:`;
  if (!text.startsWith(prefix)) return null;
  const hash = text.slice(prefix.length).toLowerCase();
  return isRecordHash(hash) ? hash : null;
}
