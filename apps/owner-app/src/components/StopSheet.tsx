import { useEffect, useRef } from "react";
import { Ban, Clock, Lock, Receipt } from "./icons.js";

export interface StopSheetProps {
  readonly shopDomain: string;
  readonly spent: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * The confirmation before a revoke.
 *
 * The one dark surface in the product, borrowed from the second reference's
 * closing block and spent here rather than on a marketing moment: this is the
 * only act in Coin that cannot be undone, and it should not look like the rest
 * of the page.
 *
 * It says the three things a destructive confirmation has to say — what
 * happens, when, and that it is final — and it does not try to talk the owner
 * out of it. Stop is the product's promise, so the confirming button is the one
 * that looks like the default.
 */
export function StopSheet({ shopDomain, spent, onConfirm, onCancel }: StopSheetProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="sheet-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="stop-title">
        <h2 id="stop-title">Stop your agent at {shopDomain}?</h2>
        <p>Nothing else changes. Your other agents and shops carry on as they are.</p>

        <ul>
          <li>
            <Ban size={16} />
            <span>
              It stops <strong>now</strong>. The next payment it tries is refused, and so is
              anything else it asks for.
            </span>
          </li>
          <li>
            <Clock size={16} />
            <span>The shop finds out the moment it checks — and it has to check before it takes money.</span>
          </li>
          <li>
            <Lock size={16} />
            <span>
              This cannot be undone. To let it buy here again you would set up a new relationship,
              and the shop would have to accept it.
            </span>
          </li>
          <li>
            <Receipt size={16} />
            <span>The {spent} it has already spent is not returned.</span>
          </li>
        </ul>

        <button ref={confirmRef} type="button" className="btn btn--danger" onClick={onConfirm}>
          Stop it now
        </button>
        <button type="button" className="btn btn--secondary" onClick={onCancel}>
          Keep it running
        </button>
      </div>
    </div>
  );
}
