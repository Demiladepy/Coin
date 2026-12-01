import type { CoinView } from "@coin/owner/browser";
import "./coin.css";

export interface CoinProps {
  readonly view: CoinView;
  /** The shop's verified domain. Heads names the shop, not an account. */
  readonly shopDomain: string;
  /** A short form of the agent's account. */
  readonly agentLabel: string;
  /** px. 56 in the ledger, 300 on the relationship screen. */
  readonly size?: number;
}

/**
 * Below this, the legend is noise rather than information, so the coin becomes
 * a mark: rim, face, fill, stamp. A miniature of the large coin reads as a
 * smudge, which is worse than no coin at all.
 */
const LEGIBLE_LEGEND_PX = 120;

const TICKS = 48;
const CENTRE = 110;
const DISC_R = 88;
const TICK_INNER = 92;
const TICK_OUTER = 104;

/**
 * # The coin
 *
 * The coin's state *is* the product's state, so one glance answers the only
 * question an owner has: what may this agent still do?
 *
 * - **The rim is the lease.** A struck coin has a reeded (milled) edge, and
 *   reeding exists to prove the coin has not been shaved. Here the reeding goes
 *   out tick by tick as the lease burns down: a coin losing its milled edge is
 *   a coin losing its authority. A renewal restores it.
 * - **The face fill is the budget**, rising like metal poured into a die.
 * - **Heads** names the agent and the shop's verified domain.
 *   **Tails** carries the owner's verified badge and never a name.
 * - **Revoke flips it to tails and stamps it void.** That flip is the only big
 *   movement in the product.
 *
 * Every state is also written out next to the coin, so the coin is never the
 * only carrier of meaning, and the flip respects `prefers-reduced-motion`.
 */
export function Coin({ view, shopDomain, agentLabel, size = 220 }: CoinProps) {
  const lit = Math.round(view.rim * TICKS);
  const flipped = view.face === "void";
  const legend = size >= LEGIBLE_LEGEND_PX;

  return (
    <div
      className={`coin coin--${view.face}${flipped ? " is-flipped" : ""}${view.justVoided ? " just-voided" : ""}`}
      style={{ inlineSize: size, blockSize: size }}
      role="img"
      aria-label={`${view.headline} ${view.detail}`}
    >
      <div className="coin__pivot">
        <div className="coin__face coin__face--heads">
          <svg viewBox="0 0 220 220" aria-hidden="true" focusable="false">
            <Reeding lit={lit} />
            <Disc />
            <BudgetFill fill={view.fill} />
            {legend ? (
            <g className="coin__legend">
              <text className="coin__label" x={CENTRE} y={62} textAnchor="middle">
                ALLOWED AT
              </text>
              <text className="coin__domain" x={CENTRE} y={96} textAnchor="middle">
                {shopDomain}
              </text>
              <line className="coin__hairline" x1={48} y1={116} x2={172} y2={116} />
              <text className="coin__label" x={CENTRE} y={142} textAnchor="middle">
                AGENT
              </text>
              <text className="coin__agent" x={CENTRE} y={166} textAnchor="middle">
                {agentLabel}
              </text>
            </g>
            ) : null}
          </svg>
        </div>

        <div className="coin__face coin__face--tails">
          <svg viewBox="0 0 220 220" aria-hidden="true" focusable="false">
            <Reeding lit={view.face === "void" ? 0 : lit} />
            <Disc />
            {/* The owner's badge. A mark, never a name: the shop is told that a
                verified human stands behind this agent, not who they are. */}
            <circle className="coin__badge-ring" cx={CENTRE} cy={CENTRE} r={54} />
            <circle className="coin__badge-ring" cx={CENTRE} cy={CENTRE} r={48} />
            <g className="coin__badge-legend">
            {legend ? (
              <>
                <text className="coin__label" x={CENTRE} y={100} textAnchor="middle">
                  VERIFIED
                </text>
                <text className="coin__label" x={CENTRE} y={118} textAnchor="middle">
                  OWNER
                </text>
                <text className="coin__badge-mark" x={CENTRE} y={148} textAnchor="middle">
                  ✦
                </text>
              </>
            ) : (
              <text className="coin__badge-mark" x={CENTRE} y={124} textAnchor="middle">
                ✦
              </text>
            )}
            </g>
            {view.face === "void" ? <VoidStamp /> : null}
          </svg>
        </div>
      </div>
    </div>
  );
}

/** The milled edge. Each tick is a slice of the lease. */
function Reeding({ lit }: { lit: number }) {
  const ticks = [];
  for (let i = 0; i < TICKS; i += 1) {
    // Twelve o'clock, clockwise: the direction a clock drains.
    const angle = (i / TICKS) * Math.PI * 2 - Math.PI / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ticks.push(
      <line
        key={i}
        className={i < lit ? "coin__tick is-lit" : "coin__tick"}
        x1={CENTRE + cos * TICK_INNER}
        y1={CENTRE + sin * TICK_INNER}
        x2={CENTRE + cos * TICK_OUTER}
        y2={CENTRE + sin * TICK_OUTER}
      />,
    );
  }
  return (
    <g>
      <circle className="coin__edge" cx={CENTRE} cy={CENTRE} r={TICK_OUTER} />
      {ticks}
    </g>
  );
}

function Disc() {
  return <circle className="coin__disc" cx={CENTRE} cy={CENTRE} r={DISC_R} />;
}

/** Spend, poured into the die from the bottom. */
function BudgetFill({ fill }: { fill: number }) {
  return (
    <>
      <defs>
        <clipPath id="coin-disc-clip">
          <circle cx={CENTRE} cy={CENTRE} r={DISC_R - 1} />
        </clipPath>
      </defs>
      <g clipPath="url(#coin-disc-clip)">
        <rect
          className="coin__fill"
          x={CENTRE - DISC_R}
          y={CENTRE - DISC_R}
          width={DISC_R * 2}
          height={DISC_R * 2}
          /* translateY rather than animating `height`: a transform is cheap and
             animatable everywhere, and the clip does the shaping. */
          style={{ transform: `translateY(${(1 - fill) * DISC_R * 2}px)` }}
        />
        <line
          className="coin__fill-line"
          x1={CENTRE - DISC_R}
          x2={CENTRE + DISC_R}
          y1={CENTRE + DISC_R}
          y2={CENTRE + DISC_R}
          style={{ transform: `translateY(${-fill * DISC_R * 2}px)` }}
        />
      </g>
    </>
  );
}

/** Struck across tails when the owner stops it. */
function VoidStamp() {
  return (
    <g className="coin__stamp" transform={`rotate(-13 ${CENTRE} ${CENTRE})`}>
      <rect className="coin__stamp-box" x={28} y={88} width={164} height={44} rx={2} />
      <rect className="coin__stamp-box" x={33} y={93} width={154} height={34} rx={1} />
      <text className="coin__stamp-text" x={CENTRE} y={118} textAnchor="middle">
        VOID
      </text>
    </g>
  );
}
