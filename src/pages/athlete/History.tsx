// Reconstructed 2026-10-11 from the live production bundle
// (dist-fix4/assets/index-1dbc1082.js), minified identifier `lq` (byte
// offset 924267). The athlete-facing "History & trends" page —
// `/history` — reusing the exact same `WeekSummaryTable`/`TrendChart`
// components AthleteDetail.tsx uses for the coach's view, just scoped
// to the signed-in athlete's own whole week sequence instead of one
// they're coaching. Opens on the week they're on by the calendar (same rule
// as the Training tab and the coach's athlete page).

import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { fetchAthleteWeekSequence, fetchWeeklyMetrics, type WeekWithBlock } from "../../lib/queries";
import type { WeeklyMetrics } from "../../lib/types";
import { calendarPosition } from "../../lib/blockCalendar";
import WeekSwitcher from "../../components/WeekSwitcher";
import WeekSummaryTable from "../../components/WeekSummaryTable";
import TrendChart from "../../components/TrendChart";
import VelocityChart from "../../components/VelocityChart";
import RpeChart from "../../components/RpeChart";

type LiftKey = "total" | "squat" | "bench" | "deadlift";

// The week the athlete is on by the calendar: today's week, week 1 of the
// next block if it hasn't started, or the last week once everything's done.
function currentWeekId(weeks: WeekWithBlock[]): string | null {
  const weekCounts = new Map<string, number>();
  for (const w of weeks) weekCounts.set(w.block_id, (weekCounts.get(w.block_id) ?? 0) + 1);
  const blocks = [...new Map(weeks.map((w) => [w.block_id, w.block])).values()].filter((b) => b.status !== "draft");
  const pos = calendarPosition(blocks, weekCounts);
  const weekNumber = pos?.state === "current" ? pos.weekNumber : pos?.state === "upcoming" ? 1 : pos?.totalWeeks;
  const match = weeks.find((w) => w.block_id === pos?.block.id && w.week_number === weekNumber);
  return (match ?? weeks[weeks.length - 1])?.id ?? null;
}

export default function History() {
  const { profile } = useAuth();
  const [weeks, setWeeks] = useState<WeekWithBlock[]>([]);
  const [metrics, setMetrics] = useState<WeeklyMetrics[]>([]);
  const [activeWeekId, setActiveWeekId] = useState<string | null>(null);
  const [activeLift, setActiveLift] = useState<LiftKey>("total");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      if (!profile) return;
      setLoading(true);
      const weekSequence = await fetchAthleteWeekSequence(profile.id);
      setWeeks(weekSequence);
      const metricsRows = await fetchWeeklyMetrics(weekSequence.map((w) => w.id));
      setMetrics(metricsRows);
      setActiveWeekId(currentWeekId(weekSequence));
      setLoading(false);
    })();
  }, [profile]);

  const metricsByLift = useMemo(() => {
    const byLift: Record<string, WeeklyMetrics> = {};
    for (const m of metrics.filter((row) => row.week_id === activeWeekId)) byLift[m.lift] = m;
    return byLift;
  }, [metrics, activeWeekId]);

  if (loading) return <p className="muted">Loading…</p>;
  if (weeks.length === 0) return <p className="muted">No training history yet.</p>;

  return (
    <div className="athlete-graphs">
      <div className="page-header">
        <div>
          <h1>Graphs</h1>
          <p className="page-subtitle">History &amp; trends</p>
        </div>
      </div>
      <div className="section">
        <WeekSwitcher showBlocks weeks={weeks} activeWeekId={activeWeekId} onSelect={setActiveWeekId} />
        <WeekSummaryTable metricsByLift={metricsByLift} activeLift={activeLift} onLiftChange={setActiveLift} />
        <h2 style={{ marginTop: "1.5rem" }}>Trend across blocks</h2>
        <TrendChart weeks={weeks} metrics={metrics} lift={activeLift} />
      </div>
      {profile && (
        <div className="section">
          <h2>Velocity</h2>
          <VelocityChart athleteId={profile.id} />
        </div>
      )}
      {profile && (
        <div className="section">
          <h2>RPE chart</h2>
          <RpeChart athleteId={profile.id} />
        </div>
      )}
    </div>
  );
}
