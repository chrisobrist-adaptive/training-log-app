// Reconstructed 2026-10-11 from the live production bundle
// (dist-fix4/assets/index-1dbc1082.js), minified identifier `yK`
// (byte offset 860411), together with its small module-level
// dependencies `pK`, `mK`, `dK`-adjacent helpers `hK`/`gK`/`_K`/`vK`
// (all inlined/renamed below) found nearby in the bundle. This is BY
// FAR the largest and most complex page in the app — the coach's
// program editor for one training block — and this translation is
// deliberately 1:1 from the minified source, including a couple of
// behaviors that look like they could be "cleaned up" but are kept
// exactly as shipped (called out inline below) since changing them
// isn't this reconstruction's job.
//
// Three things worth understanding before touching this file:
//
// 1. DEBOUNCED AUTOSAVE WITH RETRY. Every per-exercise field edit
//    (`updateExerciseField`, minified `Ee`) updates local state
//    immediately (so typing feels instant), merges the changed
//    columns into `pendingPatchesRef` (minified `P`), and resets a
//    600ms debounce timer (`debounceTimersRef`, minified `F`) for that
//    exercise id. When the timer fires, the patch is handed to a
//    sequential flush queue (`flushQueueRef` + `flushChainRef`,
//    minified `I`/`L`) so saves for different exercises never race
//    each other. `flushOne` (minified `ne`) retries a failed save up
//    to 3 times (500ms × attempt backoff) before alerting the coach
//    and forcing a full reload as a recovery path. An unmount effect
//    flushes every still-pending patch immediately so a quick edit
//    right before navigating away isn't lost.
//
// 2. WEEK REORDERING VIA A TEMPORARY NEGATIVE NUMBER. `weeks` has a
//    `unique(block_id, week_number)` constraint (inferred from this
//    code, not confirmed in the schema directly), so swapping two
//    weeks' `week_number` can't be done by writing the new values
//    straight across — the second write would collide with the first
//    week's still-unchanged number. `reorderWeek` (minified `de`)
//    works around it with three sequential writes: the moving week's
//    number goes negative (guaranteed not to collide with anything),
//    then the other week takes the moving week's original number,
//    then the moving week takes the other week's original number.
//
// 3. TWO DIFFERENT "COMES OUT TO" PREVIEW TEXT GENERATORS, LOCAL TO
//    THIS FILE. `prescribedSetPreview`/`backdownSetPreview` (minified
//    `_K`/`vK`) are NOT the same functions as AthleteDetail's
//    `plannedSetSummary` (`sessionPlayerHelpers.ts`) — confirmed two
//    separate functions in the bundle, not two callers of one. They
//    share the underlying weight-resolution logic in
//    `exerciseDefaults.ts` (`prescribedWeight`/`backdownWeight`) but
//    format their own text and warning condition here.
//
// One confirmed-exact asymmetry kept as-is, not "fixed": `loadAll`
// (minified `R`) resolves the athlete id for `fetchPlannedWeeklyMetrics`
// from the BLOCK's own `athlete_id` first, falling back to the route
// param — but `refreshPlannedMetrics` (minified `te`, called after a
// quick per-exercise save) uses the route param directly, with no
// fallback logic at all. In practice these are almost always the same
// value, so this has never been reported as a bug.
//
// Another confirmed-exact oddity: `updateDay` (minified `Se`) does NOT
// await its error-path reload (`R()` is called but not awaited) while
// every other mutating handler in this file does. Preserved as-is.

import { useEffect, useRef, useState, type RefObject } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { supabase } from "../../lib/supabaseClient";
import { fetchPlannedWeeklyMetrics, fetchRpeChartLogs, fetchWeekOneRms } from "../../lib/queries";
import { suggestFromChart, type RpeChartLog } from "../../lib/rpeChart";
import { ascendingWeight, prescribedWeight, backdownWeight, prescribedReps, backdownReps } from "../../lib/exerciseDefaults";
import type {
  Block,
  Week,
  TrainingDay,
  Exercise,
  ExerciseInventory,
  WeeklyMetrics,
  WeekEffective1Rm,
  AscendingSetEntry,
} from "../../lib/types";
import ExerciseInventoryPicker from "../../components/ExerciseInventoryPicker";
import PlannedMetricsTable from "../../components/PlannedMetricsTable";
import WeeklyProgression, { type ProgressionWeek } from "../../components/WeeklyProgression";
import LoadProgression from "../../components/LoadProgression";
import { isInSlot, plannedVolume, primarySlot, type SlotExercise, type VolumeWeek } from "../../lib/weeklyProgression";
import { joinWithNext, leaveSuperset, supersetRuns } from "../../lib/supersets";
import { blockStartMonday } from "../../lib/blockCalendar";

// The three lifts that carry a per-week training max (override on
// `weeks.{lift}_1rm`, inherited/effective value from the
// `week_effective_1rm` view) — "accessory" deliberately has no row
// here, matching the minified `mK` array.
const BLOCK_PHASES = ["Transition", "Preparatory", "Development", "Competition"] as const;
const PHASE_LIFTS = [
  { lift: "squat", label: "Squat" },
  { lift: "bench", label: "Bench" },
  { lift: "deadlift", label: "Deadlift" },
] as const;

const TM_LIFTS: { lift: "squat" | "bench" | "deadlift"; label: string }[] = [
  { lift: "squat", label: "Squat" },
  { lift: "bench", label: "Bench" },
  { lift: "deadlift", label: "Deadlift" },
];

// Which `weeks` column a training-max override lives in, by lift key.
const LIFT_TM_COLUMN: Record<string, "squat_1rm" | "bench_1rm" | "deadlift_1rm"> = {
  squat: "squat_1rm",
  bench: "bench_1rm",
  deadlift: "deadlift_1rm",
};

// Human labels for the create-new-exercise-inventory error message
// (minified `pK`) — includes "accessory", unlike TM_LIFTS.
const LIFT_LABELS: Record<string, string> = {
  squat: "Squat",
  bench: "Bench",
  deadlift: "Deadlift",
  accessory: "Accessory",
};

function nextOrderIndex(items: { order_index: number }[]): number {
  return items.length === 0 ? 0 : Math.max(...items.map((i) => i.order_index)) + 1;
}

function overrideTm(week: Week | null, lift: string): number | null {
  if (!week) return null;
  return lift === "squat" ? week.squat_1rm : lift === "bench" ? week.bench_1rm : week.deadlift_1rm;
}

function inheritedTm(effective: WeekEffective1Rm | null, lift: string): number | null {
  if (!effective) return null;
  return lift === "squat" ? effective.squat_1rm : lift === "bench" ? effective.bench_1rm : effective.deadlift_1rm;
}

// "COMES OUT TO" preview for the prescribed (top) sets row. Null means
// render nothing: no exercise picked yet, ascending sets are in use
// instead (they override this entirely), or neither a fixed load nor
// a %1RM has been entered. A non-null return starting with "No
// training max" is a warning, not a preview, and is styled
// differently by the caller.
function prescribedSetPreview(exercise: Exercise, oneRm: WeekEffective1Rm | null): string | null {
  if (!exercise.exercise_inventory) return null;
  if (exercise.ascending_sets != null && exercise.ascending_sets.length > 0) return null;
  if (exercise.prescribed_load_fixed == null && exercise.prescribed_load_pct == null) return null;
  const lift = exercise.exercise_inventory.lift;
  const resolvedOneRm =
    lift === "squat" ? oneRm?.squat_1rm : lift === "bench" ? oneRm?.bench_1rm : lift === "deadlift" ? oneRm?.deadlift_1rm : null;
  if (exercise.prescribed_load_fixed == null && exercise.prescribed_load_pct != null && lift !== "accessory" && resolvedOneRm == null) {
    return "No training max on file for this lift yet — set one for this week.";
  }
  const weight = prescribedWeight(exercise, oneRm);
  const reps = exercise.prescribed_reps?.trim() || "—";
  const sets = exercise.prescribed_sets ?? "—";
  const weightText = weight == null ? "—" : `${weight} kg`;
  const pctSuffix =
    exercise.prescribed_load_fixed == null && exercise.prescribed_load_pct != null ? ` (${exercise.prescribed_load_pct}% CM)` : "";
  return `${exercise.exercise_inventory.exercise_name}  ${weightText} × ${reps} × ${sets}${pctSuffix}`;
}

// Same idea for the backdown sets sub-row.
function backdownSetPreview(exercise: Exercise, oneRm: WeekEffective1Rm | null): string | null {
  if (!exercise.exercise_inventory) return null;
  if (exercise.backdown_sets == null || exercise.backdown_sets <= 0) return null;
  if (exercise.backdown_load_fixed == null && exercise.backdown_load_pct == null) return null;
  const lift = exercise.exercise_inventory.lift;
  const resolvedOneRm =
    lift === "squat" ? oneRm?.squat_1rm : lift === "bench" ? oneRm?.bench_1rm : lift === "deadlift" ? oneRm?.deadlift_1rm : null;
  if (exercise.backdown_load_fixed == null && exercise.backdown_load_pct != null && lift !== "accessory" && resolvedOneRm == null) {
    return "No training max on file for this lift yet — set one for this week.";
  }
  const weight = backdownWeight(exercise, oneRm);
  const reps = exercise.backdown_reps?.trim() || "—";
  const sets = exercise.backdown_sets ?? "—";
  const pctSuffix =
    exercise.backdown_load_fixed == null && exercise.backdown_load_pct != null ? ` (${exercise.backdown_load_pct}% CM)` : "";
  return `Backdown  ${weight == null ? "—" : `${weight} kg`} × ${reps} × ${sets}${pctSuffix}`;
}

// The full set of fields copied when a week or a day is duplicated —
// every prescribable/backdown/ascending column on `exercises`, never
// the id or the logged/actual columns.
function copyableExerciseFields(ex: Exercise) {
  return {
    order_index: ex.order_index,
    exercise_inventory_id: ex.exercise_inventory_id,
    prescribed_sets: ex.prescribed_sets,
    prescribed_reps: ex.prescribed_reps,
    prescribed_load_pct: ex.prescribed_load_pct,
    prescribed_load_fixed: ex.prescribed_load_fixed,
    prescribed_rpe: ex.prescribed_rpe,
    prescribed_rir: ex.prescribed_rir,
    backdown_sets: ex.backdown_sets,
    backdown_reps: ex.backdown_reps,
    backdown_load_pct: ex.backdown_load_pct,
    backdown_load_fixed: ex.backdown_load_fixed,
    backdown_rpe: ex.backdown_rpe,
    backdown_rir: ex.backdown_rir,
    ascending_sets: ex.ascending_sets,
    superset_group: ex.superset_group,
    coach_cue: ex.coach_cue,
  };
}

// Sizes a textarea to its content (the athlete-cue box grows as you type).
function autoGrow(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}

// Mondays a deployed block can be moved to: from 4 weeks before this week
// (or its current start, if earlier) to 8 weeks after its current start.
function startWeekOptions(deployedAt: string): Date[] {
  const current = blockStartMonday(deployedAt);
  const thisWeek = blockStartMonday(new Date(Date.now() - 6 * 86400000).toISOString());
  const first = new Date(Math.min(current.getTime(), thisWeek.getTime()));
  first.setDate(first.getDate() - 28);
  const last = new Date(current);
  last.setDate(last.getDate() + 56);
  const out: Date[] = [];
  for (const d = new Date(first); d <= last; d.setDate(d.getDate() + 7)) out.push(new Date(d));
  return out;
}

const panelOffset = (scroller: HTMLElement, panel: HTMLElement) =>
  panel.getBoundingClientRect().left - scroller.getBoundingClientRect().left;

// The highlighted tab follows whichever week is in view, and picking a tab
// scrolls to that week without moving up or down the page. It keeps its own
// state so scrolling never redraws the weeks themselves, which would stutter.
function WeekTabs({
  weeks,
  scrollRef,
  weekToShowRef,
}: {
  weeks: Week[];
  scrollRef: RefObject<HTMLDivElement | null>;
  weekToShowRef: RefObject<string | null>;
}) {
  const [inViewId, setInViewId] = useState<string | null>(null);

  const showWeek = (weekId: string) => {
    const scroller = scrollRef.current;
    const panel = scroller?.querySelector<HTMLElement>(`[data-week="${weekId}"]`);
    if (!scroller || !panel) return false;
    scroller.scrollBy({ left: panelOffset(scroller, panel), behavior: "smooth" });
    return true;
  };

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const follow = () => {
      frame = 0;
      const panels = [...scroller.querySelectorAll<HTMLElement>("[data-week]")];
      if (panels.length === 0) return;
      const distance = (p: HTMLElement) => Math.abs(panelOffset(scroller, p));
      setInViewId(panels.reduce((a, b) => (distance(b) < distance(a) ? b : a)).dataset.week ?? null);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(follow);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // A week that was just added, copied or moved is scrolled into view.
    if (weekToShowRef.current && showWeek(weekToShowRef.current)) weekToShowRef.current = null;
    else follow();
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weeks]);

  return (
    <div className="week-tabs builder-week-tabs">
      {weeks.map((w) => (
        <button key={w.id} className={inViewId === w.id ? "active" : ""} onClick={() => showWeek(w.id)} type="button">
          Week {w.week_number}
          {w.is_deload && <span className="week-tab-deload"> · Deload</span>}
        </button>
      ))}
    </div>
  );
}

export default function BlockBuilder() {
  const { athleteId, blockId } = useParams<{ athleteId: string; blockId: string }>();
  const navigate = useNavigate();

  const [block, setBlock] = useState<Block | null>(null);
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [trainingDays, setTrainingDays] = useState<TrainingDay[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [inventory, setInventory] = useState<ExerciseInventory[]>([]);
  // Every week the athlete has, in order (earlier blocks feed the ACWR).
  const [plannedMetrics, setPlannedMetrics] = useState<WeeklyMetrics[]>([]);
  const [weekOneRms, setWeekOneRms] = useState<Record<string, WeekEffective1Rm>>({});
  // The athlete's RPE chart, for "reps @ RPE with no load" suggestions.
  const [rpeChartLogs, setRpeChartLogs] = useState<RpeChartLog[] | null>(null);
  useEffect(() => {
    if (athleteId) fetchRpeChartLogs(athleteId).then(setRpeChartLogs);
  }, [athleteId]);
  const [savingTmWeekId, setSavingTmWeekId] = useState<string | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [setMenuExerciseId, setSetMenuExerciseId] = useState<string | null>(null);
  useEffect(() => {
    if (!setMenuExerciseId) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.(".set-type-menu")) setSetMenuExerciseId(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [setMenuExerciseId]);
  const [deletingBlock, setDeletingBlock] = useState(false);
  const [weekActionBusy, setWeekActionBusy] = useState(false);
  const [autoOpenExerciseId, setAutoOpenExerciseId] = useState<string | null>(null);
  const [backdownExerciseIds, setBackdownExerciseIds] = useState<Set<string>>(new Set());
  const [ascendingExerciseIds, setAscendingExerciseIds] = useState<Set<string>>(new Set());
  // Exercises whose "cue for athlete" box is open (toggled by the speech-bubble
  // button at the end of each exercise row; hidden by default to keep the
  // builder uncluttered).
  const [cueOpenExerciseIds, setCueOpenExerciseIds] = useState<Set<string>>(new Set());

  // The exercise whose weekly progression panel is open.
  const [progressionExerciseId, setProgressionExerciseId] = useState<string | null>(null);

  const pendingPatchesRef = useRef<Record<string, Partial<Exercise>>>({});
  const debounceTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const flushQueueRef = useRef<string[]>([]);
  const flushChainRef = useRef<Promise<void>>(Promise.resolve());

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  const refreshPlannedMetrics = async () => {
    if (weeks.length === 0 || !athleteId) return;
    const data = await fetchPlannedWeeklyMetrics(athleteId);
    setPlannedMetrics(data);
  };

  const flushOne = async (exerciseId: string) => {
    const patch = pendingPatchesRef.current[exerciseId];
    if (!patch) return;
    delete pendingPatchesRef.current[exerciseId];
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { error } = await supabase.from("exercises").update(patch).eq("id", exerciseId);
      if (!error) {
        refreshPlannedMetrics();
        return;
      }
      if (attempt < 3) {
        await sleep(500 * attempt);
        continue;
      }
      window.alert(`Couldn't save a change to this exercise after a few tries: ${error.message}`);
      loadAll();
    }
  };

  const enqueueFlush = (exerciseId: string): Promise<void> => {
    if (!flushQueueRef.current.includes(exerciseId)) flushQueueRef.current.push(exerciseId);
    flushChainRef.current = flushChainRef.current.then(async () => {
      while (flushQueueRef.current.length > 0) {
        const nextId = flushQueueRef.current.shift();
        if (nextId) await flushOne(nextId);
      }
    });
    return flushChainRef.current;
  };

  useEffect(
    () => () => {
      Object.values(debounceTimersRef.current).forEach(clearTimeout);
      Object.keys(pendingPatchesRef.current).forEach((id) => enqueueFlush(id));
    },
    [],
  );

  const loadAll = async () => {
    if (!blockId) return;
    const [{ data: blockData }, { data: weeksData }, { data: inventoryData }] = await Promise.all([
      supabase.from("blocks").select("*").eq("id", blockId).single(),
      supabase.from("weeks").select("*").eq("block_id", blockId).order("week_number"),
      supabase.from("exercise_inventory").select("*").order("exercise_name"),
    ]);
    if (blockData) setBlock(blockData);
    setInventory(inventoryData ?? []);
    const weeksList: Week[] = weeksData ?? [];
    setWeeks(weeksList);
    if (weeksList.length === 0) {
      setPlannedMetrics([]);
      setWeekOneRms({});
      setTrainingDays([]);
      setExercises([]);
      return;
    }
    const weekIds = weeksList.map((w) => w.id);
    const effectiveAthleteId = blockData?.athlete_id ?? athleteId;
    const [plannedMetricsData, { data: trainingDaysData }, oneRmsData] = await Promise.all([
      effectiveAthleteId ? fetchPlannedWeeklyMetrics(effectiveAthleteId) : Promise.resolve([]),
      supabase.from("training_days").select("*").in("week_id", weekIds).order("order_index"),
      fetchWeekOneRms(weekIds),
    ]);
    setPlannedMetrics(plannedMetricsData);
    setWeekOneRms(Object.fromEntries(oneRmsData.map((row) => [row.week_id, row])));
    const daysList: TrainingDay[] = trainingDaysData ?? [];
    setTrainingDays(daysList);
    if (daysList.length > 0) {
      const { data: exerciseRows } = await supabase
        .from("exercises")
        .select("*, exercise_inventory(*)")
        .in(
          "training_day_id",
          daysList.map((d) => d.id),
        )
        .order("order_index");
      const exList = (exerciseRows ?? []) as Exercise[];
      setExercises(exList);
      setBackdownExerciseIds(new Set(exList.filter((ex) => ex.backdown_sets != null).map((ex) => ex.id)));
      setAscendingExerciseIds(new Set(exList.filter((ex) => ex.ascending_sets != null && ex.ascending_sets.length > 0).map((ex) => ex.id)));
    } else {
      setExercises([]);
      setBackdownExerciseIds(new Set());
      setAscendingExerciseIds(new Set());
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockId]);

  // The weeks sit side by side in one sideways scroller (see WeekTabs).
  const weeksScrollRef = useRef<HTMLDivElement | null>(null);
  const weekToShowRef = useRef<string | null>(null);

  const dayWeekIds = new Map(trainingDays.map((d) => [d.id, d.week_id]));
  const oneRmFor = (ex: Exercise) => weekOneRms[dayWeekIds.get(ex.training_day_id) ?? ""] ?? null;

  // For a set prescribed as reps @ RPE with no load, what the athlete's RPE
  // chart says — with a "Use" button that fills the load % in. Purely a
  // suggestion: leaving it, or typing a different load, is fine.
  const chartSuggestionLine = (ex: Exercise, which: "main" | "backdown") => {
    const isMain = which === "main";
    if ((isMain ? ex.prescribed_load_pct : ex.backdown_load_pct) != null) return null;
    if ((isMain ? ex.prescribed_load_fixed : ex.backdown_load_fixed) != null) return null;
    const lift = ex.exercise_inventory?.lift;
    const suggestion = suggestFromChart(
      rpeChartLogs,
      lift,
      ex.exercise_inventory?.rpe_chart_mode,
      isMain ? prescribedReps(ex) : backdownReps(ex),
      isMain ? ex.prescribed_rpe : ex.backdown_rpe,
      lift ? inheritedTm(oneRmFor(ex), lift) : null,
    );
    if (!suggestion) return null;
    const pct = Math.round(suggestion.pct * 10) / 10;
    return (
      <div className="chart-suggestion">
        <span className="muted">{suggestion.personal ? "ATHLETE'S RPE CHART: " : "RPE CHART: "}</span>
        {pct}% ≈ {suggestion.weight} kg
        <button
          type="button"
          className="link-button"
          onClick={() => updateExerciseField(ex.id, isMain ? { prescribed_load_pct: pct } : { backdown_load_pct: pct })}
        >
          Use
        </button>
      </div>
    );
  };
  const daysForWeek = (weekId: string) => trainingDays.filter((d) => d.week_id === weekId).sort((a, b) => a.order_index - b.order_index);
  const mostDays = Math.max(0, ...weeks.map((w) => daysForWeek(w.id).length));
  const exercisesForDay = (dayId: string) => exercises.filter((ex) => ex.training_day_id === dayId).sort((a, b) => a.order_index - b.order_index);

  // Weekly progressions are offered on each lift's primary slot: sets × reps
  // and load in a preparatory phase, load only in development and competition.
  // Deload weeks are left alone.
  const progressionLifts = PHASE_LIFTS.map((l) => l.lift).filter((lift) =>
    ["Preparatory", "Development", "Competition"].includes(block?.[`${lift}_phase`] ?? ""),
  );
  const isPreparatory = (ex: Exercise) =>
    PHASE_LIFTS.some(({ lift }) => lift === ex.exercise_inventory?.lift && block?.[`${lift}_phase`] === "Preparatory");
  const slotExercises: (SlotExercise & { week: Week })[] =
    progressionLifts.length === 0
      ? []
      : exercises.flatMap((ex) => {
          const day = trainingDays.find((d) => d.id === ex.training_day_id);
          const week = weeks.find((w) => w.id === day?.week_id);
          const lift = ex.exercise_inventory?.lift;
          if (!day || !week || week.is_deload || !lift) return [];
          return [{ ex, dayIndex: day.order_index, max: inheritedTm(weekOneRms[week.id] ?? null, lift), week }];
        });
  const primarySlots = progressionLifts.map((lift) => primarySlot(slotExercises, lift, rpeChartLogs));
  const isPrimary = (ex: Exercise) => {
    const slot = slotExercises.find((s) => s.ex.id === ex.id);
    return slot != null && primarySlots.some((key) => isInSlot(slot, key));
  };
  // The same slot in this week and every later one (same day, or the only
  // other place the exercise appears that week).
  const progressionWeeks = (ex: Exercise): ProgressionWeek[] => {
    const here = slotExercises.find((s) => s.ex.id === ex.id);
    if (!here) return [];
    return weeks
      .filter((w) => !w.is_deload && w.week_number >= here.week.week_number)
      .flatMap((w) => {
        if (w.id === here.week.id) return [here];
        const same = slotExercises.filter((s) => s.week.id === w.id && s.ex.exercise_inventory_id === ex.exercise_inventory_id);
        const sameDay = same.filter((s) => s.dayIndex === here.dayIndex);
        const match = sameDay.find((s) => s.ex.order_index === ex.order_index) ?? sameDay[0] ?? (same.length === 1 ? same[0] : undefined);
        return match ? [match] : [];
      })
      .map((s) => ({ weekNumber: s.week.week_number, exercise: s.ex, max: s.max }));
  };
  // The lift's planned volume in the four weeks before this block and every week
  // of it, for the panel's ACWR. This block is added up from what's on screen.
  const volumeHistory = (ex: Exercise, panel: ProgressionWeek[]): VolumeWeek[] => {
    const lift = ex.exercise_inventory?.lift ?? "";
    const blockStart = plannedMetrics.findIndex((m) => weeks.some((w) => w.id === m.week_id));
    const before = plannedMetrics
      .slice(0, Math.max(0, blockStart))
      .filter((m) => m.lift === lift)
      .slice(-4);
    const inBlock = weeks.flatMap((w) => {
      const max = inheritedTm(weekOneRms[w.id] ?? null, lift);
      const dayIds = trainingDays.filter((d) => d.week_id === w.id).map((d) => d.id);
      const all = exercises.filter((e) => e.exercise_inventory?.lift === lift && dayIds.includes(e.training_day_id));
      if (all.length === 0) return [];
      const slot = panel.findIndex((p) => all.some((e) => e.id === p.exercise.id));
      const progressed = slot === -1 ? null : panel[slot].exercise.id;
      const volume = all.reduce((sum, e) => sum + (e.id === progressed ? 0 : plannedVolume(e, max, "main")) + plannedVolume(e, max, "backoff"), 0);
      return [{ volume, slot: slot === -1 ? null : slot }];
    });
    return [...before.map((m) => ({ volume: Number(m.volume ?? 0), slot: null })), ...inBlock];
  };
  const applyProgression = async (patches: { exerciseId: string; weekNumber: number; patch: Partial<Exercise> }[]) => {
    if (patches.length === 0) {
      setProgressionExerciseId(null);
      return;
    }
    const { data: logged, error } = await supabase
      .from("logged_sets")
      .select("exercise_id")
      .in("exercise_id", patches.map((p) => p.exerciseId));
    if (error) {
      window.alert(`Couldn't apply the progression: ${error.message}`);
      return;
    }
    const loggedWeeks = patches.filter((p) => logged?.some((l) => l.exercise_id === p.exerciseId)).map((p) => p.weekNumber);
    if (
      loggedWeeks.length > 0 &&
      !window.confirm(`The athlete has already logged sets for this exercise in week ${loggedWeeks.join(", ")}. Change what's prescribed there too?`)
    )
      return;
    patches.forEach(({ exerciseId, patch }) => updateExerciseField(exerciseId, patch));
    setAscendingExerciseIds((prev) => {
      const next = new Set(prev);
      patches
        .filter(({ patch }) => "ascending_sets" in patch)
        .forEach(({ exerciseId, patch }) => (patch.ascending_sets?.length ? next.add(exerciseId) : next.delete(exerciseId)));
      return next;
    });
    setProgressionExerciseId(null);
  };

  const addWeek = async () => {
    if (!blockId || weekActionBusy) return;
    setWeekActionBusy(true);
    const nextNumber = (weeks[weeks.length - 1]?.week_number ?? 0) + 1;
    const { data: created, error } = await supabase
      .from("weeks")
      .insert({ block_id: blockId, week_number: nextNumber, status: "not_started" })
      .select("*")
      .single();
    if (!error && created) {
      weekToShowRef.current = created.id;
      await loadAll();
    }
    setWeekActionBusy(false);
  };

  const duplicateWeek = async (weekId: string) => {
    if (!blockId || weekActionBusy) return;
    setWeekActionBusy(true);
    const nextNumber = (weeks[weeks.length - 1]?.week_number ?? 0) + 1;
    const { data: created, error } = await supabase
      .from("weeks")
      .insert({ block_id: blockId, week_number: nextNumber, status: "not_started" })
      .select("*")
      .single();
    if (error || !created) {
      setWeekActionBusy(false);
      return;
    }
    const sourceDays = trainingDays.filter((d) => d.week_id === weekId).sort((a, b) => a.order_index - b.order_index);
    for (const day of sourceDays) {
      const { data: newDay } = await supabase
        .from("training_days")
        .insert({ week_id: created.id, day_label: day.day_label, order_index: day.order_index, weekday: day.weekday })
        .select("*")
        .single();
      if (!newDay) continue;
      const sourceExercises = exercisesForDay(day.id);
      if (sourceExercises.length > 0) {
        await supabase
          .from("exercises")
          .insert(sourceExercises.map((ex) => ({ training_day_id: newDay.id, ...copyableExerciseFields(ex) })));
      }
    }
    weekToShowRef.current = created.id;
    await loadAll();
    setWeekActionBusy(false);
  };

  const reorderWeek = async (weekId: string, direction: "earlier" | "later") => {
    if (weekActionBusy) return;
    const currentIndex = weeks.findIndex((w) => w.id === weekId);
    if (currentIndex === -1) return;
    const targetIndex = direction === "earlier" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= weeks.length) return;
    setWeekActionBusy(true);
    const current = weeks[currentIndex];
    const target = weeks[targetIndex];
    weekToShowRef.current = current.id;
    setWeeks((prev) =>
      prev
        .map((w) => (w.id === current.id ? { ...w, week_number: target.week_number } : w.id === target.id ? { ...w, week_number: current.week_number } : w))
        .sort((a, b) => a.week_number - b.week_number),
    );
    // Temporary negative number avoids colliding with `target`'s still-
    // unchanged week_number under the unique(block_id, week_number)
    // constraint — see the file header.
    const { error: e1 } = await supabase.from("weeks").update({ week_number: -current.week_number }).eq("id", current.id);
    if (e1) {
      window.alert(`Couldn't reorder: ${e1.message}`);
      await loadAll();
      setWeekActionBusy(false);
      return;
    }
    const { error: e2 } = await supabase.from("weeks").update({ week_number: current.week_number }).eq("id", target.id);
    if (e2) {
      window.alert(`Couldn't reorder: ${e2.message}`);
      await loadAll();
      setWeekActionBusy(false);
      return;
    }
    const { error: e3 } = await supabase.from("weeks").update({ week_number: target.week_number }).eq("id", current.id);
    if (e3) window.alert(`Couldn't reorder: ${e3.message}`);
    await loadAll();
    setWeekActionBusy(false);
  };

  const deleteWeek = async (week: Week) => {
    if (weekActionBusy) return;
    if (!window.confirm(`Delete Week ${week.week_number}? This also deletes all its days, exercises and logged data. This can't be undone.`)) return;
    setWeekActionBusy(true);
    await supabase.from("weeks").delete().eq("id", week.id);
    await loadAll();
    setWeekActionBusy(false);
  };

  const setTrainingMax = async (weekId: string, lift: string, value: number | null) => {
    setSavingTmWeekId(weekId);
    const { error } = await supabase.from("weeks").update({ [LIFT_TM_COLUMN[lift]]: value }).eq("id", weekId);
    if (error) window.alert(`Couldn't save that training max: ${error.message}`);
    else await loadAll();
    setSavingTmWeekId(null);
  };

  const renameBlock = async (name: string) => {
    if (!blockId || !block || name === block.name) return;
    setBlock({ ...block, name });
    const { error } = await supabase.from("blocks").update({ name }).eq("id", blockId);
    if (error) window.alert(`Couldn't rename this block: ${error.message}`);
  };

  const deleteBlock = async () => {
    if (!blockId || !athleteId || !block) return;
    if (!window.confirm(`Delete "${block.name}"? This also deletes every week, day, exercise and logged data in it. This can't be undone.`)) return;
    setDeletingBlock(true);
    const { error } = await supabase.from("blocks").delete().eq("id", blockId);
    setDeletingBlock(false);
    if (error) {
      window.alert(`Couldn't delete this block: ${error.message}`);
      return;
    }
    navigate(`/athletes/${athleteId}`, { replace: true });
  };

  const addDay = async (weekId: string) => {
    const daysInWeek = trainingDays.filter((d) => d.week_id === weekId);
    await supabase.from("training_days").insert({ week_id: weekId, day_label: `Day ${daysInWeek.length + 1}`, order_index: nextOrderIndex(daysInWeek) });
    await loadAll();
  };

  const duplicateDay = async (day: TrainingDay) => {
    const daysInWeek = trainingDays.filter((d) => d.week_id === day.week_id);
    const { data: newDay } = await supabase
      .from("training_days")
      .insert({ week_id: day.week_id, day_label: `${day.day_label} copy`, order_index: nextOrderIndex(daysInWeek), weekday: day.weekday })
      .select("*")
      .single();
    if (!newDay) return;
    const sourceExercises = exercisesForDay(day.id);
    if (sourceExercises.length > 0) {
      await supabase.from("exercises").insert(sourceExercises.map((ex) => ({ training_day_id: newDay.id, ...copyableExerciseFields(ex) })));
    }
    await loadAll();
  };

  const reindexOrder = async (table: "training_days" | "exercises", items: { id: string; order_index: number }[]) => {
    const sorted = items.slice().sort((a, b) => a.order_index - b.order_index);
    const changes = sorted.map((item, index) => ({ id: item.id, order_index: index })).filter((change, index) => sorted[index].order_index !== change.order_index);
    if (changes.length === 0) return;
    await Promise.all(changes.map((change) => supabase.from(table).update({ order_index: change.order_index }).eq("id", change.id)));
  };

  const deleteDay = async (dayId: string) => {
    const day = trainingDays.find((d) => d.id === dayId);
    await supabase.from("training_days").delete().eq("id", dayId);
    if (day) await reindexOrder("training_days", trainingDays.filter((d) => d.week_id === day.week_id && d.id !== dayId));
    await loadAll();
  };

  const updateDay = async (dayId: string, patch: Partial<TrainingDay>) => {
    setTrainingDays((prev) => prev.map((d) => (d.id === dayId ? { ...d, ...patch } : d)));
    const { error } = await supabase.from("training_days").update(patch).eq("id", dayId);
    if (error) {
      window.alert(`Couldn't save that change: ${error.message}`);
      // Confirmed-exact: not awaited in the source — see file header.
      loadAll();
    }
  };

  const reorderDay = async (weekId: string, dayId: string, direction: "up" | "down") => {
    const weekDays = trainingDays.filter((d) => d.week_id === weekId).sort((a, b) => a.order_index - b.order_index);
    const currentIndex = weekDays.findIndex((d) => d.id === dayId);
    if (currentIndex === -1) return;
    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= weekDays.length) return;
    const current = weekDays[currentIndex];
    const target = weekDays[targetIndex];
    setTrainingDays((prev) =>
      prev.map((d) => (d.id === current.id ? { ...d, order_index: target.order_index } : d.id === target.id ? { ...d, order_index: current.order_index } : d)),
    );
    const [{ error: e1 }, { error: e2 }] = await Promise.all([
      supabase.from("training_days").update({ order_index: target.order_index }).eq("id", current.id),
      supabase.from("training_days").update({ order_index: current.order_index }).eq("id", target.id),
    ]);
    if (e1 || e2) {
      window.alert(`Couldn't reorder: ${(e1 ?? e2)?.message}`);
      await loadAll();
    }
  };

  const addExercise = async (dayId: string) => {
    const { data: created, error } = await supabase
      .from("exercises")
      .insert({ training_day_id: dayId, order_index: nextOrderIndex(exercisesForDay(dayId)), exercise_inventory_id: null, prescribed_sets: 3, prescribed_reps: "5" })
      .select("*, exercise_inventory(*)")
      .single();
    if (error || !created) {
      window.alert(`Couldn't add exercise: ${error?.message ?? "unknown error"}`);
      return;
    }
    setExercises((prev) => [...prev, created as Exercise]);
    setAutoOpenExerciseId((created as Exercise).id);
  };

  const reorderExercise = async (dayId: string, exerciseId: string, direction: "up" | "down") => {
    const dayExercises = exercisesForDay(dayId);
    const currentIndex = dayExercises.findIndex((ex) => ex.id === exerciseId);
    if (currentIndex === -1) return;
    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= dayExercises.length) return;
    const current = dayExercises[currentIndex];
    const target = dayExercises[targetIndex];
    setExercises((prev) =>
      prev.map((ex) => (ex.id === current.id ? { ...ex, order_index: target.order_index } : ex.id === target.id ? { ...ex, order_index: current.order_index } : ex)),
    );
    const [{ error: e1 }, { error: e2 }] = await Promise.all([
      supabase.from("exercises").update({ order_index: target.order_index }).eq("id", current.id),
      supabase.from("exercises").update({ order_index: current.order_index }).eq("id", target.id),
    ]);
    if (e1 || e2) {
      window.alert(`Couldn't reorder: ${(e1 ?? e2)?.message}`);
      await loadAll();
    }
  };

  const removeExercise = async (exerciseId: string) => {
    if (debounceTimersRef.current[exerciseId]) clearTimeout(debounceTimersRef.current[exerciseId]);
    delete debounceTimersRef.current[exerciseId];
    delete pendingPatchesRef.current[exerciseId];
    const dayId = exercises.find((ex) => ex.id === exerciseId)?.training_day_id;
    const { error } = await supabase.from("exercises").delete().eq("id", exerciseId);
    if (error) {
      window.alert(`Couldn't remove exercise: ${error.message}`);
      return;
    }
    if (dayId) await reindexOrder("exercises", exercises.filter((ex) => ex.training_day_id === dayId && ex.id !== exerciseId));
    setExercises((prev) => prev.filter((ex) => ex.id !== exerciseId));
    setBackdownExerciseIds((prev) => {
      if (!prev.has(exerciseId)) return prev;
      const next = new Set(prev);
      next.delete(exerciseId);
      return next;
    });
    setAscendingExerciseIds((prev) => {
      if (!prev.has(exerciseId)) return prev;
      const next = new Set(prev);
      next.delete(exerciseId);
      return next;
    });
    refreshPlannedMetrics();
  };

  // The debounced-autosave entry point every field input calls. Updates
  // local state immediately; `exercise_inventory` is stripped from the
  // patch before persisting since it's a joined/computed field, not a
  // real column on `exercises` — see file header, point 1.
  // Ascending sets: the regular row becomes set 1 and each extra set gets its
  // own weight × reps. prescribed_sets is kept equal to the number of sets.
  const setAscending = (ex: Exercise, rows: AscendingSetEntry[]) =>
    updateExerciseField(ex.id, { ascending_sets: rows, prescribed_sets: rows.length });
  const updateAscendingSet = (ex: Exercise, idx: number, patch: Partial<AscendingSetEntry>) =>
    setAscending(ex, (ex.ascending_sets ?? []).map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const addAscendingSet = (ex: Exercise) => {
    const rows = ex.ascending_sets ?? [];
    const last = rows[rows.length - 1];
    setAscending(ex, [...rows, { weight: null, pct: null, reps: last?.reps ?? null, rpe: last?.rpe ?? null }]);
  };
  const startAscendingSets = (ex: Exercise) => {
    const reps = Number.parseInt(ex.prescribed_reps ?? "", 10);
    const first: AscendingSetEntry = {
      weight: ex.prescribed_load_fixed,
      pct: ex.prescribed_load_fixed == null ? ex.prescribed_load_pct : null,
      reps: Number.isNaN(reps) ? null : reps,
      rpe: ex.prescribed_rpe,
    };
    setAscending(ex, [first, { weight: null, pct: null, reps: first.reps, rpe: first.rpe }]);
    setAscendingExerciseIds((prev) => new Set(prev).add(ex.id));
  };
  // Back to one regular row, using set 1's weight and reps.
  const endAscendingSets = (ex: Exercise) => {
    const rows = ex.ascending_sets ?? [];
    const first = rows[0];
    updateExerciseField(ex.id, {
      ascending_sets: null,
      prescribed_sets: rows.length || ex.prescribed_sets,
      ...(first?.reps != null ? { prescribed_reps: String(first.reps) } : {}),
      ...(first?.weight != null ? { prescribed_load_fixed: first.weight, prescribed_load_pct: null } : {}),
      ...(first?.weight == null && first?.pct != null ? { prescribed_load_pct: first.pct, prescribed_load_fixed: null } : {}),
      ...(first?.rpe != null ? { prescribed_rpe: first.rpe } : {}),
    });
    setAscendingExerciseIds((prev) => {
      const next = new Set(prev);
      next.delete(ex.id);
      return next;
    });
  };
  const num = (v: string) => (v === "" ? null : Number(v));
  // Reps, % 1RM and fixed load for one ascending set (the builder's Reps,
  // Load % and Load (fixed) columns). A % shows the kg it comes out to.
  const ascendingSetInputs = (ex: Exercise, idx: number) => {
    const set = ex.ascending_sets![idx];
    const fromPct = set.weight == null && set.pct != null ? ascendingWeight(ex, set, oneRmFor(ex)) : null;
    return (
      <>
        <input type="number" placeholder="Reps" value={set.reps ?? ""} onChange={(e) => updateAscendingSet(ex, idx, { reps: num(e.target.value) })} />
        <input type="number" placeholder="%" value={set.pct ?? ""} onChange={(e) => updateAscendingSet(ex, idx, { pct: num(e.target.value) })} />
        <input
          type="number"
          className="load-from-pct"
          placeholder={fromPct != null ? String(fromPct) : "kg"}
          value={set.weight ?? ""}
          onChange={(e) => updateAscendingSet(ex, idx, { weight: num(e.target.value) })}
        />
      </>
    );
  };
  const ascendingRpeInput = (ex: Exercise, idx: number) => (
    <input
      type="number"
      placeholder={ex.prescribed_rpe != null ? String(ex.prescribed_rpe) : "RPE"}
      value={ex.ascending_sets![idx].rpe ?? ""}
      onChange={(e) => updateAscendingSet(ex, idx, { rpe: num(e.target.value) })}
    />
  );
  const removeAscendingSet = (ex: Exercise, idx: number) => {
    const rows = (ex.ascending_sets ?? []).filter((_r, i) => i !== idx);
    if (rows.length <= 1) endAscendingSets({ ...ex, ascending_sets: rows });
    else setAscending(ex, rows);
  };

  const updateExerciseField = (exerciseId: string, patch: Partial<Exercise>) => {
    setExercises((prev) => prev.map((ex) => (ex.id === exerciseId ? { ...ex, ...patch } : ex)));
    const { exercise_inventory, ...columnPatch } = patch;
    if (Object.keys(columnPatch).length !== 0) {
      pendingPatchesRef.current[exerciseId] = { ...pendingPatchesRef.current[exerciseId], ...columnPatch };
      if (debounceTimersRef.current[exerciseId]) clearTimeout(debounceTimersRef.current[exerciseId]);
      debounceTimersRef.current[exerciseId] = setTimeout(() => {
        delete debounceTimersRef.current[exerciseId];
        enqueueFlush(exerciseId);
      }, 600);
    }
  };

  const createExerciseInventoryItem = async (exerciseId: string, name: string, categoryKey: string) => {
    const { data: userData } = await supabase.auth.getUser();
    const { data: created, error } = await supabase
      .from("exercise_inventory")
      .insert({ coach_id: userData.user?.id, exercise_name: name, lift: categoryKey })
      .select("*")
      .single();
    if (error || !created) {
      const { data: existing } = await supabase.from("exercise_inventory").select("*").eq("exercise_name", name).maybeSingle();
      if (existing && existing.lift === categoryKey) {
        setInventory((prev) => (prev.some((e) => e.id === existing.id) ? prev : [...prev, existing]));
        updateExerciseField(exerciseId, { exercise_inventory_id: existing.id, exercise_inventory: existing });
      } else if (existing) {
        const existingLabel = LIFT_LABELS[existing.lift] ?? existing.lift;
        const requestedLabel = LIFT_LABELS[categoryKey] ?? categoryKey;
        window.alert(
          `You already have "${name}" saved as ${existingLabel}, so it can't also be added as ${requestedLabel} — exercise names have to be unique. If ${existingLabel} was a mistake, pick it from the search results above and use the "Retag as…" option to change it in place, or use a different name for a separate ${requestedLabel} version.`,
        );
      } else {
        window.alert(`Couldn't add "${name}": ${error?.message ?? "unknown error"}`);
      }
      return;
    }
    setInventory((prev) => [...prev, created]);
    updateExerciseField(exerciseId, { exercise_inventory_id: created.id, exercise_inventory: created });
  };

  const retagExerciseInventoryItem = async (item: ExerciseInventory, categoryKey: string) => {
    const previousLift = item.lift;
    const updated: ExerciseInventory = { ...item, lift: categoryKey };
    setInventory((prev) => prev.map((e) => (e.id === item.id ? updated : e)));
    setExercises((prev) => prev.map((ex) => (ex.exercise_inventory_id === item.id ? { ...ex, exercise_inventory: updated } : ex)));
    const { error } = await supabase.from("exercise_inventory").update({ lift: categoryKey }).eq("id", item.id);
    if (error) {
      window.alert(`Couldn't retag "${item.exercise_name}": ${error.message}`);
      setInventory((prev) => prev.map((e) => (e.id === item.id ? { ...e, lift: previousLift } : e)));
      setExercises((prev) =>
        prev.map((ex) => (ex.exercise_inventory_id === item.id ? { ...ex, exercise_inventory: { ...item, lift: previousLift } } : ex)),
      );
    }
  };

  // Training phase per lift for this block (drives the VBT increase caps).
  const setPhase = async (lift: "squat" | "bench" | "deadlift", phase: string | null) => {
    if (!block) return;
    const field = `${lift}_phase` as const;
    setBlock({ ...block, [field]: phase });
    const { error } = await supabase.from("blocks").update({ [field]: phase }).eq("id", block.id);
    if (error) window.alert(`Couldn't save the phase: ${error.message}`);
  };

  const setDeload = async (weekId: string, isDeload: boolean) => {
    setWeeks((prev) => prev.map((w) => (w.id === weekId ? { ...w, is_deload: isDeload } : w)));
    const { error } = await supabase.from("weeks").update({ is_deload: isDeload }).eq("id", weekId);
    if (error) window.alert(`Couldn't save the deload week: ${error.message}`);
  };

  if (!block) return <p className="muted">Loading…</p>;

  return (
    <div>
      <div className="page-header">
        <div style={{ display: "flex", alignItems: "center", gap: "0.6rem" }}>
          <input
            key={block.id}
            defaultValue={block.name}
            className="day-title-input"
            aria-label="Block name"
            style={{ fontSize: "1.5rem", maxWidth: "320px" }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v) renameBlock(v);
              else e.target.value = block.name;
            }}
          />
          <span className={`badge badge-${block.status}`}>{block.status}</span>
          {block.status === "deployed" && block.deployed_at && (
            <label className="block-start-picker">
              Starts
              <select
                value={blockStartMonday(block.deployed_at).toISOString()}
                onChange={async (e) => {
                  const deployed_at = e.target.value;
                  setBlock({ ...block, deployed_at });
                  await supabase.from("blocks").update({ deployed_at }).eq("id", block.id);
                }}
              >
                {startWeekOptions(block.deployed_at).map((d) => (
                  <option key={d.toISOString()} value={d.toISOString()}>
                    {d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="toolbar">
          <Link to={`/athletes/${athleteId}`} className="secondary-button">
            ← Back to athlete
          </Link>
          {block.status !== "deployed" && (
            <button
              className="primary-button"
              onClick={async () => {
                if (!blockId) return;
                setDeploying(true);
                const pendingIds = Object.keys(debounceTimersRef.current);
                pendingIds.forEach((id) => {
                  clearTimeout(debounceTimersRef.current[id]);
                  delete debounceTimersRef.current[id];
                });
                await Promise.all(pendingIds.map((id) => enqueueFlush(id)));
                await supabase.from("blocks").update({ status: "deployed", deployed_at: new Date().toISOString() }).eq("id", blockId);
                setDeploying(false);
                loadAll();
              }}
              disabled={deploying}
            >
              {deploying ? "Deploying…" : "Deploy block to athlete"}
            </button>
          )}
          <button className="danger-button" onClick={deleteBlock} disabled={deletingBlock}>
            {deletingBlock ? "Deleting…" : "Delete block"}
          </button>
        </div>
      </div>

      <div className="block-phase-row">
        <span className="block-phase-caption">Phase</span>
        {PHASE_LIFTS.map(({ lift, label }) => (
          <label key={lift} className="block-start-picker">
            {label}
            <select value={block[`${lift}_phase`] ?? ""} onChange={(e) => setPhase(lift, e.target.value || null)}>
              <option value="">—</option>
              {BLOCK_PHASES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <div className="section">
        <div className="page-header" style={{ marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0 }}>Weeks</h2>
          <button className="secondary-button" onClick={addWeek} disabled={weekActionBusy}>
            + Add week
          </button>
        </div>
        <WeekTabs weeks={weeks} scrollRef={weeksScrollRef} weekToShowRef={weekToShowRef} />

        <div className="builder-weeks" ref={weeksScrollRef} style={{ gridTemplateRows: `repeat(${mostDays + 1}, auto)` }}>
          {weeks.map((week, weekIdx) => {
            const weekId = week.id;
            const oneRm = weekOneRms[weekId] ?? null;
            const days = daysForWeek(weekId);
            const metricsByLift: Record<string, WeeklyMetrics> = {};
            for (const m of plannedMetrics) if (m.week_id === weekId) metricsByLift[m.lift] = m;
            return (
          <section key={weekId} data-week={weekId} className="builder-week" aria-label={`Week ${week.week_number}`}>
            <div>
            <div className="builder-week-title">
              Week {week.week_number}
              {week.is_deload && <span className="week-tab-deload"> · Deload</span>}
            </div>
            <h3 style={{ margin: "0 0 0.6rem", fontSize: "0.85rem", color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>
              Training max — this week
            </h3>
            <div className="toolbar" style={{ marginBottom: "1.25rem", alignItems: "flex-end" }}>
              {TM_LIFTS.map(({ lift, label }) => {
                const override = overrideTm(week, lift);
                const inherited = inheritedTm(oneRm, lift);
                const saving = savingTmWeekId === weekId;
                return (
                  <label key={lift} style={{ marginBottom: 0 }}>
                    {label}
                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <input
                        key={`${weekId}-${lift}-${override ?? "inherit"}`}
                        type="number"
                        defaultValue={override ?? ""}
                        placeholder={inherited == null ? "—" : `${inherited} (inherited)`}
                        disabled={saving}
                        style={{ width: "9rem" }}
                        onBlur={(e) => {
                          const raw = e.target.value.trim();
                          const parsed = raw === "" ? null : Number(raw);
                          if (parsed === override || (Number.isNaN(parsed) && override == null)) return;
                          setTrainingMax(weekId, lift, Number.isNaN(parsed as number) ? null : parsed);
                        }}
                      />
                      {override != null && (
                        <button
                          type="button"
                          className="secondary-button"
                          title="Clear override — inherit instead"
                          disabled={saving}
                          onClick={() => setTrainingMax(weekId, lift, null)}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </label>
                );
              })}
              <label className="deload-check">
                <input type="checkbox" checked={week.is_deload} onChange={(e) => setDeload(weekId, e.target.checked)} />
                Deload week
              </label>
            </div>

            <h3 style={{ margin: "0 0 0.6rem", fontSize: "0.85rem", color: "var(--muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>
              Week summary — all lifts
            </h3>
            <div style={{ marginBottom: "1.25rem" }}>
              <PlannedMetricsTable metricsByLift={metricsByLift} />
            </div>


            <div className="toolbar" style={{ marginBottom: "1rem" }}>
              <button className="secondary-button" onClick={() => addDay(weekId)}>
                + Add day
              </button>
              <button className="secondary-button" onClick={() => duplicateWeek(weekId)} disabled={weekActionBusy}>
                Duplicate this week
              </button>
              <button
                className="secondary-button"
                title="Move this week earlier"
                onClick={() => reorderWeek(weekId, "earlier")}
                disabled={weekActionBusy || weekIdx === 0}
              >
                ← Move earlier
              </button>
              <button
                className="secondary-button"
                title="Move this week later"
                onClick={() => reorderWeek(weekId, "later")}
                disabled={weekActionBusy || weekIdx === weeks.length - 1}
              >
                Move later →
              </button>
              <button
                className="danger-button"
                onClick={() => deleteWeek(week)}
                disabled={weekActionBusy}
              >
                Delete this week
              </button>
            </div>

            {days.length === 0 && <p className="muted">No days yet — add one to start programming.</p>}
            </div>

            {days.map((day, dayIdx, weekDays) => (
              <div key={day.id} className="day-block">
                <div className="day-block-header">
                  <input
                    key={day.id}
                    defaultValue={day.day_label}
                    className="day-title-input"
                    aria-label="Session title"
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== day.day_label) updateDay(day.id, { day_label: v });
                      else e.target.value = day.day_label;
                    }}
                  />
                  <select
                    value={day.weekday ?? ""}
                    onChange={(e) => updateDay(day.id, { weekday: e.target.value === "" ? null : Number(e.target.value) })}
                    style={{ width: "auto", fontSize: "0.82rem" }}
                    title="Pin this session to a weekday so it shows up on the athlete's calendar strip"
                  >
                    <option value="">No weekday</option>
                    <option value="0">Monday</option>
                    <option value="1">Tuesday</option>
                    <option value="2">Wednesday</option>
                    <option value="3">Thursday</option>
                    <option value="4">Friday</option>
                    <option value="5">Saturday</option>
                    <option value="6">Sunday</option>
                  </select>
                  <div className="toolbar">
                    <button
                      type="button"
                      className="secondary-button"
                      title="Move up"
                      onClick={() => reorderDay(day.week_id, day.id, "up")}
                      disabled={dayIdx === 0}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      title="Move down"
                      onClick={() => reorderDay(day.week_id, day.id, "down")}
                      disabled={dayIdx === weekDays.length - 1}
                    >
                      ↓
                    </button>
                    <button className="secondary-button" onClick={() => duplicateDay(day)}>
                      Duplicate day
                    </button>
                    <button className="danger-button" onClick={() => deleteDay(day.id)}>
                      Remove day
                    </button>
                  </div>
                </div>

                <div className="exercise-row" style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                  <span>Exercise</span>
                  <span>Sets</span>
                  <span>Reps</span>
                  <span>Load % 1RM</span>
                  <span>Load (fixed)</span>
                  <span>RPE</span>
                  <span></span>
                </div>

                {exercisesForDay(day.id).map((ex, idx, dayExercises) => {
                  const preview = prescribedSetPreview(ex, oneRm);
                  const isWarning = preview?.startsWith("No training max") ?? false;
                  const supersetRun = supersetRuns(dayExercises).find((run) => run.includes(ex)) ?? [ex];
                  const inSuperset = supersetRun.length > 1;
                  const isLastInDay = idx === dayExercises.length - 1;
                  // Pairs with the exercise below; the last one in the day
                  // pairs with the exercise above instead.
                  const joinIndex = isLastInDay ? idx - 1 : idx;
                  const canJoin =
                    joinIndex >= 0 && !(supersetRun.includes(dayExercises[joinIndex]) && supersetRun.includes(dayExercises[joinIndex + 1]));
                  return (
                    <div
                      key={ex.id}
                      className={inSuperset ? `superset-item${supersetRun[supersetRun.length - 1] === ex ? " last" : ""}` : undefined}
                    >
                      {inSuperset && supersetRun[0] === ex && <div className="superset-label">Superset</div>}
                      {isWarning && (
                        <div style={{ fontSize: "0.8rem", color: "var(--warn)", padding: "0 0.1rem", margin: "0 0 0.3rem" }}>{preview}</div>
                      )}
                      {chartSuggestionLine(ex, "main")}
                      <div className="exercise-row">
                        <ExerciseInventoryPicker
                          key={ex.id}
                          inventory={inventory}
                          selectedId={ex.exercise_inventory_id}
                          onSelect={(id) => {
                            const item = inventory.find((e) => e.id === id);
                            updateExerciseField(ex.id, { exercise_inventory_id: id, exercise_inventory: item ?? null });
                            setAutoOpenExerciseId(null);
                          }}
                          onCreateNew={(name, categoryKey) => {
                            setAutoOpenExerciseId(null);
                            return createExerciseInventoryItem(ex.id, name, categoryKey);
                          }}
                          onRetagExisting={(item, categoryKey) => {
                            setAutoOpenExerciseId(null);
                            return retagExerciseInventoryItem(item, categoryKey);
                          }}
                          autoOpen={ex.id === autoOpenExerciseId}
                        />
                        {ascendingExerciseIds.has(ex.id) && (ex.ascending_sets?.length ?? 0) > 0 ? (
                          // Ascending sets: this row is set 1, sets 2+ sit underneath.
                          <>
                            <span className="ascending-set-label">Set 1</span>
                            {ascendingSetInputs(ex, 0)}
                          </>
                        ) : (
                          <>
                            <input
                              type="number"
                              value={ex.prescribed_sets ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { prescribed_sets: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                            <input
                              value={ex.prescribed_reps ?? ""}
                              placeholder="e.g. 5, 8-10, AMRAP"
                              onChange={(e) => updateExerciseField(ex.id, { prescribed_reps: e.target.value })}
                            />
                            <input
                              type="number"
                              value={ex.prescribed_load_pct ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { prescribed_load_pct: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                            <input
                              type="number"
                              className="load-from-pct"
                              placeholder={ex.prescribed_load_pct != null ? String(prescribedWeight(ex, oneRm) ?? "") : undefined}
                              value={ex.prescribed_load_fixed ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { prescribed_load_fixed: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                          </>
                        )}
                        {ascendingExerciseIds.has(ex.id) && (ex.ascending_sets?.length ?? 0) > 0 ? (
                          ascendingRpeInput(ex, 0)
                        ) : (
                          <input
                            type="number"
                            value={ex.prescribed_rpe ?? ""}
                            onChange={(e) => updateExerciseField(ex.id, { prescribed_rpe: e.target.value === "" ? null : Number(e.target.value) })}
                          />
                        )}
                        <div className="toolbar" style={{ flexWrap: "nowrap", gap: "0.25rem" }}>
                          {isPrimary(ex) && (
                            <button
                              type="button"
                              className="secondary-button progression-button"
                              title="Weekly progression"
                              aria-label="Weekly progression"
                              aria-expanded={progressionExerciseId === ex.id}
                              onClick={() => setProgressionExerciseId((cur) => (cur === ex.id ? null : ex.id))}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M3 17l6-6 4 4 8-9M15 6h6v6" />
                              </svg>
                            </button>
                          )}
                          <button type="button" className="secondary-button" title="Move up" onClick={() => reorderExercise(day.id, ex.id, "up")} disabled={idx === 0}>
                            ↑
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            title="Move down"
                            onClick={() => reorderExercise(day.id, ex.id, "down")}
                            disabled={idx === dayExercises.length - 1}
                          >
                            ↓
                          </button>
                          <div className="set-type-menu">
                            <button
                              type="button"
                              className="secondary-button"
                              title="Ascending sets, backdown sets or superset"
                              aria-label="Ascending sets, backdown sets or superset"
                              aria-expanded={setMenuExerciseId === ex.id}
                              onClick={() => setSetMenuExerciseId((cur) => (cur === ex.id ? null : ex.id))}
                            >
                              +
                            </button>
                            {setMenuExerciseId === ex.id && (
                              <div className="set-type-menu-list" role="menu">
                                {ascendingExerciseIds.has(ex.id) && (ex.ascending_sets?.length ?? 0) > 0 ? (
                                  <button type="button" role="menuitem" onClick={() => { endAscendingSets(ex); setSetMenuExerciseId(null); }}>
                                    Remove ascending sets
                                  </button>
                                ) : (
                                  <button type="button" role="menuitem" onClick={() => { startAscendingSets(ex); setSetMenuExerciseId(null); }}>
                                    Ascending sets
                                  </button>
                                )}
                                {!backdownExerciseIds.has(ex.id) && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      updateExerciseField(ex.id, { backdown_sets: 1 });
                                      setBackdownExerciseIds((prev) => new Set(prev).add(ex.id));
                                      setSetMenuExerciseId(null);
                                    }}
                                  >
                                    Backdown sets
                                  </button>
                                )}
                                {canJoin && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      joinWithNext(dayExercises, joinIndex).forEach(({ id, superset_group }) => updateExerciseField(id, { superset_group }));
                                      setSetMenuExerciseId(null);
                                    }}
                                  >
                                    {isLastInDay ? "Superset with exercise above" : "Superset with exercise below"}
                                  </button>
                                )}
                                {inSuperset && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      leaveSuperset(dayExercises, ex.id).forEach(({ id, superset_group }) => updateExerciseField(id, { superset_group }));
                                      setSetMenuExerciseId(null);
                                    }}
                                  >
                                    Remove from superset
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            className={`secondary-button cue-toggle-btn${ex.coach_cue ? " has-cue" : ""}`}
                            title={ex.coach_cue ? "Edit cue for athlete" : "Add cue for athlete"}
                            aria-label={ex.coach_cue ? "Edit cue for athlete" : "Add cue for athlete"}
                            aria-expanded={cueOpenExerciseIds.has(ex.id)}
                            onClick={() =>
                              setCueOpenExerciseIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(ex.id)) next.delete(ex.id);
                                else next.add(ex.id);
                                return next;
                              })
                            }
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />
                            </svg>
                          </button>
                          <button className="danger-button" onClick={() => removeExercise(ex.id)}>
                            ✕
                          </button>
                        </div>
                      </div>

                      {ascendingExerciseIds.has(ex.id) && (ex.ascending_sets?.length ?? 0) > 0 ? (
                        <>
                          {(ex.ascending_sets ?? []).slice(1).map((_set: AscendingSetEntry, k: number) => {
                            const setIdx = k + 1;
                            return (
                              <div key={setIdx} className="exercise-row">
                                <span />
                                <span className="ascending-set-label">Set {setIdx + 1}</span>
                                {ascendingSetInputs(ex, setIdx)}
                                {ascendingRpeInput(ex, setIdx)}
                                <button
                                  type="button"
                                  className="danger-button"
                                  title="Remove this set"
                                  style={{ justifySelf: "start" }}
                                  onClick={() => removeAscendingSet(ex, setIdx)}
                                >
                                  ✕
                                </button>
                              </div>
                            );
                          })}
                          <div className="toolbar" style={{ gap: "0.75rem", margin: "0 0 0.4rem" }}>
                            <button type="button" className="link-button" style={{ fontSize: "0.8rem" }} onClick={() => addAscendingSet(ex)}>
                              + Add set
                            </button>
                          </div>
                        </>
                      ) : null}

                      {backdownExerciseIds.has(ex.id) ? (
                        <>
                          {chartSuggestionLine(ex, "backdown")}
                          {(() => {
                            const preview2 = backdownSetPreview(ex, oneRm);
                            if (!preview2) return null;
                            if (!preview2.startsWith("No training max")) return null;
                            return (
                              <div style={{ fontSize: "0.8rem", color: "var(--warn)", padding: "0 0.1rem", margin: "0 0 0.3rem" }}>{preview2}</div>
                            );
                          })()}
                          <div className="exercise-row">
                            <span className="muted" style={{ fontSize: "0.8rem" }}>
                              ↳ Backdown sets
                            </span>
                            <input
                              type="number"
                              value={ex.backdown_sets ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { backdown_sets: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                            <input
                              value={ex.backdown_reps ?? ""}
                              placeholder="e.g. 5, 8-10, AMRAP"
                              onChange={(e) => updateExerciseField(ex.id, { backdown_reps: e.target.value })}
                            />
                            <input
                              type="number"
                              value={ex.backdown_load_pct ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { backdown_load_pct: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                            <input
                              type="number"
                              className="load-from-pct"
                              placeholder={ex.backdown_load_pct != null ? String(backdownWeight(ex, oneRm) ?? "") : undefined}
                              value={ex.backdown_load_fixed ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { backdown_load_fixed: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                            <input
                              type="number"
                              value={ex.backdown_rpe ?? ""}
                              onChange={(e) => updateExerciseField(ex.id, { backdown_rpe: e.target.value === "" ? null : Number(e.target.value) })}
                            />
                            <button
                              className="danger-button"
                              title="Remove backdown sets"
                              style={{ justifySelf: "start" }}
                              onClick={() => {
                                updateExerciseField(ex.id, {
                                  backdown_sets: null,
                                  backdown_reps: null,
                                  backdown_load_pct: null,
                                  backdown_load_fixed: null,
                                  backdown_rpe: null,
                                  backdown_rir: null,
                                });
                                setBackdownExerciseIds((prev) => {
                                  const next = new Set(prev);
                                  next.delete(ex.id);
                                  return next;
                                });
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        </>
                      ) : null}
                      {progressionExerciseId === ex.id &&
                        isPrimary(ex) &&
                        (() => {
                          const panel = {
                            weeks: progressionWeeks(ex),
                            logs: rpeChartLogs,
                            onApply: applyProgression,
                            onClose: () => setProgressionExerciseId(null),
                          };
                          return isPreparatory(ex) ? (
                            <WeeklyProgression {...panel} history={volumeHistory(ex, panel.weeks)} />
                          ) : (
                            <LoadProgression {...panel} />
                          );
                        })()}
                      {/* Shown to the athlete in a "Cues" card above this exercise in their log. */}
                      {cueOpenExerciseIds.has(ex.id) && (
                        <textarea
                          className="exercise-cue-input"
                          rows={1}
                          ref={autoGrow}
                          autoFocus
                          value={ex.coach_cue ?? ""}
                          onChange={(e) => {
                            autoGrow(e.target);
                            updateExerciseField(ex.id, { coach_cue: e.target.value || null });
                          }}
                          placeholder="Cue for athlete, e.g. brace before the descent"
                          aria-label="Cue for athlete"
                        />
                      )}
                    </div>
                  );
                })}

                <button className="secondary-button" style={{ marginTop: "0.5rem" }} onClick={() => addExercise(day.id)}>
                  + Add exercise
                </button>
              </div>
            ))}
          </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
