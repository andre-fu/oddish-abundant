"use client";

import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import useSWR from "swr";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Route,
  Download,
  ImageOff,
  Search,
  X,
  Star,
  Undo2,
  Link2,
  Check,
} from "lucide-react";
import {
  StepHeader,
  ToolCallBlock,
  ObservationBlock,
} from "@/components/trajectory-blocks";
import { TrajectoryOverview } from "@/components/trajectory-overview";
import { TrajectoryScrubber } from "@/components/trajectory-scrubber";
import { fetcher } from "@/lib/api";
import type {
  Trajectory,
  TrajectoryStep,
  TrajectorySummary,
  MessageContent,
  ObservationContent,
  ContentPart,
} from "@/lib/types";
import {
  computeStepSignals,
  phaseColorVars,
} from "@/lib/trajectory-metrics";

import { formatMs } from "@/lib/utils";

function formatStepDuration(
  prevTimestamp: string | null,
  currentTimestamp: string | null,
): string | null {
  if (!prevTimestamp || !currentTimestamp) return null;
  const prev = new Date(prevTimestamp).getTime();
  const current = new Date(currentTimestamp).getTime();
  const diff = current - prev;
  if (diff < 0 || Number.isNaN(diff)) return null;
  return formatMs(diff);
}

interface ImageError {
  status: number;
  message: string;
}

function getTextFromContent(
  content: MessageContent | ObservationContent,
): string {
  if (content === null || content === undefined) {
    return "";
  }
  if (typeof content === "string") {
    return content;
  }

  return content
    .filter(
      (part): part is ContentPart & { type: "text" } => part.type === "text",
    )
    .map((part) => part.text || "")
    .join("\n");
}

function getFirstLine(
  content: MessageContent | ObservationContent,
): string | null {
  const text = getTextFromContent(content);
  return text?.split("\n")[0] || null;
}

/**
 * Collect all human-readable text from a step (message, reasoning, tool call
 * names + arguments, and observations) into a single lower-cased string for
 * keyword matching.
 */
function getStepSearchText(step: TrajectoryStep): string {
  const parts: string[] = [getTextFromContent(step.message)];

  if (step.reasoning_content) {
    parts.push(step.reasoning_content);
  }

  if (step.tool_calls) {
    for (const tc of step.tool_calls) {
      parts.push(tc.function_name);
      try {
        parts.push(JSON.stringify(tc.arguments));
      } catch {
        // Ignore arguments that can't be stringified (e.g. circular refs).
      }
    }
  }

  if (step.observation) {
    for (const result of step.observation.results) {
      parts.push(getTextFromContent(result.content));
    }
  }

  if (step.model_name) {
    parts.push(step.model_name);
  }

  return parts.join("\n").toLowerCase();
}

function stepMatchesQuery(
  step: TrajectoryStep,
  lowerQuery: string,
  extraText?: string,
): boolean {
  if (!lowerQuery) return true;
  if (extraText && extraText.includes(lowerQuery)) return true;
  return getStepSearchText(step).includes(lowerQuery);
}

function downloadTrajectoryJson(trajectory: Trajectory, trialId: string) {
  const blob = new Blob([JSON.stringify(trajectory, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `trajectory-${trialId}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Nearest ancestor that actually scrolls (the drawer's tab body). */
function getScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = window.getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
    node = node.parentElement;
  }
  return null;
}

function ImageWithFallback({ src, path }: { src: string; path: string }) {
  const [error, setError] = useState<ImageError | null>(null);

  const handleError = async () => {
    try {
      const response = await fetch(src);
      let message = response.statusText || "Failed to load image";
      if (!response.ok) {
        try {
          const json = await response.json();
          message = json.detail || json.error || message;
        } catch {
          // Ignore malformed JSON error payloads.
        }
      }
      setError({ status: response.status, message });
    } catch {
      setError({ status: 0, message: "Network error" });
    }
  };

  if (error) {
    return (
      <div className="my-2">
        <div className="rounded border border-dashed border-muted-foreground/50 bg-muted/50 p-4 text-sm">
          <div className="mb-2 flex items-center gap-2 text-muted-foreground">
            <ImageOff className="h-4 w-4" />
            <span className="font-medium">Image unavailable</span>
            {error.status > 0 && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs">
                {error.status}
              </span>
            )}
          </div>
          <div className="break-all font-mono text-xs text-muted-foreground/80">
            {path}
          </div>
          <div className="mt-2 text-xs text-muted-foreground/60">
            {error.message}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="my-2">
      <img
        src={src}
        alt={`Image: ${path}`}
        className="h-auto max-w-full rounded border border-border"
        style={{ maxHeight: "400px" }}
        loading="lazy"
        onError={handleError}
      />
      <div className="mt-1 text-xs text-muted-foreground">{path}</div>
    </div>
  );
}

function ContentRenderer({
  content,
  trialId,
  apiBaseUrl,
}: {
  content: MessageContent | ObservationContent;
  trialId: string;
  apiBaseUrl: string;
}) {
  if (content === null || content === undefined) {
    return <span className="italic text-muted-foreground">(empty)</span>;
  }

  if (typeof content === "string") {
    return (
      <div className="whitespace-pre-wrap wrap-break-word text-sm">
        {content || (
          <span className="italic text-muted-foreground">(empty)</span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {content.map((part, idx) => {
        if (part.type === "text") {
          return (
            <div
              key={idx}
              className="whitespace-pre-wrap wrap-break-word text-sm"
            >
              {part.text}
            </div>
          );
        }

        if (part.type === "image" && part.source?.path) {
          const encodedPath = part.source.path
            .split("/")
            .map((segment) => encodeURIComponent(segment))
            .join("/");
          const imageUrl = `${apiBaseUrl}/trials/${encodeURIComponent(trialId)}/files/agent/${encodedPath}`;
          return (
            <ImageWithFallback
              key={idx}
              src={imageUrl}
              path={part.source.path}
            />
          );
        }

        return null;
      })}
    </div>
  );
}

// =============================================================================
// Step Metrics Bar Component (compact version for individual steps)
// =============================================================================

function StepMetricsBar({ metrics }: { metrics: TrajectoryStep["metrics"] }) {
  if (!metrics) return null;

  const cached = metrics.cached_tokens ?? 0;
  const prompt = metrics.prompt_tokens ?? 0;
  const completion = metrics.completion_tokens ?? 0;

  const nonCachedPrompt = Math.max(0, prompt - cached);
  const total = nonCachedPrompt + cached + completion;

  const segments = [
    { key: "cached", value: cached, color: "bg-emerald-500", label: "Cached" },
    {
      key: "prompt",
      value: nonCachedPrompt,
      color: "bg-blue-500",
      label: "Prompt",
    },
    {
      key: "completion",
      value: completion,
      color: "bg-purple-500",
      label: "Output",
    },
  ].filter((s) => s.value > 0);

  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      {/* Mini token bar */}
      {total > 0 && (
        <div className="flex items-center gap-1.5">
          <div className="flex h-1.5 w-16 gap-px overflow-hidden rounded-full">
            {segments.map((segment) => (
              <div
                key={segment.key}
                className={segment.color}
                style={{ width: `${(segment.value / total) * 100}%` }}
              />
            ))}
          </div>
          <span>{total.toLocaleString()}</span>
        </div>
      )}
      {/* Token breakdown */}
      {segments.map((segment) => (
        <span key={segment.key} className="flex items-center gap-1">
          <span className={`h-1.5 w-1.5 rounded-full ${segment.color}`} />
          {segment.value.toLocaleString()}
        </span>
      ))}
      {/* Cost */}
      {metrics.cost_usd && metrics.cost_usd > 0 && (
        <span className="font-medium text-green-500">
          ${metrics.cost_usd.toFixed(4)}
        </span>
      )}
    </div>
  );
}

// =============================================================================
// StepTrigger Component
// =============================================================================

function StepTrigger({
  step,
  prevTimestamp,
  startTimestamp,
  isHighlight,
}: {
  step: TrajectoryStep;
  prevTimestamp: string | null;
  startTimestamp: string | null;
  isHighlight: boolean;
}) {
  const stepDuration = formatStepDuration(prevTimestamp, step.timestamp);
  const sinceStart = formatStepDuration(startTimestamp, step.timestamp);
  const firstLine = getFirstLine(step.message)?.slice(0, 60) || null;

  return (
    <StepHeader
      index={step.step_id}
      source={step.source}
      model={step.model_name}
      preview={firstLine}
      badges={
        isHighlight || stepDuration || sinceStart ? (
          <>
            {isHighlight && (
              <Star
                aria-label="Key step"
                className="h-3 w-3 fill-amber-400 text-amber-500"
              />
            )}
            {stepDuration && (
              <Badge
                variant="secondary"
                className="px-1.5 py-0 text-[10px] font-normal"
              >
                +{stepDuration}
              </Badge>
            )}
            {sinceStart && (
              <Badge
                variant="outline"
                className="px-1.5 py-0 text-[10px] font-normal"
              >
                @{sinceStart}
              </Badge>
            )}
          </>
        ) : undefined
      }
    />
  );
}

// =============================================================================
// StepContent Component
// =============================================================================

function StepContent({
  step,
  trialId,
  apiBaseUrl,
}: {
  step: TrajectoryStep;
  trialId: string;
  apiBaseUrl: string;
}) {
  return (
    <div className="space-y-3 text-sm">
      {/* Message */}
      {step.message && (
        <ContentRenderer
          content={step.message}
          trialId={trialId}
          apiBaseUrl={apiBaseUrl}
        />
      )}

      {/* Reasoning */}
      {step.reasoning_content && (
        <div>
          <h5 className="mb-1 text-xs font-medium text-muted-foreground">
            Reasoning
          </h5>
          <div className="whitespace-pre-wrap rounded border border-blue-500/20 bg-blue-500/10 p-2 text-xs">
            {step.reasoning_content}
          </div>
        </div>
      )}

      {/* Tool Calls */}
      {step.tool_calls && step.tool_calls.length > 0 && (
        <div>
          <h5 className="mb-1 text-xs font-medium text-muted-foreground">
            Tool Calls
          </h5>
          <div className="space-y-2">
            {step.tool_calls.map((tc) => (
              <ToolCallBlock
                key={tc.tool_call_id}
                name={tc.function_name}
                args={JSON.stringify(tc.arguments, null, 2)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Observations */}
      {step.observation && step.observation.results.length > 0 && (
        <div>
          <h5 className="mb-1 text-xs font-medium text-muted-foreground">
            Observations
          </h5>
          <div className="space-y-2">
            {step.observation.results.map((result, idx) => {
              const text = getTextFromContent(result.content);
              const hasMultimodalContent =
                !!result.content &&
                typeof result.content !== "string" &&
                result.content.some((part) => part.type === "image");

              if (!hasMultimodalContent) {
                return (
                  <ObservationBlock key={idx} content={text || "(empty)"} />
                );
              }

              return (
                <div
                  key={idx}
                  className="rounded border border-border/60 bg-muted/20 p-2"
                >
                  <ContentRenderer
                    content={result.content}
                    trialId={trialId}
                    apiBaseUrl={apiBaseUrl}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Metrics */}
      {step.metrics && (
        <div className="border-t border-border/50 pt-2">
          <StepMetricsBar metrics={step.metrics} />
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Main TrajectoryViewer Component
// =============================================================================

interface TrajectoryViewerProps {
  trialId: string;
  /**
   * Whether the backend recorded an ATIF trajectory for this trial
   * (mirrors ``TrialResponse.has_trajectory``).  When ``false`` we skip
   * the fetch entirely — the endpoint would just return ``null`` after
   * a multi-second S3 probe, and some trials (older rows with a stale
   * ``harbor_result_path`` pointing at the decommissioned Modal volume)
   * additionally surface a spurious 403 on the local-fallback branch.
   * ``undefined`` preserves legacy behaviour (always fetch) for
   * consumers that haven't been updated.
   */
  hasTrajectory?: boolean;
  apiBaseUrl?: string;
}

export function TrajectoryViewer({
  trialId,
  hasTrajectory,
  apiBaseUrl = "/api",
}: TrajectoryViewerProps) {
  const shouldFetch = hasTrajectory !== false;
  const {
    data: trajectory,
    isLoading,
    error,
  } = useSWR<Trajectory | null>(
    shouldFetch ? `${apiBaseUrl}/trials/${trialId}/trajectory` : null,
    fetcher,
    {
      revalidateOnFocus: false,
    },
  );

  // The LLM summary drives the overview card, phase colors on the scrubber
  // and step list, and the ★ markers. It's optional — public share views
  // have no summary endpoint (404) and the whole page degrades gracefully.
  const {
    data: summaryData,
    error: summaryError,
    isLoading: summaryLoading,
    mutate: retrySummary,
  } = useSWR<TrajectorySummary | null>(
    shouldFetch && trajectory
      ? `${apiBaseUrl}/trials/${trialId}/trajectory/summary`
      : null,
    fetcher,
    { revalidateOnFocus: false },
  );

  const [expandedSteps, setExpandedSteps] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [flashIndex, setFlashIndex] = useState<number | null>(null);
  // Scroll offset to restore via the "Back" pill after a jump (back-linking).
  const [returnScroll, setReturnScroll] = useState<number | null>(null);
  // Phase chip briefly ringed in the overview after a step's chip is clicked.
  const [overviewFlashPhase, setOverviewFlashPhase] = useState<string | null>(
    null,
  );
  const [copiedStepId, setCopiedStepId] = useState<number | null>(null);
  const stepRefs = useRef<(HTMLDivElement | null)[]>([]);
  const overviewRef = useRef<HTMLDivElement | null>(null);
  const scrubberRef = useRef<HTMLDivElement | null>(null);
  const stepReset = useRef<string | null>(null);
  const appliedHash = useRef<string | null>(null);
  const flashTimer = useRef<number | null>(null);

  // Reset per-trial UI state when switching to a different trial
  useEffect(() => {
    if (trialId !== stepReset.current) {
      stepReset.current = trialId;
      setExpandedSteps([]);
      setQuery("");
      setActiveIndex(null);
      setFlashIndex(null);
      setReturnScroll(null);
      setOverviewFlashPhase(null);
      setCopiedStepId(null);
      // Otherwise an unchanged hash across trials (e.g. both #step-1) would
      // look "already applied" and the deep link would silently no-op.
      appliedHash.current = null;
    }
  }, [trialId]);

  const steps = useMemo(() => trajectory?.steps ?? [], [trajectory]);

  const stepIdToIndex = useCallback(
    (stepId: number) =>
      // step_id is typed number but arrives as a string from some producers;
      // strict === would return -1 and the scroll would silently no-op.
      steps.findIndex((s) => Number(s.step_id) === Number(stepId)),
    [steps],
  );

  // Phase + highlight lookups from the summary (empty maps without one).
  const phases = useMemo(() => summaryData?.phases ?? [], [summaryData]);
  const colorFor = useMemo(
    () => phaseColorVars(phases.map((p) => p.label)),
    [phases],
  );
  const phaseByStep = useMemo(() => {
    const map = new Map<number, string>();
    for (const p of phases)
      for (const id of p.step_ids) map.set(Number(id), p.label);
    return map;
  }, [phases]);
  const highlightById = useMemo(() => {
    const map = new Map<number, { title: string; why: string }>();
    for (const h of summaryData?.highlights ?? [])
      map.set(Number(h.step_id), { title: h.title, why: h.why });
    return map;
  }, [summaryData]);
  const highlightIds = useMemo(
    () => new Set(highlightById.keys()),
    [highlightById],
  );

  // Summary-derived text per step (phase label + gist, highlight title +
  // why), folded into the search corpus so e.g. typing a phase name pulls
  // up that phase's steps even when the raw step text never uses the word.
  const searchExtraByStep = useMemo(() => {
    const map = new Map<number, string>();
    const add = (id: number, text: string) => {
      map.set(id, `${map.get(id) ?? ""}\n${text}`.toLowerCase());
    };
    for (const p of phases)
      for (const id of p.step_ids) add(Number(id), `${p.label}\n${p.gist}`);
    for (const [id, h] of highlightById) add(id, `${h.title}\n${h.why}`);
    return map;
  }, [phases, highlightById]);

  const signals = useMemo(
    () => computeStepSignals(steps, highlightIds),
    [steps, highlightIds],
  );

  // Filter steps by keyword, keeping each step's original index so timing,
  // refs, and scrubber clicks stay consistent with the full trajectory.
  const lowerQuery = query.trim().toLowerCase();
  const visibleSteps = useMemo(() => {
    const all = steps.map((step, idx) => ({ step, idx }));
    if (!lowerQuery) return all;
    return all.filter(({ step }) =>
      stepMatchesQuery(
        step,
        lowerQuery,
        searchExtraByStep.get(Number(step.step_id)),
      ),
    );
  }, [steps, lowerQuery, searchExtraByStep]);

  // While a filter is active the scrubber dims non-matching segments so the
  // track and the filtered list tell the same story. Null = no filter.
  const matchedIndices = useMemo(
    () => (lowerQuery ? new Set(visibleSteps.map(({ idx }) => idx)) : null),
    [lowerQuery, visibleSteps],
  );

  const flashStep = useCallback((index: number) => {
    setFlashIndex(index);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlashIndex(null), 1600);
  }, []);

  const handleStepClick = useCallback(
    (index: number) => {
      const stepKey = `step-${index}`;
      // The scrubber spans every step, so a click may target a step the
      // active filter is hiding — clear the filter so it can be shown.
      if (lowerQuery && !visibleSteps.some(({ idx }) => idx === index)) {
        setQuery("");
      }
      setExpandedSteps((prev) =>
        prev.includes(stepKey) ? prev : [...prev, stepKey],
      );
      // Remember where the reader was so the "Back" pill can return there.
      const scroller = getScrollParent(scrubberRef.current);
      if (scroller) setReturnScroll(scroller.scrollTop);
      flashStep(index);
      // Scroll to step after a brief delay for accordion animation
      setTimeout(() => {
        stepRefs.current[index]?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 50);
    },
    [lowerQuery, visibleSteps, flashStep],
  );

  const overviewFlashTimer = useRef<number | null>(null);
  const scrollToOverview = useCallback((phaseLabel?: string) => {
    overviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (phaseLabel) {
      setOverviewFlashPhase(phaseLabel);
      if (overviewFlashTimer.current)
        window.clearTimeout(overviewFlashTimer.current);
      overviewFlashTimer.current = window.setTimeout(
        () => setOverviewFlashPhase(null),
        1600,
      );
    }
  }, []);

  const copyTimer = useRef<number | null>(null);
  const copyStepLink = useCallback((stepId: number) => {
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}#step-${stepId}`;
    void navigator.clipboard?.writeText(url).then(() => {
      setCopiedStepId(stepId);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedStepId(null), 1600);
    });
  }, []);

  const handleBack = useCallback(() => {
    if (returnScroll == null) return;
    const scroller = getScrollParent(scrubberRef.current);
    scroller?.scrollTo({ top: returnScroll, behavior: "smooth" });
    setReturnScroll(null);
  }, [returnScroll]);

  // Scroll spy: track which step sits under the sticky scrubber so its
  // playhead follows the reader (and clicking the track scrubs the list).
  useEffect(() => {
    if (!steps.length) return;
    const scroller = getScrollParent(scrubberRef.current);
    const target: HTMLElement | Window = scroller ?? window;
    let raf = 0;

    const update = () => {
      raf = 0;
      const barBottom =
        scrubberRef.current?.getBoundingClientRect().bottom ?? 0;
      let current: number | null = null;
      for (let i = 0; i < stepRefs.current.length; i++) {
        const el = stepRefs.current[i];
        if (!el || !el.isConnected) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= barBottom + 16) {
          current = i;
        } else {
          break;
        }
      }
      setActiveIndex(current);
    };

    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };

    update();
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      target.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [steps.length, visibleSteps]);

  // Resolve a #step-<step_id> hash once the trajectory has loaded. The hash
  // carries a step_id, not an array index; handleStepClick takes an index.
  useEffect(() => {
    if (!steps.length) return;

    const apply = () => {
      const hash = window.location.hash;
      if (hash === appliedHash.current) return;
      const m = /^#step-(\d+)$/.exec(hash);
      if (!m) return;
      appliedHash.current = hash;
      const idx = stepIdToIndex(Number(m[1]));
      if (idx >= 0) {
        setDeepLinkError(null);
        handleStepClick(idx);
      } else {
        setDeepLinkError(`Step ${m[1]} is not in this trajectory.`);
      }
    };

    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [steps, stepIdToIndex, handleStepClick]);

  if (isLoading) {
    return (
      <div className="space-y-3 p-4">
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 text-center">
        <Route className="mx-auto mb-2 h-8 w-8 text-red-500" />
        <p className="text-sm text-muted-foreground">
          Failed to load trajectory
        </p>
        <p className="mt-1 text-xs text-red-500">{error.message}</p>
      </div>
    );
  }

  if (!trajectory) {
    return (
      <div className="p-6 text-center">
        <Route className="mx-auto mb-3 h-10 w-10 text-muted-foreground/50" />
        <p className="text-sm font-medium text-muted-foreground">
          No trajectory available
        </p>
        <p className="mx-auto mt-1 max-w-xs text-xs text-muted-foreground/70">
          This trial doesn't have ATIF trajectory data. Trajectories are
          recorded for agents that support the ATIF format.
        </p>
      </div>
    );
  }

  const totalTokens =
    (trajectory.final_metrics?.total_prompt_tokens ?? 0) +
    (trajectory.final_metrics?.total_completion_tokens ?? 0);

  return (
    <div className="p-4 pt-0">
      {/* Sticky scrubber — always in reach while reading the step list. */}
      <div
        ref={scrubberRef}
        className="bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky top-0 z-10 -mx-4 border-b px-4 pt-3 pb-1 backdrop-blur"
      >
        <TrajectoryScrubber
          steps={steps}
          signals={signals}
          phaseByStep={phaseByStep}
          colorFor={colorFor}
          highlightIds={highlightIds}
          activeIndex={activeIndex}
          matchedIndices={matchedIndices}
          onStepSelect={handleStepClick}
        />
        {returnScroll != null && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleBack}
            className="absolute top-1.5 right-4 z-20 h-6 gap-1 px-2 text-[11px] shadow-sm"
          >
            <Undo2 className="h-3 w-3" />
            Back
          </Button>
        )}
      </div>

      <div ref={overviewRef} className="scroll-mt-20 pt-3">
        <TrajectoryOverview
          summary={summaryData}
          isLoading={summaryLoading}
          error={summaryError}
          onRetry={() => retrySummary()}
          colorFor={colorFor}
          flashPhase={overviewFlashPhase}
          stepIdToIndex={stepIdToIndex}
          onStepSelect={handleStepClick}
        />
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center justify-between text-sm font-medium">
            <span className="flex items-center gap-2">
              <Route className="h-4 w-4" />
              Trajectory
            </span>
            <span className="flex items-center gap-2">
              <span className="text-xs font-normal text-muted-foreground">
                {lowerQuery
                  ? `${visibleSteps.length} of ${steps.length} steps`
                  : `${steps.length} steps`}
                {totalTokens > 0 && (
                  <> · {totalTokens.toLocaleString()} tok</>
                )}
                {trajectory.final_metrics?.total_cost_usd && (
                  <> · ${trajectory.final_metrics.total_cost_usd.toFixed(4)}</>
                )}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => downloadTrajectoryJson(trajectory, trialId)}
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </Button>
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto pt-1">
          {deepLinkError && (
            <div className="mb-2 text-sm text-muted-foreground">
              {deepLinkError}
            </div>
          )}
          {/* Step search */}
          <div className="relative mb-4">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter steps by keyword…"
              className="h-9 pl-8 pr-8 text-sm"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 p-0 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>

          {/* Steps Accordion */}
          {visibleSteps.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              No steps match{" "}
              <span className="font-medium text-foreground">
                &ldquo;{query.trim()}&rdquo;
              </span>
            </div>
          ) : (
            <Accordion
              type="multiple"
              value={expandedSteps}
              onValueChange={setExpandedSteps}
            >
              {visibleSteps.map(({ step, idx }) => {
                const phaseLabel = phaseByStep.get(Number(step.step_id));
                const phaseColor = phaseLabel
                  ? colorFor.get(phaseLabel)
                  : undefined;
                const highlight = highlightById.get(Number(step.step_id));
                return (
                  <AccordionItem
                    key={step.step_id}
                    value={`step-${idx}`}
                    ref={(el: HTMLDivElement | null) => {
                      stepRefs.current[idx] = el;
                    }}
                    style={{ borderLeftColor: phaseColor ?? "transparent" }}
                    className={
                      "scroll-mt-20 border-l-2 pl-2 transition-shadow " +
                      (flashIndex === idx
                        ? "rounded-md ring-2 ring-primary/50"
                        : "")
                    }
                  >
                    <AccordionTrigger className="py-3 hover:no-underline">
                      <StepTrigger
                        step={step}
                        prevTimestamp={
                          idx > 0 ? (steps[idx - 1]?.timestamp ?? null) : null
                        }
                        startTimestamp={steps[0]?.timestamp ?? null}
                        isHighlight={!!highlight}
                      />
                    </AccordionTrigger>
                    <AccordionContent>
                      {/* Back-links: this step's phase (→ overview), the
                          reason the summary flagged it, and a shareable
                          #step-N link. */}
                      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                        {phaseLabel && (
                          <button
                            type="button"
                            onClick={() => scrollToOverview(phaseLabel)}
                            title="Show in overview"
                            className="border-border hover:bg-muted flex items-center gap-1.5 rounded-full border px-2 py-0.5"
                          >
                            <span
                              className="h-2 w-2 rounded-sm"
                              style={{ background: phaseColor }}
                            />
                            {phaseLabel}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => copyStepLink(Number(step.step_id))}
                          title="Copy link to this step"
                          className="border-border text-muted-foreground hover:bg-muted hover:text-foreground flex items-center gap-1.5 rounded-full border px-2 py-0.5"
                        >
                          {copiedStepId === Number(step.step_id) ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-500" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Link2 className="h-3 w-3" />
                              Copy link
                            </>
                          )}
                        </button>
                        {highlight && (
                          <span className="text-muted-foreground flex min-w-0 items-center gap-1.5">
                            <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" />
                            <span className="truncate">
                              <span className="text-foreground font-medium">
                                {highlight.title}
                              </span>
                              {highlight.why && <> — {highlight.why}</>}
                            </span>
                          </span>
                        )}
                      </div>
                      <StepContent
                        step={step}
                        trialId={trialId}
                        apiBaseUrl={apiBaseUrl}
                      />
                    </AccordionContent>
                  </AccordionItem>
                );
              })}
            </Accordion>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
