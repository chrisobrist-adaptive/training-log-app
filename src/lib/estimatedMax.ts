import type { MacroSet } from "./queries";
import { chartCell, type ChartLift, type RpeChartLog } from "./rpeChart";

// Estimated 1RM per competition lift, week by week, from logged sets that
// have reps and an RPE (weight ÷ the athlete's RPE-chart % for that cell).
// Each week's value is the best estimate from the last 3 weeks, so a light
// or deload week doesn't read as lost strength. The total needs all three.

const WEEK_MS = 7 * 86400000;
const WINDOW_WEEKS = 3;
export const LIFTS: ChartLift[] = ["squat", "bench", "deadlift"];

export interface MaxPoint {
  weekStart: number; // ms
  lifts: Record<ChartLift, number | null>;
  total: number | null;
}

const toPlate = (v: number) => Math.round(v / 2.5) * 2.5;

export function estimatedMaxSeries(sets: MacroSet[], logs: RpeChartLog[], weeks = 12, now = Date.now()): MaxPoint[] {
  const start = now - weeks * WEEK_MS;
  const bestByWeek = new Map<string, number>(); // `${lift}:${week}`
  for (const s of sets) {
    const lift = s.lift as ChartLift;
    if (!LIFTS.includes(lift) || s.mode !== "competition") continue;
    if (s.status === "skipped" || s.status === "pending" || s.rpe == null || !(s.weight > 0)) continue;
    const t = Date.parse(s.created_at);
    if (t > now || t < start - WINDOW_WEEKS * WEEK_MS) continue;
    const cell = chartCell(logs, lift, "competition", s.reps, s.rpe);
    if (!cell || cell.pct <= 0) continue;
    const e1rm = s.weight / (cell.pct / 100);
    const wk = Math.floor((t - start) / WEEK_MS);
    const key = `${lift}:${wk}`;
    bestByWeek.set(key, Math.max(bestByWeek.get(key) ?? 0, e1rm));
  }
  const points: MaxPoint[] = [];
  for (let wk = 0; wk < weeks; wk++) {
    const lifts = {} as Record<ChartLift, number | null>;
    for (const lift of LIFTS) {
      let best = 0;
      for (let k = wk - WINDOW_WEEKS + 1; k <= wk; k++) best = Math.max(best, bestByWeek.get(`${lift}:${k}`) ?? 0);
      lifts[lift] = best > 0 ? toPlate(best) : null;
    }
    // Carry the last known value through weeks with nothing logged.
    const prev = points[points.length - 1];
    for (const lift of LIFTS) if (lifts[lift] == null && prev) lifts[lift] = prev.lifts[lift];
    const total = LIFTS.every((l) => lifts[l] != null) ? LIFTS.reduce((sum, l) => sum + lifts[l]!, 0) : null;
    points.push({ weekStart: start + wk * WEEK_MS, lifts, total });
  }
  return points;
}
