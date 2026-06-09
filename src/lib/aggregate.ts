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

export type PoolScope = 'matched' | 'domain' | 'insufficient';

export interface PooledResult {
  /** Sample-size-weighted median impact on the [-100, 100] display scale. */
  median: number;
  /** Weighted 25th / 75th percentile — the interquartile band, shown as uncertainty. */
  p25: number;
  p75: number;
  /** How many studies backed this estimate (unweighted count). */
  n: number;
  /**
   * Which pool produced it:
   * - 'matched'      = studies near the selected age AND screen-time dose
   * - 'domain'       = fell back to all studies in the domain (dose data too sparse)
   * - 'insufficient' = not enough studies to say anything
   */
  scope: PoolScope;
}

interface WeightedValue {
  v: number;
  w: number;
}

// Windows for the dose/age-specific pool, and the minimum study counts before we
// trust a pool rather than degrading to a broader (more honest) one.
const AGE_BAND_YEARS = 3;
const DOSE_BAND_HOURS = 1.5;
const MIN_MATCHED = 8;
const MIN_DOMAIN = 3;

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
 * Pool the corpus for one domain at a given age + dose. Tries an age/dose-specific
 * window first, then falls back to the whole domain, then reports insufficient.
 */
export function pooledImpact(
  studies: Study[],
  domain: HealthDomain,
  age: number,
  dose: number,
): PooledResult {
  const inDomain = studies
    .filter((s) => s.domain === domain)
    .map((s) => ({ s, v: studyImpact(s) }))
    .filter((x): x is { s: Study; v: number } => x.v !== null)
    .map((x) => ({ s: x.s, v: x.v, w: studyWeight(x.s) }));

  // Age/dose-specific pool: requires a known dose (dailyHours > 0) within the
  // dose window, and either a matching age or an unreported age (meanAge 0).
  const matched = inDomain.filter(
    (x) =>
      x.s.dailyHours > 0 &&
      Math.abs(x.s.dailyHours - dose) <= DOSE_BAND_HOURS &&
      (x.s.meanAge === 0 || Math.abs(x.s.meanAge - age) <= AGE_BAND_YEARS),
  );

  if (matched.length >= MIN_MATCHED) return summarize(matched, 'matched');
  if (inDomain.length >= MIN_DOMAIN) return summarize(inDomain, 'domain');

  return { median: 0, p25: 0, p75: 0, n: inDomain.length, scope: 'insufficient' };
}
