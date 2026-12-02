// "Export to Excel": an athlete's last 3 blocks (fewer if they have fewer)
// as a record to keep if they leave or pause coaching. Laid out like the
// coach's Google Sheets program: one tab per block, weeks side by side,
// each week a summary of its stored metrics then a table per training day.
// Values only, no formulas.
import type ExcelJSNamespace from "exceljs";
import { supabase } from "./supabaseClient";
import { blockStartMonday } from "./blockCalendar";
import { defaultPct } from "./rpeChart";
import { prescribedWeight, ascendingWeight, backdownWeight, type OneRms } from "./exerciseDefaults";
import { supersetRuns } from "./supersets";
import type { Block, Exercise, LoggedSet, Profile, TrainingDay, Week, WeekEffective1Rm, WeeklyMetrics } from "./types";

export const EXPORT_BLOCK_COUNT = 3;

export interface ExportData {
  profile: Profile;
  blocks: Block[];
  weeks: Week[];
  days: TrainingDay[];
  exercises: Exercise[];
  loggedSets: LoggedSet[];
  metrics: WeeklyMetrics[];
  oneRms: WeekEffective1Rm[];
}

// Supabase .in() filters go in the URL, so long id lists are split up.
async function selectIn<T>(table: string, select: string, column: string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from(table).select(select).in(column, ids.slice(i, i + 150));
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

export async function fetchExportData(athleteId: string): Promise<ExportData> {
  const { data: profile, error: pErr } = await supabase.from("profiles").select("*").eq("id", athleteId).single();
  if (pErr || !profile) throw new Error(pErr?.message ?? "Athlete not found");
  const { data: allBlocks, error: bErr } = await supabase.from("blocks").select("*").eq("athlete_id", athleteId).order("order_index");
  if (bErr) throw new Error(bErr.message);
  // Blocks the athlete has actually been given (drafts not yet deployed are left out).
  const blocks = ((allBlocks ?? []) as Block[]).filter((b) => b.status === "deployed" || b.status === "completed").slice(-EXPORT_BLOCK_COUNT);
  const weeks = await selectIn<Week>("weeks", "*", "block_id", blocks.map((b) => b.id));
  const weekIds = weeks.map((w) => w.id);
  const days = await selectIn<TrainingDay>("training_days", "*", "week_id", weekIds);
  const exercises = await selectIn<Exercise>("exercises", "*, exercise_inventory(*)", "training_day_id", days.map((d) => d.id));
  const loggedSets = await selectIn<LoggedSet>("logged_sets", "*", "exercise_id", exercises.map((e) => e.id));
  const metrics = await selectIn<WeeklyMetrics>("weekly_metrics", "*", "week_id", weekIds);
  const oneRms = await selectIn<WeekEffective1Rm>("week_effective_1rm", "*", "week_id", weekIds);
  return { profile: profile as Profile, blocks, weeks, days, exercises, loggedSets, metrics, oneRms };
}

// ---------------------------------------------------------------- layout

const C = { black: "FF000000", panel: "FF1C1C1E", text: "FFF5F5F5", muted: "FF9A9A9E", orange: "FFF5821F", border: "FFFFFFFF", good: "FF3ECF7E" };
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const LIFTS = [
  ["squat", "Squat"],
  ["bench", "Bench press"],
  ["deadlift", "Deadlift"],
  ["total", "Total"],
] as const;
const DAY_COLUMNS = [
  "Prescribed sets",
  "Prescribed reps",
  "Prescribed load",
  "Prescribed RPE",
  "Set",
  "Actual load",
  "Actual reps",
  "Actual RPE",
  "Fastest m/s",
  "Slowest m/s",
  "E1RM",
  "Volume",
  "Notes",
];
const WIDTHS = [32, 11, 12, 15, 11, 10, 10, 10, 10, 10, 10, 9, 9, 40];
const WEEK_WIDTH = WIDTHS.length + 1; // + a spacer column between weeks

type Cell = string | number | null | undefined;

const num = (v: unknown): number | null => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const round = (v: number | null, step = 0.1) => (v == null ? null : Number((Math.round(v / step) * step).toFixed(2)));
const fmtDate = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

function isDone(s: LoggedSet) {
  if (s.status === "skipped" || s.status === "pending") return false;
  return s.status === "completed" || s.rpe != null || s.weight != null || s.reps != null;
}

// Prescribed load as written in the builder: fixed kg, or "% (kg)".
function loadText(fixed: number | null | undefined, pct: number | null | undefined, kg: number | null): Cell {
  if (fixed != null) return fixed;
  if (pct != null) return kg != null ? `${pct}% (${kg})` : `${pct}%`;
  return null;
}

// One prescription line of an exercise (main sets, each ascending set, backdown sets).
interface Group {
  label: string | null;
  sets: number;
  reps: Cell;
  load: Cell;
  rpe: Cell;
}

function prescriptionGroups(ex: Exercise, oneRm: OneRms): Group[] {
  const groups: Group[] = [];
  if (ex.ascending_sets && ex.ascending_sets.length > 0) {
    ex.ascending_sets.forEach((s) =>
      groups.push({ label: null, sets: 1, reps: s.reps, load: loadText(s.weight, s.pct, ascendingWeight(ex, s, oneRm)), rpe: s.rpe }),
    );
  } else {
    groups.push({
      label: null,
      sets: ex.prescribed_sets ?? 1,
      reps: ex.prescribed_reps,
      load: loadText(ex.prescribed_load_fixed, ex.prescribed_load_pct, prescribedWeight(ex, oneRm)),
      rpe: ex.prescribed_rpe,
    });
  }
  if (ex.backdown_sets) {
    groups.push({
      label: "Backdown",
      sets: ex.backdown_sets,
      reps: ex.backdown_reps,
      load: loadText(ex.backdown_load_fixed, ex.backdown_load_pct, backdownWeight(ex, oneRm)),
      rpe: ex.backdown_rpe,
    });
  }
  return groups;
}

// E1RM for a logged set from the RPE chart (main lifts only, as in the sheet).
function setE1rm(ex: Exercise, s: LoggedSet): number | null {
  const lift = ex.exercise_inventory?.lift;
  if (lift !== "squat" && lift !== "bench" && lift !== "deadlift") return null;
  const w = num(s.weight), r = num(s.reps), rpe = num(s.rpe);
  if (!w || !r || rpe == null) return null;
  const pct = defaultPct(r, rpe);
  return pct ? round((w / pct) * 100, 0.5) : null;
}

export function buildWorkbook(ExcelJS: typeof ExcelJSNamespace, d: ExportData, exportedAt = new Date()) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Adaptive Performance";
  wb.created = exportedAt;

  const style = (cell: ExcelJSNamespace.Cell, kind: "title" | "head" | "headLeft" | "label" | "value" | "muted" | "plain") => {
    cell.font = {
      name: "Arial",
      size: kind === "title" ? 16 : 10,
      bold: kind !== "value" && kind !== "muted" && kind !== "plain",
      color: { argb: kind === "head" || kind === "headLeft" || kind === "title" ? C.orange : kind === "muted" ? C.muted : C.text },
    };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: kind === "title" || kind === "plain" ? C.black : C.panel } };
    cell.alignment = {
      vertical: "middle",
      horizontal: kind === "label" || kind === "headLeft" || kind === "title" || kind === "plain" ? "left" : "center",
      wrapText: kind === "head" || kind === "label",
    };
    if (kind !== "title" && kind !== "plain") {
      const side = { style: "thin" as const, color: { argb: C.border } };
      cell.border = { top: side, bottom: side, left: side, right: side };
    }
  };

  // Black background everywhere the sheet is used, like the Google Sheet.
  const paintBlack = (ws: ExcelJSNamespace.Worksheet, rows: number, cols: number) => {
    for (let r = 1; r <= rows; r++)
      for (let c = 1; c <= cols; c++) {
        const cell = ws.getCell(r, c);
        if (!cell.fill || (cell.fill as ExcelJSNamespace.FillPattern).pattern !== "solid")
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: C.black } };
      }
  };

  // ---- Athlete tab
  const info = wb.addWorksheet("Athlete", { views: [{ showGridLines: false }] });
  info.getColumn(2).width = 26;
  info.getColumn(3).width = 44;
  const p = d.profile;
  const t = info.getCell("B2");
  t.value = p.name;
  style(t, "title");
  const rows: [string, Cell][] = [
    ["Email", p.email],
    ["Exported", fmtDate(exportedAt)],
    ["Birth year", p.birth_year],
    ["Competition sex", p.comp_sex],
    ["Equipment", p.comp_equipment],
    ["Competition bodyweight", p.comp_bodyweight],
    ["Squat max (profile)", p.squat_1rm],
    ["Bench max (profile)", p.bench_1rm],
    ["Deadlift max (profile)", p.deadlift_1rm],
  ];
  let r = 4;
  for (const [k, v] of rows) {
    const a = info.getCell(r, 2), b = info.getCell(r, 3);
    a.value = k;
    b.value = v ?? "—";
    style(a, "label");
    style(b, "value");
    b.alignment = { horizontal: "left", vertical: "middle" };
    r++;
  }
  r++;
  const bh = info.getCell(r, 2);
  bh.value = d.blocks.length === 1 ? "Block included" : `Blocks included (last ${d.blocks.length})`;
  style(bh, "headLeft");
  style(info.getCell(r, 3), "headLeft");
  r++;
  for (const b of d.blocks) {
    const nWeeks = d.weeks.filter((w) => w.block_id === b.id).length;
    const a = info.getCell(r, 2), c = info.getCell(r, 3);
    a.value = b.name;
    const start = b.deployed_at ? blockStartMonday(b.deployed_at) : null;
    c.value = `${nWeeks} week${nWeeks === 1 ? "" : "s"}${start ? ` · from ${fmtDate(start)}` : ""}`;
    style(a, "label");
    style(c, "value");
    c.alignment = { horizontal: "left", vertical: "middle" };
    r++;
  }
  if (d.blocks.length === 0) {
    const a = info.getCell(r, 2);
    a.value = "No deployed blocks";
    style(a, "value");
    r++;
  }
  paintBlack(info, r + 2, 5);

  // ---- One tab per block
  const usedNames = new Set(["Athlete"]);
  for (const block of d.blocks) {
    let name = (block.name || "Block").replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
    for (let i = 2; usedNames.has(name); i++) name = `${(block.name || "Block").slice(0, 27)} (${i})`;
    usedNames.add(name);
    const ws = wb.addWorksheet(name, { views: [{ showGridLines: false, state: "frozen", ySplit: 1 }] });
    const weeks = d.weeks.filter((w) => w.block_id === block.id).sort((a, b) => a.week_number - b.week_number);
    const start = block.deployed_at ? blockStartMonday(block.deployed_at) : null;
    let maxRow = 1;

    weeks.forEach((week, wi) => {
      const col0 = wi * WEEK_WIDTH + 1; // first column of this week
      WIDTHS.forEach((w, i) => (ws.getColumn(col0 + i).width = w));
      ws.getColumn(col0 + WIDTHS.length).width = 3;
      const put = (row: number, i: number, value: Cell, kind: Parameters<typeof style>[1]) => {
        const cell = ws.getCell(row, col0 + i);
        cell.value = value ?? null;
        style(cell, kind);
        return cell;
      };

      // Title row
      let weekDates = "";
      if (start) {
        const s = new Date(start);
        s.setDate(s.getDate() + (week.week_number - 1) * 7);
        weekDates = ` · w/c ${fmtDate(s)}`;
      }
      put(1, 0, `${block.name} · Week ${week.week_number}${weekDates}`, "title");

      // Week summary (stored weekly metrics, as on the coach Weekly metrics page)
      const one = d.oneRms.find((o) => o.week_id === week.id);
      const summaryHead = ["Lift", "Volume", "Sets", "Exertion load", "Central", "Peripheral", "Monotony", "ACWR", "aRI", "Peak int.", "E1RM", "Training max"];
      summaryHead.forEach((h, i) => put(3, i, h, i === 0 ? "headLeft" : "head"));
      LIFTS.forEach(([key, label], li) => {
        const m = d.metrics.find((x) => x.week_id === week.id && x.lift === key);
        const tm = key === "total" ? null : num(one?.[`${key}_1rm` as "squat_1rm"]);
        const vals: Cell[] = [
          label,
          round(num(m?.volume), 1),
          num(m?.sets),
          round(num(m?.exertion_load), 0.01),
          round(num(m?.central), 0.01),
          round(num(m?.peripheral), 0.01),
          key === "total" ? null : round(num(m?.monotony), 0.01),
          round(num(m?.acwr), 0.01),
          m?.ari != null ? `${Math.round(Number(m.ari))}%` : null,
          key !== "total" && m?.peak_intensity != null ? `${Math.round(Number(m.peak_intensity))}%` : null,
          key === "total" ? null : round(num(m?.e1rm), 0.5),
          tm,
        ];
        vals.forEach((v, i) => put(4 + li, i, v ?? (i === 0 ? v : "—"), i === 0 ? "label" : "value"));
      });

      // Training days
      let row = 10;
      const days = d.days.filter((x) => x.week_id === week.id).sort((a, b) => a.order_index - b.order_index);
      if (days.length === 0) put(row, 0, "No sessions programmed", "muted");
      for (const day of days) {
        const weekday = day.weekday != null ? WEEKDAYS[day.weekday] : null;
        const heading = weekday && day.day_label && !day.day_label.toLowerCase().includes(weekday.toLowerCase()) ? `${day.day_label} - ${weekday}` : day.day_label || weekday || "Session";
        put(row, 0, `Exercises - ${heading}${day.completed_at ? "  ✓" : ""}`, "headLeft");
        DAY_COLUMNS.forEach((h, i) => put(row, i + 1, h, "head"));
        row++;
        const dayExercises = d.exercises.filter((e) => e.training_day_id === day.id).sort((a, b) => a.order_index - b.order_index);
        if (dayExercises.length === 0) {
          put(row, 0, "No exercises", "muted");
          for (let i = 1; i <= DAY_COLUMNS.length; i++) put(row, i, null, "value");
          row++;
        }
        const runs = supersetRuns(dayExercises);
        for (const ex of dayExercises) {
          const run = runs.find((x) => x.includes(ex))!;
          const groups = prescriptionGroups(ex, one ? { squat_1rm: num(one.squat_1rm), bench_1rm: num(one.bench_1rm), deadlift_1rm: num(one.deadlift_1rm) } : null);
          const logged = d.loggedSets.filter((s) => s.exercise_id === ex.id).sort((a, b) => a.set_number - b.set_number);
          const prescribedTotal = groups.reduce((n, g) => n + g.sets, 0);
          const lastSetNumber = Math.max(prescribedTotal, ...logged.map((s) => s.set_number), 1);
          const notes = [
            run.length > 1 ? `Superset ${run.indexOf(ex) + 1} of ${run.length}` : null,
            ex.coach_cue?.trim() ? `Cue: ${ex.coach_cue.trim()}` : null,
            ex.notes?.trim() ? `${p.name.split(" ")[0]}: ${ex.notes.trim()}` : null,
          ].filter(Boolean).join("\n");
          const firstRow = row;
          let setNumber = 1;
          let groupIdx = 0;
          let groupStart = 1;
          for (; setNumber <= lastSetNumber; setNumber++) {
            while (groupIdx < groups.length && setNumber >= groupStart + groups[groupIdx].sets) {
              groupStart += groups[groupIdx].sets;
              groupIdx++;
            }
            const g = groups[groupIdx];
            const isGroupStart = g && setNumber === groupStart;
            const s = logged.find((x) => x.set_number === setNumber);
            const done = s && isDone(s);
            const name = setNumber === 1 ? ex.exercise_inventory?.exercise_name ?? "Exercise not set" : isGroupStart && g.label ? `↳ ${g.label}` : null;
            const w = num(s?.weight), reps = num(s?.reps);
            const cells: Cell[] = [
              name,
              isGroupStart ? g.sets : g ? null : "Extra",
              isGroupStart ? g.reps : null,
              isGroupStart ? g.load : null,
              isGroupStart ? g.rpe : null,
              setNumber,
              s?.status === "skipped" ? "Skipped" : done ? w : null,
              done ? reps : null,
              done ? num(s?.rpe) : null,
              done ? num(s?.velocity_fast) : null,
              done ? num(s?.velocity_slow) : null,
              done && s ? setE1rm(ex, s) : null,
              done && w && reps ? round(w * reps, 0.1) : null,
              setNumber === 1 ? notes || null : null,
            ];
            cells.forEach((v, i) => {
              const cell = put(row, i, v, i === 0 ? "label" : i === 13 ? "label" : "value");
              if (i === 0 && !(setNumber === 1)) cell.font = { ...cell.font, bold: false, color: { argb: C.muted } };
              if (i >= 6 && i <= 12 && v != null) cell.font = { ...cell.font, color: { argb: v === "Skipped" ? C.muted : C.good } };
              if (i === 13) cell.font = { ...cell.font, bold: false };
            });
            row++;
          }
          if (notes) ws.getCell(firstRow, col0 + 13).alignment = { vertical: "top", horizontal: "left", wrapText: true };
        }
        row++;
      }
      maxRow = Math.max(maxRow, row);
    });
    paintBlack(ws, maxRow + 2, Math.max(1, weeks.length) * WEEK_WIDTH);
    if (weeks.length === 0) ws.getCell(1, 1).value = `${block.name} has no weeks`;
  }
  return wb;
}

export function exportFileName(profile: Profile, when = new Date()) {
  const date = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
  return `${profile.name.replace(/[\\/:*?"<>|]/g, "").trim()} - training record ${date}.xlsx`;
}

// Fetches, builds and downloads the file. exceljs is loaded only when used.
export async function exportAthleteBlocks(athleteId: string): Promise<{ blocks: number }> {
  const [{ default: ExcelJS }, data] = await Promise.all([import("exceljs"), fetchExportData(athleteId)]);
  const wb = buildWorkbook(ExcelJS, data);
  const buffer = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = exportFileName(data.profile);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { blocks: data.blocks.length };
}
