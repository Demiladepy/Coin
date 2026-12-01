/**
 * The parts of relationship setup that are pure string and integer work.
 *
 * Kept apart from `setup.ts` on purpose: the owner app runs in a browser, where
 * `node:crypto` and Cedar's WASM are not welcome, but the setup form still has
 * to show the human the exact sentence they are agreeing to, as they type it.
 */
import type { RelationshipChoices } from "./choices.js";

export class SetupError extends Error {}

/**
 * The sentence the human reads before they say yes, and the sentence the
 * consent anchor commits to. Plain language, no crypto jargon — the owner is
 * agreeing to this, not to a hash.
 */
export function writeStatement(choices: RelationshipChoices, domain = choices.shop.domain): string {
  const cap = `${choices.capMajor} ${choices.token.id}`;
  const period = choices.periodDays === 1 ? "a day" : `${choices.periodDays} days`;
  const lease = choices.leaseHours === 24 ? "a day" : `${choices.leaseHours} hours`;
  const categories = listWords([...choices.allowedCategories]);
  const extras = (choices.allowedActions ?? []).filter((a) => a !== "pay").map(actionWords);
  const extra = extras.length === 0 ? "" : ` It may also ${listWords(extras)}.`;
  return (
    `My agent may spend up to ${cap} every ${period} at ${domain}, on ${categories} only. ` +
    `Its permission lapses after ${lease} unless I renew it, and I can stop it at any time.${extra}`
  );
}

/**
 * The Cedar policy for these choices.
 *
 * `changeAddress` and the money-moving actions are always forbidden, and
 * `forbid` beats `permit` in Cedar, so no later edit can turn them on by
 * accident. Everything not permitted is denied by default, so adding a route to
 * a shop never widens an existing relationship.
 */
export function writePolicy(choices: RelationshipChoices): string {
  const categories = choices.allowedCategories.map((c) => `context.category == ${JSON.stringify(c)}`).join(" || ");
  const extras = (choices.allowedActions ?? []).filter((a) => a !== "pay");
  const extraPermits = extras
    .map((a) => `\npermit (\n    principal,\n    action == Action::${JSON.stringify(a)},\n    resource\n);`)
    .join("");

  return `// Generated from the owner's choices. The chain holds only its hash.
permit (
    principal,
    action == Action::"pay",
    resource
) when {
    context has category && (${categories})
};${extraPermits}

// Always forbidden. In Cedar a forbid cannot be overridden by any permit.
forbid (
    principal,
    action in [Action::"changeAddress", Action::"refund", Action::"changePaymentMethod"],
    resource
);`;
}

/**
 * Parse an amount a human typed into base units, without going through a float.
 *
 * `"60"` with 2 decimals is `6000`. `"60.5"` is `6050`. More decimal places
 * than the token has is an error rather than a silent rounding, because a
 * rounded cap is not the cap the owner agreed to.
 */
export function parseMajorUnits(input: string, decimals: number): bigint {
  const text = input.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new SetupError(`"${input}" is not an amount; write it like 60 or 60.00`);
  }
  const [whole = "0", fraction = ""] = text.split(".");
  if (fraction.length > decimals) {
    throw new SetupError(
      `${choicesTokenHint(decimals)} so "${input}" is too precise; use at most ${decimals} decimal places`,
    );
  }
  const padded = fraction.padEnd(decimals, "0");
  return BigInt(`${whole}${padded}`);
}

function choicesTokenHint(decimals: number): string {
  return decimals === 0 ? "this token has no decimal places," : `this token has ${decimals} decimal places,`;
}

/**
 * An action, as a human would say it.
 *
 * The statement is what the owner actually agrees to, and its hash is what goes
 * on chain, so a code identifier has no business appearing in it. An unknown
 * action is split at its capitals rather than printed raw, so a new action
 * added later degrades into readable English instead of into jargon.
 */
export function actionWords(action: string): string {
  const known: Record<string, string> = {
    viewOrders: "see its past orders",
    changeAddress: "change the delivery address",
    refund: "ask for refunds",
    changePaymentMethod: "change the payment method",
  };
  const found = known[action];
  if (found !== undefined) return found;
  return action
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .trim();
}

function listWords(items: string[]): string {
  if (items.length === 0) return "nothing";
  if (items.length === 1) return String(items[0]);
  const last = items[items.length - 1];
  return `${items.slice(0, -1).join(", ")} and ${String(last)}`;
}
