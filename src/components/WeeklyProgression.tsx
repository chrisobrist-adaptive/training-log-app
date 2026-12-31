import { useMemo, useState } from "react";
import type { Exercise } from "../lib/types";
import { roundToPlate, suggestFromChart, type ChartLift, type ChartMode, type RpeChartLog } from "../lib/rpeChart";
import {
  ACWR_LIMIT,
  LOAD_STEPS,
  RPE_LIMITS,
  acwrOf,
  readWeek,
  rpeAt,
  sameScheme,
  schemeVolume,
  suggestPaths,
  swapOptions,
  totalReps,
  weekLoads,
  weekPatch,
  writtenPct,
  type Scheme,
  type VolumeWeek,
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
  history,
  logs,
  onApply,
  onClose,
}: {
  weeks: ProgressionWeek[];
  history: VolumeWeek[];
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
  const acwrIn = (path: Scheme[], loads: number[], week: number) =>
    acwrOf(
      history,
      path.map((s, i) => schemeVolume(opening, weeks[0].max, s, loads[i])),
      week,
    );
  const suggest = (first: Scheme, loads: number[], limit: number) =>
    topSetsOnly
      ? [loads.map(() => first)]
      : suggestPaths(first, loads, rpeOf, limit, (path) => (acwrIn(path, loads, path.length - 1) ?? 0) <= ACWR_LIMIT);

  const [init] = useState(() => {
    const now = weeks.map((w) => readWeek(w.exercise, w.max));
    const first = now[0].scheme ?? { sets: 3, reps: 3 };
    const start = now[0].kg ?? suggestFromChart(logs ?? [], lift, mode, first.reps, now[0].rpe ?? 5, weeks[0].max)?.weight ?? 0;
    const end = now[n - 1].kg;
    const climb = end != null ? end - start : 0;
    const nearest = LOAD_STEPS.reduce((a, b) => (Math.abs(b - climb) < Math.abs(a - climb) ? b : a));
    // Weeks that already differ are shown as they stand, RPEs included.
    if (now.every((w) => w.scheme) && now.some((w) => !sameScheme(w.scheme!, first))) {
      const finish = end ?? start + nearest;
      const loads = weekLoads(finish, nearest, n);
      return { finish, add: nearest, plan: now.map((w) => w.scheme!), rpe: now.map((w, i) => (w.kg === loads[i] && w.rpe != null ? Number(w.rpe) : null)) };
    }
    const blank = weeks.map(() => null);
    // A final week already written heavier is the load to finish on.
    if (climb > 0) return { finish: end!, add: nearest, plan: suggest(first, weekLoads(end!, nearest, n), 7.5)[0] ?? weeks.map(() => first), rpe: blank };
    // Otherwise the biggest jump up to +10 kg that stays within RPE 7.5.
    let add = 2.5;
    for (const a of [10, 7.5, 5]) {
      const best = suggest(first, weekLoads(start + a, a, n), 7.5)[0];
      if (best && rpeOf(best[n - 1].reps, start + a, n - 1) <= 7.5) {
        add = a;
        break;
      }
    }
    return { finish: start + add, add, plan: suggest(first, weekLoads(start + add, add, n), 7.5)[0] ?? weeks.map(() => first), rpe: blank };
  });
  const [finish, setFinish] = useState<number | null>(init.finish);
  const [finishPct, setFinishPct] = useState<number | null>(() =>
    readWeek(weeks[n - 1].exercise, weeks[n - 1].max).kg === init.finish ? writtenPct(weeks[n - 1].exercise, "main") : null,
  ); // exactly as typed
  const [add, setAdd] = useState(init.add);
  const [limit, setLimit] = useState(7.5);
  const [plan, setPlan] = useState<Scheme[]>(init.plan);
  // RPEs typed in by the coach; anything else follows the RPE chart.
  const [ownRpe, setOwnRpe] = useState<(number | null)[]>(init.rpe);
  const [saving, setSaving] = useState(false);

  const loads = weekLoads(finish ?? 0, add, n);
  const valid = finish != null && loads[0] > 0 && plan.every((s) => s.sets > 0 && s.reps > 0);
  const suggestions = useMemo(
    () => (valid ? suggest(plan[0], loads, limit) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan[0].sets, plan[0].reps, finish, add, limit, logs, history, valid],
  );

  // The RPE shown and saved for a week. If the coach's written opening RPE
  // differs from the chart's, that difference fades out by the last week.
  const written = readWeek(opening, weeks[0].max);
  const shift =
    written.scheme && written.kg && written.rpe != null && written.scheme.reps === plan[0].reps
      ? Number(written.rpe) - rpeOf(written.scheme.reps, written.kg, 0)
      : 0;
  const estimate = (i: number, kg: number) =>
    Math.min(10, Math.max(0, Math.round((rpeOf(plan[i].reps, kg, i) + shift * (1 - i / (n - 1))) * 2) / 2));
  const rpeFor = (i: number): number => ownRpe[i] ?? estimate(i, loads[i]);

  const clearRpes = () => setOwnRpe(weeks.map(() => null));
  const acwr = valid ? weeks.map((_, i) => acwrIn(plan, loads, i)) : weeks.map(() => null);
  // After the opening week, which is as the coach wrote it.
  const withinAcwr = (path: Scheme[], at: number[]) => path.every((_, i) => i === 0 || (acwrIn(path, at, i) ?? 0) <= ACWR_LIMIT);
  // The best weeks for each load option; options with none aren't offered.
  const loadOptions = useMemo(
    () =>
      LOAD_STEPS.map((a) => {
        const at = weekLoads(finish ?? 0, a, n);
        const usable = finish != null && at[0] > 0 && plan[0].sets > 0 && plan[0].reps > 0;
        return { add: a, from: usable ? at[0] : 0, best: usable ? suggest(plan[0], at, limit)[0] : undefined };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan[0].sets, plan[0].reps, finish, limit, logs, history],
  );
  // A swap mustn't push any week over the ACWR limit (or further over it).
  const swapAllowed = (path: Scheme[]) =>
    path.every((_, i) => {
      const v = acwrIn(path, loads, i);
      return i === 0 || v == null || v <= ACWR_LIMIT || v <= (acwr[i] ?? 0);
    });

  const setScheme = (week: number, patch: Partial<Scheme>) => {
    const next = plan.map((s, i) => (i === week ? { ...s, ...patch } : s));
    if (week === 0 && next[0].sets > 0 && next[0].reps > 0 && valid) setPlan(suggest(next[0], loads, limit)[0] ?? next);
    else setPlan(next);
    setOwnRpe((r) => r.map((v, i) => (week === 0 || i === week ? null : v)));
  };
  const count = (v: string, most: number) => Math.min(most, Math.max(0, Math.round(Number(v)) || 0));

  const first = weeks[0].weekNumber;
  const last = weeks[n - 1].weekNumber;
  // The opening week is only rewritten if it was changed here.
  const openingUnchanged =
    written.scheme != null && sameScheme(written.scheme, plan[0]) && written.kg === loads[0] && written.rpe != null && Number(written.rpe) === rpeFor(0);
  const patches = () =>
    weeks
      .map((w, i) => ({
        exerciseId: w.exercise.id,
        weekNumber: w.weekNumber,
        patch: weekPatch(opening, weeks[0].max, plan[i], loads[i], rpeFor(i), w.max!, i === n - 1 ? finishPct : null),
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
          Week {last} finish
          <input
            type="number"
            step={0.5}
            aria-label="Finishing %"
            value={finishPct ?? (finish ? Math.round((finish / weeks[n - 1].max!) * 1000) / 10 : "")}
            onChange={(e) => {
              const pct = e.target.value === "" ? null : Number(e.target.value);
              setFinishPct(pct);
              setFinish(pct == null ? null : roundToPlate((pct / 100) * weeks[n - 1].max!));
              clearRpes();
            }}
          />
          %
          <input
            type="number"
            step={2.5}
            aria-label="Finishing kg"
            value={finish ?? ""}
            onChange={(e) => {
              setFinishPct(null);
              setFinish(e.target.value === "" ? null : Number(e.target.value));
              clearRpes();
            }}
            onBlur={() => finish != null && setFinish(roundToPlate(finish))}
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
        {loadOptions.map(({ add: a, from, best }) => {
          if (from > 0 && !best) return null;
          return (
            <button
              key={a}
              type="button"
              className={a === add ? "active" : ""}
              disabled={!from}
              onClick={() => {
                setAdd(a);
                if (best && !topSetsOnly && !withinAcwr(plan, weekLoads(finish!, a, n))) setPlan(best);
                clearRpes();
              }}
            >
              +{a} kg
              <small>{from ? `from ${from} kg` : "—"}</small>
              {from > 0 && plan[0].reps > 0 && <small>RPE {estimate(0, from)}</small>}
            </button>
          );
        })}
      </div>

      {!topSetsOnly && suggestions.length > 0 && (
        <>
          <div className="progression-label">Suggested weeks</div>
          <div className="progression-suggestions">
            {suggestions.map((p) => {
              const from = rpeFor(0);
              const to = rpeOf(p[n - 1].reps, loads[n - 1], n - 1);
              return (
                <button
                  key={p.map(text).join()}
                  type="button"
                  className={p.every((s, i) => sameScheme(s, plan[i])) ? "active" : ""}
                  onClick={() => {
                    setPlan(p);
                    clearRpes();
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

      {!topSetsOnly && valid && suggestions.length === 0 && (
        <p className="progression-none">No options within an ACWR of {ACWR_LIMIT} from this week.</p>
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
              <th>ACWR</th>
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
                  <td>{valid ? `${i === n - 1 && finishPct != null ? finishPct : Math.round((loads[i] / w.max!) * 1000) / 10}%` : "—"}</td>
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
                  <td className={acwr[i] != null && acwr[i]! > ACWR_LIMIT ? "over" : ""}>{acwr[i]?.toFixed(2) ?? "—"}</td>
                  <td className="progression-swaps">
                    {valid &&
                      !topSetsOnly &&
                      swapOptions(plan, i, loads, rpeOf, limit, swapAllowed).map((s) => (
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
