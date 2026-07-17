"use client";

import { useMemo, useState } from "react";
import { Star, TriangleAlert } from "lucide-react";
import { formatMs } from "@/lib/utils";
import type { TrajectoryStep } from "@/lib/types";
import {
  segmentWidthsPct,
  stepDurationsMs,
  stepTokens,
  type StepSignals,
} from "@/lib/trajectory-metrics";

interface TrajectoryScrubberProps {
  steps: TrajectoryStep[];
  signals: StepSignals;
  /** step_id → phase label; empty when no summary exists (e.g. public view). */
  phaseByStep: ReadonlyMap<number, string>;
  /** phase label → CSS color, first-appearance categorical assignment. */
  colorFor: ReadonlyMap<string, string>;
  highlightIds: ReadonlySet<number>;
  /** Index of the step currently at the top of the viewport (the playhead). */
  activeIndex: number | null;
  /**
   * Step indices matching the active keyword filter; non-matching segments
   * and markers are dimmed so the track agrees with the filtered list.
   * Null when no filter is active.
   */
  matchedIndices?: ReadonlySet<number> | null;
  onStepSelect: (index: number) => void;
}

/** Smooth open path through duration-weighted segment centers. */
function heatPath(
  centers: number[],
  heat: number[],
  height: number,
  baseline: number,
): { line: string; area: string } {
  if (centers.length === 0) return { line: "", area: "" };
  const pts = centers.map((x, i) => ({
    x,
    y: baseline - Math.max(0.04, heat[i] ?? 0) * height,
  }));
  let d = `M 0 ${pts[0].y.toFixed(2)} L ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) {
    const mx = (pts[i - 1].x + pts[i].x) / 2;
    // Quadratic through segment midpoints — monotone-ish, no overshoot.
    d += ` Q ${pts[i - 1].x.toFixed(2)} ${pts[i - 1].y.toFixed(2)} ${mx.toFixed(2)} ${((pts[i - 1].y + pts[i].y) / 2).toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  d += ` Q ${last.x.toFixed(2)} ${last.y.toFixed(2)} ${last.x.toFixed(2)} ${last.y.toFixed(2)} L 100 ${last.y.toFixed(2)}`;
  return {
    line: d,
    area: `${d} L 100 ${baseline} L 0 ${baseline} Z`,
  };
}

function stepPreview(step: TrajectoryStep): string | null {
  if (step.tool_calls?.length) {
    const names = step.tool_calls
      .map((c) => c.function_name)
      .filter(Boolean)
      .join(", ");
    if (names) return names;
  }
  const msg = step.message;
  if (typeof msg === "string" && msg.trim()) return msg.trim();
  if (Array.isArray(msg)) {
    const text = msg
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join(" ")
      .trim();
    if (text) return text;
  }
  return null;
}

/**
 * YouTube-scrubber-style overview of a trajectory: an interest heatmap curve
 * over a phase-colored, duration-proportional track. Hover previews a step,
 * click jumps to it, and the playhead tracks the step being read.
 */
export function TrajectoryScrubber({
  steps,
  signals,
  phaseByStep,
  colorFor,
  highlightIds,
  activeIndex,
  matchedIndices = null,
  onStepSelect,
}: TrajectoryScrubberProps) {
  const [hovered, setHovered] = useState<number | null>(null);

  const durations = useMemo(() => stepDurationsMs(steps), [steps]);
  const widths = useMemo(() => segmentWidthsPct(durations), [durations]);
  const centers = useMemo(() => {
    const out: number[] = [];
    let x = 0;
    for (const w of widths) {
      out.push(x + w / 2);
      x += w;
    }
    return out;
  }, [widths]);

  const paths = useMemo(
    () => heatPath(centers, signals.heat, 20, 23),
    [centers, signals.heat],
  );

  if (steps.length === 0) return null;

  const hasPhases = phaseByStep.size > 0;
  const hoveredStep = hovered != null ? steps[hovered] : null;
  const hoveredPhase = hoveredStep
    ? (phaseByStep.get(Number(hoveredStep.step_id)) ?? null)
    : null;
  // Keep the tooltip bubble inside the bar regardless of segment position.
  const tooltipLeft =
    hovered != null ? Math.min(86, Math.max(14, centers[hovered])) : 0;

  const dimmed = (i: number) => matchedIndices != null && !matchedIndices.has(i);

  const markerFor = (i: number) => {
    const step = steps[i];
    const isHighlight = highlightIds.has(Number(step.step_id));
    if (!isHighlight && !signals.errors[i]) return null;
    return (
      <span
        key={step.step_id}
        className="pointer-events-none absolute -translate-x-1/2"
        style={{ left: `${centers[i]}%`, opacity: dimmed(i) ? 0.25 : 1 }}
      >
        {isHighlight ? (
          <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-500" />
        ) : (
          <TriangleAlert className="h-2.5 w-2.5 text-red-500" />
        )}
      </span>
    );
  };

  return (
    <div className="relative select-none">
      {/* Hover preview bubble. Rendered below the track — the scrubber sits
          sticky at the top of the pane, so above would leave the viewport. */}
      {hoveredStep && (
        <div
          className="border-border bg-popover text-popover-foreground pointer-events-none absolute top-full z-20 mt-1.5 w-56 -translate-x-1/2 rounded-md border p-2 text-left shadow-md"
          style={{ left: `${tooltipLeft}%` }}
          role="presentation"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <span className="font-mono">Step {hoveredStep.step_id}</span>
            {hoveredPhase && (
              <span className="text-muted-foreground flex min-w-0 items-center gap-1 truncate">
                <span
                  className="h-2 w-2 shrink-0 rounded-sm"
                  style={{ background: colorFor.get(hoveredPhase) }}
                />
                <span className="truncate">{hoveredPhase}</span>
              </span>
            )}
          </div>
          {hovered != null && (
            <div className="text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 font-mono text-[10px]">
              <span>+{formatMs(durations[hovered])}</span>
              {stepTokens(hoveredStep) != null && (
                <span>{(stepTokens(hoveredStep) ?? 0).toLocaleString()} tok</span>
              )}
              {highlightIds.has(Number(hoveredStep.step_id)) && (
                <span className="text-amber-500">★ key step</span>
              )}
              {hovered != null && signals.errors[hovered] && (
                <span className="text-red-500">error output</span>
              )}
            </div>
          )}
          {stepPreview(hoveredStep) && (
            <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px] leading-snug">
              {stepPreview(hoveredStep)}
            </p>
          )}
        </div>
      )}

      {/* Interest curve (single sequential hue — magnitude, not identity) */}
      <svg
        viewBox="0 0 100 24"
        preserveAspectRatio="none"
        className="block h-7 w-full"
        aria-hidden="true"
      >
        <path d={paths.area} fill="var(--phase-1)" fillOpacity="0.18" />
        <path
          d={paths.line}
          fill="none"
          stroke="var(--phase-1)"
          strokeOpacity="0.85"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* Phase-colored track */}
      <div className="flex h-2.5 items-stretch overflow-hidden rounded-sm">
        {steps.map((step, i) => {
          const phase = phaseByStep.get(Number(step.step_id));
          const color = hasPhases
            ? (colorFor.get(phase ?? "") ?? "var(--phase-other)")
            : "var(--muted-foreground)";
          const isActive = activeIndex === i;
          return (
            <button
              key={step.step_id}
              type="button"
              aria-label={`Jump to step ${step.step_id}${phase ? ` — ${phase}` : ""}`}
              onClick={() => onStepSelect(i)}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered((h) => (h === i ? null : h))}
              onFocus={() => setHovered(i)}
              onBlur={() => setHovered((h) => (h === i ? null : h))}
              style={{
                width: `${widths[i]}%`,
                background: color,
                opacity: dimmed(i) ? 0.15 : hasPhases ? 1 : 0.35,
              }}
              className={
                "min-w-[3px] border-r border-background transition-[filter] last:border-r-0 hover:brightness-125 focus-visible:outline focus-visible:outline-1 focus-visible:outline-ring " +
                (isActive ? "brightness-125" : "")
              }
            />
          );
        })}
      </div>

      {/* Event markers (★ key steps, ⚠ failed-looking output) */}
      <div className="relative mt-0.5 h-3">
        {steps.map((_, i) => markerFor(i))}
      </div>

      {/* Playhead */}
      {activeIndex != null && centers[activeIndex] != null && (
        <div
          className="pointer-events-none absolute top-0 bottom-3 z-10 flex -translate-x-1/2 flex-col items-center transition-[left] duration-150 ease-out"
          style={{ left: `${centers[activeIndex]}%` }}
        >
          <div className="border-t-foreground/70 h-0 w-0 border-x-4 border-t-[5px] border-x-transparent" />
          <div className="bg-foreground/70 w-px flex-1" />
        </div>
      )}
    </div>
  );
}
