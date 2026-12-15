import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { supabase } from "../../lib/supabaseClient";
import { fetchMacroSets, fetchRpeChartLogs, loadOneRmsForWeeks } from "../../lib/queries";
import { blockStartMonday, calendarPosition, todayWeekday } from "../../lib/blockCalendar";
import { estimatedMaxSeries, type MaxPoint } from "../../lib/estimatedMax";
import { topSetTarget } from "../../lib/sessionPlayerHelpers";
import { liftColors } from "../../lib/liftColors";
import TargetIcon from "../../components/TargetIcon";
import type { OneRms } from "../../lib/exerciseDefaults";
import type { Block, Exercise, TrainingDay, Week } from "../../lib/types";

// The athlete's landing page: meet countdown, today's (or the next)
// session, estimated total and this week's sessions.

type LightDay = Pick<TrainingDay, "id" | "week_id" | "weekday" | "day_label" | "completed_at" | "order_index">;
type Meet = { name: string; meet_date: string };
interface Plan {
  pos: NonNullable<ReturnType<typeof calendarPosition>>;
  block: Block;
  blockWeeks: Week[];
  weekNumber: number;
  week: Week | null;
  weekStart: Date;
}

const DAY_MS = 86400000;
const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const LIFT_ABBR: Record<string, string> = { squat: "SQ", bench: "BP", deadlift: "DL" };

function midnight(d: Date): Date {
  const c = new Date(d);
  c.setHours(0, 0, 0, 0);
  return c;
}

function blockPhase(block: Block): string | null {
  const phases = [block.squat_phase, block.bench_phase, block.deadlift_phase].filter(Boolean) as string[];
  return phases[0] ?? null;
}

export default function Today() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [days, setDays] = useState<LightDay[]>([]);
  const [meet, setMeet] = useState<Meet | null>(null);
  const [series, setSeries] = useState<MaxPoint[] | null>(null);
  const [session, setSession] = useState<{ exercises: Exercise[]; oneRms: OneRms } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    (async () => {
      const todayKey = new Date().toLocaleDateString("en-CA");
      const [{ data: blockRows }, { data: meetRows }] = await Promise.all([
        supabase.from("blocks").select("*").eq("athlete_id", profile.id).in("status", ["deployed", "completed"]).order("order_index"),
        supabase
          .from("periodization_macrocycles")
          .select("name, meet_date")
          .eq("athlete_id", profile.id)
          .gte("meet_date", todayKey)
          .order("meet_date")
          .limit(1),
      ]);
      const loadedBlocks = (blockRows ?? []) as Block[];
      let loadedWeeks: Week[] = [];
      let loadedDays: LightDay[] = [];
      if (loadedBlocks.length > 0) {
        const { data: weekRows } = await supabase.from("weeks").select("*").in("block_id", loadedBlocks.map((b) => b.id)).order("week_number");
        loadedWeeks = (weekRows ?? []) as Week[];
        if (loadedWeeks.length > 0) {
          const { data: dayRows } = await supabase
            .from("training_days")
            .select("id, week_id, weekday, day_label, completed_at, order_index")
            .in("week_id", loadedWeeks.map((w) => w.id));
          loadedDays = (dayRows ?? []) as LightDay[];
        }
      }
      if (cancelled) return;
      setBlocks(loadedBlocks);
      setWeeks(loadedWeeks);
      setDays(loadedDays);
      setMeet(((meetRows ?? [])[0] as Meet | undefined) ?? null);
      setLoading(false);
    })();
    Promise.all([fetchMacroSets(profile.id), fetchRpeChartLogs(profile.id)]).then(([sets, logs]) => {
      if (!cancelled) setSeries(estimatedMaxSeries(sets, logs));
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  // Where the athlete is on the calendar, and every week laid out with dates.
  const plan = useMemo((): Plan | null => {
    const weekCount = new Map<string, number>();
    for (const w of weeks) weekCount.set(w.block_id, (weekCount.get(w.block_id) ?? 0) + 1);
    const pos = calendarPosition(blocks, weekCount);
    if (!pos) return null;
    const block = blocks.find((b) => b.id === pos.block.id)!;
    const blockWeeks = weeks.filter((w) => w.block_id === block.id).sort((a, b) => a.week_number - b.week_number);
    const weekNumber = pos.state === "current" ? pos.weekNumber : pos.state === "upcoming" ? 1 : blockWeeks.length;
    const week = blockWeeks[weekNumber - 1] ?? null;
    const weekStart = new Date(blockStartMonday(block.deployed_at!));
    weekStart.setDate(weekStart.getDate() + (weekNumber - 1) * 7);
    return { pos, block, blockWeeks, weekNumber, week, weekStart };
  }, [blocks, weeks]);

  // Today's session, else the next one still to do (this week, then the next week).
  const nextSession = useMemo(() => {
    if (!plan || !plan.week) return null;
    const today = midnight(new Date());
    const inWeek = (weekId: string) =>
      days.filter((d) => d.week_id === weekId && d.weekday != null).sort((a, b) => a.weekday! - b.weekday!);
    const dateOf = (start: Date, wd: number) => new Date(start.getTime() + wd * DAY_MS);
    const thisWeek = inWeek(plan.week.id);
    if (plan.pos.state === "current") {
      const wd = todayWeekday();
      const todays = thisWeek.find((d) => d.weekday === wd);
      if (todays) return { day: todays, week: plan.week, date: dateOf(plan.weekStart, wd), isToday: true };
      const later = thisWeek.find((d) => d.weekday! > wd && !d.completed_at);
      if (later) return { day: later, week: plan.week, date: dateOf(plan.weekStart, later.weekday!), isToday: false };
      const nextWeek = plan.blockWeeks[plan.weekNumber];
      const first = nextWeek ? inWeek(nextWeek.id)[0] : null;
      if (nextWeek && first) {
        return { day: first, week: nextWeek, date: dateOf(new Date(plan.weekStart.getTime() + 7 * DAY_MS), first.weekday!), isToday: false };
      }
      return null;
    }
    if (plan.pos.state === "upcoming" && thisWeek[0]) {
      return { day: thisWeek[0], week: plan.week, date: dateOf(plan.weekStart, thisWeek[0].weekday!), isToday: today.getTime() === dateOf(plan.weekStart, thisWeek[0].weekday!).getTime() };
    }
    return null;
  }, [plan, days]);

  useEffect(() => {
    if (!nextSession) {
      setSession(null);
      return;
    }
    let cancelled = false;
    Promise.all([
      supabase.from("exercises").select("*, exercise_inventory(*)").eq("training_day_id", nextSession.day.id).order("order_index"),
      loadOneRmsForWeeks([nextSession.week.id]),
    ]).then(([{ data }, oneRmRows]) => {
      if (!cancelled) setSession({ exercises: (data ?? []) as Exercise[], oneRms: (oneRmRows[0] ?? null) as OneRms });
    });
    return () => {
      cancelled = true;
    };
  }, [nextSession?.day.id]);

  if (loading) return <p className="muted">Loading…</p>;

  const now = new Date();
  const dateLine = now.toLocaleDateString("en-AU", { weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="narrow-page today-page">
      <div className="today-top">
        <div>
          <h1 className="today-title">Today</h1>
          <div className="today-date">{dateLine}</div>
        </div>
        <Link to="/account" className="today-icon-btn" aria-label="Account">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </Link>
      </div>

      {!plan && <div className="glass-card muted">No training block has been deployed to you yet — check with your coach.</div>}

      {plan && <CountdownCard plan={plan} blocks={blocks} weeks={weeks} meet={meet} />}

      {plan && (
        <SessionCard
          next={nextSession}
          session={session}
          blockName={plan.block.name}
          onStart={() =>
            nextSession &&
            navigate("/training", {
              state: { blockId: nextSession.week.block_id, dayId: nextSession.day.id, openSession: true },
            })
          }
        />
      )}

      {series && <TotalCard series={series} />}

      {plan?.week && <WeekCard plan={plan} days={days} />}
    </div>
  );
}


function CountdownCard({ plan, blocks, weeks, meet }: { plan: Plan; blocks: Block[]; weeks: Week[]; meet: Meet | null }) {
  const today = midnight(new Date());
  const meetDate = meet ? new Date(meet.meet_date + "T00:00:00") : null;
  const daysOut = meetDate ? Math.round((meetDate.getTime() - today.getTime()) / DAY_MS) : null;
  const weeksOut = daysOut != null ? Math.floor(daysOut / 7) : null;
  const phase = blockPhase(plan.block);

  // Segments: from the block before this one onwards, a gap between blocks.
  const ordered = blocks.slice().sort((a, b) => a.order_index - b.order_index);
  const idx = ordered.findIndex((b) => b.id === plan.block.id);
  const shown = ordered.slice(Math.max(0, idx - 1));
  const segments = shown.map((b) => {
    const count = weeks.filter((w) => w.block_id === b.id).length;
    return { id: b.id, count, before: b.order_index < plan.block.order_index };
  });

  const big = weeksOut != null ? (weeksOut >= 1 ? weeksOut : daysOut!) : plan.weekNumber;
  const bigUnit = weeksOut != null ? (weeksOut >= 1 ? (weeksOut === 1 ? "week" : "weeks") : daysOut === 1 ? "day" : "days") : `of ${plan.blockWeeks.length}`;
  const bigSuffix = weeksOut != null ? "to go" : "weeks";

  return (
    <Link to="/plan" className="glass-card today-countdown">
      <div className="today-label">
        {meet ? (
          <>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 21V4M5 4h11l-2 4 2 4H5" />
            </svg>
            {meet.name || "Meet"} · {meetDate!.toLocaleDateString("en-AU", { day: "numeric", month: "short" })}
          </>
        ) : (
          "Current block"
        )}
        <span className="today-label-right" aria-hidden="true">›</span>
      </div>
      <div className="today-countdown-row">
        <div className="today-big-wrap">
          <div className="today-big">{big}</div>
          <div className="today-big-unit">
            {bigUnit}
            <br />
            {bigSuffix}
          </div>
        </div>
        <div className="today-countdown-block">
          <div>
            <b>{plan.block.name}</b>
            {phase ? <span className="muted"> · {phase}</span> : null}
          </div>
          <div className="muted">
            {plan.pos.state === "upcoming"
              ? `Starts ${plan.weekStart.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}`
              : `Week ${plan.weekNumber} of ${plan.blockWeeks.length}`}
          </div>
        </div>
      </div>
      <div className="today-segments" aria-hidden="true">
        {segments.map((s) => (
          <div key={s.id} className="today-seg-group">
            {Array.from({ length: s.count }, (_, i) => {
              const n = i + 1;
              const isCurrent = s.id === plan.block.id && n === plan.weekNumber && plan.pos.state === "current";
              const done = s.before || (s.id === plan.block.id && (plan.pos.state === "finished" || (plan.pos.state === "current" && n < plan.weekNumber)));
              return <i key={n} className={isCurrent ? "current" : done ? "done" : undefined} />;
            })}
          </div>
        ))}
      </div>
    </Link>
  );
}

function SessionCard({
  next,
  session,
  blockName,
  onStart,
}: {
  next: { day: LightDay; week: Week; date: Date; isToday: boolean } | null;
  session: { exercises: Exercise[]; oneRms: OneRms } | null;
  blockName: string;
  onStart: () => void;
}) {
  if (!next) {
    return (
      <div className="glass-card">
        <div className="today-label">Next session</div>
        <div className="muted">Nothing else programmed in this block.</div>
      </div>
    );
  }
  const exercises = session?.exercises ?? [];
  const main = exercises.find((e) => ["squat", "bench", "deadlift"].includes(e.exercise_inventory?.lift ?? "")) ?? exercises[0] ?? null;
  const lift = main?.exercise_inventory?.lift ?? "accessory";
  const color = liftColors[lift] ?? liftColors.accessory;
  const target = main && session ? topSetTarget(main, session.oneRms) : null;
  const done = !!next.day.completed_at;
  const label = next.isToday
    ? "Today’s session"
    : `Next session · ${next.date.toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}`;
  return (
    <div className="glass-card today-session hot">
      <div className="today-label">{label}</div>
      <div className="today-session-head">
        <div className="today-avatar" style={{ background: `${color}29`, color, borderColor: `${color}66` }}>
          {LIFT_ABBR[lift] ?? "—"}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="today-session-title">{next.day.day_label}</div>
          <div className="muted today-session-sub">
            {session ? `${exercises.length} exercise${exercises.length === 1 ? "" : "s"} · ` : ""}
            {blockName} · Week {next.week.week_number}
          </div>
        </div>
      </div>
      {main && target && (
        <div className="protocol-strip">
          <TargetIcon />
          <span>
            {main.exercise_inventory?.exercise_name ?? "Top set"} <b>{target}</b>
          </span>
        </div>
      )}
      <button type="button" className="gradient-btn" onClick={onStart}>
        {done ? (
          "✓ Completed · View session"
        ) : (
          <>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6 4l14 8-14 8z" />
            </svg>
            {next.isToday ? "Start session" : "View session"}
          </>
        )}
      </button>
    </div>
  );
}

function TotalCard({ series }: { series: MaxPoint[] }) {
  const withTotal = series.filter((p) => p.total != null);
  if (withTotal.length === 0) return null;
  const last = series[series.length - 1];
  const current = last.total ?? withTotal[withTotal.length - 1].total!;
  const change = current - withTotal[0].total!;
  const lifts = last.total != null ? last.lifts : withTotal[withTotal.length - 1].lifts;

  // Sparkline over the weeks that have a total.
  const values = withTotal.map((p) => p.total!);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const W = 300;
  const H = 60;
  const pts = withTotal.map((p, i) => {
    const x = withTotal.length === 1 ? W : (i / (withTotal.length - 1)) * W;
    const y = H - 6 - ((p.total! - min) / span) * (H - 14);
    return `${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  const line = `M${pts.join(" L")}`;
  const area = `${line} L${W} ${H} L0 ${H}Z`;

  return (
    <div className="glass-card">
      <div className="today-label">
        Estimated total<span className="today-label-right">last 12 weeks</span>
      </div>
      <div className="today-total-row">
        <div className="today-total">
          {current}
          <span className="muted"> kg</span>
        </div>
        {withTotal.length > 1 && change !== 0 && (
          <span className={`change-chip${change < 0 ? " down" : ""}`}>
            {change > 0 ? "+" : ""}
            {change}
          </span>
        )}
      </div>
      {withTotal.length > 1 && (
        <svg className="today-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="today-spark-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#f5821f" stopOpacity=".35" />
              <stop offset="1" stopColor="#f5821f" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#today-spark-fill)" />
          <path d={line} fill="none" stroke="#f5821f" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <div className="today-tiles">
        {(["squat", "bench", "deadlift"] as const).map((l) => (
          <div key={l} className="today-tile">
            <div className="v">{lifts[l] ?? "—"}</div>
            <div className="k">{LIFT_ABBR[l]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function WeekCard({ plan, days }: { plan: Plan; days: LightDay[] }) {
  const inWeek = days.filter((d) => d.week_id === plan.week!.id && d.weekday != null);
  const done = inWeek.filter((d) => d.completed_at).length;
  const todayWd = plan.pos.state === "current" ? todayWeekday() : -1;
  return (
    <div className="glass-card">
      <div className="today-label">
        This week
        <span className="today-label-right">
          {done} of {inWeek.length} sessions
        </span>
      </div>
      <div className="today-days">
        {WEEKDAYS.map((label, wd) => {
          const day = inWeek.find((d) => d.weekday === wd);
          const cls = day?.completed_at ? "done" : wd === todayWd ? "today" : day ? "plan" : "";
          return (
            <div key={label} className={cls}>
              {label}
            </div>
          );
        })}
      </div>
      <div className="today-progress">
        <i style={{ width: `${inWeek.length ? (done / inWeek.length) * 100 : 0}%` }} />
      </div>
    </div>
  );
}
