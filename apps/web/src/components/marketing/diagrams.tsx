import { COLLATERAL_RISK, PARAMS } from "@orrery/shared";
import { Fragment, type ReactNode } from "react";
import { cx } from "@/lib/cx";
import { BRAND } from "@/config/brand";
import { FACTS, tokenAllocation } from "@/lib/facts";
import { borrowRateRay, bpsPct, rayToPct, supplyRateRay } from "@/lib/rates";

/* ---------------------------------------------------------------- Hero orrery */

const PILLAR_ORBITS = [
  { r: 70, angle: -38, label: "Burns", accent: true },
  { r: 118, angle: 212, label: "OTC" },
  { r: 166, angle: 28, label: "Credit" },
  { r: 214, angle: 150, label: "Perps" },
];

/** Signature hero illustration: the four pillars orbiting the burn core. Purely structural, carries no data. */
export function HeroOrrery({ className }: { className?: string }) {
  const ticks = Array.from({ length: 72 }, (_, i) => i);
  return (
    <svg viewBox="-250 -250 500 500" className={className} role="img" aria-label={`${BRAND.name}: Perps, Credit, OTC and Burns orbiting the ${BRAND.ticker} burn engine`}>
      <g>
        {ticks.map((i) => {
          const a = (i / ticks.length) * Math.PI * 2;
          const major = i % 6 === 0;
          return (
            <line
              key={i}
              x1={Math.cos(a) * 236}
              y1={Math.sin(a) * 236}
              x2={Math.cos(a) * (major ? 248 : 242)}
              y2={Math.sin(a) * (major ? 248 : 242)}
              stroke="var(--orrery-accent)"
              strokeWidth={major ? 1.2 : 0.6}
              opacity={major ? 0.8 : 0.4}
            />
          );
        })}
      </g>
      <line x1={-250} y1={0} x2={250} y2={0} stroke="var(--orrery-border)" strokeWidth={0.8} />
      <line x1={0} y1={-250} x2={0} y2={250} stroke="var(--orrery-border)" strokeWidth={0.8} />
      {PILLAR_ORBITS.map((o, i) => {
        const a = (o.angle * Math.PI) / 180;
        const x = Math.cos(a) * o.r;
        const y = Math.sin(a) * o.r;
        const right = x >= 0;
        return (
          <g key={o.label}>
            <circle r={o.r} fill="none" stroke="var(--orrery-accent)" strokeWidth={1} opacity={0.22 + i * 0.1} />
            <circle cx={x} cy={y} r={o.accent ? 7 : 5.5} fill={o.accent ? "var(--orrery-accent)" : "var(--orrery-fg)"} />
            <circle cx={x} cy={y} r={13} fill="none" stroke="var(--orrery-fg)" strokeWidth={0.6} opacity={0.35} />
            <text
              x={x + (right ? 20 : -20)}
              y={y + 4}
              textAnchor={right ? "start" : "end"}
              className="fill-[var(--orrery-fg-muted)] font-mono"
              style={{ fontSize: 12, letterSpacing: "0.14em" }}
            >
              {o.label.toUpperCase()}
            </text>
          </g>
        );
      })}
      <circle r={26} fill="var(--orrery-fg)" />
      <circle r={34} fill="none" stroke="var(--orrery-fg)" strokeWidth={0.6} opacity={0.4} />
      <text y={4} textAnchor="middle" className="fill-[var(--orrery-bg)] font-mono" style={{ fontSize: 10, fontWeight: 600, letterSpacing: "0.06em" }}>
        {BRAND.tokenSymbol}
      </text>
    </svg>
  );
}

/* ---------------------------------------------------------------- Flow diagram */

export type FlowNode = { title: ReactNode; sub?: ReactNode; tone?: "default" | "accent" | "muted" | "danger" };

/** Responsive flow: horizontal with arrows on md+, vertical on mobile. */
export function Flow({ nodes, className, label }: { nodes: FlowNode[]; className?: string; label: string }) {
  return (
    <ol aria-label={label} className={cx("flex flex-col items-stretch gap-2 md:flex-row md:items-center md:gap-0", className)}>
      {nodes.map((n, i) => (
        <Fragment key={i}>
          <li
            className={cx(
              "flex-1 rounded-lg border px-4 py-3",
              n.tone === "accent" && "border-accent/60 bg-accent/10",
              n.tone === "muted" && "border-dashed border-border bg-transparent",
              n.tone === "danger" && "border-negative/40 bg-negative/5",
              (!n.tone || n.tone === "default") && "border-border bg-surface",
            )}
          >
            <div className="text-sm font-medium text-fg">{n.title}</div>
            {n.sub && <div className="mt-0.5 text-xs leading-snug text-muted">{n.sub}</div>}
          </li>
          {i < nodes.length - 1 && (
            <li aria-hidden className="flex items-center justify-center text-accent md:px-2">
              <svg width="28" height="16" viewBox="0 0 28 16" className="rotate-90 md:rotate-0">
                <path d="M1 8h24M19 2l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </li>
          )}
        </Fragment>
      ))}
    </ol>
  );
}

/* ---------------------------------------------------------------- Fee & burn flow */

export const REVENUE_STREAMS = [
  { name: "Perps builder fee", rate: FACTS.builderFee, note: "Per Hyperliquid fill, swept to USDG" },
  { name: "Swap fee", rate: FACTS.swapFee, note: "Per Uniswap v4 swap" },
  { name: "OTC deal fee", rate: FACTS.otcFee, note: "Per filled block" },
  { name: "Credit interest cut", rate: FACTS.reserveFactor, note: `Vault reserve factor + ${FACTS.fixedCreditCut} of fixed-rate interest` },
];

export function FeeBurnFlow() {
  return (
    <div className="grid gap-4 lg:grid-cols-[1.1fr_auto_1fr_auto_1.2fr] lg:items-center">
      <ul className="grid gap-2" aria-label="Revenue streams">
        {REVENUE_STREAMS.map((s) => (
          <li key={s.name} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3">
            <div>
              <div className="text-sm font-medium text-fg">{s.name}</div>
              <div className="text-xs text-muted">{s.note}</div>
            </div>
            <span className="font-mono-num text-sm text-accent">{s.rate}</span>
          </li>
        ))}
      </ul>
      <Arrow />
      <div className="rounded-xl border border-accent/60 bg-accent/5 p-5">
        <div className="eyebrow">Contract</div>
        <div className="mt-1 font-display text-3xl text-fg">FeeBurnRouter</div>
        <p className="mt-2 text-sm text-muted">Every fee is accounted on-chain per source and accumulates as USDG.</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-muted">Threshold</dt>
            <dd className="font-mono-num text-fg">{FACTS.burnThreshold}</dd>
          </div>
          <div>
            <dt className="text-muted">Cooldown</dt>
            <dd className="font-mono-num text-fg">{FACTS.burnCooldown}</dd>
          </div>
          <div>
            <dt className="text-muted">Max per call</dt>
            <dd className="font-mono-num text-fg">{FACTS.maxBurnPerCall}</dd>
          </div>
          <div>
            <dt className="text-muted">TWAP guard</dt>
            <dd className="font-mono-num text-fg">{FACTS.burnSlippage} max slip</dd>
          </div>
        </dl>
      </div>
      <Arrow />
      <ol className="grid gap-2" aria-label="Burn execution">
        <li className="rounded-lg border border-border bg-surface px-4 py-3">
          <div className="text-sm font-medium text-fg">Anyone calls executeBuybackAndBurn()</div>
          <div className="text-xs text-muted">
            Caller earns a <span className="font-mono-num text-accent">{FACTS.bounty}</span> bounty in USDG
          </div>
        </li>
        <li className="rounded-lg border border-border bg-surface px-4 py-3">
          <div className="text-sm font-medium text-fg">Buyback via Uniswap v4</div>
          <div className="text-xs text-muted">USDG → {BRAND.ticker}, 30-minute TWAP slippage guard</div>
        </li>
        <li className="rounded-lg border border-accent/60 bg-accent/10 px-4 py-3">
          <div className="text-sm font-medium text-fg">Burned permanently</div>
          <div className="text-xs text-muted">totalSupply() decreases; every tx listed on /burns</div>
        </li>
      </ol>
    </div>
  );
}

function Arrow() {
  return (
    <div aria-hidden className="flex justify-center text-accent">
      <svg width="34" height="18" viewBox="0 0 34 18" className="rotate-90 lg:rotate-0">
        <path d="M1 9h30M25 3l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/* ---------------------------------------------------------------- Rate curve */

/** Kinked utilization curve computed point-by-point from PARAMS.vault via the on-chain formula. */
export function RateCurve() {
  const W = 560;
  const H = 280;
  const pad = { l: 44, r: 16, t: 16, b: 36 };
  const maxPct = Math.ceil(rayToPct(borrowRateRay(10n ** 18n)) / 10) * 10;
  const x = (u: number) => pad.l + (u / 100) * (W - pad.l - pad.r);
  const y = (p: number) => H - pad.b - (p / maxPct) * (H - pad.t - pad.b);
  const pts = Array.from({ length: 101 }, (_, i) => i);
  const toWad = (u: number) => (BigInt(u) * 10n ** 18n) / 100n;
  const borrow = pts.map((u) => `${x(u).toFixed(1)},${y(rayToPct(borrowRateRay(toWad(u)))).toFixed(1)}`).join(" ");
  const supply = pts.map((u) => `${x(u).toFixed(1)},${y(rayToPct(supplyRateRay(toWad(u)))).toFixed(1)}`).join(" ");
  const kinkU = Number(PARAMS.vault.kinkUtilizationWad / 10n ** 16n);
  const kinkRate = rayToPct(borrowRateRay(PARAMS.vault.kinkUtilizationWad));
  const yTicks = Array.from({ length: maxPct / 10 + 1 }, (_, i) => i * 10);
  return (
    <figure className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Borrow APR rises from ${FACTS.baseRate} to ${FACTS.rateAtKink} at ${FACTS.kink} utilization, then to ${FACTS.rateAtMax} at 100%`}>
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="var(--orrery-border)" strokeWidth={0.8} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="fill-[var(--orrery-fg-muted)] font-mono" style={{ fontSize: 10 }}>
              {t}%
            </text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100].map((u) => (
          <text key={u} x={x(u)} y={H - pad.b + 18} textAnchor="middle" className="fill-[var(--orrery-fg-muted)] font-mono" style={{ fontSize: 10 }}>
            {u}%
          </text>
        ))}
        <line x1={x(kinkU)} x2={x(kinkU)} y1={pad.t} y2={H - pad.b} stroke="var(--orrery-accent)" strokeDasharray="3 4" strokeWidth={1} />
        <text x={x(kinkU) - 6} y={pad.t + 10} textAnchor="end" className="fill-[var(--orrery-accent)] font-mono" style={{ fontSize: 10 }}>
          kink {kinkU}%
        </text>
        <polyline points={supply} fill="none" stroke="var(--orrery-accent-2)" strokeWidth={2} />
        <polyline points={borrow} fill="none" stroke="var(--orrery-accent)" strokeWidth={2.25} />
        <circle cx={x(kinkU)} cy={y(kinkRate)} r={4} fill="var(--orrery-accent)" />
      </svg>
      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-2">
          <span className="h-0.5 w-5 bg-accent" aria-hidden /> Borrow APR
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-0.5 w-5 bg-accent-2" aria-hidden /> Supply APR (after {FACTS.reserveFactor} reserve)
        </span>
        <span>x-axis: vault utilization</span>
      </figcaption>
    </figure>
  );
}

/* ---------------------------------------------------------------- Vesting curve */

/** Shape of a cliff + linear vesting schedule. Illustrates the mechanism only; contains no deal data. */
export function VestingCurve() {
  const W = 560;
  const H = 220;
  const pad = { l: 44, r: 16, t: 16, b: 36 };
  const cliff = 0.25; // fraction of the timeline
  const x = (t: number) => pad.l + t * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - v * (H - pad.t - pad.b);
  const d = `M${x(0)},${y(0)} L${x(cliff)},${y(0)} L${x(1)},${y(1)}`;
  return (
    <figure className="rounded-xl border border-border bg-surface p-4 sm:p-5">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Example schedule shape: nothing unlocks before the cliff, then tokens unlock linearly until the end of vesting">
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--orrery-border)" strokeWidth={0.8} />
            <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" className="fill-[var(--orrery-fg-muted)] font-mono" style={{ fontSize: 10 }}>
              {v * 100}%
            </text>
          </g>
        ))}
        <rect x={x(0)} y={pad.t} width={x(cliff) - x(0)} height={H - pad.t - pad.b} fill="var(--orrery-surface-2)" opacity={0.8} />
        <text x={x(cliff / 2)} y={pad.t + 16} textAnchor="middle" className="fill-[var(--orrery-fg-muted)] font-mono" style={{ fontSize: 10 }}>
          CLIFF
        </text>
        <path d={d} fill="none" stroke="var(--orrery-accent)" strokeWidth={2.25} strokeLinejoin="round" />
        <path d={`M${x(cliff)},${y(0)} L${x(1)},${y(1)} L${x(1)},${y(0)} Z`} fill="var(--orrery-accent)" opacity={0.08} />
        {[
          [0, "Fill"],
          [cliff, "Cliff ends"],
          [1, "Fully vested"],
        ].map(([t, l]) => (
          <text
            key={l as string}
            x={x(t as number)}
            y={H - pad.b + 18}
            textAnchor={t === 0 ? "start" : t === 1 ? "end" : "middle"}
            className="fill-[var(--orrery-fg-muted)] font-mono"
            style={{ fontSize: 10 }}
          >
            {l}
          </text>
        ))}
      </svg>
      <figcaption className="mt-3 text-xs text-muted">Example schedule shape. Each deal sets its own cliff and vesting duration on-chain.</figcaption>
    </figure>
  );
}

/* ---------------------------------------------------------------- Tokenomics */

const ALLOCATIONS = [
  { label: "Uniswap v4 liquidity", bps: PARAMS.token.lpBps, detail: `LP NFT locked ≥ ${FACTS.lpLock}`, color: "var(--orrery-accent)" },
  { label: "Rewards", bps: PARAMS.token.rewardsBps, detail: "Weekly points & referral epochs, capped per epoch", color: "var(--orrery-accent-2)" },
  { label: "Team", bps: PARAMS.token.teamBps, detail: `Cliff of ${FACTS.teamCliff}, then ${FACTS.teamVest} linear vesting`, color: "var(--orrery-fg-muted)" },
];

export function TokenomicsBar() {
  return (
    <div>
      <div className="flex h-12 w-full overflow-hidden rounded-lg border border-border" role="img" aria-label={ALLOCATIONS.map((a) => `${a.label} ${bpsPct(a.bps)}`).join(", ")}>
        {ALLOCATIONS.map((a) => (
          <div key={a.label} style={{ width: `${a.bps / 100}%`, background: a.color }} className="flex items-center justify-start px-3">
            <span className="font-mono-num text-xs font-semibold text-[var(--orrery-bg)]">{bpsPct(a.bps)}</span>
          </div>
        ))}
      </div>
      <ul className="mt-5 grid gap-3 sm:grid-cols-3">
        {ALLOCATIONS.map((a) => (
          <li key={a.label} className="rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: a.color }} aria-hidden />
              <span className="text-sm font-medium text-fg">{a.label}</span>
            </div>
            <div className="mt-2 font-mono-num text-lg text-fg">
              {tokenAllocation(a.bps)} <span className="text-sm text-muted">{BRAND.tokenSymbol}</span>
            </div>
            <div className="mt-1 text-xs text-muted">{a.detail}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- Risk table */

export function RiskTable() {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] text-left text-sm">
        <caption className="sr-only">Initial collateral risk parameters</caption>
        <thead className="bg-surface-2 text-xs uppercase tracking-wider text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">Collateral</th>
            <th scope="col" className="px-4 py-3 font-medium">Max LTV</th>
            <th scope="col" className="px-4 py-3 font-medium">Liq. threshold</th>
            <th scope="col" className="px-4 py-3 font-medium">Liq. bonus</th>
            <th scope="col" className="px-4 py-3 font-medium">Initial supply cap</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border bg-surface">
          {COLLATERAL_RISK.map((c) => (
            <tr key={c.symbol}>
              <th scope="row" className="px-4 py-2.5 font-medium text-fg">{c.symbol}</th>
              <td className="font-mono-num px-4 py-2.5 text-fg">{bpsPct(c.ltvBps)}</td>
              <td className="font-mono-num px-4 py-2.5 text-fg">{bpsPct(c.liqThresholdBps)}</td>
              <td className="font-mono-num px-4 py-2.5 text-fg">{bpsPct(c.liqBonusBps)}</td>
              <td className="font-mono-num px-4 py-2.5 text-muted">{c.supplyCap}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- Health factor */

/** Health-factor scale: liquidatable below 1.00, partial-close band down to the HF floor, full close beneath. */
export function HealthScale() {
  const floor = Number(FACTS.partialHfFloor);
  const min = 0.7;
  const max = 2.0;
  const pos = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <figure className="rounded-xl border border-border bg-surface p-5">
      <div className="relative h-3 w-full overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`Health factor scale. Below ${FACTS.partialHfFloor}: full liquidation. ${FACTS.partialHfFloor} to 1.00: ${FACTS.partialClose} partial liquidation. Above 1.00: safe.`}>
        <div className="absolute inset-y-0 left-0 bg-negative" style={{ width: pos(floor) }} />
        <div className="absolute inset-y-0 bg-warning" style={{ left: pos(floor), width: `calc(${pos(1)} - ${pos(floor)})` }} />
        <div className="absolute inset-y-0 right-0 bg-positive/70" style={{ left: pos(1) }} />
      </div>
      <div className="relative mt-2 h-5 font-mono-num text-[11px] text-muted">
        <span className="absolute -translate-x-1/2" style={{ left: pos(floor) }}>{FACTS.partialHfFloor}</span>
        <span className="absolute -translate-x-1/2" style={{ left: pos(1) }}>1.00</span>
        <span className="absolute -translate-x-1/2" style={{ left: pos(1.5) }}>1.50</span>
      </div>
      <figcaption className="mt-3 grid gap-2 text-xs text-muted sm:grid-cols-3">
        <span><span className="text-negative">●</span> Below {FACTS.partialHfFloor} (or dust debt under {FACTS.dustDebt}): up to 100% can be closed</span>
        <span><span className="text-warning">●</span> {FACTS.partialHfFloor} – 1.00: at most {FACTS.partialClose} of debt per liquidation</span>
        <span><span className="text-positive">●</span> 1.00 and above: cannot be liquidated</span>
      </figcaption>
    </figure>
  );
}
