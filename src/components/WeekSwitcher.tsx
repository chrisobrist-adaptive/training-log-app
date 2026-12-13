import { Fragment, useEffect, useRef, type ReactNode } from "react";
import type { WeekWithBlock } from "../lib/queries";
import { useDropdown } from "../lib/useDropdown";

// Week dropdown. With showBlocks, weeks from every block are listed under
// their block's name and the trigger reads "Block 2 · Week 3"; without it
// (weeks of one block only) it reads "Week 3".
export default function WeekSwitcher({
  weeks,
  activeWeekId,
  onSelect,
  showBlocks = false,
  renderMarkers,
}: {
  weeks: WeekWithBlock[];
  activeWeekId: string | null;
  onSelect: (weekId: string) => void;
  showBlocks?: boolean;
  // Extra icons beside a week (completed tick, note flag).
  renderMarkers?: (week: WeekWithBlock) => ReactNode;
}) {
  const { open, setOpen, containerRef } = useDropdown();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const activeWeek = weeks.find((w) => w.id === activeWeekId) ?? null;

  // A long history opens already scrolled to the selected week.
  useEffect(() => {
    const panel = panelRef.current;
    const item = panel?.querySelector<HTMLElement>(".switcher-item.active");
    if (open && panel && item) panel.scrollTop = item.offsetTop - panel.clientHeight / 2 + item.offsetHeight / 2;
  }, [open]);

  if (weeks.length === 0) return null;

  return (
    <div ref={containerRef} className="week-switcher">
      <button type="button" className="switcher-trigger" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Switch week">
        {activeWeek ? `${showBlocks ? `${activeWeek.block.name} · ` : ""}Week ${activeWeek.week_number}` : "Select week"}
        {activeWeek && renderMarkers?.(activeWeek)}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div ref={panelRef} className="card switcher-panel" style={{ minWidth: 200 }}>
          {weeks.map((w, i) => (
            <Fragment key={w.id}>
              {showBlocks && w.block_id !== weeks[i - 1]?.block_id && <div className="switcher-panel-caption">{w.block.name}</div>}
              <button
                type="button"
                className={`switcher-item${w.id === activeWeekId ? " active" : ""}`}
                onClick={() => {
                  onSelect(w.id);
                  setOpen(false);
                }}
              >
                <span>Week {w.week_number}</span>
                <span>{renderMarkers?.(w)}</span>
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
