# Deepcode Task: Meta-regression trends — effect ~ age × device × dose, precision-weighted

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-13-0731-meta-regression

## Objective (one sentence)
Fit weighted least-squares meta-regressions over the 20,198 usable findings at
build time (inside `buildAppData.ts`) and surface them in the app as an
"Exploratory Trends" card: predicted effect vs daily hours (responding to the
age slider) with 95% bands, plus per-device offsets — all clearly labeled
exploratory.

## Context deepcode needs (it starts cold)
- Data: `src/data/realStudies.json` — 4,286 studies; findings carry
  `{domain, variance (signed % effect, null=unusable), ciLow/ciHigh, sampleSize,
  ageMin/ageMax, contentType, significance}`; the parent study carries
  `meanAge` (0=unknown), `dailyHours` (0=unknown), `studyDesign`, `contentType`.
- Covariate coverage (measured): 20,198 usable findings; **16,962 with a known
  age** (finding `(ageMin+ageMax)/2` when either > 0, else study `meanAge` if > 0);
  **only 1,858 with a known dose** (study `dailyHours > 0`); 14,530 with a known
  contentType (≠ `unspecified`). This forces TWO models (below) — do not fit a
  single model pretending dose is known everywhere.
- Weights: reuse the app's existing finding weight =
  `sqrt(max(1, f.sampleSize || s.sampleSize)) × DESIGN_WEIGHT[s.studyDesign] ×
  ciPrecisionFactor(f)`. These live in `src/lib/aggregate.ts` as PRIVATE
  functions `findingWeight` (~L96) and `ciPrecisionFactor` (~L81) — Task 1
  exports them (add `export` keyword only; no logic changes).
- Build pipeline: `scripts/buildAppData.ts` already aggregates everything into
  `src/data/appData.json` (the object literal is at ~L309, written at ~L323) and
  `public/studyIndex.json`. `npm run build` runs it first. App reads `appData`
  via typed accessors at the top of `src/App.tsx` (L14–36) and renders cards/
  charts; the age slider state is `age` (0–12).
- Verify: `npx tsc -p tsconfig.app.json --noEmit`, `npm run build`, appData size
  still well under ~700 KB, bundle ~1.1 MB.

## Statistical spec (implement exactly — no libraries, plain TS)
New `scripts/lib/metaReg.ts`:
- `wls(X: number[][], y: number[], w: number[])` → `{ beta, se, r2, n, p }`.
  Normalize weights to mean 1 (`w_i ← w_i * n / Σw`). Solve
  `A = XᵀWX`, `b = A⁻¹ XᵀWy` via Gauss-Jordan with partial pivoting (matrix is
  at most 8×8). Residuals `r = y − Xb`; `σ² = (Σ w_i r_i²) / (n − p)`;
  `cov(b) = σ² A⁻¹`; `se_j = sqrt(cov_jj)`.
  `r² = 1 − Σw r² / Σw (y − ȳ_w)²` (ȳ_w = weighted mean).
- `predict(x0: number[], beta, cov)` → `{ y, lo, hi }` with
  `se = sqrt(x0ᵀ cov x0)` and `lo/hi = y ∓ 1.96·se` (mean-prediction band —
  label it as such). Clamp displayed y/lo/hi to [−100, 100].

Per domain (4 fits × 2 models), findings restricted to that domain with
`variance !== null`:
- **Model A (age × device, n≈large)**: rows where age is known AND contentType
  is known (≠ unspecified). `X = [1, ageC, d_mobile, d_gaming, d_computer,
  d_tablet, d_educational, d_mixed]` where `ageC = age − 6` and `tv` is the
  reference category; `y = variance`; weights as above. Report coefficients
  (each device term = offset vs TV at any age, in display-%), se, 95% CI, n, r².
- **Model B (dose, n≈1.8k total)**: rows where age AND dose are known.
  `X = [1, ageC, dose]`. This powers the hours-trend chart. Report the same.

## Tasks (do in order)
1. **Export weights.** In `src/lib/aggregate.ts` add `export` to
   `ciPrecisionFactor` and `findingWeight` (no other change). Type-check passes.
2. **`scripts/lib/metaReg.ts`** per the spec above, with unit-style sanity at
   module test time NOT required — instead Task 5's checks.
3. **Integrate into `scripts/buildAppData.ts`.** After the existing aggregates,
   fit the 8 models and add to `appData`:
   ```ts
   trends: {
     byHours: Record<string /*age 0..12*/, Record<HealthDomain,
       { h: number; y: number; lo: number; hi: number }[]>>,  // Model B: h = 0..8 step 0.5, at that age
     deviceOffsets: Record<HealthDomain,
       { device: string; est: number; lo: number; hi: number }[]>, // Model A device terms vs TV
     fit: Record<HealthDomain, { modelA: {n:number;r2:number}, modelB: {n:number;r2:number;slopePerHour:number;slopeLo:number;slopeHi:number} }>,
   }
   ```
   If a domain's model has n < 30 (Model B) or n < 100 (Model A), emit `null`
   for that domain's entry rather than an unstable fit.
4. **UI card in `src/App.tsx`** (below the Domain Impact Breakdown, above the
   scatter): "Exploratory Trends — meta-regression". A recharts LineChart of
   `trends.byHours[age]`: one line per domain (DOMAIN_COLORS), X = hours 0–8,
   Y = predicted effect %, with the 95% band rendered for each domain as a
   low-opacity Area (or, if 4 bands are visually unreadable, bands only for the
   domain with the strongest |slope|, noted in the caption). Under the chart, a
   compact line per domain: `slope/hour −0.8% (95% CI −1.4 to −0.2) · n=412 ·
   R²=0.04` from `trends.fit`, and a small "Device offsets vs TV" row of chips
   from `deviceOffsets` (only chips whose CI excludes 0; gray "none
   distinguishable" if empty). MANDATORY caption verbatim:
   "Exploratory meta-regression over published findings — observational, not
   causal; dose model uses only the {nB} findings reporting screen-time amount.
   Wide bands and low R² mean the literature does not pin this down."
   (interpolate nB). The card must respond to the existing age slider.
5. **Verify.** `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` green;
   report appData.json size before/after. Print per-domain: Model A/B n, r²,
   dose slope ± CI. Sanity checks to assert in the build script (fail loudly):
   no NaN/Infinity in any emitted number; bands satisfy lo ≤ y ≤ hi; Model B n
   per domain ≥ 30 or domain emitted as null.

## Guardrails (DO NOT cross)
- This is EXPLORATORY analytics: do not present it as causal or alter the
  existing cards/pooling/grid/per-hour panel in any way. New card only.
- No new npm dependencies — implement WLS by hand per the spec.
- Only these files change: `src/lib/aggregate.ts` (export keywords only),
  `scripts/lib/metaReg.ts` (new), `scripts/buildAppData.ts` (additions),
  `src/App.tsx` (new card + accessor). Do NOT touch `realStudies.json`,
  extraction scripts, or `doseGrid`/`effectSize` logic.
- If a fit is degenerate (singular matrix, n below threshold), emit null and
  render "insufficient data for a trend" — never fabricate a line.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-13-0731-meta-regression-status.md
with this exact structure:

  # Deepcode Run Status — meta-regression
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build results; appData.json size before/after.
  - Per-domain table: Model A n/r2; Model B n/r2, slope per hour ± 95% CI.
  - Confirmation of the sanity assertions (no NaN, lo≤y≤hi, null thresholds).

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
