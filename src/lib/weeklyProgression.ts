import { chartCell, CHART_RPES, roundToPlate, suggestFromChart, type ChartLift, type ChartMode, type RpeChartLog } from "./rpeChart";
import { backdownReps, prescribedReps } from "./exerciseDefaults";
import type { AscendingSetEntry, Exercise } from "./types";

// Weekly progressions for preparatory phases, used by the program builder's
// progression panel. The coach writes the opening week and picks how much
// load to add across the block; this works out the loads and suggests
// sets × reps for the weeks after it, so that total reps climb every week,
// RPE (from the athlete's RPE chart) doesn't drop, and the last week lands
// at or under the highest RPE the coach allows.

export const LOAD_STEPS = [2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20];
// Above this, a week is a spike in volume on the four before it.
export const ACWR_LIMIT = 1.5;
export const RPE_LIMITS = [6, 6.5, 7, 7.5, 8, 8.5, 9];

export type Scheme = { sets: number; reps: number };
export type RpeOf = (reps: number, kg: number, week: number) => number;

export const totalReps = (s: Scheme) => s.sets * s.reps;
export const sameScheme = (a: Scheme, b: Scheme) => a.sets === b.sets && a.reps === b.reps;

// The RPE the chart gives for some reps at a % of the training max.
export function rpeAt(logs: RpeChartLog[], lift: ChartLift, mode: ChartMode, reps: number, pct: number): number {
  let best = CHART_RPES[0];
  let gap = Infinity;
  for (const rpe of CHART_RPES) {
    const cell = chartCell(logs, lift, mode, Math.min(15, Math.max(1, reps)), rpe);
    if (!cell) continue;
    const d = Math.abs(cell.pct - pct);
    if (d < gap - 1e-9) {
      gap = d;
      best = rpe;
    }
  }
  return best;
}

// Load per week, worked back from the finishing load: `add` kg in total,
// spread evenly from the first week to the last in 2.5 kg jumps.
export function weekLoads(finish: number, add: number, weeks: number): number[] {
  const start = Math.max(0, finish - add);
  return Array.from({ length: weeks }, (_, i) => start + (weeks > 1 ? roundToPlate((add * i) / (weeks - 1)) : 0));
}

const REP_STEP = 1.22; // aim for ~22% more total reps each week (8 › 10 › 12 › 15)
const BEAM = 400;

const LIBRARY: Scheme[] = [];
for (let sets = 1; sets <= 8; sets++) for (let reps = 1; reps <= 10; reps++) LIBRARY.push({ sets, reps });

// Whether the last week of a part-built plan is allowed (the ACWR check).
export type Allow = (path: Scheme[]) => boolean;

function findPaths(first: Scheme, loads: number[], rpeOf: RpeOf, allow: Allow, limit: number, target: number, rpeDrop: number, hold: boolean): Scheme[][] {
  const n = loads.length;
  const start = totalReps(first);
  const ideal = Math.min(REP_STEP, (Math.max(24, start * 1.35) / start) ** (1 / (n - 1)));
  let beam: { score: number; path: Scheme[]; rpe: number }[] = [{ score: 0, path: [first], rpe: rpeOf(first.reps, loads[0], 0) }];
  for (let i = 1; i < n; i++) {
    const next: typeof beam = [];
    for (const { score, path, rpe } of beam) {
      const prev = path[i - 1];
      for (const c of LIBRARY) {
        const growth = totalReps(c) / totalReps(prev);
        if ((growth <= 1.05 && !(hold && growth === 1)) || growth > 1.5) continue;
        // One rep more at a time; sets of 4+ may also drop a rep (2×5 › 3×4).
        if (c.reps > prev.reps + 1 || c.reps < prev.reps - (prev.reps >= 4 ? 1 : 0)) continue;
        const e = rpeOf(c.reps, loads[i], i);
        if (e > limit || e < rpe - rpeDrop) continue;
        const nextPath = [...path, c];
        if (!allow(nextPath)) continue;
        let s = score + Math.abs(growth - ideal) * 3 + Math.max(0, e - rpe - 1.5) * 0.8;
        if (i === n - 1) s += Math.abs(target - e) * 1.2;
        next.push({ score: s, path: nextPath, rpe: e });
      }
    }
    beam = next.sort((a, b) => a.score - b.score).slice(0, BEAM);
  }
  return beam.map((b) => b.path);
}

// Up to `count` different ways to run the weeks after `first`, best first.
// If total reps can't climb every week, some weeks hold them; if nothing stays
// under the RPE limit at these loads, the closest to it;
// nothing that `allow` turns down is ever suggested.
export function suggestPaths(first: Scheme, loads: number[], rpeOf: RpeOf, limit: number, allow: Allow = () => true, count = 4): Scheme[][] {
  if (loads.length < 2) return [];
  let paths: Scheme[][] = [];
  for (const drop of [0, 1]) {
    const search = (most: number, hold: boolean) => {
      for (let max = limit; max <= most && paths.length === 0; max += 0.5) paths = findPaths(first, loads, rpeOf, allow, max, limit, drop, hold);
    };
    // More reps every week, up to 1 RPE over the limit if need be; when there's
    // no room for that (usually the ACWR), some weeks hold their reps.
    search(Math.min(10, limit + 1), false);
    search(10, true);
  }
  const picked: Scheme[][] = [];
  for (const p of paths) {
    if (picked.length === count) break;
    const last = p.length - 1;
    // A different last week, plus at least one other different week.
    const different = picked.every(
      (q) => !sameScheme(q[last], p[last]) && (p.length < 3 || q.filter((s, i) => !sameScheme(s, p[i])).length >= 2),
    );
    if (different) picked.push(p);
  }
  return picked;
}

// Other sets × reps that would still fit between the weeks either side.
export function swapOptions(plan: Scheme[], week: number, loads: number[], rpeOf: RpeOf, limit: number, allow: (plan: Scheme[]) => boolean = () => true): Scheme[] {
  if (week === 0) return [];
  const now = plan[week];
  const prev = plan[week - 1];
  const next = plan[week + 1];
  const away = (s: Scheme) => Math.abs(totalReps(s) - totalReps(now));
  return LIBRARY.filter(
    (c) =>
      !sameScheme(c, now) &&
      totalReps(c) > totalReps(prev) &&
      (next ? totalReps(c) < totalReps(next) : totalReps(c) <= totalReps(now) * 1.3) &&
      Math.abs(c.reps - prev.reps) <= 1 &&
      (!next || Math.abs(c.reps - next.reps) <= 1) &&
      rpeOf(c.reps, loads[week], week) <= limit &&
      allow(plan.map((s, i) => (i === week ? c : s))),
  )
    .sort((a, b) => away(a) - away(b))
    .slice(0, 3);
}

// ---- Reading and writing the builder's exercises ----

const hasAscending = (ex: Exercise) => (ex.ascending_sets?.length ?? 0) > 0;
const toKg = (fixed: number | null | undefined, pct: number | null | undefined, max: number | null) =>
  fixed != null ? Number(fixed) : pct != null && max ? roundToPlate((Number(pct) / 100) * max) : null;

// What a week currently prescribes; for ascending sets, the heaviest set.
export function readWeek(ex: Exercise, max: number | null): { scheme: Scheme | null; kg: number | null; rpe: number | null } {
  if (hasAscending(ex)) {
    const rows = ex.ascending_sets!;
    const top = rows.reduce((a, b) => ((toKg(b.weight, b.pct, max) ?? 0) >= (toKg(a.weight, a.pct, max) ?? 0) ? b : a));
    return { scheme: top.reps ? { sets: rows.length, reps: top.reps } : null, kg: toKg(top.weight, top.pct, max), rpe: top.rpe ?? null };
  }
  const reps = prescribedReps(ex);
  return {
    scheme: ex.prescribed_sets && reps ? { sets: ex.prescribed_sets, reps } : null,
    kg: toKg(ex.prescribed_load_fixed, ex.prescribed_load_pct, max),
    rpe: ex.prescribed_rpe,
  };
}

// Every set's load in a week that works up to `kg`: the same load throughout,
// or for ascending sets the opening week's jumps.
function setLoads(opening: Exercise, openingMax: number | null, sets: number, kg: number): number[] {
  if (!hasAscending(opening)) return Array.from({ length: sets }, () => kg);
  const own = opening.ascending_sets!.map((r) => toKg(r.weight, r.pct, openingMax));
  const jumps: number[] = []; // from the top set down
  for (let i = own.length - 1; i > 0; i--) {
    const a = own[i];
    const b = own[i - 1];
    jumps.push(a != null && b != null ? Math.max(0, a - b) : 5);
  }
  const loads: number[] = [];
  let load = kg;
  for (let k = 0; k < sets; k++) {
    loads.unshift(load);
    load = Math.max(0, load - (jumps[k] ?? jumps[jumps.length - 1] ?? 5));
  }
  return loads;
}

// ---- ACWR: a week's volume for the lift ÷ the average of the four weeks
// before it. Same sums as get_planned_week_metrics in the database, so it
// matches the builder's week summary ----

const leadingReps = (text: string | null | undefined) => Number(text?.match(/^\d+/)?.[0] ?? 0);

// Planned volume (kg × reps) of an exercise's top/straight sets, or backdowns.
export function plannedVolume(ex: Exercise, max: number | null, part: LoadLane): number {
  if (part === "backoff")
    return (ex.backdown_sets ?? 0) * leadingReps(ex.backdown_reps) * (toKg(ex.backdown_load_fixed, ex.backdown_load_pct, max) ?? 0);
  if (hasAscending(ex)) return ex.ascending_sets!.reduce((sum, r) => sum + (toKg(r.weight, r.pct, max) ?? 0) * (r.reps ?? 0), 0);
  return (ex.prescribed_sets ?? 0) * leadingReps(ex.prescribed_reps) * (toKg(ex.prescribed_load_fixed, ex.prescribed_load_pct, max) ?? 0);
}

// Volume of the progressed sets in a week planned as `scheme` up to `kg`.
export const schemeVolume = (opening: Exercise, openingMax: number | null, scheme: Scheme, kg: number) =>
  setLoads(opening, openingMax, scheme.sets, kg).reduce((sum, load) => sum + load * scheme.reps, 0);

// Every week with work for the lift, oldest first. `volume` leaves out the
// sets being progressed in week `slot` of the panel.
export type VolumeWeek = { volume: number; slot: number | null };

export function acwrOf(history: VolumeWeek[], slotVolumes: number[], week: number): number | null {
  const at = history.findIndex((h) => h.slot === week);
  if (at < 1) return null;
  const total = (h: VolumeWeek) => h.volume + (h.slot != null ? (slotVolumes[h.slot] ?? 0) : 0);
  const before = history.slice(Math.max(0, at - 4), at);
  const average = before.reduce((sum, h) => sum + total(h), 0) / before.length;
  return average > 0 ? total(history[at]) / average : null;
}

// The fields to save for one week. Loads are written the way the opening
// week writes them (% of training max, or fixed kg). Ascending sets work up
// to the week's load with the opening week's jumps, 0.5 RPE apart. `pct` is the exact
// % the coach typed for this load, if any.
export function weekPatch(
  opening: Exercise,
  openingMax: number | null,
  scheme: Scheme,
  kg: number,
  rpe: number,
  max: number,
  pct?: number | null,
): Partial<Exercise> {
  const typed = pct != null && roundToPlate((pct / 100) * max) === kg ? pct : null;
  const pctOf = (load: number) => (load === kg && typed != null ? typed : Math.round((load / max) * 1000) / 10);
  if (!hasAscending(opening)) {
    const fixed = opening.prescribed_load_fixed != null;
    return {
      ascending_sets: null,
      prescribed_sets: scheme.sets,
      prescribed_reps: String(scheme.reps),
      prescribed_load_fixed: fixed ? kg : null,
      prescribed_load_pct: fixed ? null : pctOf(kg),
      prescribed_rpe: rpe,
    };
  }
  const fixed = opening.ascending_sets!.some((r) => r.weight != null);
  const sets: AscendingSetEntry[] = setLoads(opening, openingMax, scheme.sets, kg).map((load, i) => ({
    weight: fixed ? load : null,
    pct: fixed ? null : pctOf(load),
    reps: scheme.reps,
    rpe: Math.max(0, rpe - (scheme.sets - 1 - i) * 0.5),
  }));
  return { ascending_sets: sets, prescribed_sets: scheme.sets };
}

// ---- Which exercise is a lift's primary slot ----

export type SlotExercise = { ex: Exercise; dayIndex: number; max: number | null };

const slotKey = (s: SlotExercise) => `${s.dayIndex}:${s.ex.exercise_inventory_id}`;

// The slot (training day + exercise) carrying the lift's highest loads in the
// block. Slots within 10% of the heaviest count as equal, and then the
// competition lift wins, then the harder one, so a light singles day that
// opens a touch heavier isn't mistaken for the primary day.
export function primarySlot(all: SlotExercise[], lift: string, logs: RpeChartLog[] | null): string | null {
  const slots = new Map<string, { pct: number; competition: boolean; rpe: number; effort: number }>();
  for (const s of all) {
    const inv = s.ex.exercise_inventory;
    if (inv?.lift !== lift) continue;
    const { scheme, kg, rpe } = readWeek(s.ex, s.max);
    const reps = scheme?.reps ?? 1;
    const pct =
      kg != null && s.max
        ? (kg / s.max) * 100
        : (suggestFromChart(logs ?? [], lift, inv.rpe_chart_mode ?? "competition", reps, rpe, 100)?.pct ?? 0);
    const cur = slots.get(slotKey(s)) ?? { pct: 0, competition: inv.rpe_chart_mode != null, rpe: 0, effort: 0 };
    cur.pct = Math.max(cur.pct, pct);
    cur.rpe = Math.max(cur.rpe, Number(rpe ?? 0));
    cur.effort = Math.max(cur.effort, pct * (1 + reps / 30));
    slots.set(slotKey(s), cur);
  }
  const heaviest = Math.max(0, ...[...slots.values()].map((s) => s.pct));
  const close = [...slots].filter(([, s]) => s.pct >= heaviest - 10);
  close.sort(([, a], [, b]) => Number(b.competition) - Number(a.competition) || b.rpe - a.rpe || b.effort - a.effort || b.pct - a.pct);
  return close[0]?.[0] ?? null;
}

export const isInSlot = (s: SlotExercise, key: string | null) => key != null && slotKey(s) === key;

// ---- Development and competition phases: sets and reps stay as written and
// only the load moves, worked back from the load the coach wants to finish on ----

export type LoadLane = "main" | "backoff";

// The % a week's load was written as (its top set, for ascending sets), or
// null when it's in fixed kg.
export function writtenPct(ex: Exercise, lane: LoadLane): number | null {
  const [fixed, pct] =
    lane === "backoff"
      ? [ex.backdown_load_fixed, ex.backdown_load_pct]
      : hasAscending(ex)
        ? [ex.ascending_sets!.some((r) => r.weight != null) ? 0 : null, Math.max(...ex.ascending_sets!.map((r) => Number(r.pct ?? 0))) || null]
        : [ex.prescribed_load_fixed, ex.prescribed_load_pct];
  return fixed != null || pct == null ? null : Number(pct);
}

// One jump a week, counted back from the finishing week.
export function loadsBackFrom(finish: number, jump: number, weeks: number): number[] {
  return Array.from({ length: weeks }, (_, i) => Math.max(0, finish - jump * (weeks - 1 - i)));
}

// What a week prescribes for its top (or straight) sets, or its backoff sets.
export function readLane(ex: Exercise, lane: LoadLane, max: number | null): { scheme: Scheme | null; kg: number | null; rpe: number | null } {
  if (lane === "main") {
    const w = readWeek(ex, max);
    return { ...w, rpe: w.rpe != null ? Number(w.rpe) : null };
  }
  const reps = backdownReps(ex);
  return {
    scheme: ex.backdown_sets && reps ? { sets: ex.backdown_sets, reps } : null,
    kg: toKg(ex.backdown_load_fixed, ex.backdown_load_pct, max),
    rpe: ex.backdown_rpe != null ? Number(ex.backdown_rpe) : null,
  };
}

// The load and RPE fields to save for one week; sets and reps are never
// included. A week written in fixed kg stays in kg. Ascending sets all move by
// the same kg as their top set. `pct` is the exact % the coach typed, if any.
export function loadPatch(ex: Exercise, lane: LoadLane, kg: number, rpe: number | null, max: number, pct?: number | null): Partial<Exercise> {
  const pctOf = (load: number) => Math.round((load / max) * 1000) / 10;
  const typed = pct != null && roundToPlate((pct / 100) * max) === kg ? pct : null;
  if (lane === "backoff") {
    const fixed = ex.backdown_load_fixed != null;
    return { backdown_load_fixed: fixed ? kg : null, backdown_load_pct: fixed ? null : (typed ?? pctOf(kg)), backdown_rpe: rpe };
  }
  if (!hasAscending(ex)) {
    const fixed = ex.prescribed_load_fixed != null;
    return { prescribed_load_fixed: fixed ? kg : null, prescribed_load_pct: fixed ? null : (typed ?? pctOf(kg)), prescribed_rpe: rpe };
  }
  const rows = ex.ascending_sets!;
  const now = readWeek(ex, max);
  return {
    ascending_sets: rows.map((r, i) => {
      const own = toKg(r.weight, r.pct, max);
      const below = rows.length - 1 - i;
      const load = Math.max(0, own != null && now.kg != null ? own + kg - now.kg : kg - below * 5);
      const rowRpe =
        rpe == null ? (r.rpe ?? null) : Math.min(10, Math.max(0, r.rpe != null && now.rpe != null ? Number(r.rpe) + rpe - Number(now.rpe) : rpe - below * 0.5));
      return { ...r, weight: r.weight != null ? load : null, pct: r.weight != null ? null : load === kg ? (typed ?? pctOf(load)) : pctOf(load), rpe: rowRpe };
    }),
  };
}
