/**
 * Age × screen-time-hours dose grid.
 *
 * HONESTY NOTE: the corpus has no per-hour-bin tables — only ~20 studies that
 * report a single "per additional hour" odds ratio (plus a handful in other
 * units). So every grid value here is a LINEAR extrapolation: a domain/age
 * band's weighted-median per-hour effect, multiplied by the hour-bin midpoint.
 * It is NOT measured hour-by-hour data, and most cells have too few studies to
 * show at all. The grid's main job is to make that evidence gap visible.
 *
 * Only odds-ratio / percent slopes feed the numeric cells (they convert to the
 * common display scale via effectToImpact). β / unit-change slopes can't be
 * merged into a % and are surfaced separately as native-unit notes.
 */

import type { HealthDomain } from '../types/research.ts';
import { effectToImpact } from './effectSize.ts';

export const AGE_BANDS: [number, number][] = [
  [0, 2],
  [2, 5],
  [5, 9],
  [9, 18],
];
export const HOUR_BINS: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 4],
  [4, 8],
];

export const ageBandLabel = ([lo, hi]: [number, number]) => `${lo}–${hi}y`;
export const hourBinLabel = ([lo, hi]: [number, number]) => `${lo}–${hi}h`;
const binMidpoint = ([lo, hi]: [number, number]) => (lo + hi) / 2;

const MIN_STUDIES_CELL = 2;

interface PerHourStudy {
  domain: HealthDomain;
  meanAge: number;
  sampleSize: number;
  perHourEffect: number;
  perHourEffectType: 'none' | 'oddsRatio' | 'percent' | 'beta' | 'unitChange';
  perHourEffectUnit: string;
}

export interface CellEstimate {
  value: number | null; // signed % on the display scale, or null if insufficient
  n: number; // studies backing the per-hour slope for this domain+age band
  source: 'measured' | 'extrapolated' | 'insufficient';
}

/** Convert a single per-hour odds-ratio / percent slope to a signed per-hour %. */
function slopeToPerHourPct(s: PerHourStudy): number | null {
  if (s.perHourEffectType === 'oddsRatio') {
    const or = s.perHourEffect;
    if (!(or > 0)) return null;
    // OR > 1 => more screen time worsens the outcome; OR < 1 => improves it.
    return effectToImpact({
      effectType: 'oddsRatio',
      effectValue: or,
      effectDirection: or >= 1 ? 'worse' : 'better',
    });
  }
  if (s.perHourEffectType === 'percent') {
    // perHourEffect sign convention: negative = worse, positive = better.
    return effectToImpact({
      effectType: 'percent',
      effectValue: Math.abs(s.perHourEffect),
      effectDirection: s.perHourEffect < 0 ? 'worse' : 'better',
    });
  }
  return null; // β / unitChange handled as native-unit notes, not grid values
}

function weightedMedian(points: { v: number; w: number }[]): number {
  const sorted = [...points].sort((a, b) => a.v - b.v);
  const total = sorted.reduce((acc, x) => acc + x.w, 0);
  let cum = 0;
  for (const x of sorted) {
    cum += x.w;
    if (cum >= total / 2) return x.v;
  }
  return sorted[sorted.length - 1].v;
}

function inBand(age: number, [lo, hi]: [number, number]): boolean {
  return age > 0 && age >= lo && age < hi;
}

/**
 * The per-hour % slope for one domain + age band (weighted median across the
 * odds-ratio/percent studies there), plus the contributing study count.
 */
function perHourSlope(
  studies: PerHourStudy[],
  domain: HealthDomain,
  ageBand: [number, number],
): { slope: number | null; n: number } {
  const pts: { v: number; w: number }[] = [];
  for (const s of studies) {
    if (s.domain !== domain || !inBand(s.meanAge, ageBand)) continue;
    const pct = slopeToPerHourPct(s);
    if (pct === null) continue;
    pts.push({ v: pct, w: Math.sqrt(Math.max(1, s.sampleSize || 0)) });
  }
  if (pts.length < MIN_STUDIES_CELL) return { slope: null, n: pts.length };
  return { slope: weightedMedian(pts), n: pts.length };
}

/** One grid cell: per-hour slope × hour-bin midpoint (linear extrapolation). */
export function cellEstimate(
  studies: PerHourStudy[],
  domain: HealthDomain,
  ageBand: [number, number],
  hourBin: [number, number],
): CellEstimate {
  const { slope, n } = perHourSlope(studies, domain, ageBand);
  if (slope === null) return { value: null, n, source: 'insufficient' };
  const value = Math.round(slope * binMidpoint(hourBin) * 10) / 10;
  return { value, n, source: 'extrapolated' };
}

/** Full AGE_BANDS × HOUR_BINS grid for a domain. */
export function domainGrid(studies: PerHourStudy[], domain: HealthDomain): CellEstimate[][] {
  return AGE_BANDS.map((ageBand) =>
    HOUR_BINS.map((hourBin) => cellEstimate(studies, domain, ageBand, hourBin)),
  );
}

/** Native-unit slopes (β / unit-change) that can't enter the % grid — shown as notes. */
export function nativeUnitNote(
  studies: PerHourStudy[],
  domain: HealthDomain,
  ageBand: [number, number],
): string | null {
  const native = studies.filter(
    (s) =>
      s.domain === domain &&
      inBand(s.meanAge, ageBand) &&
      (s.perHourEffectType === 'beta' || s.perHourEffectType === 'unitChange'),
  );
  if (native.length === 0) return null;
  const ex = native[0];
  const sign = ex.perHourEffect < 0 ? '' : '+';
  const unit = ex.perHourEffectUnit || (ex.perHourEffectType === 'beta' ? 'β' : 'pts');
  return `${sign}${ex.perHourEffect}/h ${unit}${native.length > 1 ? ` +${native.length - 1} more` : ''}`;
}

/** Total studies that can feed numeric cells (odds-ratio/percent w/ a usable age). */
export function gridStudyCount(studies: PerHourStudy[]): number {
  return studies.filter(
    (s) =>
      s.meanAge > 0 &&
      (s.perHourEffectType === 'oddsRatio' || s.perHourEffectType === 'percent') &&
      slopeToPerHourPct(s) !== null,
  ).length;
}
