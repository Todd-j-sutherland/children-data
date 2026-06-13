/**
 * Meta-regression — weighted least squares for exploratory trend fitting.
 *
 * No external libraries — plain TS with Gauss-Jordan elimination and partial
 * pivoting. Matrix dimension is at most 8×8 so performance is not a concern.
 */

// ── WLS solver ──

export interface WLSResult {
  beta: number[];
  se: number[];
  cov: number[][];
  r2: number;
  n: number;
  p: number;
  sigma2: number; // weighted residual variance
}

/**
 * Weighted least squares regression.
 *
 * @param X  Design matrix (n rows × p columns), must include intercept column.
 * @param y  Response vector (length n).
 * @param w  Weight vector (length n), normalized to mean 1 internally.
 * @returns  Fitted coefficients, standard errors, covariance, R², sample size.
 */
export function wls(X: number[][], y: number[], w: number[]): WLSResult {
  const n = X.length;
  const p = X[0].length;

  if (n === 0 || p === 0) {
    return { beta: Array(p).fill(0), se: Array(p).fill(NaN), cov: [], r2: NaN, n: 0, p, sigma2: NaN };
  }
  if (n < p) {
    return { beta: Array(p).fill(0), se: Array(p).fill(NaN), cov: [], r2: NaN, n, p, sigma2: NaN };
  }

  // Normalize weights to mean 1
  const wSum = w.reduce((a, b) => a + b, 0);
  const wNorm = wSum > 0 ? w.map((wi) => wi * n / wSum) : Array(n).fill(1);

  // Compute XᵀWX (p×p) and XᵀWy (p×1)
  const A: number[][] = Array.from({ length: p }, () => Array(p).fill(0));
  const b: number[] = Array(p).fill(0);

  for (let i = 0; i < n; i++) {
    const wi = wNorm[i];
    const xi = X[i];
    for (let j = 0; j < p; j++) {
      b[j] += wi * xi[j] * y[i];
      for (let k = j; k < p; k++) {
        A[j][k] += wi * xi[j] * xi[k];
      }
    }
  }
  // Symmetrize A
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) {
      A[j][k] = A[k][j];
    }
  }

  // Solve A beta = b via Gauss-Jordan with partial pivoting, also compute A⁻¹
  // Augment A with identity matrix
  const aug: number[][] = Array.from({ length: p }, (_, i) => {
    const row = [...A[i]];
    for (let j = 0; j < p; j++) row.push(i === j ? 1 : 0);
    return row;
  });

  for (let col = 0; col < p; col++) {
    // Partial pivoting
    let maxVal = Math.abs(aug[col][col]);
    let maxRow = col;
    for (let row = col + 1; row < p; row++) {
      if (Math.abs(aug[row][col]) > maxVal) {
        maxVal = Math.abs(aug[row][col]);
        maxRow = row;
      }
    }
    if (maxVal < 1e-12) {
      // Singular matrix — return NaNs
      return { beta: Array(p).fill(NaN), se: Array(p).fill(NaN), cov: [], r2: NaN, n, p, sigma2: NaN };
    }
    if (maxRow !== col) {
      [aug[col], aug[maxRow]] = [aug[maxRow], aug[col]];
    }

    // Normalize pivot row
    const pivot = aug[col][col];
    for (let j = 0; j < 2 * p; j++) {
      aug[col][j] /= pivot;
    }

    // Eliminate other rows
    for (let row = 0; row < p; row++) {
      if (row === col) continue;
      const factor = aug[row][col];
      for (let j = 0; j < 2 * p; j++) {
        aug[row][j] -= factor * aug[col][j];
      }
    }
  }

  // Extract beta (last p columns of augmented matrix, first column of right half)
  const beta: number[] = [];
  for (let i = 0; i < p; i++) {
    // β = A⁻¹ b, which is the product of A⁻¹ (right half) and b
    let s = 0;
    for (let j = 0; j < p; j++) {
      s += aug[i][p + j] * b[j];
    }
    beta.push(s);
  }

  // Extract A⁻¹ (right half of augmented matrix)
  const Ainv: number[][] = Array.from({ length: p }, (_, i) =>
    aug[i].slice(p, 2 * p),
  );

  // Residuals and σ²
  let ssr = 0; // weighted sum of squared residuals
  const residuals: number[] = [];
  for (let i = 0; i < n; i++) {
    let yhat = 0;
    for (let j = 0; j < p; j++) yhat += beta[j] * X[i][j];
    const r = y[i] - yhat;
    residuals.push(r);
    ssr += wNorm[i] * r * r;
  }
  const sigma2 = ssr / (n - p);

  // Covariance matrix = σ² * A⁻¹
  const cov: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (_, j) => sigma2 * Ainv[i][j]),
  );

  // Standard errors
  const se = cov.map((row, i) => Math.sqrt(Math.max(0, row[i])));

  // R²
  let ybarW = 0;
  let sstW = 0;
  for (let i = 0; i < n; i++) ybarW += wNorm[i] * y[i];
  ybarW /= n;
  for (let i = 0; i < n; i++) sstW += wNorm[i] * (y[i] - ybarW) * (y[i] - ybarW);
  const r2 = sstW > 0 ? 1 - ssr / sstW : 0;

  return { beta, se, cov, r2, n, p, sigma2 };
}

// ── Prediction ──

export interface Prediction {
  y: number;
  lo: number;
  hi: number;
}

/**
 * Predict at a new covariate vector with 95% CI for the mean response.
 * Clamps output to [-100, 100].
 */
export function predict(x0: number[], beta: number[], cov: number[][]): Prediction {
  const p = beta.length;

  // y = x0ᵀ beta
  let y = 0;
  for (let j = 0; j < p; j++) y += x0[j] * beta[j];

  // se = sqrt(x0ᵀ cov x0)
  let variance = 0;
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < p; k++) {
      variance += x0[j] * cov[j][k] * x0[k];
    }
  }
  const se = Math.sqrt(Math.max(0, variance));

  const lo = y - 1.96 * se;
  const hi = y + 1.96 * se;

  return {
    y: clamp(y),
    lo: clamp(lo),
    hi: clamp(hi),
  };
}

function clamp(v: number): number {
  return Math.max(-100, Math.min(100, Math.round(v * 10) / 10));
}
