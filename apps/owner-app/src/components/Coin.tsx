import type { CoinView } from "@coin/owner/browser";
import "./coin.css";

export interface CoinProps {
  readonly view: CoinView;
  /** px. 44 in a list, 180 on the relationship screen. */
  readonly size?: number;
  /** The big line in the middle — the amount still available. */
  readonly primary?: string;
  /** The quiet line under it. */
  readonly secondary?: string;
}

const CENTRE = 60;
const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** Below this the ring is the whole component; above it, the numbers fit. */
const READABLE_PX = 120;

/**
 * # The coin
 *
 * The product is named for it and the metaphor stays: **the ring is the lease**
 * and it drains like a clock, **the bar is the budget**, and a revoke turns the
 * coin over.
 *
 * What changed is the drawing. The previous version was an engraved coin —
 * milled edge, serif numerals, copper. It was craft for its own sake, and next
 * to a real product it read as a woodcut. This is the same information as a
 * clean progress ring with the number that matters in the middle, which is what
 * a person actually looks at.
 *
 * Every state is also written beside the coin, so the ring is never the only
 * thing carrying meaning, and the turn respects `prefers-reduced-motion`.
 */
export function Coin({ view, size = 180, primary, secondary }: CoinProps) {
  const mark = size < READABLE_PX;
  // A lease with minutes left is nearly nothing, and an arc of nearly nothing
  // renders as a speck that reads as a bug rather than as "almost out". Floor
  // it at a visible sliver while there is any lease at all.
  const rim = clamp01(view.rim);
  const drawn = rim > 0 ? Math.max(rim, 0.04) : 0;
  const offset = CIRCUMFERENCE * (1 - drawn);

  return (
    <div
      className={`coin coin--${view.face}${view.face === "void" ? " is-turned" : ""}${view.justVoided ? " just-turned" : ""}`}
      style={{ inlineSize: size, blockSize: size }}
      role="img"
      aria-label={`${view.headline} ${view.detail}`}
    >
      <div className="coin__pivot">
        <div className="coin__face">
          <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
            <circle className="coin__disc" cx={CENTRE} cy={CENTRE} r={RADIUS} />
            <circle className="coin__track" cx={CENTRE} cy={CENTRE} r={RADIUS} />
            <circle
              className="coin__lease"
              cx={CENTRE}
              cy={CENTRE}
              r={RADIUS}
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
            />
            {mark ? null : (
              <>
                {primary === undefined ? null : (
                  <text className="coin__primary" x={CENTRE} y={56} textAnchor="middle">
                    {primary}
                  </text>
                )}
                {secondary === undefined ? null : (
                  <text className="coin__secondary" x={CENTRE} y={74} textAnchor="middle">
                    {secondary}
                  </text>
                )}
                {/* The budget, as a slim bar rather than a second ring: two
                    concentric rings look like a dashboard, and this is one
                    relationship, not a dashboard. */}
                <rect className="coin__budget-track" x={34} y={86} width={52} height={4} rx={2} />
                <rect
                  className="coin__budget"
                  x={34}
                  y={86}
                  width={Math.max(0, Math.min(52, 52 * clamp01(view.fill)))}
                  height={4}
                  rx={2}
                />
              </>
            )}
          </svg>
        </div>

        <div className="coin__face coin__face--back">
          <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
            <circle className="coin__disc" cx={CENTRE} cy={CENTRE} r={RADIUS} />
            <circle className="coin__track" cx={CENTRE} cy={CENTRE} r={RADIUS} />
            <g className="coin__stopped">
              <path
                d="M48 56v-5a12 12 0 0 1 24 0v5"
                fill="none"
                strokeWidth={4}
                strokeLinecap="round"
              />
              <rect x={42} y={56} width={36} height={26} rx={5} strokeWidth={0} />
            </g>
            {mark ? null : (
              <text className="coin__stopped-label" x={CENTRE} y={100} textAnchor="middle">
                STOPPED
              </text>
            )}
          </svg>
        </div>
      </div>
    </div>
  );
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
