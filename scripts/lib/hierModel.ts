/**
 * Hierarchical (empirical-Bayes) gap-fill model.
 *
 * Per domain: fit a structural prior via WLS, estimate between-cell heterogeneity τ²
 * via method of moments, and compute posterior mean + 95% CrI per cell.
 * Data-poor cells shrink toward the prior with wider CrIs — honest uncertainty.
 *
 * Input rows must be anchored within-study dose-bin contrasts (refHighH ≤ 2).
 */

import { wls, predict, type WLSResult } from './metaReg.ts';

// ── Types ──

export interface BinRow {
  y: number;      // signed % effect (already converted via effectToImpact)
  h: number;      // hours/day for the bin's midpoint
  age: number;    // child age (years)
  weight: number; // finding weight
}

export interface CellPosterior {
  mean: number;
  ciLo: number;
  ciHi: number;
  nDirect: number;  // rows in this cell
  modeled: boolean; // nDirect < 5
  ciWidth: number;  // ciHi - ciLo
}

// Grid geometry: 4 age bands × 3 hour bins
const AGE_BANDS: [number, number][] = [[0, 2], [2, 5], [5, 9], [9, 18]];
const HOUR_BINS: [number, number][] = [[1, 2], [2, 4], [4, 99]];

function ageMid(band: [number, number]): number {
  return (band[0] + band[1]) / 2;
}

function hourMid(bin: [number, number]): number {
  // 99 → 6 for computing midpoint
  const hi = bin[1] === 99 ? 6 : bin[1];
  return (bin[0] + hi) / 2;
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}

function clamp100(v: number): number {
  return Math.max(-100, Math.min(100, round1(v)));
}

// ── fitSurface ──

export function fitSurface(rows: BinRow[]): CellPosterior[][] {
  const nAge = AGE_BANDS.length;
  const nHour = HOUR_BINS.length;

  // Allocate cells
  const cells: { rows: BinRow[]; sumW: number; sumWY: number; ybar: number; nc: number }[][] =
    Array.from({ length: nAge }, () =>
      Array.from({ length: nHour }, () => ({
        rows: [] as BinRow[],
        sumW: 0, sumWY: 0, ybar: 0, nc: 0,
      })),
    );

  // Assign rows to cells
  for (const r of rows) {
    // Find age band
    let ai = -1;
    for (let i = 0; i < nAge; i++) {
      if (r.age >= AGE_BANDS[i][0] && r.age < AGE_BANDS[i][1]) { ai = i; break; }
    }
    if (ai < 0) continue;

    // Find hour bin
    let hi = -1;
    for (let i = 0; i < nHour; i++) {
      if (r.h >= HOUR_BINS[i][0] && r.h < HOUR_BINS[i][1]) { hi = i; break; }
    }
    if (hi < 0) continue;

    const cell = cells[ai][hi];
    cell.rows.push(r);
    cell.sumW += r.weight;
    cell.sumWY += r.weight * r.y;
    cell.nc++;
  }

  // Compute per-cell weighted means
  for (let ai = 0; ai < nAge; ai++) {
    for (let hi = 0; hi < nHour; hi++) {
      const cell = cells[ai][hi];
      cell.ybar = cell.sumW > 0 ? cell.sumWY / cell.sumW : 0;
    }
  }

  // ── Step 1: Structural prior (WLS) ──
  const X: number[][] = [];
  const yVals: number[] = [];
  const wVals: number[] = [];
  for (const r of rows) {
    X.push([1, r.age - 6, r.h]);
    yVals.push(r.y);
    wVals.push(r.weight);
  }

  let model: WLSResult;
  try {
    model = wls(X, yVals, wVals);
  } catch {
    model = { beta: [0, 0, 0], se: [NaN, NaN, NaN], cov: [[0]], r2: 0, n: 0, p: 3, sigma2: 1 };
  }

  if (model.beta.some(isNaN)) {
    // Model failed — return empty NaNs
    return Array.from({ length: nAge }, () =>
      Array.from({ length: nHour }, () => ({
        mean: 0, ciLo: -100, ciHi: 100, nDirect: 0, modeled: true, ciWidth: 200,
      })),
    );
  }

  const sigma2 = model.sigma2 || 1;
  const nTotal = model.n;
  const p = model.p;

  // ── Step 2: μ(cell) and seμ(cell) from structural prior ──
  const muCell: number[][] = Array.from({ length: nAge }, () => Array(nHour).fill(0));
  const seMuCell: number[][] = Array.from({ length: nAge }, () => Array(nHour).fill(0));

  for (let ai = 0; ai < nAge; ai++) {
    for (let hi = 0; hi < nHour; hi++) {
      const x0 = [1, ageMid(AGE_BANDS[ai]) - 6, hourMid(HOUR_BINS[hi])];
      const pred = predict(x0, model.beta, model.cov);
      muCell[ai][hi] = pred.y;
      // se of the structural prediction: sqrt(x0ᵀ cov x0)
      let varPred = 0;
      for (let j = 0; j < p; j++) {
        for (let k = 0; k < p; k++) {
          varPred += x0[j] * model.cov[j][k] * x0[k];
        }
      }
      seMuCell[ai][hi] = Math.sqrt(Math.max(0, varPred));
    }
  }

  // ── Step 3: per-cell sampling variance s²c ──
  const s2c: number[][] = Array.from({ length: nAge }, () => Array(nHour).fill(Infinity));
  for (let ai = 0; ai < nAge; ai++) {
    for (let hi = 0; hi < nHour; hi++) {
      const cell = cells[ai][hi];
      s2c[ai][hi] = cell.nc > 0 ? sigma2 / cell.nc : Infinity;
    }
  }

  // ── Step 4: between-cell heterogeneity τ² (method of moments) ──
  let sumSqDev = 0;
  let sumS2c = 0;
  let nonEmpty = 0;
  for (let ai = 0; ai < nAge; ai++) {
    for (let hi = 0; hi < nHour; hi++) {
      const cell = cells[ai][hi];
      if (cell.nc > 0) {
        const dev = cell.ybar - muCell[ai][hi];
        sumSqDev += dev * dev;
        sumS2c += s2c[ai][hi];
        nonEmpty++;
      }
    }
  }
  const meanSqDev = nonEmpty > 0 ? sumSqDev / nonEmpty : 0;
  const meanS2c = nonEmpty > 0 ? sumS2c / nonEmpty : 0;
  const tau2 = Math.max(0, meanSqDev - meanS2c);

  // ── Step 5: Posterior per cell ──
  const result: CellPosterior[][] = [];

  for (let ai = 0; ai < nAge; ai++) {
    const row: CellPosterior[] = [];
    for (let hi = 0; hi < nHour; hi++) {
      const cell = cells[ai][hi];
      const nc = cell.nc;
      const precisionData = nc > 0 ? 1 / s2c[ai][hi] : 0;
      const priorVar = tau2 + seMuCell[ai][hi] * seMuCell[ai][hi];
      const precisionPrior = 1 / priorVar;

      const theta = (cell.ybar * precisionData + muCell[ai][hi] * precisionPrior) /
        (precisionData + precisionPrior);
      const Vc = 1 / (precisionData + precisionPrior);

      const ciHalf = 1.96 * Math.sqrt(Vc);
      const mean = clamp100(theta);
      const ciLo = clamp100(theta - ciHalf);
      const ciHi = clamp100(theta + ciHalf);

      row.push({
        mean,
        ciLo,
        ciHi,
        nDirect: nc,
        modeled: nc < 5,
        ciWidth: round1(ciHi - ciLo),
      });
    }
    result.push(row);
  }

  // Sanity assertions
  for (let ai = 0; ai < nAge; ai++) {
    for (let hi = 0; hi < nHour; hi++) {
      const c = result[ai][hi];
      if (isNaN(c.mean) || isNaN(c.ciLo) || isNaN(c.ciHi)) {
        throw new Error(`NaN in cell [${ai}][${hi}]: mean=${c.mean}`);
      }
      if (!(c.ciLo <= c.mean && c.mean <= c.ciHi)) {
        throw new Error(`Order violation [${ai}][${hi}]: lo=${c.ciLo} mean=${c.mean} hi=${c.ciHi}`);
      }
    }
  }

  return result;
}
