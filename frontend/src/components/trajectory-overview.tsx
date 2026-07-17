"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Sparkles, Star, AlertCircle, Loader2, ChevronRight } from "lucide-react";
import type { TrajectorySummary } from "@/lib/types";

interface TrajectoryOverviewProps {
  summary: TrajectorySummary | null | undefined;
  isLoading: boolean;
  /** Non-404 fetch error, if any (404 = no summary for this trial → hidden). */
  error: (Error & { status?: number }) | undefined;
  onRetry: () => void;
  colorFor: ReadonlyMap<string, string>;
  /** Phase label to briefly ring — set when a step's phase chip is clicked. */
  flashPhase?: string | null;
  stepIdToIndex: (stepId: number) => number;
  onStepSelect: (index: number) => void;
}

/**
 * Single overview card for a trajectory: the run summary, its phases as a
 * clickable legend, and the key steps. Every row deep-links into the step
 * list below; the step list links back here via its phase chips.
 */
export function TrajectoryOverview({
  summary,
  isLoading,
  error,
  onRetry,
  colorFor,
  flashPhase = null,
  stepIdToIndex,
  onStepSelect,
}: TrajectoryOverviewProps) {
  if (isLoading) {
    return (
      <Card className="mb-3">
        <CardContent className="text-muted-foreground flex items-center gap-2 py-3 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" />
          Generating summary…
        </CardContent>
      </Card>
    );
  }

  if (error) {
    if (error.status === 404) return null;
    return (
      <Card className="mb-3 border-red-200">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm font-medium">
            <AlertCircle className="h-4 w-4 text-red-500" />
            Summary unavailable
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-muted-foreground text-xs">{error.message}</p>
          <Button size="sm" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!summary) return null;

  const phases = summary.phases ?? [];
  const highlights = summary.highlights ?? [];

  const jumpTo = (stepId: number) => {
    const index = stepIdToIndex(stepId);
    if (index >= 0) onStepSelect(index);
  };

  return (
    <Card className="mb-3">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm font-medium">
          <Sparkles className="h-4 w-4" />
          Overview
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {summary.summary && (
          <p className="text-foreground text-sm leading-relaxed">
            {summary.summary}
          </p>
        )}

        {/* Phase legend — doubles as navigation into the step list. */}
        {phases.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {phases.map((phase, pi) => {
              const ids = phase.step_ids;
              const range =
                ids.length === 0
                  ? ""
                  : ids.length === 1
                    ? `${ids[0]}`
                    : `${ids[0]}–${ids[ids.length - 1]}`;
              return (
                <button
                  key={`${phase.label}-${pi}`}
                  type="button"
                  disabled={ids.length === 0}
                  title={phase.gist || undefined}
                  onClick={() => jumpTo(ids[0])}
                  className={
                    "border-border hover:bg-muted flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs transition-shadow disabled:opacity-50" +
                    (flashPhase === phase.label
                      ? " ring-primary/50 ring-2"
                      : "")
                  }
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-sm"
                    style={{ background: colorFor.get(phase.label) }}
                  />
                  <span className="font-medium">{phase.label}</span>
                  {range && (
                    <span className="text-muted-foreground font-mono text-[10px]">
                      {range}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Key steps */}
        {highlights.length > 0 && (
          <ul className="space-y-0.5">
            {highlights.map((h) => {
              const index = stepIdToIndex(h.step_id);
              const disabled = index < 0;
              return (
                <li key={h.step_id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onStepSelect(index)}
                    className="group hover:bg-muted flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Star className="mt-0.5 h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">
                        <span className="text-muted-foreground font-mono text-xs">
                          {h.step_id}
                        </span>{" "}
                        {h.title}
                      </span>
                      {h.why && (
                        <span className="text-muted-foreground block text-xs">
                          {h.why}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      aria-hidden="true"
                      className="text-muted-foreground group-hover:text-foreground mt-0.5 h-4 w-4 shrink-0"
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
