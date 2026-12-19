"use client";

import { useId, useState } from "react";
import { PARAMS } from "@orrery/shared";
import { formatFixed } from "@/lib/format/wad";

const RAY = 10n ** 27n;
const WAD = 10n ** 18n;
const { baseRateRay, kinkUtilizationWad, slope1Ray, slope2Ray } = PARAMS.vault;

/** Kinked borrow rate (per-year RAY) at utilization u (WAD) — mirrors OrreryVault's model. */
export function borrowRateAt(uWad: bigint): bigint {
  if (uWad <= kinkUtilizationWad) return baseRateRay + (slope1Ray * uWad) / kinkUtilizationWad;
  return baseRateRay + slope1Ray + (slope2Ray * (uWad - kinkUtilizationWad)) / (WAD - kinkUtilizationWad);
}

/** Supply rate = borrow rate × utilization × (1 − reserve factor). */
export function supplyRateAt(uWad: bigint, reserveFactorBps: number = PARAMS.reserveFactorBps): bigint {
  return (((borrowRateAt(uWad) * uWad) / WAD) * BigInt(10_000 - reserveFactorBps)) / 10_000n;
}

export const pctRay = (r: bigint, frac = 2) => `${formatFixed(r * 100n, 27, frac)}%`;

const W = 560;
const H = 240;
const PAD = { l: 44, r: 16, t: 16, b: 30 };

export function RateCurve({ currentUtilWad }: { currentUtilWad?: bigint }) {
  const [u, setU] = useState<number>(currentUtilWad !== undefined ? Number(currentUtilWad / 10n ** 16n) : 80);
  const id = useId();
  const maxRate = borrowRateAt(WAD);
  const x = (pct: number) => PAD.l + ((W - PAD.l - PAD.r) * pct) / 100;
  const y = (r: bigint) => H - PAD.b - Number(((r * 10_000n) / maxRate)) * (H - PAD.t - PAD.b) / 10_000;
  const pts = (fn: (u: bigint) => bigint) =>
    Array.from({ length: 101 }, (_, i) => `${x(i).toFixed(1)},${y(fn((BigInt(i) * WAD) / 100n)).toFixed(1)}`).join(" ");
  const uWad = (BigInt(u) * WAD) / 100n;
  const br = borrowRateAt(uWad);
  const sr = supplyRateAt(uWad);
  const kinkPct = Number(kinkUtilizationWad / 10n ** 16n);
  const ticks = [0n, maxRate / 4n, maxRate / 2n, (maxRate * 3n) / 4n, maxRate];

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-labelledby={`${id}-t`}>
        <title id={`${id}-t`}>Kinked interest rate curve: borrow rate rises from {pctRay(baseRateRay, 0)} to {pctRay(baseRateRay + slope1Ray, 0)} at {kinkPct}% utilization, then to {pctRay(maxRate, 0)} at 100%.</title>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="var(--orrery-border)" strokeDasharray="2 4" />
            <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" className="fill-[var(--orrery-fg-muted)] font-mono text-[10px]">
              {formatFixed(t * 100n, 27, 0)}%
            </text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100].map((p) => (
          <text key={p} x={x(p)} y={H - 10} textAnchor="middle" className="fill-[var(--orrery-fg-muted)] font-mono text-[10px]">
            {p}%
          </text>
        ))}
        <line x1={x(kinkPct)} x2={x(kinkPct)} y1={PAD.t} y2={H - PAD.b} stroke="var(--orrery-warning)" strokeDasharray="3 3" opacity={0.6} />
        <text x={x(kinkPct) + 4} y={PAD.t + 10} className="fill-[var(--orrery-warning)] text-[10px]">
          kink
        </text>
        <polyline points={pts(borrowRateAt)} fill="none" stroke="var(--orrery-accent)" strokeWidth={2} />
        <polyline points={pts((v) => supplyRateAt(v))} fill="none" stroke="var(--orrery-accent-2)" strokeWidth={2} />
        <line x1={x(u)} x2={x(u)} y1={PAD.t} y2={H - PAD.b} stroke="var(--orrery-fg)" opacity={0.35} />
        <circle cx={x(u)} cy={y(br)} r={4} fill="var(--orrery-accent)" />
        <circle cx={x(u)} cy={y(sr)} r={4} fill="var(--orrery-accent-2)" />
        {currentUtilWad !== undefined && (
          <g>
            <line x1={x(Number(currentUtilWad / 10n ** 16n))} x2={x(Number(currentUtilWad / 10n ** 16n))} y1={PAD.t} y2={H - PAD.b} stroke="var(--orrery-positive)" strokeWidth={1.5} />
          </g>
        )}
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs">
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-4 bg-accent" />Borrow APR</span>
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-4 bg-accent-2" />Supply APR (90% of interest)</span>
        {currentUtilWad !== undefined && <span className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-0.5 bg-positive" />Live utilization</span>}
      </div>
      <div className="mt-3">
        <label htmlFor={`${id}-u`} className="mb-1 flex justify-between text-xs text-muted">
          <span>Explore utilization</span>
          <span className="font-mono-num text-fg">
            {u}% → borrow {pctRay(br)} · supply {pctRay(sr)}
          </span>
        </label>
        <input id={`${id}-u`} type="range" min={0} max={100} value={u} onChange={(e) => setU(Number(e.target.value))} className="w-full accent-[var(--orrery-accent)]" />
      </div>
    </div>
  );
}
