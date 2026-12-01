/**
 * The one policy in the demo, shared by the owner app and the wine shop so that
 * both hash the same bytes.
 *
 * It is the relationship from the video: *"EUR 60 a month at the wine shop,
 * groceries and wine only, may view orders, may not change the delivery
 * address."*
 *
 * Cedar semantics do the work here, and they are why Cedar is worth the
 * dependency:
 *
 * - **Default deny.** An action nobody wrote a `permit` for is refused. Adding
 *   a new route to the shop cannot accidentally widen an existing relationship.
 * - **`forbid` always beats `permit`.** The address rule cannot be overridden by
 *   any permit, now or in a later edit.
 * - Cedar's evaluation is formally modelled and machine-checked in Lean, so
 *   "what does this policy mean" has one answer rather than an implementation.
 */
export const WINE_SHOP_POLICY = `
// The agent may pay, but only for what the owner agreed to buy.
permit (
    principal,
    action == Action::"pay",
    resource
) when {
    context has category && (context.category == "groceries" || context.category == "wine")
};

// Reading the order history is harmless, so it is allowed outright.
permit (
    principal,
    action == Action::"viewOrders",
    resource
);

// Changing where the goods go is how a compromised agent steals them. Written
// as an explicit forbid rather than left to default-deny, so that no later
// permit can turn it on by accident.
forbid (
    principal,
    action == Action::"changeAddress",
    resource
);

// Likewise for anything that moves money back out.
forbid (
    principal,
    action in [Action::"refund", Action::"changePaymentMethod"],
    resource
);
`.trim();

/** The actions the demo shop exposes, so routes and policy cannot drift apart. */
export const ACTIONS = {
  pay: "pay",
  viewOrders: "viewOrders",
  changeAddress: "changeAddress",
  refund: "refund",
  changePaymentMethod: "changePaymentMethod",
} as const;

export type CoinAction = (typeof ACTIONS)[keyof typeof ACTIONS];
