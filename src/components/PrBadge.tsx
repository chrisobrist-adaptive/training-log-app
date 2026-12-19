import type { PrKind } from "../lib/personalRecords";

const LABEL: Record<PrKind, string> = { load: "Load PR", rep: "Rep PR", volume: "Volume PR" };

// Pops in under a set that beats the athlete's history for the exercise.
export default function PrBadge({ kinds }: { kinds: PrKind[] }) {
  return (
    <tr className="pr-row">
      <td colSpan={5}>
        <div className="pr-badges" role="status">
          {kinds.map((k) => (
            <span key={k} className="pr-badge">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 5H4v2a3 3 0 0 0 3 3M17 5h3v2a3 3 0 0 1-3 3" />
              </svg>
              {LABEL[k]}
            </span>
          ))}
        </div>
      </td>
    </tr>
  );
}
