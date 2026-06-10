/**
 * Corpus aggregation.
 *
 * Turns the raw study list into a pooled, uncertainty-aware estimate per health
 * domain for a chosen age + screen-time dose. This is what makes the impact
 * cards genuinely data-driven instead of a hand-tuned formula: every headline
 * number is a citation of the studies, with the spread and study count exposed.
 *
 * Estimates are sample-size weighted — a 5,000-child cohort should move the
 * median more than a 20-child pilot — using a sqrt-damped weight so a single
 * mega-study can't completely swamp the rest.
 */

import type { Study, HealthDomain, StudyDesign } from '../types/research.ts';
import { studyImpact } from './effectSize.ts';

export type PoolScope = 'ok' | 'insufficient';

export interface PooledResult {
  /** Sample-size-weighted median impact on the [-100, 100] display scale. */
  median: number;
  /** Weighted 25th / 75th percentile — the interquartile band, shown as uncertainty. */
  p25: number;
  p75: number;
  /** How many studies backed this estimate (unweighted count). */
  n: number;
  /** 'ok' = enough studies to report; 'insufficient' = too few to say anything. */
  scope: PoolScope;
}

interface WeightedValue {
  v: number;
  w: number;
}

// Minimum studies before we'll report a domain estimate at all.
const MIN_STUDIES = 3;
// Higher bar for age-banded estimates — small age slices are noisy by nature.
const MIN_STUDIES_AGE = 5;

const round1 = (x: number) => Math.round(x * 10) / 10;

// Evidence-strength multiplier by study design. The screen-time literature is
// ~70% cross-sectional, so giving RCTs/cohorts more pull moves the estimate
// toward the stronger (causal) evidence. Unknown/legacy design -> 1 (neutral).
const DESIGN_WEIGHT: Record<StudyDesign, number> = {
  rct: 3,
  cohort: 2,
  caseControl: 1.5,
  crossSectional: 1,
  review: 1,
  other: 1,
};

/**
 * Quality weight for a study = sample-size weight × design-tier weight.
 *
 * - Sample size: sqrt-damped so a mega-cohort doesn't fully swamp the pool;
 *   floor of 1 so studies with no reported size still count.
 * - Design tier: RCT 3× … cross-sectional 1× (see DESIGN_WEIGHT).
 *
 * Both components default to neutral for legacy records that predate the fields,
 * so pooling gracefully reduces to the prior behaviour when they're absent.
 */
function studyWeight(s: Study): number {
  const sizeWeight = Math.sqrt(Math.max(1, s.sampleSize ?? 0));
  const designWeight = s.studyDesign ? DESIGN_WEIGHT[s.studyDesign] : 1;
  return sizeWeight * designWeight;
}

/**
 * Weighted quantile via cumulative-midpoint plotting positions with linear
 * interpolation. `sortedAsc` must be sorted ascending by value.
 */
function weightedQuantile(sortedAsc: WeightedValue[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0].v;

  const total = sortedAsc.reduce((acc, x) => acc + x.w, 0);
  if (total <= 0) return sortedAsc[Math.floor((sortedAsc.length - 1) * q)].v;

  const positions: number[] = [];
  let cum = 0;
  for (const x of sortedAsc) {
    positions.push((cum + x.w / 2) / total);
    cum += x.w;
  }

  if (q <= positions[0]) return sortedAsc[0].v;
  const last = positions.length - 1;
  if (q >= positions[last]) return sortedAsc[last].v;

  for (let i = 0; i < last; i++) {
    if (q >= positions[i] && q <= positions[i + 1]) {
      const t = (q - positions[i]) / (positions[i + 1] - positions[i]);
      return sortedAsc[i].v + (sortedAsc[i + 1].v - sortedAsc[i].v) * t;
    }
  }
  return sortedAsc[last].v;
}

function summarize(values: WeightedValue[], scope: PoolScope): PooledResult {
  const sorted = [...values].sort((a, b) => a.v - b.v);
  return {
    median: round1(weightedQuantile(sorted, 0.5)),
    p25: round1(weightedQuantile(sorted, 0.25)),
    p75: round1(weightedQuantile(sorted, 0.75)),
    n: sorted.length,
    scope,
  };
}

/**
 * Pool studies in a domain into one quality-weighted estimate, optionally
 * narrowed to an age band (±3 years).
 *
 * Screen time deliberately does NOT affect the medians: the corpus shows no
 * dose-response (effect vs reported dose correlates at ~0, and dose is missing
 * for ~half of studies), so windowing by dose produced misleading, non-monotonic
 * numbers ("more screen time looks healthier"). Dose only drives the separate
 * AAP guideline readout in the UI.
 */
export function pooledImpact(
  studies: Study[],
  domain: HealthDomain,
  age?: number,
): PooledResult {
  const pool = studies
    .filter((s) => s.domain === domain)
    .map((s) => ({ s, v: studyImpact(s) }))
    .filter((x): x is { s: Study; v: number } => x.v !== null)
    .filter((x) => {
      if (age === undefined) return true;
      return x.s.meanAge > 0 && Math.abs(x.s.meanAge - age) <= 3;
    });

  const weighted = pool.map((x) => ({ v: x.v, w: studyWeight(x.s) }));
  const threshold = age !== undefined ? MIN_STUDIES_AGE : MIN_STUDIES;

  if (weighted.length < threshold) {
    return { median: 0, p25: 0, p75: 0, n: weighted.length, scope: 'insufficient' };
  }
  return summarize(weighted, 'ok');
}
