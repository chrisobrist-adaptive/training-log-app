import { ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Legend, Tooltip } from "recharts";
import { MUSCLE_GROUPS, type MuscleVolume } from "../lib/muscleGroups";

export interface RadarSeries {
  label: string;
  volume: MuscleVolume;
  color: string;
}

// Tonnage per muscle group as a radar ("spider") chart. Series are drawn in
// order, so pass the larger one (e.g. the week) first and the smaller one
// (e.g. the session) last so it sits on top.
export default function MuscleRadar({ series, height = 300 }: { series: RadarSeries[]; height?: number }) {
  const data = MUSCLE_GROUPS.map((m) => {
    const row: Record<string, string | number> = { muscle: m };
    series.forEach((s, i) => (row[`s${i}`] = Math.round(s.volume[m])));
    return row;
  });
  const hasAny = series.some((s) => MUSCLE_GROUPS.some((m) => s.volume[m] > 0));
  if (!hasAny) return <p className="muted">Nothing logged yet.</p>;

  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <RadarChart data={data} outerRadius="72%" margin={{ top: 8, right: 24, bottom: 8, left: 24 }}>
          <PolarGrid stroke="var(--border)" />
          <PolarAngleAxis dataKey="muscle" tick={{ fill: "var(--muted)", fontSize: 12 }} />
          <PolarRadiusAxis angle={70} tick={{ fill: "var(--muted)", fontSize: 10 }} axisLine={false} tickCount={4} tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 100) / 10}t` : String(v))} />
          {series.map((s, i) => (
            <Radar
              key={s.label}
              name={s.label}
              dataKey={`s${i}`}
              stroke={s.color}
              strokeWidth={2}
              fill={s.color}
              fillOpacity={0.3}
              isAnimationActive={false}
            />
          ))}
          <Tooltip
            contentStyle={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8 }}
            labelStyle={{ color: "var(--text)" }}
            formatter={(value) => [`${Number(value).toLocaleString()} kg`]}
          />
          {series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}
