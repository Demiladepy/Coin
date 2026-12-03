import type { CoinTerms } from "@coin/policy";
import { createSalt } from "@coin/policy";
import {
  type CartMandate,
  type IntentMandate,
  MandateError,
} from "./mandates.js";
import { fromBaseUnits, toBaseUnits } from "./money.js";

/**
 * What the importer needs that AP2 does not have.
 *
 * Every field here exists because a mandate cannot supply it. That is the
 * honest shape of this bridge: AP2 says what the human wants, Coin says what
 * the chain will enforce, and the gap between them is this interface.
 */
export interface Bridge {
  readonly owner: string;
  readonly agent: string;
  /**
   * A merchant name to a Concordium account and a domain.
   *
   * AP2's `merchants` is a list of names, and `merchant_name` on a cart is a
   * display name. Neither is an account or a domain, so neither can be
   * resolved by this package — the caller knows its own shops.
   */
  resolveMerchant(name: string): { readonly account: string; readonly domain: string } | null;
  readonly token: { readonly id: string; readonly decimals: number };
  readonly periodSeconds: number;
  readonly leaseSeconds: number;
  readonly cedarPolicy: string;
  /**
   * The cap, in base units — **the number AP2 does not have**.
   *
   * No default, and no inference from a cart total: a cart is one basket and a
   * cap is a standing budget, and quietly turning the first into the second is
   * how an agent ends up authorised for far more than the human pictured.
   * `importCart` will *suggest* a cap from the total; a suggestion is not this
   * field.
   */
  readonly capBaseUnits: bigint;
  readonly salt?: string;
}

/** Something AP2 expressed that Coin cannot enforce, or vice versa. */
export interface Note {
  readonly about: string;
  readonly detail: string;
}

export interface Imported {
  readonly terms: CoinTerms;
  /** Which merchant the relationship is with, and how it was resolved. */
  readonly merchant: { readonly name: string; readonly account: string; readonly domain: string };
  /**
   * What the mandate said that this terms document carries.
   *
   * Short, because it is short: an expiry, a merchant, maybe a SKU list.
   */
  readonly carried: readonly Note[];
  /**
   * What the mandate said that nothing here can enforce, and what the mandate
   * never said at all.
   *
   * This is the list the human has to read. A bridge that produced only the
   * happy half would be worse than no bridge.
   */
  readonly notCarried: readonly Note[];
  /** A cap the cart suggests, when a cart was involved. Never applied. */
  readonly suggestedCapBaseUnits: bigint | null;
}

/**
 * Turn an AP2 IntentMandate into Coin terms.
 *
 * The interesting part is `notCarried`, and the first entry in it is always the
 * same: AP2's intent mandate has no amount field, so whatever budget the human
 * described is a sentence, and the cap on the contract came from the caller.
 * Saying that every single time is the point — a human who sees "EUR 60 a
 * month" in their AP2 intent and a cap of 60.00 on their Coin relationship
 * should know those two numbers met through a person, not through a parser.
 */
export function importIntent(mandate: IntentMandate, bridge: Bridge): Imported {
  const names = mandate.merchants ?? [];
  if (names.length === 0) {
    throw new MandateError(
      "this intent mandate names no merchants, and a Coin relationship is with one shop; ask the user which shop before importing",
    );
  }
  if (names.length > 1) {
    throw new MandateError(
      `this intent mandate names ${names.length} merchants (${names.join(", ")}), and a relationship is with one shop; import it once per shop`,
    );
  }

  const name = names[0] ?? "";
  const resolved = bridge.resolveMerchant(name);
  if (resolved === null) {
    throw new MandateError(
      `"${name}" is a merchant name, not an account; nothing in AP2 maps it to a Concordium account or a domain, so the caller has to`,
    );
  }

  const expiry = new Date(mandate.intent_expiry);
  const carried: Note[] = [
    { about: "merchant", detail: `${name} resolved to ${resolved.domain} (${resolved.account})` },
    { about: "intent_expiry", detail: `the mandate expires at ${expiry.toISOString()}` },
  ];
  const notCarried: Note[] = [
    {
      about: "the cap",
      detail:
        "AP2's IntentMandate has no amount field at all, so the budget the user described exists only in natural_language_description. The cap on this relationship came from the caller, not from the mandate.",
    },
    {
      about: "natural_language_description",
      detail: `the mandate's own words are kept in the terms statement, where a person can read them, and are enforced by nothing: "${collapse(mandate.natural_language_description)}"`,
    },
  ];

  if (mandate.skus !== undefined && mandate.skus.length > 0) {
    carried.push({
      about: "skus",
      detail: `${mandate.skus.length} SKU${mandate.skus.length === 1 ? "" : "s"} named; a Cedar policy can test these as context, but this importer does not write the policy`,
    });
    notCarried.push({
      about: "skus",
      detail:
        "the SKU list is not in the Cedar policy unless the caller put it there. Coin's policy decides actions and context; it does not read AP2.",
    });
  }

  if (mandate.requires_refundability === true) {
    notCarried.push({
      about: "requires_refundability",
      detail:
        "the user asked for refundable purchases. Coin cannot promise that — refundability is the shop's, not the chain's — and the demo policy forbids the agent itself from issuing refunds, which is a different thing and deliberate.",
    });
  }

  if (mandate.user_cart_confirmation_required === true) {
    notCarried.push({
      about: "user_cart_confirmation_required",
      detail:
        "the user asked to confirm each cart. A Coin relationship is standing authority between confirmations, so this has to stay in the agent's own flow; nothing on the contract enforces a per-cart confirmation.",
    });
  }

  const leaseSeconds = boundLease(bridge.leaseSeconds, expiry, notCarried);

  return {
    terms: build(bridge, resolved, leaseSeconds, statementFor(mandate, bridge, resolved)),
    merchant: { name, ...resolved },
    carried,
    notCarried,
    suggestedCapBaseUnits: null,
  };
}

/**
 * Turn an AP2 CartMandate into Coin terms, suggesting a cap from the total.
 *
 * A cart does have a number, which makes this importer more useful and more
 * dangerous: the number is one basket, and a Coin cap is a standing budget per
 * period. So the total becomes `suggestedCapBaseUnits` — returned, explained,
 * and never applied. `bridge.capBaseUnits` is still what ends up in the terms.
 */
export function importCart(mandate: CartMandate, bridge: Bridge): Imported {
  const { contents } = mandate;
  const resolved = bridge.resolveMerchant(contents.merchant_name);
  if (resolved === null) {
    throw new MandateError(
      `"${contents.merchant_name}" is a display name, not an account; the caller has to map it to a Concordium account and a domain`,
    );
  }

  const total = contents.payment_request.details.total;
  const suggested = toBaseUnits(total.amount.value, bridge.token.decimals);

  const expiry = new Date(contents.cart_expiry);
  const carried: Note[] = [
    { about: "merchant", detail: `${contents.merchant_name} resolved to ${resolved.domain} (${resolved.account})` },
    { about: "cart_expiry", detail: `the cart expires at ${expiry.toISOString()}` },
    {
      about: "total",
      detail: `the cart totals ${total.amount.value} ${total.amount.currency}, which is ${fromBaseUnits(suggested, bridge.token.decimals)} in base units`,
    },
  ];

  const notCarried: Note[] = [
    {
      about: "the cap",
      detail: `the cart total is one basket; the cap is a standing budget per period. It is offered as a suggestion (${fromBaseUnits(suggested, bridge.token.decimals)}) and the terms use the caller's ${fromBaseUnits(bridge.capBaseUnits, bridge.token.decimals)}.`,
    },
    {
      about: "currency",
      detail: `the cart is priced in ${total.amount.currency} and this relationship is denominated in ${bridge.token.id}. Nothing here converts between them — a rate would make the cap drift against the terms the owner agreed to.`,
    },
    {
      about: "amount precision",
      detail:
        "AP2 carries amounts as IEEE 754 doubles. This import read the decimal text of the value rather than multiplying it, and refuses a value with more decimal places than the asset has.",
    },
  ];

  if (mandate.merchant_authorization === undefined) {
    notCarried.push({
      about: "merchant_authorization",
      detail:
        "this cart is unsigned by the merchant. It is being read as a statement of what the user wanted, not as anybody's commitment — an unsigned mandate is not consent.",
    });
  }

  if (contents.user_cart_confirmation_required) {
    notCarried.push({
      about: "user_cart_confirmation_required",
      detail:
        "this cart required the user to confirm it. A standing relationship is the opposite arrangement, so the agent's flow has to keep asking.",
    });
  }

  const leaseSeconds = boundLease(bridge.leaseSeconds, expiry, notCarried);

  return {
    terms: build(bridge, resolved, leaseSeconds, cartStatement(contents, bridge, resolved)),
    merchant: { name: contents.merchant_name, ...resolved },
    carried,
    notCarried,
    suggestedCapBaseUnits: suggested,
  };
}

/**
 * A lease must not outlive the mandate that justified it.
 *
 * If the mandate expires in two hours, a seven-day lease would be authority
 * the human never gave. The contract's own ceiling still applies on top.
 */
function boundLease(requested: number, expiry: Date, notes: Note[]): number {
  const seconds = Math.floor((expiry.getTime() - Date.now()) / 1000);
  if (seconds <= 0) {
    throw new MandateError(`that mandate expired at ${expiry.toISOString()}; nothing to import`);
  }
  if (seconds >= requested) return requested;
  notes.push({
    about: "lease",
    detail: `the lease was shortened from ${requested}s to ${seconds}s so it cannot outlive the mandate`,
  });
  return seconds;
}

function build(
  bridge: Bridge,
  merchant: { account: string; domain: string },
  leaseSeconds: number,
  statement: string,
): CoinTerms {
  return {
    version: 1,
    salt: bridge.salt ?? createSalt(),
    statement,
    owner: bridge.owner,
    agent: bridge.agent,
    shop: { account: merchant.account, domain: merchant.domain },
    token: { id: bridge.token.id, decimals: bridge.token.decimals },
    cap: bridge.capBaseUnits.toString(),
    periodSeconds: bridge.periodSeconds,
    leaseSeconds,
    cedarPolicy: bridge.cedarPolicy,
  };
}

/**
 * The sentence the owner is agreeing to.
 *
 * It states the enforced number first and the mandate's own words second,
 * clearly marked, because the two are not the same kind of thing and a
 * consent document that blurred them would be the whole failure mode of this
 * bridge in one paragraph.
 */
function statementFor(
  mandate: IntentMandate,
  bridge: Bridge,
  merchant: { domain: string },
): string {
  return [
    `${fromBaseUnits(bridge.capBaseUnits, bridge.token.decimals)} ${bridge.token.id} per ${days(bridge.periodSeconds)} at ${merchant.domain}, enforced by the Coin relationship contract.`,
    `Imported from an AP2 intent mandate expiring ${new Date(mandate.intent_expiry).toISOString()}.`,
    `The mandate's own words, which no contract enforces: "${collapse(mandate.natural_language_description)}"`,
  ].join(" ");
}

function cartStatement(
  contents: CartMandate["contents"],
  bridge: Bridge,
  merchant: { domain: string },
): string {
  const total = contents.payment_request.details.total;
  return [
    `${fromBaseUnits(bridge.capBaseUnits, bridge.token.decimals)} ${bridge.token.id} per ${days(bridge.periodSeconds)} at ${merchant.domain}, enforced by the Coin relationship contract.`,
    `Imported from an AP2 cart mandate (${contents.id}) totalling ${total.amount.value} ${total.amount.currency}.`,
    `A cart is one basket; this cap is a standing budget and was set by the owner, not by the cart.`,
  ].join(" ");
}

function days(seconds: number): string {
  if (seconds % 86_400 === 0) {
    const n = seconds / 86_400;
    return n === 1 ? "day" : n === 7 ? "week" : `${n} days`;
  }
  return `${seconds} seconds`;
}

/** One line, bounded, for a document a person reads and a hash covers. */
function collapse(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= 280 ? flat : `${flat.slice(0, 277)}...`;
}
