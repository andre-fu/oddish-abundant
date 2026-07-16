import type { TrajectoryStep } from "@/lib/types";

/**
 * Per-step duration in ms, derived from timestamps (time since the previous
 * step), index-aligned with `steps`. Steps with no usable timestamps yield 0;
 * a caller seeing an all-zero total should fall back to equal widths.
 */
export function stepDurationsMs(steps: TrajectoryStep[]): number[] {
  return steps.map((step, idx) => {
    const t = step.timestamp ? new Date(step.timestamp).getTime() : 0;
    const prev = idx > 0 ? steps[idx - 1] : null;
    const pt = prev?.timestamp ? new Date(prev.timestamp).getTime() : t;
    return Math.max(0, t - pt);
  });
}

/** Token volume for a step (prompt + completion). Null when no token data. */
export function stepTokens(step: TrajectoryStep): number | null {
  const m = step.metrics;
  if (!m) return null;
  if (m.prompt_tokens == null && m.completion_tokens == null) return null;
  return (m.prompt_tokens ?? 0) + (m.completion_tokens ?? 0);
}

const PHASE_SLOTS = 8;

/**
 * Map each distinct phase label (first-appearance order) to a categorical color
 * CSS variable. Slots 1–8 come from the validated palette; the 9th+ distinct
 * label folds into the neutral `--phase-other` (never a cycled/generated hue).
 */
export function phaseColorVars(labels: string[]): Map<string, string> {
  const seen: string[] = [];
  for (const l of labels) if (!seen.includes(l)) seen.push(l);
  const map = new Map<string, string>();
  seen.forEach((l, i) => {
    map.set(l, i < PHASE_SLOTS ? `var(--phase-${i + 1})` : "var(--phase-other)");
  });
  return map;
}

function observationText(step: TrajectoryStep): string {
  const parts: string[] = [];
  for (const result of step.observation?.results ?? []) {
    const c = result.content;
    if (typeof c === "string") {
      parts.push(c);
    } else if (Array.isArray(c)) {
      for (const p of c) if (p.type === "text" && p.text) parts.push(p.text);
    }
  }
  return parts.join("\n");
}

// Cheap tool-failure sniff over observation output. Word-bounded so e.g.
// "errors=0" still matches but "terror" doesn't; capped so a huge log dump
// doesn't stall the render pass.
const ERROR_RE =
  /\b(error|errors|exception|traceback|fatal|panic|failed|failure|denied|not found|no such file)\b/i;
const ERROR_SCAN_CHARS = 4000;

/** Heuristic: does this step's observation output look like a failure? */
export function stepLooksLikeError(step: TrajectoryStep): boolean {
  const text = observationText(step);
  if (!text) return false;
  return ERROR_RE.test(text.slice(0, ERROR_SCAN_CHARS));
}

export interface StepSignals {
  /** 0–1 "interest" per step: token/duration spikes, errors, highlights. */
  heat: number[];
  /** Per-step failure sniff (drives the error ticks on the scrubber). */
  errors: boolean[];
}

/**
 * Interest score per step for the scrubber heatmap (the "most replayed"
 * curve). Magnitude signals (tokens, wall-clock) set the base; discrete
 * events (failed-looking output, summary highlights) add fixed boosts so
 * they always poke above routine steps. Neighbor-max smoothing keeps peaks
 * at full height while lifting their shoulders so the curve reads as hills
 * rather than isolated spikes.
 */
export function computeStepSignals(
  steps: TrajectoryStep[],
  highlightIds: ReadonlySet<number>,
): StepSignals {
  const durations = stepDurationsMs(steps);
  const maxDur = Math.max(1, ...durations);
  const tokens = steps.map((s) => stepTokens(s) ?? 0);
  const maxTok = Math.max(1, ...tokens);
  const errors = steps.map(stepLooksLikeError);

  const raw = steps.map((step, i) => {
    let h = 0.45 * (tokens[i] / maxTok) + 0.25 * (durations[i] / maxDur);
    if (errors[i]) h += 0.45;
    if (highlightIds.has(Number(step.step_id))) h += 0.6;
    return Math.min(1, h);
  });

  const heat = raw.map((v, i) => {
    const prev = raw[i - 1] ?? v;
    const next = raw[i + 1] ?? v;
    return Math.max(v, (prev + 2 * v + next) / 4);
  });

  return { heat, errors };
}

/**
 * Duration-proportional segment widths (percent, summing to 100) with a
 * minimum so short steps stay clickable. Falls back to equal widths when
 * timestamps are missing/uniformly zero.
 */
export function segmentWidthsPct(
  durations: number[],
  minPct: number = 1.25,
): number[] {
  const n = durations.length;
  if (n === 0) return [];
  const total = durations.reduce((a, b) => a + b, 0);
  if (total <= 0) return durations.map(() => 100 / n);
  const clamped = durations.map((d) => Math.max((d / total) * 100, minPct));
  const sum = clamped.reduce((a, b) => a + b, 0);
  return clamped.map((w) => (w / sum) * 100);
}
