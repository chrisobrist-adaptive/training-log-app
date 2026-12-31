import { useMemo, useState } from "react";
import type { Exercise } from "../lib/types";
import { roundToPlate, suggestFromChart, type ChartLift, type ChartMode, type RpeChartLog } from "../lib/rpeChart";
import {
  LOAD_STEPS,
  RPE_LIMITS,
  readWeek,
  rpeAt,
  sameScheme,
  suggestPaths,
  swapOptions,
  totalReps,
  weekLoads,
  weekPatch,
  type Scheme,
} from "../lib/weeklyProgression";

export interface ProgressionWeek {
  weekNumber: number;
  exercise: Exercise;
  max: number | null; // the lift's training max that week
}

const text = (s: Scheme) => `${s.sets}×${s.reps}`;

// The program builder's weekly progression panel, for a lift's primary slot in
// a preparatory phase. `weeks` starts at the week being viewed and leaves out
// deload weeks. Nothing is saved until Apply.
export default function WeeklyProgression({
  weeks,
  logs,
  onApply,
  onClose,
}: {
  weeks: ProgressionWeek[];
  logs: RpeChartLog[] | null;
  onApply: (patches: { exerciseId: string; weekNumber: number; patch: Partial<Exercise> }[]) => Promise<void>;
  onClose: () => void;
}) {
  const opening = weeks[0].exercise;
  const lift = opening.exercise_inventory?.lift as ChartLift;
  const mode = (opening.exercise_inventory?.rpe_chart_mode ?? "competition") as ChartMode;
  const n = weeks.length;
  // Backdown sets carry the volume there, so the top sets keep their sets ×
  // reps and only the load moves.
  const topSetsOnly = (opening.backdown_sets ?? 0) > 0;

  const rpeOf = (reps: number, kg: number, week: number) => rpeAt(logs ?? [], lift, mode, reps, (kg / (weeks[week].max || 1)) * 100);
  const suggest = (first: Scheme, loads: number[], limit: number) =>
    topSetsOnly ? [loads.map(() => first)] : suggestPaths(first, loads, rpeOf, limit);

  const [init] = useState(() => {
    const now = weeks.map((w) => readWeek(w.exercise, w.max));
    const first = now[0].scheme ?? { sets: 3, reps: 3 };
    const fromChart = suggestFromChart(logs ?? [], lift, mode, first.reps, now[0].rpe ?? 5, weeks[0].max)?.weight;
    const start = now[0].kg ?? fromChart ?? 0;
    // Weeks that already differ are shown as they stand.
    if (now.every((w) => w.scheme) && now.some((w) => !sameScheme(w.scheme!, first))) {
      const diff = (now[n - 1].kg ?? start) - start;
      const add = LOAD_STEPS.reduce((a, b) => (Math.abs(b - diff) < Math.abs(a - diff) ? b : a));
      return { start, add, plan: now.map((w) => w.scheme!), rpe0: now[0].rpe };
    }
    // Otherwise the biggest jump up to +10 kg that stays within RPE 7.5.
    let add = 2.5;
    for (const a of [10, 7.5, 5]) {
      const best = suggest(first, weekLoads(start, a, n), 7.5)[0];
      if (best && rpeOf(best[n - 1].reps, start + a, n - 1) <= 7.5) {
        add = a;
        break;
      }
    }
    return { start, add, plan: suggest(first, weekLoads(start, add, n), 7.5)[0] ?? weeks.map(() => first), rpe0: now[0].rpe };
  });
  const [start, setStart] = useState<number | null>(init.start);
  const [add, setAdd] = useState(init.add);
  const [limit, setLimit] = useState(7.5);
  const [plan, setPlan] = useState<Scheme[]>(init.plan);
  // RPEs typed in by the coach; anything else follows the RPE chart.
  const [ownRpe, setOwnRpe] = useState<(number | null)[]>(() => weeks.map((_, i) => (i === 0 && init.rpe0 != null ? Number(init.rpe0) : null)));
  const [saving, setSaving] = useState(false);

  const loads = weekLoads(start ?? 0, add, n);
  const valid = start != null && start > 0 && plan.every((s) => s.sets > 0 && s.reps > 0);
  const suggestions = useMemo(
    () => (valid ? suggest(plan[0], loads, limit) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan[0].sets, plan[0].reps, start, add, limit, logs, valid],
  );

  // The RPE shown and saved for a week. If the coach's opening RPE differs from
  // the chart's, that difference fades out evenly by the last week.
  const rpeFor = (i: number): number => {
    const typed = ownRpe[i];
    if (typed != null) return typed;
    const chart = rpeOf(plan[i].reps, loads[i], i);
    const offset = ownRpe[0] != null ? (ownRpe[0] - rpeOf(plan[0].reps, loads[0], 0)) * (1 - i / (n - 1)) : 0;
    return Math.min(10, Math.max(0, Math.round((chart + offset) * 2) / 2));
  };

  const keepFirst = (r: (number | null)[]) => r.map((v, i) => (i === 0 ? v : null));
  const setScheme = (week: number, patch: Partial<Scheme>) => {
    const next = plan.map((s, i) => (i === week ? { ...s, ...patch } : s));
    if (week === 0 && next[0].sets > 0 && next[0].reps > 0 && valid) setPlan(suggest(next[0], loads, limit)[0] ?? next);
    else setPlan(next);
    setOwnRpe((r) => (week === 0 ? r.map(() => null) : r.map((v, i) => (i === week ? null : v))));
  };
  const count = (v: string, most: number) => Math.min(most, Math.max(0, Math.round(Number(v)) || 0));

  const first = weeks[0].weekNumber;
  const last = weeks[n - 1].weekNumber;
  // The opening week is only rewritten if it was changed here.
  const written = readWeek(opening, weeks[0].max);
  const openingUnchanged =
    written.scheme != null && sameScheme(written.scheme, plan[0]) && written.kg === loads[0] && written.rpe != null && Number(written.rpe) === ownRpe[0];
  const patches = () =>
    weeks
      .map((w, i) => ({
        exerciseId: w.exercise.id,
        weekNumber: w.weekNumber,
        patch: weekPatch(opening, weeks[0].max, plan[i], loads[i], rpeFor(i), w.max!),
      }))
      .slice(openingUnchanged ? 1 : 0);

  if (weeks.some((w) => !w.max)) {
    return <div className="progression-panel muted">No training max on file for this lift yet — set one for this week.</div>;
  }
  if (n < 2) {
    return <div className="progression-panel muted">No later weeks to fill in. Open this from the block's first week, or add more weeks.</div>;
  }

  return (
    <div className="progression-panel">
      <div className="progression-head">
        <h3>Weekly progression</h3>
        <label>
          Week {first} load
          <input
            type="number"
            step={2.5}
            value={start ?? ""}
            onChange={(e) => {
              setStart(e.target.value === "" ? null : Number(e.target.value));
              setOwnRpe((r) => r.map(() => null));
            }}
            onBlur={() => start != null && setStart(roundToPlate(start))}
          />
          kg
        </label>
        <label>
          Highest RPE
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {RPE_LIMITS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="progression-label">Load added across the block</div>
      <div className="progression-loads">
        {LOAD_STEPS.map((a) => {
          const end = valid ? rpeOf(plan[n - 1].reps, weekLoads(start!, a, n)[n - 1], n - 1) : null;
          return (
            <button
              key={a}
              type="button"
              className={`${a === add ? "active" : ""}${end != null && end > limit ? " over" : ""}`}
              onClick={() => {
                setAdd(a);
                setOwnRpe(keepFirst);
              }}
            >
              +{a} kg
              <small>{end != null ? `ends RPE ${end}` : "—"}</small>
            </button>
          );
        })}
      </div>

      {!topSetsOnly && suggestions.length > 0 && (
        <>
          <div className="progression-label">Suggested weeks</div>
          <div className="progression-suggestions">
            {suggestions.map((p) => {
              const from = ownRpe[0] ?? rpeOf(p[0].reps, loads[0], 0);
              const to = rpeOf(p[n - 1].reps, loads[n - 1], n - 1);
              return (
                <button
                  key={p.map(text).join()}
                  type="button"
                  className={p.every((s, i) => sameScheme(s, plan[i])) ? "active" : ""}
                  onClick={() => {
                    setPlan(p);
                    setOwnRpe(keepFirst);
                  }}
                >
                  <b>{p.map(text).join(" › ")}</b>
                  <small className={to > limit ? "over" : ""}>
                    {p.map(totalReps).join(" › ")} reps · RPE {from}–{to}
                  </small>
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="progression-table-wrap">
        <table className="progression-table">
          <thead>
            <tr>
              <th>Week</th>
              <th>Sets × reps</th>
              <th>Total reps</th>
              <th>{opening.ascending_sets?.length ? "Top set" : "Load"}</th>
              <th>% 1RM</th>
              <th>RPE</th>
              <th>Swap for</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w, i) => {
              const rpe = valid ? rpeFor(i) : ownRpe[i];
              return (
                <tr key={w.exercise.id}>
                  <td>{w.weekNumber}</td>
                  <td>
                    <input type="number" aria-label={`Week ${w.weekNumber} sets`} value={plan[i].sets || ""} onChange={(e) => setScheme(i, { sets: count(e.target.value, 20) })} />
                    <span className="muted"> × </span>
                    <input type="number" aria-label={`Week ${w.weekNumber} reps`} value={plan[i].reps || ""} onChange={(e) => setScheme(i, { reps: count(e.target.value, 15) })} />
                  </td>
                  <td>
                    <span className="progression-bar" style={{ width: Math.min(110, totalReps(plan[i]) * 4) }} />
                    {totalReps(plan[i]) || "—"}
                  </td>
                  <td>{valid ? `${loads[i]} kg` : "—"}</td>
                  <td>{valid ? `${Math.round((loads[i] / w.max!) * 1000) / 10}%` : "—"}</td>
                  <td>
                    <input
                      type="number"
                      step={0.5}
                      className={rpe != null && rpe > limit ? "over" : ""}
                      aria-label={`Week ${w.weekNumber} RPE`}
                      value={rpe ?? ""}
                      onChange={(e) => {
                        const v = e.target.value === "" ? null : Math.min(10, Math.max(0, Number(e.target.value)));
                        setOwnRpe((r) => r.map((old, k) => (k === i ? v : old)));
                      }}
                    />
                  </td>
                  <td className="progression-swaps">
                    {valid &&
                      !topSetsOnly &&
                      swapOptions(plan, i, loads, rpeOf, limit).map((s) => (
                        <button key={text(s)} type="button" onClick={() => setScheme(i, s)}>
                          {text(s)}
                        </button>
                      ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="progression-actions">
        <button type="button" className="secondary-button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={!valid || saving}
          onClick={async () => {
            setSaving(true);
            await onApply(patches());
            setSaving(false);
          }}
        >
          Apply to weeks {first}–{last}
        </button>
      </div>
    </div>
  );
}
