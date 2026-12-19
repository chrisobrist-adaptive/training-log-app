import type { PastSet } from "../lib/personalRecords";

// "· last 170×3 · 160×5" — the sets logged the previous time this athlete
// did this exercise. `past` is newest first.
export default function LastTime({ past }: { past: PastSet[] | undefined }) {
  if (!past || past.length === 0) return null;
  const sets = past
    .filter((r) => r.exercise_id === past[0].exercise_id)
    .sort((a, b) => a.set_number - b.set_number)
    .slice(0, 4)
    .map((r) => `${r.weight}×${r.reps}`);
  return <span className="protocol-last">· last {sets.join(" · ")}</span>;
}
