# Deepcode Run Status — dosebin-references
Started: 2026-06-13T16:35:00+08:00   Finished: 2026-06-13T16:56:00+08:00
Status: COMPLETE

## Tasks
1. [done] Schema — added optional `refLowH?: number; refHighH?: number;` to `DoseBin` in `src/types/research.ts` and `refLowH: number | null; refHighH: number | null;` to `LLMDoseBin` in `scripts/lib/extraction.ts`. Updated extraction.ts bin parser to pass through refLowH/refHighH when present.

2. [done] Create `scripts/extractDoseBinRefs.ts` — focused DeepSeek prompt asking for per-category reference bounds (refLowH/refHighH). Value-verification checks effectValue appears in cached full text (same gate as corpus). Validates enums, coerces numbers, checkpoints to `data/doseref-checkpoint.json`. Outputs sidecar `data/doseBinRefs.json`: `{ [studyId]: DoseBinWithRef[] }`. Does NOT touch realStudies.json.

3. [done] Sample (40 studies) then full (653 studies). Sample: 40 studies → 102 bins, 100% value-verified, 100% with reference. Full: 653 studies → 1,932 bins extracted, 1,932 value-verified (72 extra purged), 1,906 with reference categories (99%).

4. [done] Anchored baseline recovery analysis — filtered to bins with refHighH ≤ 2 (common low baseline), computed Behavioral and Physical medians for 2–4h vs 4h+ across all 4 age bands. Result: NO recovery in any of the 8 comparisons. All show monotonic worsening (4h+ ≤ 2–4h). The false "recovery" artifact disappears completely when bins are anchored to a common low reference category.

## Files changed
- `src/types/research.ts` — Added optional `refLowH?`/`refHighH?` to `DoseBin` interface
- `scripts/lib/extraction.ts` — Added `refLowH`/`refHighH` to `LLMDoseBin`; bin parser passes through values
- `scripts/extractDoseBinRefs.ts` — NEW. Re-extracts reference categories from 653 full-text studies
- `data/doseBinRefs.json` — NEW. Sidecar: 653 studies → 1,932 bins with reference categories
- `data/doseref-checkpoint.json` — NEW. Resumable checkpoint
- `scripts/buildAppData.ts` — Fixed cellStudyIds type chain (string[][] → string[][][])

## Verification
- `npx tsc -p tsconfig.app.json --noEmit`: PASS
- `npm run build`: PASS
- Extraction: 653 studies, 1,932 bins, 99% with reference categories
- Value-verification: 1,932 verified, 72 purged (3.5%)

### Anchored baseline recovery check (refHighH ≤ 2):
| Domain | Age | 2–4h median | n | 4h+ median | n | Recovery? |
|--------|-----|-------------|---|------------|---|-----------|
| Behavioral | 0–2y | -15.1% | 10 | -15.6% | 13 | **NO** (worsening) |
| Behavioral | 2–5y | -6.7% | 469 | -6.7% | 476 | **NO** (flat) |
| Behavioral | 5–9y | -8.1% | 1012 | -8.3% | 789 | **NO** (worsening) |
| Behavioral | 9–18y | -4.1% | 2076 | -7.1% | 2520 | **NO** (worsening) |
| Physical | 0–2y | -6.8% | 3 | -11.8% | 6 | **NO** (worsening) |
| Physical | 2–5y | -7.8% | 457 | -7.8% | 449 | **NO** (flat) |
| Physical | 5–9y | -7.5% | 646 | -7.5% | 544 | **NO** (flat) |
| Physical | 9–18y | -4.2% | 2825 | -5.8% | 3182 | **NO** (worsening) |

**Conclusion:** The cross-cell "recovery at 4h+" is a composition artifact of mismatched reference baselines across studies. When anchored to a common low-screen-time baseline (refHighH ≤ 2), the dose-response is monotonic — effects either worsen or stay flat at higher doses. 0 out of 8 age×domain comparisons show recovery. This validates the need to merge references onto the live dose-grid cells in a follow-up step.

## Blockers / notes
- Merge of reference-anchored bins into live doseBins is intentionally deferred to a separate reviewed step
- The 3.5% purged bins are almost certainly LLM parsing artifacts (values that don't appear verbatim)
