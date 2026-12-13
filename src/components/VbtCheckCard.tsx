import { useEffect, useMemo, useState } from "react";
import type { Exercise, VbtCheck, VbtWarmup } from "../lib/types";
import {
  BASELINE_SESSIONS,
  REQUIRED_WARMUPS,
  capReason,
  fetchVbtHistory,
  suggest,
  validWarmups,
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

// Nothing left to do: every warm-up is in and any load change has been
// answered. A finished check opens collapsed.
function isFinished(check: VbtCheck | null): boolean {
  if (!check || validWarmups(check.warmups ?? []).length < REQUIRED_WARMUPS) return false;
  return check.decision != null || check.outcome === "keep" || check.outcome === "baseline";
}

function padWarmups(saved: VbtWarmup[]): VbtWarmup[] {
  return Array.from({ length: Math.max(REQUIRED_WARMUPS, saved.length) }, (_, i) => saved[i] ?? { weight: null, velocity: null });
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
  const [warmups, setWarmups] = useState<VbtWarmup[]>(() => padWarmups(check?.warmups ?? []));
  const [collapsed, setCollapsed] = useState(() => isFinished(check));

  // The saved check can arrive just after the card first shows.
  const checkLoaded = check != null;
  useEffect(() => {
    if (!check?.warmups?.length || warmups.some((w) => w.weight != null || w.velocity != null)) return;
    setWarmups(padWarmups(check.warmups));
    setCollapsed(isFinished(check));
  }, [checkLoaded]);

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

  const decide = (decision: "used" | "kept" | null) => {
    onSave({ decision, suggested_load: result?.load ?? null, outcome: result?.outcome ?? null, prescribed_load: topLoad, phase: phase.phase });
    if (decision) setCollapsed(true);
  };

  const toggle = () => {
    // Save a box that's still being typed in before it's hidden.
    (document.activeElement as HTMLElement | null)?.blur();
    setCollapsed((c) => !c);
  };

  // One-line result beside the title while collapsed.
  let summary = "";
  if (result?.outcome === "baseline") summary = `Baseline ${Math.min(result.sessions, BASELINE_SESSIONS)} of ${BASELINE_SESSIONS}`;
  else if (result?.outcome === "keep" || (result && check?.decision === "kept")) summary = `Top set ${formatKg(topLoad)}`;
  else if (result) {
    const change = `${formatKg(result.load)} (${result.change > 0 ? "+" : "−"}${Math.abs(result.change)})`;
    summary = check?.decision === "used" ? `Top set ${change}` : `Try ${change}`;
  }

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
    <div className={`vbt-card${collapsed ? " collapsed" : ""}`}>
      <button type="button" className="vbt-head" onClick={toggle} aria-expanded={!collapsed}>
        <span className="vbt-title">VBT check</span>
        <span className="vbt-phase">{collapsed ? summary : phase.phase}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div hidden={collapsed}>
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
    </div>
  );
}
