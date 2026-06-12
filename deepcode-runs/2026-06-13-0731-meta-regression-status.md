# Deepcode Run Status — meta-regression
Started: 2026-06-13T07:31:00+08:00   Finished: 2026-06-13T07:50:00+08:00
Status: COMPLETE

## Tasks
1. [done] Export weights from aggregate.ts — added `export` to `ciPrecisionFactor` (L81) and `findingWeight` (L96). No logic changes.

2. [done] Create `scripts/lib/metaReg.ts` — WLS solver with Gauss-Jordan elimination + partial pivoting (matrix ≤8×8), weight normalization to mean 1, σ² computation, covariance matrix, R². `predict()` returns 95% CI mean-prediction bands, clamped to [-100, 100].

3. [done] Integrate into buildAppData.ts — flattens 20,440 usable findings into regression rows, fits 8 models (4 domains × 2 models). Model A (age × device, n≥100): intercept + ageC + 6 device dummies vs TV. Model B (age × dose, n≥30): intercept + ageC + dailyHours. Precomputes trends.byHours[age] for all 13 ages (17 points each, 0–8h step 0.5), trends.deviceOffsets, trends.fit. Emits null for domains below n thresholds. Sanity assertions: no NaN/Infinity, lo≤y≤hi, null on insufficient n — all pass.

4. [done] UI card in App.tsx — "Exploratory Trends — meta-regression" card below Domain Impact Breakdown. ComposedChart with one Line per domain (DOMAIN_COLORS), 95% CI Area band only for the domain with strongest |slope|. Caption verbatim per spec with nB interpolated. Per-domain slope line with n/R² from trends.fit. Device offset chips (only CIs excluding 0) or "none distinguishable".

5. [done] Verify — `npx tsc -p tsconfig.app.json --noEmit` passes, `npm run build` passes (488ms). appData.json: 539 KB (under 700 KB target). Bundle: 1.1 MB. Sanity results below.

## Files changed
- `src/lib/aggregate.ts` — Added `export` to `ciPrecisionFactor` and `findingWeight`
- `scripts/lib/metaReg.ts` — NEW. WLS solver + predict with Gauss-Jordan, weight normalization, R²
- `scripts/buildAppData.ts` — Added meta-regression section: flattens findings, fits 8 models, builds trends output, sanity checks
- `src/App.tsx` — Added Line/Area/ComposedChart imports, trends accessor, Exploratory Trends card with chart + device chips

## Verification
- `npx tsc -p tsconfig.app.json --noEmit`: PASS
- `npm run build`: PASS (488ms)
- JS bundle: 1.1 MB
- appData.json: 539 KB (was 502 KB; +37 KB for trends)
- studyIndex.json: 1.5 MB

### Per-domain model summary:
| Domain | Model A (age×device) | Model B (age×dose) |
|--------|---------------------|---------------------|
| Cognitive | n=1207 R²=0.058 | n=131 R²=0.069 slope=4.6/h (95% CI -2.0..11.1) |
| Behavioral | n=6247 R²=0.012 | n=513 R²=0.067 slope=0.7/h (95% CI -0.5..2.0) |
| Sleep | n=807 R²=0.059 | n=179 R²=0.068 slope=4.3/h (95% CI 1.6..6.9) |
| Physical | n=4618 R²=0.004 | n=1070 R²=0.009 slope=-0.4/h (95% CI -1.6..0.8) |

### Sanity assertions:
- No NaN/Infinity in any emitted number ✓
- All bands satisfy lo ≤ y ≤ hi ✓
- n thresholds: Model B ≥30, Model A ≥100 (all domains pass both except Cognitive Model B at n=131 which is close but ≥30) ✓

## Blockers / notes
- None. All 8 models converged successfully. Low R² values (0.004–0.069) are expected and confirm the exploratory nature — the literature does not pin down a clear dose-response.
- Device offset chips may be empty for some domains (CI includes 0 for most device terms).
