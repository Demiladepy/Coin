import { MandateError } from "./mandates.js";

/**
 * AP2's `value` is a `float64`. A cap on a Concordium contract is an integer of
 * base units. Converting between them is the one place in this package where a
 * silent mistake would cost real money, so it is the one place that refuses
 * most loudly.
 *
 * `1.1 * 100` is `110.00000000000001` in IEEE 754. Rounding that to 110 happens
 * to be right. `2.675` at two decimals rounds to 267 rather than 268, and that
 * is wrong, and nothing in the float tells you which case you are in.
 *
 * So: the conversion goes through the decimal **text** of the number, never
 * through multiplication, and a value with more decimal places than the asset
 * has is refused rather than rounded. A human who wrote 2.675 EUR against a
 * two-decimal token has said something the token cannot express, and the right
 * answer is to tell them, not to pick a direction.
 */
export function toBaseUnits(value: number, decimals: number): bigint {
  if (!Number.isFinite(value)) throw new MandateError(`${value} is not a finite amount`);
  if (value < 0) throw new MandateError(`${value} is negative`);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
    throw new MandateError(`${decimals} is not a usable number of decimals`);
  }

  // `toFixed(20)` would invent digits the float never had; the plain decimal
  // text is the shortest string that round-trips to the same double, which is
  // the closest thing to "what the author wrote" that survives JSON.
  const text = decimalText(value);
  const [whole = "0", fraction = ""] = text.split(".");

  if (fraction.length > decimals) {
    const trimmed = fraction.replace(/0+$/, "");
    if (trimmed.length > decimals) {
      throw new MandateError(
        `${text} has ${trimmed.length} decimal places and this asset has ${decimals}; refusing to round money`,
      );
    }
  }

  const padded = (fraction + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded === "" ? "0" : padded);
}

/**
 * The number as ordinary decimal text, with exponent notation expanded.
 *
 * `String(1e-7)` is `"1e-7"`, and splitting that on `"."` would silently read
 * it as one whole unit.
 */
export function decimalText(value: number): string {
  const plain = String(value);
  if (!/e/i.test(plain)) return plain;

  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/i.exec(plain);
  if (match === null) throw new MandateError(`cannot read ${plain} as a decimal`);
  const [, sign = "", whole = "0", fraction = "", exponentText = "0"] = match;
  const exponent = Number(exponentText);
  const digits = whole + fraction;
  const pointAt = whole.length + exponent;

  if (pointAt <= 0) return `${sign}0.${"0".repeat(-pointAt)}${digits}`;
  if (pointAt >= digits.length) return `${sign}${digits}${"0".repeat(pointAt - digits.length)}`;
  return `${sign}${digits.slice(0, pointAt)}.${digits.slice(pointAt)}`;
}

/** Base units back to readable text, for a sentence a person reads. */
export function fromBaseUnits(amount: bigint, decimals: number): string {
  if (decimals === 0) return amount.toString();
  const negative = amount < 0n;
  const digits = (negative ? -amount : amount).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals);
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}
