import { useEffect, useMemo, useState } from "react";
import type { Exercise, VbtCheck, VbtWarmup } from "../lib/types";
import {
  BASELINE_SESSIONS,
  REQUIRED_WARMUPS,
  capReason,
  fetchVbtHistory,
  suggest,
  type VbtPhase,
  type VbtPoint,
} from "../lib/vbt";

function parseNumber(raw: string, max: number): number | null {
  const text = raw.trim().replace(",", ".");
  if (text === "") return null;
  const v = Number(text);
  return Number.isFinite(v) && v > 0 && v < max ? Math.round(v * 100) / 100 : null;
}

function numberOrNull(v: unknown): number | null {
  return v == null ? null : Number(v);
}

function formatKg(kg: number): string {
  return `${Number(kg.toFixed(2))} kg`;
}

export default function VbtCheckCard({
  exercise,
  athleteId,
  phase,
  topLoad,
  check,
  onSave,
}: {
  exercise: Exercise;
  athleteId: string;
  phase: VbtPhase;
  topLoad: number;
  check: VbtCheck | null;
  onSave: (patch: Partial<VbtCheck>) => void;
}) {
  const [history, setHistory] = useState<VbtPoint[] | null>(null);
  const [warmups, setWarmups] = useState<VbtWarmup[]>(() => {
    const saved = check?.warmups ?? [];
    return Array.from({ length: Math.max(REQUIRED_WARMUPS, saved.length) }, (_, i) => saved[i] ?? { weight: null, velocity: null });
  });

  useEffect(() => {
    if (!exercise.exercise_inventory_id) return;
    let cancelled = false;
    fetchVbtHistory(athleteId, exercise.exercise_inventory_id, exercise.id).then((points) => {
      if (!cancelled) setHistory(points);
    });
    return () => {
      cancelled = true;
    };
  }, [athleteId, exercise.id, exercise.exercise_inventory_id]);

  const result = useMemo(() => (history ? suggest(history, warmups, topLoad, phase) : null), [history, warmups, topLoad, phase]);

  const commit = (next: VbtWarmup[]) => {
    const r = history ? suggest(history, next, topLoad, phase) : null;
    const changed = r?.load !== numberOrNull(check?.suggested_load) || r?.outcome !== check?.outcome;
    onSave({
      warmups: next,
      prescribed_load: topLoad,
      suggested_load: r?.load ?? null,
      outcome: r?.outcome ?? null,
      phase: phase.phase,
      decision: changed ? null : (check?.decision ?? null),
    });
  };

  const update = (i: number, field: keyof VbtWarmup, raw: string) => {
    const value = parseNumber(raw, field === "weight" ? 1000 : 5);
    if ((warmups[i]?.[field] ?? null) === value) return;
    const next = warmups.map((w, j) => (j === i ? { ...w, [field]: value } : w));
    setWarmups(next);
    commit(next);
  };

  const decide = (decision: "used" | "kept" | null) =>
    onSave({ decision, suggested_load: result?.load ?? null, outcome: result?.outcome ?? null, prescribed_load: topLoad, phase: phase.phase });

  let body: React.ReactNode = null;
  if (result?.outcome === "baseline") {
    body = (
      <div className="vbt-result">
        <div className="vbt-result-main muted">Building your baseline</div>
        <div className="vbt-result-sub">
          {Math.min(result.sessions, BASELINE_SESSIONS)} of {BASELINE_SESSIONS} sessions
        </div>
      </div>
    );
  } else if (result?.outcome === "keep") {
    body = (
      <div className="vbt-result">
        <div className="vbt-result-main">Keep {formatKg(topLoad)}</div>
        <div className="vbt-result-sub">{result.fastButCapped ? `Moving well · ${capReason(phase)}` : "Moving as usual"}</div>
      </div>
    );
  } else if (result) {
    const up = result.outcome === "increase";
    const decided = check?.decision && numberOrNull(check.suggested_load) === result.load ? check.decision : null;
    body = (
      <div className={`vbt-result ${up ? "up" : "down"}`}>
        <div className="vbt-result-main">
          {decided === "kept" ? (
            <>Top set {formatKg(topLoad)}</>
          ) : (
            <>
              {decided === "used" ? "Top set" : "Try"} {formatKg(result.load)}{" "}
              <span className="vbt-change">
                ({up ? "+" : "−"}
                {Math.abs(result.change)})
              </span>
            </>
          )}
        </div>
        <div className="vbt-result-sub">
          {up ? "Faster than usual" : "Slower than usual"}
          {result.checkIn && " · check in with your coach"}
        </div>
        {decided ? (
          <div className="vbt-decided">
            <span>{decided === "used" ? "Suggestion used" : "Kept the prescribed load"}</span>
            <button type="button" className="vbt-link" onClick={() => decide(null)}>
              Change
            </button>
          </div>
        ) : (
          <div className="vbt-actions">
            <button type="button" className="vbt-use" onClick={() => decide("used")}>
              Use {formatKg(result.load)}
            </button>
            <button type="button" className="vbt-keep" onClick={() => decide("kept")}>
              Keep {formatKg(topLoad)}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="vbt-card">
      <div className="vbt-head">
        <span className="vbt-title">VBT check</span>
        {phase.phase && <span className="vbt-phase">{phase.phase}</span>}
      </div>
      <table className="log-set-table vbt-table">
        <thead>
          <tr>
            <th>Warm-up</th>
            <th>Load (kg)</th>
            <th>Best rep (m/s)</th>
          </tr>
        </thead>
        <tbody>
          {warmups.map((w, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              {(["weight", "velocity"] as const).map((field) => (
                <td key={field}>
                  <input
                    key={`${field}-${w[field] ?? ""}`}
                    className="log-cell-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="—"
                    aria-label={`Warm-up ${i + 1} ${field === "weight" ? "load" : "velocity"}`}
                    defaultValue={w[field] != null ? String(w[field]) : ""}
                    onBlur={(e) => update(i, field, e.target.value)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {body}
    </div>
  );
}
