/**
 * # AP2 mandates, as AP2 defines them
 *
 * Transcribed from the protocol's own types
 * (`google-agentic-commerce/ap2`, `samples/go/pkg/ap2/types`, commit 61f5de49f47d)
 * rather than from a blog post about them, because the exact field list is the
 * whole point of what follows.
 *
 * Two things in these shapes decide everything about the importer, and both are
 * surprising enough to be worth stating before any code:
 *
 * 1. **An `IntentMandate` carries no amount.** Not a cap, not a limit, not a
 *    currency. Its fields are a natural-language description, a merchant list,
 *    a SKU list, two booleans and an expiry. Whatever budget the human had in
 *    mind is a sentence in `natural_language_description` — which is to say it
 *    is prose, and prose is not enforceable by anything.
 *
 * 2. **Amounts, where they do appear, are `float64`.** `PaymentCurrencyAmount`
 *    is `{ currency: string, value: number }`. Money as a binary float.
 *
 * Coin's position is the opposite on both counts: the cap is an integer of base
 * units on a public contract, and the shop checks it before it accepts a
 * payment. So an importer is useful — a human who has already expressed intent
 * in AP2 should not have to say it twice — but it must be honest that it is
 * carrying across a document which does not contain the most important number.
 */

export class MandateError extends Error {}

/** `PaymentCurrencyAmount`. `value` is a float in AP2, which is the problem. */
export interface PaymentCurrencyAmount {
  readonly currency: string;
  readonly value: number;
}

export interface PaymentItem {
  readonly label: string;
  readonly amount: PaymentCurrencyAmount;
  readonly pending?: boolean;
  readonly refund_period?: number;
}

export interface PaymentDetailsInit {
  readonly id: string;
  readonly display_items: readonly PaymentItem[];
  readonly total: PaymentItem;
}

export interface PaymentRequest {
  readonly details: PaymentDetailsInit;
}

export interface CartContents {
  readonly id: string;
  readonly user_cart_confirmation_required: boolean;
  readonly payment_request: PaymentRequest;
  readonly cart_expiry: string;
  /** A display name. Not a domain, and not an account. */
  readonly merchant_name: string;
}

export interface CartMandate {
  readonly contents: CartContents;
  /** A JWT, when the merchant signed. Optional in AP2. */
  readonly merchant_authorization?: string;
}

export interface IntentMandate {
  readonly user_cart_confirmation_required?: boolean;
  readonly natural_language_description: string;
  readonly merchants?: readonly string[];
  readonly skus?: readonly string[];
  readonly requires_refundability?: boolean;
  readonly intent_expiry: string;
}

/** The data keys AP2 puts mandates under inside an A2A message. */
export const INTENT_MANDATE_KEY = "ap2.mandates.IntentMandate";
export const CART_MANDATE_KEY = "ap2.mandates.CartMandate";
export const PAYMENT_MANDATE_KEY = "ap2.mandates.PaymentMandate";

export function readIntentMandate(input: unknown): IntentMandate {
  const record = object(input, "an IntentMandate");
  const description = string(record["natural_language_description"], "natural_language_description");
  const expiry = string(record["intent_expiry"], "intent_expiry");
  if (Number.isNaN(new Date(expiry).getTime())) {
    throw new MandateError(`intent_expiry "${expiry}" is not a date`);
  }
  return {
    natural_language_description: description,
    intent_expiry: expiry,
    ...optionalBoolean(record, "user_cart_confirmation_required"),
    ...optionalBoolean(record, "requires_refundability"),
    ...optionalStrings(record, "merchants"),
    ...optionalStrings(record, "skus"),
  };
}

export function readCartMandate(input: unknown): CartMandate {
  const record = object(input, "a CartMandate");
  const contents = object(record["contents"], "contents");
  const request = object(contents["payment_request"], "payment_request");
  const details = object(request["details"], "details");

  const expiry = string(contents["cart_expiry"], "cart_expiry");
  if (Number.isNaN(new Date(expiry).getTime())) {
    throw new MandateError(`cart_expiry "${expiry}" is not a date`);
  }

  const cart: CartMandate = {
    contents: {
      id: string(contents["id"], "contents.id"),
      user_cart_confirmation_required: contents["user_cart_confirmation_required"] === true,
      cart_expiry: expiry,
      merchant_name: string(contents["merchant_name"], "merchant_name"),
      payment_request: {
        details: {
          id: string(details["id"], "details.id"),
          display_items: readItems(details["display_items"]),
          total: readItem(details["total"], "total"),
        },
      },
    },
    ...(typeof record["merchant_authorization"] === "string"
      ? { merchant_authorization: record["merchant_authorization"] }
      : {}),
  };
  return cart;
}

/** Pull a mandate out of an A2A data part, by AP2's own key. */
export function findMandate(parts: unknown, key: string): unknown {
  if (!Array.isArray(parts)) return undefined;
  for (const part of parts) {
    if (typeof part !== "object" || part === null) continue;
    const data = (part as { data?: unknown }).data;
    if (typeof data !== "object" || data === null) continue;
    const found = (data as Record<string, unknown>)[key];
    if (found !== undefined) return found;
  }
  return undefined;
}

function readItems(input: unknown): readonly PaymentItem[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new MandateError("display_items is not a list");
  return input.map((entry, index) => readItem(entry, `display_items[${index}]`));
}

function readItem(input: unknown, where: string): PaymentItem {
  const record = object(input, where);
  const amount = object(record["amount"], `${where}.amount`);
  const value = amount["value"];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new MandateError(`${where}.amount.value is not a number`);
  }
  return {
    label: string(record["label"], `${where}.label`),
    amount: { currency: string(amount["currency"], `${where}.amount.currency`), value },
    ...(typeof record["pending"] === "boolean" ? { pending: record["pending"] } : {}),
    ...(typeof record["refund_period"] === "number" ? { refund_period: record["refund_period"] } : {}),
  };
}

function object(input: unknown, where: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new MandateError(`${where} is not an object`);
  }
  return input as Record<string, unknown>;
}

function string(input: unknown, where: string): string {
  if (typeof input !== "string" || input.trim() === "") {
    throw new MandateError(`${where} is missing`);
  }
  return input;
}

function optionalBoolean<K extends string>(
  record: Record<string, unknown>,
  key: K,
): Partial<Record<K, boolean>> {
  const value = record[key];
  return typeof value === "boolean" ? ({ [key]: value } as Partial<Record<K, boolean>>) : {};
}

function optionalStrings<K extends string>(
  record: Record<string, unknown>,
  key: K,
): Partial<Record<K, readonly string[]>> {
  const value = record[key];
  if (value === undefined || value === null) return {};
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new MandateError(`${key} is not a list of strings`);
  }
  return { [key]: value as readonly string[] } as Partial<Record<K, readonly string[]>>;
}
