/**
 * Corpus aggregation.
 *
 * Turns the raw study list into a pooled, uncertainty-aware estimate per health
 * domain for a chosen age + screen-time dose. This is what makes the impact
 * cards genuinely data-driven instead of a hand-tuned formula: every headline
 * number is a citation of the studies, with the spread and study count exposed.
 */

import type { Study, HealthDomain } from '../types/research.ts';
import { studyImpact } from './effectSize.ts';

export type PoolScope = 'matched' | 'domain' | 'insufficient';

export interface PooledResult {
  /** Median impact on the [-100, 100] display scale (0 when insufficient). */
  median: number;
  /** 25th / 75th percentile — the interquartile band, shown as uncertainty. */
  p25: number;
  p75: number;
  /** How many studies backed this estimate. */
  n: number;
  /**
   * Which pool produced it:
   * - 'matched'      = studies near the selected age AND screen-time dose
   * - 'domain'       = fell back to all studies in the domain (dose data too sparse)
   * - 'insufficient' = not enough studies to say anything
   */
  scope: PoolScope;
}

// Windows for the dose/age-specific pool, and the minimum study counts before we
// trust a pool rather than degrading to a broader (more honest) one.
const AGE_BAND_YEARS = 3;
const DOSE_BAND_HOURS = 1.5;
const MIN_MATCHED = 8;
const MIN_DOMAIN = 3;

function quantile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const pos = (sortedAsc.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo);
}

function summarize(values: number[], scope: PoolScope): PooledResult {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    median: Math.round(quantile(sorted, 0.5) * 10) / 10,
    p25: Math.round(quantile(sorted, 0.25) * 10) / 10,
    p75: Math.round(quantile(sorted, 0.75) * 10) / 10,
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
    .filter((x): x is { s: Study; v: number } => x.v !== null);

  // Age/dose-specific pool: requires a known dose (dailyHours > 0) within the
  // dose window, and either a matching age or an unreported age (meanAge 0).
  const matched = inDomain
    .filter(
      (x) =>
        x.s.dailyHours > 0 &&
        Math.abs(x.s.dailyHours - dose) <= DOSE_BAND_HOURS &&
        (x.s.meanAge === 0 || Math.abs(x.s.meanAge - age) <= AGE_BAND_YEARS),
    )
    .map((x) => x.v);

  if (matched.length >= MIN_MATCHED) return summarize(matched, 'matched');

  const all = inDomain.map((x) => x.v);
  if (all.length >= MIN_DOMAIN) return summarize(all, 'domain');

  return { median: 0, p25: 0, p75: 0, n: all.length, scope: 'insufficient' };
}
