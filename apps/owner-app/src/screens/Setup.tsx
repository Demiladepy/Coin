import { useMemo, useState } from "react";
import { SetupError, parseMajorUnits, writeStatement } from "@coin/owner/browser";

export interface SetupProps {
  readonly agentAccount: string;
  readonly ownerAccount: string;
  readonly onCancel: () => void;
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
const DECIMALS = 2;
const TOKEN = "EURR";

/**
 * Setting up a relationship.
 *
 * One screen, not a wizard: there are six decisions, and a wizard for six
 * decisions is friction dressed up as care. The thing that matters is the
 * sentence at the bottom — the owner is agreeing to **that**, not to a hash — so
 * it is written out in full and rewrites itself as they type.
 */
export function Setup({ agentAccount, ownerAccount, onCancel, onCreate }: SetupProps) {
  const [shopDomain, setShopDomain] = useState("vinoteca.example");
  const [shopName, setShopName] = useState("Vinoteca");
  const [shopAccount, setShopAccount] = useState("4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW");
  const [agentName, setAgentName] = useState("Weekly shop");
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

  // The statement is pure string work, so it can be shown as the owner types.
  // Hashing and signing happen when they commit, in the wallet.
  const statement = useMemo(() => {
    try {
      return writeStatement(choices);
    } catch {
      return null;
    }
  }, [choices]);

  const capError = useMemo(() => {
    try {
      const value = parseMajorUnits(capMajor, DECIMALS);
      if (value <= 0n) return "A spending limit of nothing would let your agent buy nothing.";
      return null;
    } catch (error) {
      return error instanceof SetupError ? error.message : "That is not an amount.";
    }
  }, [capMajor]);

  const categoriesError = categories.length === 0 ? "Choose at least one thing it may buy." : null;
  const ready = capError === null && categoriesError === null && shopDomain.trim() !== "";

  return (
    <>
      <button type="button" className="back" onClick={onCancel}>
        <span aria-hidden="true">←</span> All your agents
      </button>

      <header className="masthead" style={{ marginBlockEnd: "1.5rem" }}>
        <h1>New relationship</h1>
      </header>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          onCreate({
            shopDomain: shopDomain.trim().toLowerCase(),
            shopName,
            shopAccount,
            agentAccount,
            agentName,
            capBaseUnits: parseMajorUnits(capMajor, DECIMALS),
            decimals: DECIMALS,
            tokenId: TOKEN,
            periodSeconds: periodDays * 24 * 3600,
            leaseSeconds: leaseHours * 3600,
            categories,
          });
        }}
      >
        <label className="field">
          <span className="field__label">Shop</span>
          <input
            className="account"
            value={shopDomain}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setShopDomain(event.target.value)}
          />
          <span className="field__hint">
            The shop is named by its domain. The shop's own account must match it.
          </span>
        </label>

        <label className="field">
          <span className="field__label">What you call this agent</span>
          <input value={agentName} onChange={(event) => setAgentName(event.target.value)} />
        </label>

        <div className="row-2">
          <label className="field">
            <span className="field__label">Spending limit</span>
            <input
              className="amount"
              value={capMajor}
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={capError !== null}
              onChange={(event) => setCapMajor(event.target.value)}
            />
            {capError === null ? (
              <span className="field__hint">{TOKEN}, per period</span>
            ) : (
              <span className="field__error">{capError}</span>
            )}
          </label>

          <label className="field">
            <span className="field__label">Per</span>
            <select
              value={periodDays}
              onChange={(event) => setPeriodDays(Number(event.target.value))}
            >
              <option value={1}>day</option>
              <option value={7}>week</option>
              <option value={30}>30 days</option>
            </select>
          </label>
        </div>

        <label className="field">
          <span className="field__label">Permission lapses after</span>
          <select value={leaseHours} onChange={(event) => setLeaseHours(Number(event.target.value))}>
            <option value={1}>1 hour</option>
            <option value={24}>a day</option>
            <option value={72}>3 days</option>
            <option value={168}>7 days — the longest allowed</option>
          </select>
          <span className="field__hint">
            Unless something renews it. Shorter is safer: if your renewal service stops, so does
            your agent.
          </span>
        </label>

        <fieldset className="field" style={{ border: 0, margin: 0, padding: 0 }}>
          <legend className="field__label">It may buy</legend>
          <div className="chips">
            {CATEGORIES.map((category) => {
              const on = categories.includes(category);
              return (
                <button
                  key={category}
                  type="button"
                  className="chip"
                  aria-pressed={on}
                  onClick={() =>
                    setCategories((current) =>
                      on ? current.filter((c) => c !== category) : [...current, category],
                    )
                  }
                >
                  {category}
                </button>
              );
            })}
          </div>
          {categoriesError === null ? (
            <span className="field__hint">Anything you do not choose is refused.</span>
          ) : (
            <span className="field__error">{categoriesError}</span>
          )}
        </fieldset>

        {statement === null ? null : (
          <blockquote className="statement">
            <span className="label">What you are agreeing to</span>
            <p>{statement}</p>
          </blockquote>
        )}

        <button type="submit" className="stop" disabled={!ready}>
          Send this to {shopDomain || "the shop"}
        </button>
        <p className="note">
          Nothing is live until the shop accepts it. Both of you sign the same terms.
        </p>
      </form>
    </>
  );
}
