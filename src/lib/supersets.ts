// Exercises are supersetted when they sit next to each other in a day and
// share a superset_group. Only neighbours count, so moving another exercise
// in between pauses the link and moving it back out restores it.
type Supersettable = { id: string; superset_group: string | null };
export type SupersetPatch = { id: string; superset_group: string | null };

// Splits a day's exercises (already in order) into runs: a superset is one
// run of 2+, everything else is a run of 1.
export function supersetRuns<T extends Supersettable>(ordered: T[]): T[][] {
  const runs: T[][] = [];
  for (const ex of ordered) {
    const run = runs[runs.length - 1];
    if (run && ex.superset_group != null && run[0].superset_group === ex.superset_group) run.push(ex);
    else runs.push([ex]);
  }
  return runs;
}

// Joins the exercise at `index` (and its superset, if any) with the one
// below it. Always uses a fresh id so an old, separated link can't be
// pulled in.
export function joinWithNext(ordered: Supersettable[], index: number): SupersetPatch[] {
  const runs = supersetRuns(ordered);
  const a = runs.findIndex((r) => r.includes(ordered[index]));
  const b = runs.findIndex((r) => r.includes(ordered[index + 1]));
  if (a === -1 || b === -1 || a === b) return [];
  const superset_group = crypto.randomUUID();
  return [...runs[a], ...runs[b]].map((ex) => ({ id: ex.id, superset_group }));
}

// Takes one exercise out of its superset; whatever is left on either side
// stays a superset only if it still has 2+ exercises.
export function leaveSuperset(ordered: Supersettable[], id: string): SupersetPatch[] {
  const run = supersetRuns(ordered).find((r) => r.some((ex) => ex.id === id));
  if (!run || run.length < 2) return [];
  const at = run.findIndex((ex) => ex.id === id);
  const regroup = (part: Supersettable[]) => {
    const superset_group = part.length > 1 ? crypto.randomUUID() : null;
    return part.map((ex) => ({ id: ex.id, superset_group }));
  };
  return [...regroup(run.slice(0, at)), { id, superset_group: null }, ...regroup(run.slice(at + 1))];
}
