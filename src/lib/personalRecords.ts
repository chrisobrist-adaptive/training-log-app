import { supabase } from "./supabaseClient";
import type { LoggedSet } from "./types";

// PRs for one exercise, judged only against what this athlete has logged for
// that same exercise in the app before:
//   load   — heaviest single: 1 rep at more than anything lifted before
//   rep    — heaviest set of 2+ reps: more weight than any earlier set of
//            that many reps (or more)
//   volume — straight sets never matched: no earlier session had that many
//            sets at that weight and reps (or better)
// An exercise with no history yet gets no PRs.

export type PrKind = "load" | "rep" | "volume";

export interface PastSet {
  exercise_id: string;
  set_number: number;
  weight: number;
  reps: number;
  status: string | null;
  created_at: string;
}

// Every earlier logged set of this exercise (newest first), leaving out the
// session being logged.
export async function fetchExercisePast(athleteId: string, inventoryId: string, exerciseId: string): Promise<PastSet[] | null> {
  const { data, error } = await supabase
    .from("logged_sets")
    .select(
      "exercise_id, set_number, weight, reps, status, created_at, exercises!inner(exercise_inventory_id, training_days!inner(weeks!inner(blocks!inner(athlete_id))))",
    )
    .eq("exercises.exercise_inventory_id", inventoryId)
    .eq("exercises.training_days.weeks.blocks.athlete_id" as "exercise_id", athleteId)
    .neq("exercise_id", exerciseId)
    .not("weight", "is", null)
    .not("reps", "is", null)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error || !data) return null;
  return (data as unknown as PastSet[])
    .map((r) => ({ ...r, weight: Number(r.weight), reps: Number(r.reps) }))
    .filter((r) => r.status !== "skipped" && r.status !== "pending");
}

interface DoneSet {
  set_number: number;
  weight: number;
  reps: number;
}

export function findPrs(current: LoggedSet[], allPast: PastSet[]): Map<number, PrKind[]> {
  const out = new Map<number, PrKind[]>();
  const add = (n: number, kind: PrKind) => out.set(n, [...(out.get(n) ?? []), kind]);

  const done: DoneSet[] = current
    .filter((s) => s.status !== "skipped" && s.status !== "pending" && (s.status === "completed" || s.rpe != null))
    .map((s) => ({ set_number: s.set_number, weight: Number(s.weight ?? 0), reps: Number(s.reps ?? 0) }))
    .filter((s) => s.weight > 0 && s.reps > 0)
    .sort((a, b) => a.set_number - b.set_number);
  if (done.length === 0) return out;

  // Looking back at an old session: only what came before it counts.
  const started = current.reduce<string | null>(
    (min, s) => (s.created_at && (!min || new Date(s.created_at) < new Date(min)) ? s.created_at : min),
    null,
  );
  const past = allPast.filter((p) => p.weight > 0 && p.reps > 0 && (!started || new Date(p.created_at) < new Date(started)));
  if (past.length === 0) return out;

  const heaviest = (sets: { weight: number }[]) => sets.reduce((m, s) => Math.max(m, s.weight), 0);

  // Load: the session's heaviest single, first set to reach it.
  const singles = done.filter((s) => s.reps === 1);
  if (singles.length > 0) {
    const top = heaviest(singles);
    if (top > heaviest(past)) add(singles.find((s) => s.weight === top)!.set_number, "load");
  }

  // Rep: skip sets another set this session beats (or matched first).
  const pastMulti = past.filter((p) => p.reps > 1);
  for (const s of done) {
    if (s.reps < 2) continue;
    const beaten = done.some(
      (o) =>
        o !== s &&
        o.weight >= s.weight &&
        o.reps >= s.reps &&
        (o.weight > s.weight || o.reps > s.reps || o.set_number < s.set_number),
    );
    if (beaten) continue;
    const comparable = pastMulti.filter((p) => p.reps >= s.reps);
    // Never done this many reps before: only counts if it's also heavier
    // than every other multi-rep set.
    const toBeat = heaviest(comparable.length > 0 ? comparable : pastMulti);
    if (toBeat > 0 && s.weight > toBeat) add(s.set_number, "rep");
  }

  // Volume: straight sets at one weight, marked on the latest of them.
  const sessions = new Map<string, PastSet[]>();
  for (const p of past) sessions.set(p.exercise_id, [...(sessions.get(p.exercise_id) ?? []), p]);
  const count = (sets: { weight: number; reps: number }[], weight: number, reps: number) =>
    sets.filter((s) => s.weight >= weight && s.reps >= reps).length;
  let best: { total: number; setNumber: number } | null = null;
  for (const weight of new Set(done.map((s) => s.weight))) {
    const atWeight = done.filter((s) => s.weight === weight);
    for (const reps of new Set(atWeight.map((s) => s.reps))) {
      const group = atWeight.filter((s) => s.reps >= reps);
      if (group.length < 2) continue;
      let matched = false;
      let sameScheme = false;
      let bestPastTotal = 0;
      for (const session of sessions.values()) {
        if (count(session, weight, reps) >= group.length) matched = true;
        if (count(session, 0, reps) >= group.length) sameScheme = true;
        for (const w of new Set(session.map((p) => p.weight))) {
          const n = count(session, w, reps);
          if (n >= 2) bestPastTotal = Math.max(bestPastTotal, n * w * reps);
        }
      }
      const total = weight * reps * group.length;
      // A scheme they've never tried needs to out-total their past straight
      // sets too, so light work in a new set/rep format isn't a PR.
      if (matched || bestPastTotal === 0 || (!sameScheme && total <= bestPastTotal)) continue;
      if (!best || total > best.total) best = { total, setNumber: group[group.length - 1].set_number };
    }
  }
  if (best) add(best.setNumber, "volume");
  return out;
}
