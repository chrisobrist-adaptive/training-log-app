import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// "· last 170×3 · 160×5" — the sets logged the previous time this athlete
// did this exercise (any earlier session of the same exercise).
export default function LastTime({ athleteId, inventoryId, exerciseId }: { athleteId: string; inventoryId: string; exerciseId: string }) {
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("logged_sets")
      .select(
        "exercise_id, set_number, weight, reps, status, created_at, exercises!inner(exercise_inventory_id, training_days!inner(weeks!inner(blocks!inner(athlete_id))))",
      )
      .eq("exercises.exercise_inventory_id", inventoryId)
      .eq("exercises.training_days.weeks.blocks.athlete_id" as "exercise_id", athleteId)
      .neq("exercise_id", exerciseId)
      .not("weight", "is", null)
      .not("reps", "is", null)
      .order("created_at", { ascending: false })
      .limit(40)
      .then(({ data }) => {
        if (cancelled || !data || data.length === 0) return;
        const rows = data as { exercise_id: string; set_number: number; weight: number; reps: number; status: string | null }[];
        const latest = rows[0].exercise_id;
        const sets = rows
          .filter((r) => r.exercise_id === latest && r.status !== "skipped")
          .sort((a, b) => a.set_number - b.set_number)
          .slice(0, 4)
          .map((r) => `${Number(r.weight)}×${r.reps}`);
        if (sets.length > 0) setText(sets.join(" · "));
      });
    return () => {
      cancelled = true;
    };
  }, [athleteId, inventoryId, exerciseId]);

  if (!text) return null;
  return <span className="protocol-last">· last {text}</span>;
}
