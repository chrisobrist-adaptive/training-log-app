import { Fragment, useEffect, useImperativeHandle, useState, type Ref } from "react";
import type { Week, TrainingDay, Exercise, LoggedSet } from "../lib/types";
import ExerciseHistoryModal from "./ExerciseHistoryModal";
import { clearRestTimerStorage } from "./RestTimer";
import type { RpeChartLog } from "../lib/rpeChart";

// RECONSTRUCTED 2026-10-05 from the live production bundle (minified
// identifier `sq`), together with the new "view exercise history" feature
// described below. This is the FIRST time this file has been recovered —
// previously only its prop signature was known (see BACKUP_STATUS.md). The
// translation is 1:1 from the minified source; the lift-color map, summary
// text builders (tq/nq/rq/iq/aq), the individual set-row component (cq),
// and a handful of small helpers (BK, WK/GK/KK, LK/RK, qK, VK) are NOT
// reproduced here yet — they're imported from sibling files below using my
// best-guess names/locations, none of which are independently confirmed.
// Treat this file as the clearest record of SessionPlayer's current
// behavior, not as something known to compile as-is.
import { liftColors } from "../lib/liftColors";
import type { OneRms } from "../lib/exerciseDefaults";
import {
  backdownSummary,
  allSetsLogged,
  setSummaryText,
  loggedRpeSummary,
  topSetTarget,
} from "../lib/sessionPlayerHelpers";
import TargetIcon from "./TargetIcon";
import LastTime from "./LastTime";
import PrBadge from "./PrBadge";
import { fetchExercisePast, findPrs, type PastSet } from "../lib/personalRecords";
import { supersetRuns } from "../lib/supersets";
import SetRow from "./SetRow";
import VelocitySection from "./VelocitySection";
import VbtCheckCard from "./VbtCheckCard";
import type { Block, VbtCheck } from "../lib/types";
import { phaseFor, topSets } from "../lib/vbt";

// VBT autoregulation for this athlete (null when the coach hasn't switched
// it on): the block (its phase per lift), and this week's saved checks.
export interface SessionVbt {
  athleteId: string;
  block: Block | null;
  checks: VbtCheck[];
  onSave: (exercise: Exercise, patch: Partial<VbtCheck>) => void;
}

function stationKey(dayId: string) {
  return `log-station:${dayId}`;
}
function extraSetsKey(dayId: string) {
  return `log-extra-sets:${dayId}`;
}
function clearSessionLocalStorage(dayId: string) {
  clearRestTimerStorage(dayId);
  try {
    localStorage.removeItem(stationKey(dayId));
    localStorage.removeItem(extraSetsKey(dayId));
  } catch {
    // ignore
  }
}

interface SessionPlayerProps {
  // Still passed (the page header shows week/day now) — kept so callers
  // don't change shape.
  week: Week;
  day: TrainingDay;
  exercises: Exercise[];
  loggedSets: LoggedSet[];
  oneRms: OneRms;
  onSaveSet: (exerciseId: string, setNumber: number, patch: Partial<LoggedSet>) => void;
  onRemoveSet: (exerciseId: string, setNumber: number) => void;
  onSaveNotes: (exerciseId: string, patch: Partial<Exercise>) => void;
  onEnd: () => void;
  onExit?: () => void;
  weekdayStrip?: React.ReactNode;
  // Called when a set is marked completed — the Training page starts the
  // default rest on its header RestTimer.
  onSetCompleted?: () => void;
  // Athlete's RPE chart — suggests weights for reps @ RPE sets with no load.
  rpeChartLogs?: RpeChartLog[] | null;
  // Fires whenever the player switches between the session preview (true)
  // and a single exercise (false) — the Training page hides its calendar
  // while an exercise is open.
  onViewChange?: (preview: boolean) => void;
  // Open on the session preview even if sets are already logged (the
  // athlete picked this day themselves, rather than reopening the app).
  startOnPreview?: boolean;
  vbt?: SessionVbt | null;
  // Open straight into the session (from "Start session" on Today).
  startInSession?: boolean;
  // For "last time" on each exercise.
  athleteId?: string;
  ref?: Ref<SessionPlayerHandle>;
}

export interface SessionPlayerHandle {
  showPreview: () => void;
}

export default function SessionPlayer({
  week,
  day,
  exercises,
  loggedSets,
  oneRms,
  onSaveSet,
  onRemoveSet,
  onSaveNotes,
  onEnd,
  onExit,
  weekdayStrip,
  onSetCompleted,
  rpeChartLogs,
  onViewChange,
  startOnPreview = false,
  vbt = null,
  startInSession = false,
  athleteId,
  ref,
}: SessionPlayerProps) {
  const [stationIndex, setStationIndex] = useState(() => {
    try {
      const n = Number(localStorage.getItem(stationKey(day.id)));
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  });
  const [extraSetsByExercise, setExtraSetsByExercise] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(extraSetsKey(day.id));
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  // true = showing the pre-session "session preview" list; false = the
  // single-exercise "station view". Starts on the preview list if the day
  // was picked by the athlete or nothing has been logged for it yet;
  // otherwise (app reopened mid-session) resumes the exercise.
  const [showPreview, setShowPreview] = useState(() => {
    if (startInSession) return false;
    if (startOnPreview) return true;
    const idsInDay = new Set(exercises.map((e) => e.id));
    return !loggedSets.some(
      (s) => idsInDay.has(s.exercise_id) && (s.weight != null || s.reps != null || s.rpe != null),
    );
  });

  useImperativeHandle(ref, () => ({ showPreview: () => setShowPreview(true) }), []);
  useEffect(() => {
    onViewChange?.(showPreview);
  }, [showPreview]);

  // Which exercise's history modal is currently open, if any.
  const [historyFor, setHistoryFor] = useState<{ id: string; name?: string } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(stationKey(day.id), String(stationIndex));
    } catch {
      // ignore
    }
  }, [stationIndex, day.id]);
  useEffect(() => {
    try {
      localStorage.setItem(extraSetsKey(day.id), JSON.stringify(extraSetsByExercise));
    } catch {
      // ignore
    }
  }, [extraSetsByExercise, day.id]);


  const endSession = () => {
    clearSessionLocalStorage(day.id);
    onEnd();
  };

  const clampedIndex = Math.min(stationIndex, Math.max(exercises.length - 1, 0));
  const exercise = exercises[clampedIndex];
  // Each station is one exercise, or all the exercises of a superset.
  const stations = supersetRuns(exercises);

  // Earlier sets of the open exercise(s), for "last" and PRs.
  const [pastByExercise, setPastByExercise] = useState<Record<string, PastSet[]>>({});
  const openExercises = showPreview || !exercise ? [] : (stations.find((st) => st.includes(exercise)) ?? []);
  const openKey = openExercises.map((e) => `${e.id}:${e.exercise_inventory_id}`).join("|");
  useEffect(() => {
    if (!athleteId) return;
    let cancelled = false;
    for (const e of openExercises) {
      if (!e.exercise_inventory_id) continue;
      fetchExercisePast(athleteId, e.exercise_inventory_id, e.id).then((past) => {
        if (!cancelled && past) setPastByExercise((prev) => ({ ...prev, [e.id]: past }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [athleteId, openKey]);

  // Week/day and the rest timer live in the Training page header now; this
  // only keeps the optional back button.
  const header = onExit ? (
    <div className="log-header">
      <button type="button" className="log-back-btn" onClick={onExit} title="Back to sessions" aria-label="Back to sessions">
        ←
      </button>
    </div>
  ) : null;

  if (!exercise) {
    return (
      <div>
        {header}
        {weekdayStrip}
        <p className="muted" style={{ marginTop: "1rem" }}>
          Nothing programmed for this session.
        </p>
      </div>
    );
  }

  // --- Session preview: the pre-session list of every exercise in the day ---
  if (showPreview) {
    const hasAnyLogged = exercises.some((e) =>
      loggedSets.some((s) => s.exercise_id === e.id && (s.weight != null || s.reps != null || s.rpe != null)),
    );
    return (
      <div>
        {header}
        {weekdayStrip}
        <div className="log-preview-list">
          {stations.map((station) => {
            const rows = station.map((e) => {
            const idx = exercises.indexOf(e);
            const color = e.exercise_inventory ? liftColors[e.exercise_inventory.lift] : "#9a9a9e";
            const loggedRpe = loggedRpeSummary(e, loggedSets);
            // Tapping anywhere on the row jumps straight to that exercise in
            // the station view (an alternative to "Start session"); tapping
            // the exercise name itself still opens its history instead.
            const openExercise = () => {
              setStationIndex(idx);
              setShowPreview(false);
            };
            return (
              <div
                key={e.id}
                className="log-preview-row log-preview-row-clickable"
                style={{ borderLeft: `3px solid ${color}` }}
                role="button"
                tabIndex={0}
                onClick={openExercise}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    openExercise();
                  }
                }}
              >
                <div className="log-preview-row-text">
                  <strong
                    style={e.exercise_inventory_id ? { cursor: "pointer", alignSelf: "flex-start" } : { alignSelf: "flex-start" }}
                    onClick={
                      e.exercise_inventory_id
                        ? (ev) => {
                            ev.stopPropagation();
                            setHistoryFor({ id: e.exercise_inventory_id!, name: e.exercise_inventory?.exercise_name });
                          }
                        : undefined
                    }
                  >
                    {e.exercise_inventory?.exercise_name ?? "Not set yet"}
                  </strong>
                  <span className="muted">{setSummaryText(e, oneRms)}</span>
                  {loggedRpe && <span style={{ color: "var(--good)", fontSize: "0.8rem" }}>Logged RPE: {loggedRpe}</span>}
                </div>
                {allSetsLogged(e, loggedSets) && (
                  <span className="log-head-check done" title="All sets logged">
                    ✓
                  </span>
                )}
              </div>
            );
            });
            if (station.length === 1) return rows[0];
            return (
              <div key={`superset-${station[0].id}`} className="log-superset-group">
                <div className="superset-label">Superset</div>
                {rows}
              </div>
            );
          })}
        </div>
        <button type="button" className="log-end-btn" onClick={() => setShowPreview(false)}>
          {hasAnyLogged ? "Resume session →" : "Start session →"}
        </button>
        {historyFor && (
          <ExerciseHistoryModal
            exerciseInventoryId={historyFor.id}
            exerciseName={historyFor.name}
            onClose={() => setHistoryFor(null)}
          />
        )}
      </div>
    );
  }

  // --- Station view: one exercise (or one superset) at a time ---
  const stationPos = stations.findIndex((st) => st.includes(exercise));
  const station = stations[stationPos];
  const isLastStation = stationPos === stations.length - 1;
  const goToStation = (pos: number) => setStationIndex(exercises.indexOf(stations[pos][0]));

  // In a superset, rest only starts once every exercise in it has that
  // set number done (or doesn't have that many sets).
  const roundFinished = (completed: Exercise, setNumber: number) =>
    station.every((other) => {
      if (other.id === completed.id) return true;
      const mainSets = other.ascending_sets?.length || (other.prescribed_sets ?? 1);
      if (setNumber > mainSets + (other.backdown_sets ?? 0)) return true;
      const row = loggedSets.find((l) => l.exercise_id === other.id && l.set_number === setNumber);
      if (!row || row.status === "pending") return false;
      return row.status === "completed" || row.status === "skipped" || row.rpe != null;
    });

  const renderExercise = (exercise: Exercise) => {
  const existingForExercise = loggedSets.filter((s) => s.exercise_id === exercise.id);
  const highestLoggedSetNumber = existingForExercise.reduce((max, s) => Math.max(max, s.set_number), 0);
  const extraSets = extraSetsByExercise[exercise.id] ?? 0;
  const ascendingSets = exercise.ascending_sets && exercise.ascending_sets.length > 0 ? exercise.ascending_sets : null;
  const mainSetCount = ascendingSets ? ascendingSets.length : exercise.prescribed_sets ?? 1;
  const backdownSetCount = exercise.backdown_sets ?? 0;
  const color = exercise.exercise_inventory ? liftColors[exercise.exercise_inventory.lift] : "#9a9a9e";
  const totalSetCount = mainSetCount + backdownSetCount;
  const allSetNumbers = Array.from(
    { length: Math.max(totalSetCount, highestLoggedSetNumber, 1) + extraSets },
    (_, i) => i + 1,
  );
  const mainRange = allSetNumbers.filter((n) => n <= mainSetCount);
  const backdownRange = allSetNumbers.filter((n) => n > mainSetCount && n <= totalSetCount);
  const overflowRange = allSetNumbers.filter((n) => n > totalSetCount);
  // When there are backdown sets, main/backdown render as two separate
  // tables with overflow attached to backdown; otherwise everything
  // (including overflow "extra" sets) renders in one table.
  const topTableRange = backdownSetCount > 0 ? mainRange : [...mainRange, ...overflowRange];
  const backdownTableRange = backdownSetCount > 0 ? [...backdownRange, ...overflowRange] : [];
  const backdownNote = backdownSummary(exercise);
  const isComplete = allSetsLogged(exercise, loggedSets);
  const top = vbt ? topSets(exercise, oneRms) : null;
  const vbtCheck = vbt?.checks.find((c) => c.exercise_id === exercise.id) ?? null;
  const loadOverride = top && vbtCheck?.decision === "used" && vbtCheck.suggested_load != null ? Number(vbtCheck.suggested_load) : null;
  const overrideFor = (setNumber: number) => (loadOverride != null && top!.setNumbers.includes(setNumber) ? loadOverride : null);
  const target = topSetTarget(exercise, oneRms, loadOverride);
  const vbtChange = loadOverride != null && top ? loadOverride - top.load : null;
  const past = pastByExercise[exercise.id];
  const prs = past ? findPrs(existingForExercise, past) : null;

  return (
    <Fragment key={exercise.id}>
      {exercise.coach_cue?.trim() && (
        <div className="cue-card">
          <div className="cue-label">Cues</div>
          <p className="cue-text">{exercise.coach_cue.trim()}</p>
        </div>
      )}
      {/* Lift colour goes in a CSS variable (not an inline border) so the
          phone layout can drop the stripe when the card runs edge to edge. */}
      <div className="log-exercise-card" style={{ "--lift-color": color } as React.CSSProperties}>
        <div className="log-exercise-head">
          <div
            className="log-avatar"
            style={
              exercise.exercise_inventory
                ? { background: `${color}29`, color, border: `1px solid ${color}66` }
                : { background: "rgba(224, 184, 58, 0.16)", color: "var(--warn)", border: "1px solid var(--warn)" }
            }
          >
            {exercise.exercise_inventory ? exercises.indexOf(exercise) + 1 : "⚠"}
          </div>
          <div className="log-exercise-titles">
            <div className="log-exercise-name">{exercise.exercise_inventory?.exercise_name ?? "Not set yet — check with your coach"}</div>
          </div>
          {isComplete && (
            <div className="log-head-check done" title="All sets logged">
              ✓
            </div>
          )}
          {exercise.exercise_inventory_id && (
            <button
              type="button"
              className="log-history-btn"
              aria-label="Exercise history"
              title="Exercise history"
              onClick={() => setHistoryFor({ id: exercise.exercise_inventory_id!, name: exercise.exercise_inventory?.exercise_name })}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />
              </svg>
            </button>
          )}
        </div>
        {target && (
          <div className="protocol-strip">
            <TargetIcon />
            <b>{target}</b>
            {vbtChange != null && vbtChange !== 0 && (
              <span className={`change-chip${vbtChange < 0 ? " down" : ""}`}>
                {vbtChange > 0 ? "+" : ""}
                {vbtChange}
              </span>
            )}
            <LastTime past={past} />
          </div>
        )}
        {vbt && top && (
          <VbtCheckCard
            key={`vbt-${exercise.id}`}
            exercise={exercise}
            athleteId={vbt.athleteId}
            phase={phaseFor(vbt.block, week, exercise.exercise_inventory?.lift)}
            topLoad={top.load}
            check={vbtCheck}
            onSave={(patch) => vbt.onSave(exercise, patch)}
          />
        )}
        <table className="log-set-table">
          <thead>
            <tr>
              <th>Set</th>
              <th>Kg</th>
              <th>Reps</th>
              <th>RPE</th>
              <th>
                <span className="sr-only">Done</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {[...topTableRange, ...backdownTableRange].map((setNumber) => {
              const isBackdown = backdownSetCount > 0 && setNumber > mainSetCount;
              return (
                <Fragment key={`${exercise.id}-${setNumber}-${overrideFor(setNumber) ?? ""}`}>
                  {isBackdown && setNumber === mainSetCount + 1 && (
                    <tr className="log-sub-row">
                      <td colSpan={5}>
                        <span className="log-set-group-dot backdown" />
                        Backdown{backdownNote ? ` · ${backdownNote}` : ""}
                      </td>
                    </tr>
                  )}
                  <SetRow
                    loadOverride={isBackdown ? null : overrideFor(setNumber)}
                    setNumber={setNumber}
                    exercise={exercise}
                    oneRms={oneRms}
                    isBackdown={setNumber > mainSetCount && setNumber <= totalSetCount}
                    ascendingEntry={!isBackdown && ascendingSets && setNumber <= ascendingSets.length ? ascendingSets[setNumber - 1] : null}
                    existing={existingForExercise.find((s) => s.set_number === setNumber) ?? null}
                    onSave={(patch) => onSaveSet(exercise.id, setNumber, patch)}
                    onSetCompleted={() => {
                      if (roundFinished(exercise, setNumber)) onSetCompleted?.();
                    }}
                    rpeChartLogs={rpeChartLogs}
                  />
                  {prs?.has(setNumber) && <PrBadge kinds={prs.get(setNumber)!} />}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        <div className="log-pill-row">
          <span className="log-pill-spacer" />
          <button type="button" className="log-pill" onClick={() => setExtraSetsByExercise((prev) => ({ ...prev, [exercise.id]: extraSets + 1 }))}>
            + Set
          </button>
          {extraSets > 0 && (
            <button
              type="button"
              className="log-pill"
              onClick={() => {
                const setNumberToRemove = Math.max(totalSetCount, highestLoggedSetNumber, 1) + extraSets;
                setExtraSetsByExercise((prev) => ({ ...prev, [exercise.id]: extraSets - 1 }));
                onRemoveSet(exercise.id, setNumberToRemove);
              }}
            >
              − Set
            </button>
          )}
        </div>
        {/* Velocity goes with VBT: always there when it's on, not at all when off. */}
        {vbt && (
          <VelocitySection key={`velocity-${exercise.id}`} exerciseId={exercise.id} setNumbers={allSetNumbers} loggedSets={loggedSets} onSaveSet={onSaveSet} />
        )}
        <textarea
          key={exercise.id}
          className="log-notes"
          placeholder="Your comment on this exercise…"
          defaultValue={exercise.notes ?? ""}
          onBlur={(e) => onSaveNotes(exercise.id, { notes: e.target.value || null })}
        />
      </div>
    </Fragment>
  );
  };

  return (
    <div>
      {header}
      {weekdayStrip}
      {station.length > 1 ? (
        <div className="log-superset-station">
          <div className="superset-label">Superset</div>
          {station.map(renderExercise)}
        </div>
      ) : (
        renderExercise(exercise)
      )}
      <div className="toolbar" style={{ marginTop: "1rem", flexWrap: "nowrap" }}>
        {stationPos > 0 && (
          <button type="button" className="log-nav-btn" onClick={() => goToStation(stationPos - 1)}>
            ← Previous
          </button>
        )}
        {!isLastStation && (
          <button type="button" className="log-nav-btn primary" onClick={() => goToStation(stationPos + 1)}>
            Next →
          </button>
        )}
      </div>
      {isLastStation && (
        <button type="button" className="log-end-btn" onClick={endSession}>
          End session
        </button>
      )}
      {historyFor && (
        <ExerciseHistoryModal
          exerciseInventoryId={historyFor.id}
          exerciseName={historyFor.name}
          onClose={() => setHistoryFor(null)}
        />
      )}
    </div>
  );
}
