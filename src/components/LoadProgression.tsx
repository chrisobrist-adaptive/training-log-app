import { useState } from "react";
import type { Exercise } from "../lib/types";
import { roundToPlate, suggestFromChart, type ChartLift, type ChartMode, type RpeChartLog } from "../lib/rpeChart";
import { LOAD_STEPS, loadPatch, loadsBackFrom, readLane, rpeAt, writtenPct, type LoadLane } from "../lib/weeklyProgression";
import type { ProgressionWeek } from "./WeeklyProgression";

// One set of loads across the weeks: the top (or straight) sets, or the
// backoffs. `jump` is null when the loads don't follow an even weekly jump, 0
// when they're left as written. `pct` is the finishing % exactly as typed.
type Lane = { loads: (number | null)[]; jump: number | null; pct: number | null; rpe: (number | null)[] };

const pctText = (kg: number, max: number) => Math.round((kg / max) * 1000) / 10;

// The program builder's load progression panel, for a lift's primary slot in a
// development or competition phase. The coach sets the load to finish on and
// the weeks before it are worked back from there; sets and reps aren't
// touched. Nothing is saved until Apply.
export default function LoadProgression({
  weeks: allWeeks,
  logs,
  onApply,
  onClose,
}: {
  weeks: ProgressionWeek[];
  logs: RpeChartLog[] | null;
  onApply: (patches: { exerciseId: string; weekNumber: number; patch: Partial<Exercise> }[]) => Promise<void>;
  onClose: () => void;
}) {
  const inventory = allWeeks[0].exercise.exercise_inventory;
  const lift = inventory?.lift as ChartLift;
  const mode = (inventory?.rpe_chart_mode ?? "competition") as ChartMode;
  const [count, setCount] = useState(allWeeks.length); // weeks up to the finishing week
  const weeks = allWeeks.slice(0, count);
  const written = (lane: LoadLane) => allWeeks.map((w) => readLane(w.exercise, lane, w.max));
  const hasBackoffs = written("backoff").some((w) => w.scheme != null);

  const initLane = (lane: LoadLane, usualJump: number): Lane => {
    const now = written(lane);
    const kgs = now.map((w) => w.kg);
    const n = kgs.length;
    const rpe = kgs.map(() => null);
    // Loads that already change from week to week are shown as they stand.
    if (kgs.every((k) => k != null) && kgs.some((k) => k !== kgs[0])) {
      const even = kgs[1]! - kgs[0]!;
      const steady = LOAD_STEPS.includes(even) && kgs.every((k, i) => i === 0 || k! - kgs[i - 1]! === even);
      return { loads: kgs, jump: steady ? even : null, pct: writtenPct(allWeeks[n - 1].exercise, lane), rpe };
    }
    const w0 = now[0];
    const start = w0.kg ?? suggestFromChart(logs ?? [], lift, mode, w0.scheme?.reps, w0.rpe, allWeeks[0].max)?.weight ?? null;
    return { loads: start == null ? kgs : loadsBackFrom(start + usualJump * (n - 1), usualJump, n), jump: usualJump, pct: null, rpe };
  };
  const [main, setMain] = useState<Lane>(() => initLane("main", 5));
  const [backoff, setBackoff] = useState<Lane>(() => initLane("backoff", 2.5));
  const [saving, setSaving] = useState(false);

  if (allWeeks.some((w) => !w.max)) {
    return <div className="progression-panel muted">No training max on file for this lift yet — set one for this week.</div>;
  }
  if (allWeeks.length < 2) {
    return <div className="progression-panel muted">No later weeks to fill in. Open this from the block's first week, or add more weeks.</div>;
  }

  const lanes = [
    { key: "main" as const, label: hasBackoffs ? "Top sets" : "Load", lane: main, set: setMain, usual: 5 },
    ...(hasBackoffs ? [{ key: "backoff" as const, label: "Backoff sets", lane: backoff, set: setBackoff, usual: 2.5 }] : []),
  ];
  type LaneView = (typeof lanes)[number];

  const finishMax = weeks[count - 1].max!;
  const spread = (finish: number | null, jump: number, n: number) => (finish == null ? weeks.map(() => null) : loadsBackFrom(finish, jump, n));
  const blank = () => allWeeks.map(() => null);
  const setFinish = ({ lane, set, usual }: LaneView, kg: number | null, pct: number | null) => {
    const jump = lane.jump || usual;
    set({ loads: spread(kg, jump, count), jump, pct, rpe: blank() });
  };
  const setJump = ({ key, lane, set }: LaneView, jump: number) =>
    set(
      jump === 0
        ? { loads: written(key).map((w) => w.kg), jump: 0, pct: null, rpe: blank() }
        : { ...lane, loads: spread(lane.loads[count - 1], jump, count), jump, rpe: blank() },
    );
  const finishIn = (n: number) => {
    for (const { key, lane, set, usual } of lanes) {
      if (lane.jump === 0) continue;
      const jump = lane.jump ?? usual;
      const finish = lane.loads[count - 1] ?? written(key)[n - 1].kg;
      set({ loads: finish == null ? blank() : loadsBackFrom(finish, jump, n), jump, pct: finish === lane.loads[count - 1] ? lane.pct : null, rpe: blank() });
    }
    setCount(n);
  };

  // The athlete's RPE chart, shifted by however much the coach's opening week
  // differs from it (reps don't change, so the same shift fits every week).
  const estimate = (key: LoadLane, reps: number, kg: number, max: number): number => {
    const chart = (r: number, k: number, m: number) => rpeAt(logs ?? [], lift, mode, r, (k / m) * 100);
    const opening = readLane(allWeeks[0].exercise, key, allWeeks[0].max);
    const shift = opening.scheme && opening.kg && opening.rpe != null ? opening.rpe - chart(opening.scheme.reps, opening.kg, allWeeks[0].max!) : 0;
    return Math.min(10, Math.max(0, Math.round((chart(reps, kg, max) + shift) * 2) / 2));
  };
  // An RPE typed here, else the one already written (for a load that isn't
  // changing, until the weeks are worked out afresh), else the estimate.
  const rpeFor = ({ key, lane }: LaneView, i: number): number | null => {
    if (lane.rpe[i] != null) return lane.rpe[i];
    const now = written(key);
    const kg = lane.loads[i];
    const asWritten = lane.jump == null || lane.jump === 0 || weeks.every((_, k) => lane.loads[k] === now[k].kg);
    if (asWritten && kg === now[i].kg && now[i].rpe != null) return now[i].rpe;
    return kg && now[i].scheme ? estimate(key, now[i].scheme!.reps, kg, weeks[i].max!) : now[i].rpe;
  };
  const inWeek = ({ key }: LaneView, i: number) => key === "main" || readLane(weeks[i].exercise, "backoff", weeks[i].max).scheme != null;
  const valid = lanes.every((l) => l.lane.jump === 0 || weeks.every((_, i) => !inWeek(l, i) || (l.lane.loads[i] ?? 0) > 0));

  // Only what changes is saved.
  const patches = () =>
    weeks.flatMap((w, i) => {
      const patch: Partial<Exercise> = {};
      for (const l of lanes) {
        if (l.lane.jump === 0 || !inWeek(l, i)) continue;
        const now = readLane(w.exercise, l.key, w.max);
        const kg = l.lane.loads[i]!;
        const rpe = rpeFor(l, i);
        if (kg === now.kg && rpe === now.rpe) continue;
        Object.assign(patch, loadPatch(w.exercise, l.key, kg, rpe, w.max!, i === count - 1 ? l.lane.pct : null));
      }
      return Object.keys(patch).length > 0 ? [{ exerciseId: w.exercise.id, weekNumber: w.weekNumber, patch }] : [];
    });

  const first = weeks[0].weekNumber;
  const last = weeks[count - 1].weekNumber;

  return (
    <div className="progression-panel">
      <div className="progression-head">
        <h3>Load progression</h3>
        <label>
          Finish in
          <select className="progression-week-select" value={count} onChange={(e) => finishIn(Number(e.target.value))}>
            {allWeeks.slice(1).map((w, i) => (
              <option key={w.weekNumber} value={i + 2}>
                Week {w.weekNumber}
              </option>
            ))}
          </select>
        </label>
      </div>

      {lanes.map((l) => {
        const finish = l.lane.loads[count - 1];
        const reps = readLane(weeks[0].exercise, l.key, weeks[0].max).scheme?.reps;
        const kept = l.lane.jump === 0;
        return (
          <div key={l.key}>
            <div className="progression-lane-head">
              <span className="progression-label">{l.label}</span>
              <label>
                Week {last} finish
                <input
                  type="number"
                  step={0.5}
                  aria-label={`${l.label} finishing %`}
                  value={l.lane.pct ?? (finish ? pctText(finish, finishMax) : "")}
                  onChange={(e) => {
                    const pct = e.target.value === "" ? null : Number(e.target.value);
                    setFinish(l, pct == null ? null : roundToPlate((pct / 100) * finishMax), pct);
                  }}
                />
                %
                <input
                  type="number"
                  step={2.5}
                  aria-label={`${l.label} finishing kg`}
                  value={finish ?? ""}
                  onChange={(e) => setFinish(l, e.target.value === "" ? null : Number(e.target.value), null)}
                />
                kg
              </label>
            </div>
            <div className={`progression-loads${l.key === "backoff" ? " with-keep" : ""}`}>
              {l.key === "backoff" && (
                <button type="button" className={kept ? "active" : ""} onClick={() => setJump(l, 0)}>
                  Keep
                  <small>as written</small>
                </button>
              )}
              {LOAD_STEPS.map((jump) => {
                const from = finish ? loadsBackFrom(finish, jump, count)[0] : 0;
                return (
                  <button key={jump} type="button" className={jump === l.lane.jump ? "active" : ""} disabled={!from} onClick={() => setJump(l, jump)}>
                    +{jump} kg/wk
                    <small>{from ? `from ${from} kg` : "—"}</small>
                    {from > 0 && reps ? <small>RPE {estimate(l.key, reps, from, weeks[0].max!)}</small> : null}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}

      <div className="progression-table-wrap">
        <table className="progression-table">
          <thead>
            <tr>
              <th>Week</th>
              {lanes.flatMap((l) => [
                <th key={`${l.key}-s`}>{l.key === "backoff" ? "Backoffs" : hasBackoffs ? "Top sets" : "Sets × reps"}</th>,
                <th key={`${l.key}-l`}>Load</th>,
                <th key={`${l.key}-p`}>% 1RM</th>,
                <th key={`${l.key}-r`}>RPE</th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {weeks.map((w, i) => (
              <tr key={w.exercise.id}>
                <td>{w.weekNumber}</td>
                {lanes.flatMap((l) => {
                  const { scheme } = readLane(w.exercise, l.key, w.max);
                  const kg = l.lane.loads[i];
                  if (!inWeek(l, i)) return [<td key={l.key} colSpan={4} className="muted">—</td>];
                  return [
                    <td key={`${l.key}-s`}>{scheme ? `${scheme.sets}×${scheme.reps}` : "—"}</td>,
                    <td key={`${l.key}-l`}>
                      <input
                        type="number"
                        step={2.5}
                        className="progression-kg"
                        aria-label={`Week ${w.weekNumber} ${l.label} load`}
                        value={kg ?? ""}
                        onChange={(e) => {
                          const v = e.target.value === "" ? null : Number(e.target.value);
                          l.set({
                            loads: l.lane.loads.map((old, k) => (k === i ? v : old)),
                            jump: null,
                            pct: i === count - 1 ? null : l.lane.pct,
                            rpe: l.lane.rpe.map((old, k) => (k === i ? null : old)),
                          });
                        }}
                      />
                      <span className="muted"> kg</span>
                    </td>,
                    <td key={`${l.key}-p`}>{kg ? `${i === count - 1 && l.lane.pct != null ? l.lane.pct : pctText(kg, w.max!)}%` : "—"}</td>,
                    <td key={`${l.key}-r`}>
                      <input
                        type="number"
                        step={0.5}
                        aria-label={`Week ${w.weekNumber} ${l.label} RPE`}
                        disabled={l.lane.jump === 0}
                        value={rpeFor(l, i) ?? ""}
                        onChange={(e) => {
                          const v = e.target.value === "" ? null : Math.min(10, Math.max(0, Number(e.target.value)));
                          l.set({ ...l.lane, rpe: l.lane.rpe.map((old, k) => (k === i ? v : old)) });
                        }}
                      />
                    </td>,
                  ];
                })}
              </tr>
            ))}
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
