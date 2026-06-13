/**
 * Age × screen-time-hours dose grid — anchored to a common ≤2h baseline.
 *
 * All measured cells are computed ONLY from dose-bins whose reference category
 * is ≤2h/day, ensuring like-for-like comparison (eliminates the composition-
 * artifact "recovery at 4h+"). Cells require ≥5 distinct anchored bins.
 * When a study reports effects across discrete screen-time categories (doseBins),
 * those MEASURED estimates are preferred over the linear per-hour-slope
 * extrapolation. Cells backed by ≥2 doseBins show ■ (measured); cells that fall
 * back to the per-hour slope show △ (extrapolated). Empty cells = insufficient.
 */

import type { HealthDomain, Study, DoseBin } from '../types/research.ts';
import { effectToImpact } from './effectSize.ts';

export const AGE_BANDS: [number, number][] = [
  [0, 2],
  [2, 5],
  [5, 9],
  [9, 18],
];
// Columns compared against the ≤2h baseline. The 0–1h band is omitted (it IS
// the baseline — no contrast), and the top band is open "4h+".
export const HOUR_BINS: [number, number][] = [
  [1, 2],
  [2, 4],
  [4, 99],
];

export const ageBandLabel = ([lo, hi]: [number, number]) => `${lo}–${hi}y`;
export const hourBinLabel = ([lo, hi]: [number, number]) => (hi >= 90 ? `${lo}h+` : `${lo}–${hi}h`);
const binMidpoint = ([lo, hi]: [number, number]) => (lo + hi) / 2;

const MIN_STUDIES_CELL = 5;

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
  n: number; // studies/bins backing the estimate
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
 * Assign a bin to exactly ONE hour column by its lower bound, so an open-top
 * "≥2h" bin counts once (in 2–4h), not in every column it overlaps — which had
 * made adjacent columns show identical values.
 */
function inColumn(bin: DoseBin, [gridLo, gridHi]: [number, number]): boolean {
  return bin.lowH >= gridLo && bin.lowH < gridHi;
}

/**
 * A trustworthy, dose-specific bin: a bounded category from a study we actually
 * read the FULL TEXT of. Excludes (a) abstract-only studies — the extractor
 * fabricated category tables from abstracts that don't contain them; (b)
 * whole-range "0–99" bins that carry no dose information (they'd smear one
 * overall effect across every hour column); (c) zero-width reference rows.
 */
function isUsableBin(study: Study, bin: DoseBin): boolean {
  if (!study.fullTextSource || study.fullTextSource === 'abstract') return false;
  if (bin.lowH === bin.highH) return false;
  if (bin.lowH <= 0 && bin.highH >= 90) return false;
  // Anchor to a common low-screen-time baseline (reference ≤2h/day)
  if (bin.refLowH == null || bin.refHighH == null) return false;
  if (bin.refHighH > 2) return false;
  return true;
}

/**
 * Try to build a measured cell from doseBins in the corpus.
 * Returns null if fewer than MIN_STUDIES_CELL bins match.
 */
function measuredCellEstimate(
  corpusStudies: Study[],
  domain: HealthDomain,
  ageBand: [number, number],
  hourBin: [number, number],
): CellEstimate | null {
  const points: { v: number; w: number }[] = [];
  for (const study of corpusStudies) {
    if (!study.findings) continue;
    if (!inBand(study.meanAge, ageBand)) continue;
    for (const finding of study.findings) {
      if (finding.domain !== domain) continue;
      if (!finding.doseBins) continue;
      for (const bin of finding.doseBins) {
        if (!isUsableBin(study, bin)) continue;
        if (!inColumn(bin, hourBin)) continue;
        const impact = effectToImpact({
          effectType: bin.effectType,
          effectValue: bin.effectValue,
          effectDirection: bin.effectDirection,
        });
        if (impact === null) continue;
        points.push({
          v: impact,
          w: Math.sqrt(Math.max(1, bin.sampleSize)),
        });
      }
    }
  }
  if (points.length < MIN_STUDIES_CELL) return null;
  return {
    value: Math.round(weightedMedian(points) * 10) / 10,
    n: points.length,
    source: 'measured',
  };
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

/**
 * One grid cell: prefers measured doseBins (■), falls back to per-hour slope
 * extrapolation (△), or marks insufficient (—).
 */
export function cellEstimate(
  perHourStudies: PerHourStudy[],
  corpusStudies: Study[],
  domain: HealthDomain,
  ageBand: [number, number],
  hourBin: [number, number],
): CellEstimate {
  // 1) Try measured doseBins first
  const measured = measuredCellEstimate(corpusStudies, domain, ageBand, hourBin);
  if (measured) return measured;

  // 2) Fall back to per-hour slope extrapolation
  const { slope, n } = perHourSlope(perHourStudies, domain, ageBand);
  if (slope === null) return { value: null, n, source: 'insufficient' };
  const value = Math.round(slope * binMidpoint(hourBin) * 10) / 10;
  return { value, n, source: 'extrapolated' };
}

/** Full AGE_BANDS × HOUR_BINS grid for a domain. */
export function domainGrid(
  perHourStudies: PerHourStudy[],
  corpusStudies: Study[],
  domain: HealthDomain,
): CellEstimate[][] {
  return AGE_BANDS.map((ageBand) =>
    HOUR_BINS.map((hourBin) =>
      cellEstimate(perHourStudies, corpusStudies, domain, ageBand, hourBin),
    ),
  );
}

/** Native-unit slopes (β / unitChange) that can't enter the % grid — shown as notes. */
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

/** Count distinct doseBin data points available in the corpus (across all domains). */
export function measuredBinCount(corpusStudies: Study[]): number {
  let count = 0;
  for (const study of corpusStudies) {
    if (!study.findings) continue;
    for (const finding of study.findings) {
      if (!finding.doseBins) continue;
      for (const bin of finding.doseBins) if (isUsableBin(study, bin)) count++;
    }
  }
  return count;
}

/** Count how many grid cells become 'measured' across all domains. */
export function measuredCellCount(
  perHourStudies: PerHourStudy[],
  corpusStudies: Study[],
): { domain: HealthDomain; measured: number; extrapolated: number; insufficient: number }[] {
  const domains: HealthDomain[] = ['Cognitive', 'Behavioral', 'Sleep', 'Physical'];
  return domains.map((domain) => {
    const grid = domainGrid(perHourStudies, corpusStudies, domain);
    let measured = 0;
    let extrapolated = 0;
    let insufficient = 0;
    for (const row of grid) {
      for (const cell of row) {
        if (cell.source === 'measured') measured++;
        else if (cell.source === 'extrapolated') extrapolated++;
        else insufficient++;
      }
    }
    return { domain, measured, extrapolated, insufficient };
  });
}
