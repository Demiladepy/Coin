import { useCallback, useEffect, useMemo, useState } from "react";
import { SetupError, parseMajorUnits, writeStatement } from "@coin/owner/browser";
import { ArrowLeft, Check } from "../components/icons.js";

export interface SetupProps {
  readonly agentAccount: string;
  readonly ownerAccount: string;
  readonly onCancel: () => void;
  /**
   * Why this source cannot create a relationship, when it cannot.
   *
   * On chain that is the honest answer today: `create` commits a consent anchor
   * and a policy hash, and until setup runs Verify & Access there is nothing
   * truthful to anchor — see docs/01-findings.md #6. The wizard stays walkable
   * so the terms can still be read and filmed; only the last button stops.
   */
  readonly createBlocked?: string | undefined;
  readonly onCreate: (draft: {
    shopDomain: string;
    shopName: string;
    shopAccount: string;
    agentAccount: string;
    agentName: string;
    capBaseUnits: bigint;
    decimals: number;
    tokenId: string;
    periodSeconds: number;
    leaseSeconds: number;
    categories: readonly string[];
  }) => void;
}

const CATEGORIES = ["groceries", "wine", "books", "tools", "hardware", "pharmacy"] as const;
const LEASES = [
  { hours: 1, label: "1 hour" },
  { hours: 24, label: "A day" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days — the longest allowed" },
] as const;
const PERIODS = [
  { days: 1, label: "day" },
  { days: 7, label: "week" },
  { days: 30, label: "30 days" },
] as const;

const DECIMALS = 2;
const TOKEN = "EURR";
const STEPS = 5;

/**
 * Setting up a relationship.
 *
 * Five steps rather than one form. I argued the other way earlier — six
 * decisions, and a wizard for six decisions is friction dressed up as care —
 * and the reference changed my mind: a step at a time lets each decision be
 * asked in full words, and the keyboard carries you through it faster than a
 * form ever would. It also films better, which matters for a three-minute demo.
 *
 * Numbers pick, Enter continues. The thing that matters is still the last step:
 * the sentence the owner is agreeing to, written out, because that is what
 * their consent commits to — not a hash.
 */
export function Setup({
  agentAccount,
  ownerAccount,
  onCancel,
  onCreate,
  createBlocked,
}: SetupProps) {
  const [step, setStep] = useState(0);
  const [shopDomain, setShopDomain] = useState("vinoteca.example");
  const [shopAccount, setShopAccount] = useState("4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW");
  const [capMajor, setCapMajor] = useState("60");
  const [periodDays, setPeriodDays] = useState(30);
  const [leaseHours, setLeaseHours] = useState(24);
  const [categories, setCategories] = useState<string[]>(["groceries", "wine"]);

  const choices = useMemo(
    () => ({
      owner: ownerAccount,
      agent: agentAccount,
      shop: { account: shopAccount, domain: shopDomain },
      token: { id: TOKEN, decimals: DECIMALS },
      capMajor,
      periodDays,
      leaseHours,
      allowedCategories: categories,
      allowedActions: ["viewOrders"],
    }),
    [ownerAccount, agentAccount, shopAccount, shopDomain, capMajor, periodDays, leaseHours, categories],
  );

  const capError = useMemo(() => {
    try {
      if (parseMajorUnits(capMajor, DECIMALS) <= 0n) return "A limit of nothing lets it buy nothing.";
      return null;
    } catch (error) {
      return error instanceof SetupError ? error.message : "That is not an amount.";
    }
  }, [capMajor]);

  const statement = useMemo(() => {
    try {
      return writeStatement(choices);
    } catch {
      return null;
    }
  }, [choices]);

  const canContinue =
    step === 0
      ? shopDomain.trim() !== "" && shopAccount.trim() !== ""
      : step === 1
        ? capError === null
        : step === 2
          ? categories.length > 0
          : true;

  const submit = useCallback(() => {
    onCreate({
      shopDomain: shopDomain.trim().toLowerCase(),
      shopName: shopDomain.split(".")[0] ?? shopDomain,
      shopAccount: shopAccount.trim(),
      agentAccount,
      agentName: "Weekly shop",
      capBaseUnits: parseMajorUnits(capMajor, DECIMALS),
      decimals: DECIMALS,
      tokenId: TOKEN,
      periodSeconds: periodDays * 24 * 3600,
      leaseSeconds: leaseHours * 3600,
      categories,
    });
  }, [onCreate, shopDomain, shopAccount, agentAccount, capMajor, periodDays, leaseHours, categories]);

  const blocked = createBlocked !== undefined && createBlocked !== "";

  const advance = useCallback(() => {
    if (!canContinue) return;
    // The keyboard path has to honour the block too, or Enter would do what the
    // disabled button refuses.
    if (step === STEPS - 1 && blocked) return;
    if (step === STEPS - 1) submit();
    else setStep((s) => s + 1);
  }, [blocked, canContinue, step, submit]);

  const back = useCallback(() => {
    if (step === 0) onCancel();
    else setStep((s) => s - 1);
  }, [step, onCancel]);

  // Numbers pick, Enter continues — the reference's promise that the keyboard
  // works. Typing in a field must still mean typing, so inputs opt out.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === "INPUT" || target?.tagName === "SELECT";

      if (event.key === "Enter") {
        event.preventDefault();
        advance();
        return;
      }
      if (event.key === "Escape") {
        back();
        return;
      }
      if (typing) return;

      const digit = Number.parseInt(event.key, 10);
      if (Number.isNaN(digit) || digit < 1) return;
      if (step === 2 && digit <= CATEGORIES.length) {
        const category = CATEGORIES[digit - 1]!;
        setCategories((current) =>
          current.includes(category) ? current.filter((c) => c !== category) : [...current, category],
        );
      }
      if (step === 3 && digit <= LEASES.length) setLeaseHours(LEASES[digit - 1]!.hours);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance, back, step]);

  return (
    <>
      <button type="button" className="backlink" onClick={back}>
        <ArrowLeft size={16} /> {step === 0 ? "All your agents" : "Back"}
      </button>

      <div className="progress" style={{ paddingBlockStart: "var(--space-5)" }}>
        {Array.from({ length: STEPS }, (_, i) => (
          <span key={i} className={i <= step ? "is-done" : ""} />
        ))}
      </div>

      {step === 0 ? (
        <section className="centered">
          <h1>Which shop?</h1>
          <p className="lede">
            A relationship is with one shop, named by its domain. The shop has to accept it before
            your agent can buy anything.
          </p>
          <div style={{ marginBlockStart: "var(--space-6)", textAlign: "start" }}>
            <label className="field">
              <span className="field__label">Domain</span>
              <input
                value={shopDomain}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                onChange={(e) => setShopDomain(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field__label">The shop's account</span>
              <input
                className="mono"
                value={shopAccount}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setShopAccount(e.target.value)}
              />
              <span className="field__hint">Copy this from the shop. Typed by hand it will be rejected.</span>
            </label>
          </div>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="centered">
          <h1>How much, and how often?</h1>
          <p className="lede">Your agent can never spend more than this in one period.</p>
          <div style={{ marginBlockStart: "var(--space-6)", textAlign: "start" }}>
            <label className="field">
              <span className="field__label">Spending limit</span>
              <div className="amount-display">
                <strong className="num">{capMajor || "0"}</strong>
                <span>{TOKEN} per {PERIODS.find((p) => p.days === periodDays)?.label}</span>
              </div>
              <input
                className="num"
                value={capMajor}
                inputMode="decimal"
                autoComplete="off"
                autoFocus
                aria-invalid={capError !== null}
                onChange={(e) => setCapMajor(e.target.value)}
              />
              {capError === null ? null : <span className="field__error">{capError}</span>}
            </label>
            <span className="field__label">Per</span>
            <div className="segmented" style={{ marginBlockStart: "var(--space-2)" }}>
              {PERIODS.map((period) => (
                <button
                  key={period.days}
                  type="button"
                  aria-pressed={periodDays === period.days}
                  onClick={() => setPeriodDays(period.days)}
                >
                  {period.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="centered">
          <h1>What may it buy?</h1>
          <p className="lede">Anything you do not choose is refused — by the shop, before it charges you.</p>
          <div className="options options--two" style={{ marginBlockStart: "var(--space-6)" }}>
            {CATEGORIES.map((category, index) => {
              const on = categories.includes(category);
              return (
                <button
                  key={category}
                  type="button"
                  className="option"
                  aria-pressed={on}
                  onClick={() =>
                    setCategories((current) =>
                      on ? current.filter((c) => c !== category) : [...current, category],
                    )
                  }
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                    {on ? <Check size={16} /> : null}
                    {category}
                  </span>
                  <span className="option__num">{index + 1}</span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="centered">
          <h1>When does permission lapse?</h1>
          <p className="lede">
            Unless something renews it. Shorter is safer: if your renewal service stops, so does
            your agent.
          </p>
          <div className="options" style={{ marginBlockStart: "var(--space-6)" }}>
            {LEASES.map((lease, index) => (
              <button
                key={lease.hours}
                type="button"
                className="option"
                data-selected={leaseHours === lease.hours}
                onClick={() => setLeaseHours(lease.hours)}
              >
                <span>{lease.label}</span>
                <span className="option__num">{index + 1}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {step === 4 ? (
        <section className="centered">
          <h1>This is what you are agreeing to</h1>
          <p className="lede">
            The shop gets a copy. Neither of you can change it afterwards without starting again.
          </p>
          {statement === null ? null : (
            <div
              className="group"
              style={{ marginBlockStart: "var(--space-6)", padding: "var(--space-5)", textAlign: "start" }}
            >
              <p style={{ margin: 0, fontSize: "var(--text-lg)", lineHeight: 1.5, textWrap: "pretty" }}>
                {statement}
              </p>
            </div>
          )}
        </section>
      ) : null}

      <div style={{ marginBlockStart: "var(--space-7)" }}>
        <button
          type="button"
          className="btn btn--primary btn--wide"
          disabled={!canContinue || (step === STEPS - 1 && blocked)}
          onClick={advance}
        >
          <span>{step === STEPS - 1 ? `Send this to ${shopDomain}` : "Continue"}</span>
          <span className="key">Enter</span>
        </button>
        {step === STEPS - 1 ? (
          <p className="note">
            {blocked
              ? createBlocked
              : "Nothing is live until the shop accepts it. Both of you sign the same terms."}
          </p>
        ) : null}
      </div>
    </>
  );
}
