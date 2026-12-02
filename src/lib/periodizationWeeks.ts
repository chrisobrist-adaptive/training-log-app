import type { PeriodizationBlock, PeriodizationMacrocycle } from "./types";

// Periodization timeline maths, shared by the coach's Periodization page and
// the athlete's VBT check (which needs the phase of the current week).

export function mondayOf(d: Date): Date {
  const copy = new Date(d);
  const offset = (copy.getDay() + 6) % 7; // Mon=0 ... Sun=6
  copy.setDate(copy.getDate() - offset);
  return copy;
}

export function addDays(d: Date, days: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function parseLocalDate(iso: string): Date {
  return new Date(`${iso}T00:00:00`);
}

export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export interface WeekCell {
  monday: Date;
  macrocycle: PeriodizationMacrocycle;
  block: PeriodizationBlock;
  microLabel: string;
  isMeetWeek: boolean;
}

// A block's week-by-week microcycle labels. A typed pattern like "001234T"
// gives one week per character (0 = deload, T = taper, numbers = training
// weeks — whatever the coach types is shown as-is). Blocks without a pattern
// fall back to the older count: 1..n, with the last week shown as "0" when
// deload_last_week is on.
export function weekLabels(block: PeriodizationBlock): string[] {
  const pattern = (block.week_pattern ?? "").replace(/\s+/g, "");
  if (pattern) return [...pattern];
  const n = Math.max(1, block.num_weeks);
  return Array.from({ length: n }, (_, i) => (block.deload_last_week && i === n - 1 ? "0" : String(i + 1)));
}

// Lays out one meet's blocks backward from its meet date, same as before —
// this part of the math hasn't changed, it's just now merged with every
// other meet's onto one shared timeline instead of getting its own table.
export function buildWeekCells(macrocycle: PeriodizationMacrocycle, blocks: PeriodizationBlock[]): WeekCell[] {
  const sorted = [...blocks].sort((a, b) => a.order_index - b.order_index);
  const totalWeeks = sorted.reduce((sum, b) => sum + weekLabels(b).length, 0);
  if (totalWeeks === 0) return [];
  const meetMonday = mondayOf(parseLocalDate(macrocycle.meet_date));
  const cells: WeekCell[] = [];
  let idx = 0;
  for (const block of sorted) {
    for (const microLabel of weekLabels(block)) {
      const weeksFromEnd = totalWeeks - 1 - idx;
      const monday = addDays(meetMonday, -7 * weeksFromEnd);
      cells.push({ monday, macrocycle, block, microLabel, isMeetWeek: idx === totalWeeks - 1 });
      idx++;
    }
  }
  return cells;
}

// The planned week (if any) whose Monday is the Monday of `date`.
export function weekCellFor(
  macrocycles: PeriodizationMacrocycle[],
  blocks: PeriodizationBlock[],
  date: Date,
): WeekCell | null {
  const key = dateKey(mondayOf(date));
  for (const m of macrocycles) {
    const cell = buildWeekCells(m, blocks.filter((b) => b.macrocycle_id === m.id)).find((c) => dateKey(c.monday) === key);
    if (cell) return cell;
  }
  return null;
}
