import { useEffect, useRef } from "react";

export interface StopSheetProps {
  readonly shopDomain: string;
  readonly spent: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * The confirmation before a revoke.
 *
 * A bottom sheet, because the owner is holding a phone and their thumb is
 * already down there. It says three things a destructive confirmation has to
 * say: what happens, when it happens, and that it cannot be undone. It does not
 * try to talk the owner out of it — Stop is the product's promise, so the
 * confirming button is the one that looks like the default.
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
        <ul className="sheet__consequences">
          <li>
            It stops <strong>now</strong>. The next payment it tries is refused, and so is anything
            else it asks for.
          </li>
          <li>
            The shop finds out the moment it checks — it has to check before it accepts a payment.
          </li>
          <li>
            This cannot be undone. To let the agent buy here again you would set up a new
            relationship, and the shop would have to accept it.
          </li>
          <li>The {spent} it has already spent is not returned.</li>
        </ul>
        <button ref={confirmRef} type="button" className="stop" onClick={onConfirm}>
          Stop it now
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Keep it running
        </button>
      </div>
    </div>
  );
}
