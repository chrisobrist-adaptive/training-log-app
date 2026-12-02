import { supabase } from "./supabaseClient";
import type { Exercise, VbtWarmup } from "./types";
import { ascendingWeight, prescribedWeight, type OneRms } from "./exerciseDefaults";
import type { WeekCell } from "./periodizationWeeks";

// VBT autoregulation. The athlete logs three warm-ups (load + velocity of
// the best rep) on a main lift. Those are compared with the athlete's own
// load–velocity profile for that exercise — a straight line fitted through
// their warm-ups and the fastest rep of their working sets from recent
// sessions — and the top set is nudged up or down a plate jump.
//
// Rules (agreed with Chris):
// - Increases: up to +5 kg in Development, +2.5 kg in Competition, none in
//   Preparatory/Transition, deload ("0") or taper ("T") weeks, or when the
//   week isn't in the periodization plan.
// - Decreases: −2.5 kg when a bit slow, −5 kg (and "check in with your
//   coach") when well below usual, in every phase.
// - Only changes anything when every warm-up agrees (all faster / all slower).
// - Needs 3 earlier sessions of velocity data before suggesting anything.

export const REQUIRED_WARMUPS = 3;
export const BASELINE_SESSIONS = 3;
const MAX_SESSIONS = 6;
const LOOKBACK_DAYS = 56;

export interface VbtPoint {
  weight: number;
  velocity: number;
  session: string; // exercise id the point came from
  at: string;
}

export type VbtOutcome = "baseline" | "keep" | "increase" | "decrease";

export interface VbtSuggestion {
  outcome: VbtOutcome;
  sessions: number; // sessions of history the profile is built on
  change: number; // kg, signed
  load: number; // suggested top-set load
  fastButCapped: boolean; // moving well but the phase doesn't allow an increase
  checkIn: boolean; // well below usual — talk to the coach
}

export interface VbtPhase {
  phase: string | null; // Development / Competition / Preparatory / Transition
  microLabel: string | null; // "0" deload, "T" taper, or the week number
}

export function phaseForLift(cell: WeekCell | null, lift: string | null | undefined): VbtPhase {
  if (!cell || (lift !== "squat" && lift !== "bench" && lift !== "deadlift")) return { phase: null, microLabel: null };
  const block = cell.block as Record<string, unknown>;
  return { phase: (block[`${lift}_phase`] as string | null) ?? null, microLabel: cell.microLabel };
}

export function increaseCap({ phase, microLabel }: VbtPhase): number {
  if (microLabel === "0" || microLabel?.toUpperCase() === "T") return 0;
  if (phase === "Development") return 5;
  if (phase === "Competition") return 2.5;
  return 0;
}

// Why an increase isn't allowed this week, for the "moving well" message.
export function capReason({ phase, microLabel }: VbtPhase): string {
  if (microLabel === "0") return "deload week";
  if (microLabel?.toUpperCase() === "T") return "taper week";
  if (!phase) return "no phase planned";
  return `${phase.toLowerCase()} phase`;
}

// The set numbers the suggestion applies to and their prescribed load: the
// heaviest ascending set, or the main (non-backdown) sets of a straight
// sets × reps prescription. Null when there's no load to adjust (RPE-only).
export function topSets(exercise: Exercise, oneRms: OneRms): { setNumbers: number[]; load: number } | null {
  const lift = exercise.exercise_inventory?.lift;
  if (lift !== "squat" && lift !== "bench" && lift !== "deadlift") return null;
  const ascending = exercise.ascending_sets ?? [];
  if (ascending.length > 0) {
    let best = -1;
    let bestLoad = 0;
    ascending.forEach((entry, i) => {
      const w = ascendingWeight(exercise, entry, oneRms);
      if (w != null && w >= bestLoad) {
        best = i;
        bestLoad = w;
      }
    });
    return best >= 0 && bestLoad > 0 ? { setNumbers: [best + 1], load: bestLoad } : null;
  }
  const load = prescribedWeight(exercise, oneRms);
  if (load == null || load <= 0) return null;
  const n = exercise.prescribed_sets ?? 1;
  return { setNumbers: Array.from({ length: n }, (_, i) => i + 1), load };
}

export function validWarmups(warmups: VbtWarmup[]): { weight: number; velocity: number }[] {
  return warmups.filter((w): w is { weight: number; velocity: number } => (w.weight ?? 0) > 0 && (w.velocity ?? 0) > 0);
}

// Recent velocity history for one exercise (from the library), excluding the
// session being logged now.
export async function fetchVbtHistory(athleteId: string, inventoryId: string, excludeExerciseId: string): Promise<VbtPoint[]> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString();
  const [{ data: checks }, { data: sets }] = await Promise.all([
    supabase
      .from("vbt_checks")
      .select("exercise_id, warmups, created_at")
      .eq("athlete_id", athleteId)
      .eq("exercise_inventory_id", inventoryId)
      .neq("exercise_id", excludeExerciseId)
      .gte("created_at", since),
    supabase
      .from("logged_sets")
      .select("exercise_id, weight, velocity_fast, created_at, exercises!inner(exercise_inventory_id)")
      .eq("exercises.exercise_inventory_id", inventoryId)
      .neq("exercise_id", excludeExerciseId)
      .not("velocity_fast", "is", null)
      .not("weight", "is", null)
      .gte("created_at", since),
  ]);
  const points: VbtPoint[] = [];
  for (const c of checks ?? []) {
    for (const w of validWarmups((c.warmups as VbtWarmup[]) ?? [])) {
      points.push({ weight: w.weight, velocity: w.velocity, session: c.exercise_id, at: c.created_at });
    }
  }
  for (const s of sets ?? []) {
    const weight = Number(s.weight);
    const velocity = Number(s.velocity_fast);
    if (weight > 0 && velocity > 0) points.push({ weight, velocity, session: s.exercise_id, at: s.created_at });
  }
  // Keep the most recent sessions only.
  const latest = new Map<string, string>();
  for (const p of points) if (!latest.has(p.session) || p.at > latest.get(p.session)!) latest.set(p.session, p.at);
  const keep = new Set([...latest.entries()].sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, MAX_SESSIONS).map(([id]) => id));
  return points.filter((p) => keep.has(p.session));
}

function roundToPlate(kg: number): number {
  return Math.round(kg / 2.5) * 2.5;
}

export function suggest(history: VbtPoint[], warmups: VbtWarmup[], topLoad: number, phase: VbtPhase): VbtSuggestion | null {
  const today = validWarmups(warmups);
  if (today.length < REQUIRED_WARMUPS) return null;
  const sessions = new Set(history.map((p) => p.session)).size;
  const base: VbtSuggestion = { outcome: "baseline", sessions, change: 0, load: topLoad, fastButCapped: false, checkIn: false };

  // Least-squares line: velocity = a + b × load.
  const n = history.length;
  const meanW = history.reduce((s, p) => s + p.weight, 0) / (n || 1);
  const meanV = history.reduce((s, p) => s + p.velocity, 0) / (n || 1);
  const sxx = history.reduce((s, p) => s + (p.weight - meanW) ** 2, 0);
  const sxy = history.reduce((s, p) => s + (p.weight - meanW) * (p.velocity - meanV), 0);
  if (sessions < BASELINE_SESSIONS || sxx === 0 || sxy >= 0) return base; // not enough to fit a sensible profile
  const b = sxy / sxx;
  const a = meanV - b * meanW;

  // Normal day-to-day spread around the profile (bounded so a tiny or noisy
  // history doesn't make it twitchy or numb).
  const sse = history.reduce((s, p) => s + (p.velocity - (a + b * p.weight)) ** 2, 0);
  const spread = Math.min(0.08, Math.max(n >= 8 ? 0.03 : 0.04, Math.sqrt(sse / Math.max(1, n - 2))));

  const residuals = today.map((w) => w.velocity - (a + b * w.weight));
  const mean = residuals.reduce((s, r) => s + r, 0) / residuals.length;
  const allFaster = residuals.every((r) => r > 0);
  const allSlower = residuals.every((r) => r < 0);

  if (allFaster && mean >= spread) {
    const wanted = mean >= 2 * spread ? 5 : 2.5;
    const change = Math.min(wanted, increaseCap(phase));
    if (change <= 0) return { ...base, outcome: "keep", fastButCapped: true };
    return { ...base, outcome: "increase", change, load: roundToPlate(topLoad + change) };
  }
  if (allSlower && mean <= -spread) {
    const veryslow = mean <= -2 * spread;
    const change = veryslow ? -5 : -2.5;
    return { ...base, outcome: "decrease", change, load: roundToPlate(topLoad + change), checkIn: veryslow };
  }
  return { ...base, outcome: "keep" };
}
