/** What the owner chose, in the units a human types. */
export interface RelationshipChoices {
  readonly owner: string;
  readonly agent: string;
  readonly shop: { readonly account: string; readonly domain: string };
  readonly token: { readonly id: string; readonly decimals: number };
  /** As typed: `"60"` or `"60.00"`. Never a float. */
  readonly capMajor: string;
  readonly periodDays: number;
  readonly leaseHours: number;
  /** Categories the agent may buy. Anything else is refused by default-deny. */
  readonly allowedCategories: readonly string[];
  /** Actions beyond `pay` the agent may take. `changeAddress` is always forbidden. */
  readonly allowedActions?: readonly string[];
  /** Optional renew-only key for the owner's always-online renewal service. */
  readonly renewer?: string;
}

