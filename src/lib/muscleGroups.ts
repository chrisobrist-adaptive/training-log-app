import type { Exercise, LoggedSet } from "./types";
import { ascendingWeight, backdownReps, backdownWeight, prescribedReps, prescribedWeight, type OneRms } from "./exerciseDefaults";

// Volume per muscle group = tonnage (kg × reps), where an exercise's
// primary muscle gets all of it and a secondary muscle gets half. The
// mapping is worked out from the exercise name (and its lift category for
// the competition lifts and their variations), so new exercises in the
// library pick up a sensible mapping without any setup.

export const MUSCLE_GROUPS = ["Quads", "Glutes", "Hamstrings", "Back", "Chest", "Shoulders", "Triceps", "Biceps", "Core"] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];
export type MuscleWeights = Partial<Record<MuscleGroup, number>>;
export type MuscleVolume = Record<MuscleGroup, number>;

type Rule = [RegExp, MuscleWeights];

const ACCESSORY_RULES: Rule[] = [
  [/hamstring curl/, { Hamstrings: 1 }],
  [/hamstring biased/, { Hamstrings: 1, Glutes: 0.5 }],
  [/tricep|skullcrusher|jm press|french press|tate press|pushdown/, { Triceps: 1 }],
  [/\bdips?\b/, { Triceps: 1, Chest: 0.5, Shoulders: 0.5 }],
  [/curl/, { Biceps: 1 }],
  [/close grip push-up/, { Triceps: 1, Chest: 0.5 }],
  [/pec fly|bench press|chest press|incline press|push-up/, { Chest: 1, Triceps: 0.5, Shoulders: 0.5 }],
  [/overhead press/, { Shoulders: 1, Triceps: 0.5 }],
  [/lateral raise|y-raise|ytw|face pull|reverse fly/, { Shoulders: 1 }],
  [/pullover/, { Back: 1 }],
  [/pulldown|pull-up|chin-up|row\b/, { Back: 1, Biceps: 0.5 }],
  [/leg extension|wall sit|spanish squat/, { Quads: 1 }],
  [/split squat|lunge/, { Quads: 1, Glutes: 1 }],
  [/squat|leg press/, { Quads: 1, Glutes: 0.5 }],
  [/hip thrust|glute bridge|clamshell|abductor|adductor|copenhagen|pull through/, { Glutes: 1 }],
  [/hyperextension|reverse hyper/, { Glutes: 1, Hamstrings: 0.5, Back: 0.5 }],
  [/rdl|hinge/, { Hamstrings: 1, Glutes: 0.5, Back: 0.5 }],
  [/ab wheel|plank|deadbug|sit-up|leg raise|hollow/, { Core: 1 }],
];

export function musclesFor(name: string | null | undefined, lift: string | null | undefined): MuscleWeights {
  const n = (name ?? "").toLowerCase();
  if (lift === "squat") return { Quads: 1, Glutes: 0.5 };
  if (lift === "bench") {
    return /close grip|board|pin|spoto/.test(n)
      ? { Chest: 1, Triceps: 1, Shoulders: 0.5 }
      : { Chest: 1, Triceps: 0.5, Shoulders: 0.5 };
  }
  if (lift === "deadlift") {
    if (/rdl/.test(n)) return { Hamstrings: 1, Glutes: 0.5, Back: 0.5 };
    if (/sumo/.test(n)) return { Glutes: 1, Quads: 0.5, Hamstrings: 0.5, Back: 0.5 };
    return { Glutes: 1, Hamstrings: 0.5, Back: 0.5, Quads: 0.5 };
  }
  for (const [re, weights] of ACCESSORY_RULES) if (re.test(n)) return weights;
  return {};
}

export function emptyVolume(): MuscleVolume {
  return Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, 0])) as MuscleVolume;
}

function addTonnage(volume: MuscleVolume, ex: Exercise, kg: number) {
  if (!(kg > 0)) return;
  const weights = musclesFor(ex.exercise_inventory?.exercise_name, ex.exercise_inventory?.lift);
  for (const [m, w] of Object.entries(weights) as [MuscleGroup, number][]) volume[m] += w * kg;
}

function isDone(s: LoggedSet): boolean {
  if (s.status === "skipped" || s.status === "pending") return false;
  return s.status === "completed" || s.rpe != null;
}

// Tonnage as programmed (loads from % of the week's training max where
// the coach used %). Sets without a load or rep number count as 0.
export function plannedTonnage(ex: Exercise, oneRms: OneRms): number {
  let kg = 0;
  if (ex.ascending_sets && ex.ascending_sets.length > 0) {
    for (const entry of ex.ascending_sets) kg += (ascendingWeight(ex, entry, oneRms) ?? 0) * (Number(entry.reps) || 0);
  } else {
    kg += (ex.prescribed_sets ?? 1) * (prescribedWeight(ex, oneRms) ?? 0) * (prescribedReps(ex) ?? 0);
  }
  if (ex.backdown_sets) kg += ex.backdown_sets * (backdownWeight(ex, oneRms) ?? 0) * (backdownReps(ex) ?? 0);
  return kg;
}

export function plannedVolume(exercises: Exercise[], oneRms: OneRms): MuscleVolume {
  const v = emptyVolume();
  for (const ex of exercises) addTonnage(v, ex, plannedTonnage(ex, oneRms));
  return v;
}

// Tonnage the athlete actually logged as done.
export function loggedVolume(exercises: Exercise[], loggedSets: LoggedSet[]): MuscleVolume {
  const v = emptyVolume();
  const kgByExercise = new Map<string, number>();
  for (const s of loggedSets) {
    if (!isDone(s)) continue;
    kgByExercise.set(s.exercise_id, (kgByExercise.get(s.exercise_id) ?? 0) + (Number(s.weight) || 0) * (Number(s.reps) || 0));
  }
  for (const ex of exercises) addTonnage(v, ex, kgByExercise.get(ex.id) ?? 0);
  return v;
}
