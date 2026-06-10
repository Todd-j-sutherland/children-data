# Deepcode Run Status — age-band-filtering
Started: 2026-06-09T16:39:00Z   Finished: 2026-06-09T17:20:00Z
Status: COMPLETE

## Tasks
1. [done] Add optional `age` parameter to `pooledImpact` — ±3-year band, `MIN_STUDIES_AGE = 5` threshold.
2. [done] Pass `age` into `impactData` useMemo — charts driven by age slider.
3. [done] Apply age filter in `evidenceBase` — evidence strip consistent with cards.
4. [done] Update copy — hint, subtitle, bar caption.
5. [done] Fetch 964 dose-response papers from OpenAlex (`scripts/fetchDoseResponse.ts` + `scripts/fetchDoseResponseExtra.ts`).
6. [done] LLM-extract 346 enriched studies with per-hour effects — 52 with explicit per-unit slopes (`scripts/extractDoseResponse.ts`).
7. [done] Per-hour dose-response readout in Child Profile card — weighted median per-hour effect by domain, filtered by age.
8. [done] Adaptive sliding dose window in `pooledImpact` — `screenTime` parameter with ±2h→±3h→±4h widening.
9. [done] Wire Screen Time slider into `impactData` + `evidenceBase` — both sliders drive all charts dynamically.
10. [done] Build + type-check pass cleanly.

## Files changed
- `src/lib/aggregate.ts` — `pooledImpact` now accepts optional `age` and `screenTime`; adaptive dose window; `MIN_STUDIES_AGE = 5`.
- `src/App.tsx` — Both sliders passed to `pooledImpact`; `evidenceBase` filters by age + dose; per-hour readout UI; updated copy throughout.
- `src/data/doseResponseStudies.json` — 346 LLM-extracted dose-response studies (52 with per-hour effects).
- `scripts/fetchDoseResponse.ts` — Fetches targeted dose-response papers from OpenAlex.
- `scripts/fetchDoseResponseExtra.ts` — Supplemental fetch appending to existing dump (avoids duplicates).
- `scripts/extractDoseResponse.ts` — LLM extraction with per-hour-aware prompt.
- `study-dump-dose-response.md` — 964 paper abstracts in ingest-ready format.
- `study-dump-dose-response-raw.json` — Raw JSON for inspection.

## Verification
- `npx tsc -p tsconfig.app.json --noEmit` — exit 0
- `npm run build` — exit 0 (pre-existing chunk-size warning only)
- Age slider drives domain medians: Physical at age 2 → 140 studies, age 10 → 282 studies
- Screen Time slider drives dose-window medians: Cognitive at ~1h → −5.0%, at ~4h → −17.4%
- Per-hour readout shows real per-unit effects across all 4 domains

## Blockers / notes
- 964 papers in dump but only 346 LLM-extracted; remaining ~600 can be extracted later with DEEPSEEK_API_KEY.
- High-dose bins (6h+) are genuinely thin in the literature — handled honestly with visible n counts.
