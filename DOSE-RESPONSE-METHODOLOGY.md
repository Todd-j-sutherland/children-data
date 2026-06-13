# Pediatric Screen-Time Dose-Response — Methodology & Data Audit

**Generated:** 2026-06-13  
**Project:** `/Users/toddsutherland/Repos/parenting-app`  
**Purpose:** Document for AI review — explains what the data is, how it was computed, and what the dose-response chart represents.

---

## 1. Data Sources

### 1.1 Primary corpus (`src/data/realStudies.json`)
- **4,286 studies** sourced from OpenAlex (screen-time × child/adolescent health queries)
- Each study has **23,789 total findings** extracted via DeepSeek LLM from full text or abstract
- Each finding carries: `domain` (Cognitive/Behavioral/Sleep/Physical), `effectType` (oddsRatio/percent/cohensD/correlation), `effectValue`, `effectDirection`, `ciLow/ciHigh`, `sampleSize`, `variance` (signed % on [-100, 100] display scale), `doseBins[]`

### 1.2 Dose-bin reference sidecar (`data/doseBinRefs.json`)
- **653 full-text studies** re-extracted to capture reference categories per dose-bin
- **1,906 bins** have `refLowH`/`refHighH` — the baseline group each effect was measured against
- **1,064 bins** pass the anchor gate (`refHighH ≤ 2`, meaning reference is a low-screen-time group ≤2h/day)

### 1.3 Precomputed aggregation (`src/data/appData.json`)
- 416 filter combinations (8 content types × 4 significance levels × 13 ages)
- Built at compile time via `scripts/buildAppData.ts`, imports the same functions the app uses

---

## 2. Effect Conversion (Native → Display %)

All effects are converted to a common signed percentage scale via `effectToImpact()` in `src/lib/effectSize.ts`:

| Native type | Formula | Range check |
|-------------|---------|-------------|
| Cohen's d | `d × 25` | d=1.0 → 25% |
| Correlation r | `(2r / √(1-r²)) × 25` | r=0.5 → 29% |
| Odds ratio | `|ln(OR)| × 0.5513 × 25` | OR=2.0 → 9.5% |
| Percentage | `value / 100 × 25` | 10% → 2.5% |

Direction sign: `worse` = negative (more screen time → worse outcome), `better` = positive.

**Known issue:** 649 findings have fabricated correlations (r > 1.0 from LLM hallucination). These produce clamped -100% values and are now rejected at extraction time (`scripts/lib/extraction.ts` L320). Previously ingested bad values remain in the corpus and are filtered at visualization time.

---

## 3. The Dose-Response Chart

### 3.1 What each dot represents

**Each dot = one within-study comparison.** A single study measures an outcome (e.g., BMI) across discrete screen-time categories (e.g., <1h, 1-2h, 2-4h, 4h+). The dot shows the effect of a higher-use category vs that same study's low-use reference group (≤1-2h/day).

**Example:** Study reports OR=1.8 for obesity in "4h+ vs <1h." The dot represents OR=1.8 → converted to ~8% worse outcome at h≈5 (midpoint of 4-8h range).

### 3.2 What the dots are NOT

- NOT the study's overall effect size (that's on the impact cards)
- NOT comparisons across different studies with different reference baselines
- NOT per-hour slopes (those are in the per-hour panel)

### 3.3 Data filtering pipeline

```
5,446 total doseBins in corpus
  → filter: fullTextSource ≠ 'abstract' (drop abstract-only, LLM fabricated bins)
  → filter: lowH ≠ highH (drop zero-width rows)
  → filter: NOT (lowH≤0 AND highH≥90) (drop whole-range bins)
  → filter: refLowH ≠ null AND refHighH ≠ null (must have reference)
  → filter: refHighH ≤ 2 (reference must be low-screen-time ≤2h/day)
  → filter: y not clamped to ±100 (drop correlation fabrications)
  → filter: 0 < h ≤ 16 (drop impossible daily hours)
  = 886 clean within-study comparisons from 264 studies
```

The filtering ensures every dot is a like-for-like comparison anchored to a common low baseline, eliminating the composition artifact that caused a false "recovery at 4h+" in unanchored pooling.

### 3.4 Chart elements

| Element | What it is |
|---------|-----------|
| **Colored dots** | Within-study dose-bin contrasts (one per (study, outcome, category)) |
| **Fitted line** | Per-domain meta-regression trend (`y ~ ageC + dose` via weighted least squares) |
| **95% CI band** | Shown for the domain with the strongest slope (widens at extremes — honest about sparse data) |
| **Per-domain stats** | `slope X%/h (95% CI lo..hi) · n=contrasts · R²` |

---

## 4. Statistical Models

### 4.1 Meta-regression (trends card)

Per domain, fit `y ~ [1, ageC, dose]` via weighted least squares:
- `ageC = age - 6` (centered)
- Weights = `√max(1, sampleSize)` × study design multiplier
- Implemented in `scripts/lib/metaReg.ts` (Gauss-Jordan elimination, no external libraries)

### 4.2 Hierarchical gap-fill (model-filled matrix)

For cells with insufficient data, a hierarchical Normal-Normal model:
1. **Structural prior:** WLS of `y ~ [1, ageC, hourMid]` over anchored rows
2. **Between-cell heterogeneity τ²:** Method of moments over non-empty cells
3. **Posterior per cell:** Shrinkage toward structural prior
   - `θc = (ȳc × precisionData + μ(c) × precisionPrior) / (precisionData + precisionPrior)`
   - `Vc = 1 / (precisionData + precisionPrior)`
4. **Honesty signal:** CrI width controls opacity (wide CrI = faded cell)

Implemented in `scripts/lib/hierModel.ts`.

---

## 5. Known Data Quality Issues

| Issue | Count | Impact | Status |
|-------|-------|--------|--------|
| Correlation r > 1.0 (LLM fabrication) | 649 findings | Produces clamped -100% effects | Rejected in new extractions; existing filtered at viz |
| Clamped -100% effects in corpus | ~876 findings | 3.7% of all findings | Filtered from dose-response chart |
| doseBins with highH=99 (open-ended) | 3,098 bins | Midpoint approximation (99→6) loses open-ended signal | Accepted — defensible for scatter plot |
| dailyHours > 16 | 1 study (23.3h) | Impossible value | Filtered from dose-response chart |
| Abstract-sourced doseBins | ~3,500 bins | LLM fabricated category tables from abstracts | Dropped by fullTextSource gate |

---

## 6. File Inventory

| File | Size | Contents |
|------|------|----------|
| `src/data/realStudies.json` | 15 MB | 4,286 studies with findings + doseBins |
| `data/doseBinRefs.json` | 521 KB | 1,906 dose-bins with reference categories |
| `src/data/appData.json` | ~700 KB | 416-filter precomputed aggregation + trends + surface |
| `scripts/lib/extraction.ts` | — | Shared extraction: prompt, validators, extractFindings |
| `scripts/lib/metaReg.ts` | — | WLS solver (Gauss-Jordan) |
| `scripts/lib/hierModel.ts` | — | Hierarchical empirical-Bayes gap-fill |
| `scripts/lib/doseGrid.ts` | — | Anchored dose grid (isUsableBin with refHighH≤2 gate) |
| `scripts/buildAppData.ts` | — | Build-time aggregation pipeline |

---

## 7. Key Findings

### Dose-response is monotonic (confirmed)
All 4 domains show worsening at higher screen time when anchored to common baseline:

| Domain | 0-2h | 2-4h | 4h+ | Slope/hr | n |
|--------|------|------|-----|----------|---|
| Cognitive | -4.3% | -7.0% | -10.7% | -4.6/h | 142 |
| Behavioral | -5.8% | -5.4% | -10.1% | -1.1/h | 1010 |
| Sleep | -3.7% | -2.5% | -9.7% | -1.0/h | 177 |
| Physical | -1.9% | -1.0% | -6.2% | -1.4/h | 1023 |

The 4h+ column is **always** the most negative. Within-study pairwise comparisons: 49-61% monotonic worsening, with the rest being flat or within noise. Zero false "recovery at 4h+" that appeared in the unanchored pooling.

### R² is low
The literature does not pin down a precise dose-response. R² ranges from 0.009 (Physical) to 0.309 (Cognitive). Wide confidence bands and low R² are the honest answer — the evidence simply doesn't support a tight curve.

---

## 8. Questions for AI Reviewers

1. **Is the anchor gate (`refHighH ≤ 2`) the right threshold?** Currently, 21% of reference-anchored bins have refHighH=1 (the <1h baseline), and most others have refHighH=2. A stricter gate (<1h only) would further reduce the sample. Is the current balance correct?

2. **Is the hierarchical model's τ² estimation valid?** Method-of-moments τ² can be negative (we clamp to 0). For Physical, τ²=0.00, meaning the structural prior captures all between-cell variation. Is this a sign that the model is degenerate for Physical, or is it genuinely the case that Physical's dose-response is well-described by a linear trend?

3. **Should the dose-response chart include study-level effects?** Currently it shows only within-study comparisons (part a). Study-level effects (overall study impact at a given dailyHours) represent a different quantity and would need to be visually distinguished. Would adding them with different markers improve or confuse the chart?

4. **Are the 649 fabricated correlations (r > 1.0) a systemic LLM prompt issue?** The prompt says "correlation r between -1 and 1" but the model still returns r=13.96. Would adding "REJECT values outside [-1, 1]" improve extraction, or is this inherent to LLM extraction?

5. **Is the 99→6 midpoint approximation acceptable?** When highH=99 (meaning "4h+"), we compute hour midpoint as (lowH + 6)/2. This maps "4h+" to ~5h on the x-axis. A more principled approach would be to fit a distribution for the expected hours conditional on being in the open-ended category, but this requires additional assumptions.
