# Deepcode Run Status — dose-bins-phaseB
Started: 2026-06-10T21:22:00Z   Finished: 2026-06-10T22:00:35Z
Status: COMPLETE

## Tasks
1. done Types: Added DoseBin interface + doseBins?: DoseBin[] to Finding in src/types/research.ts
2. done Extraction: Updated scripts/extractFullText.ts — SYSTEM_PROMPT JSON schema, DOSE BINS guide, LLMDoseBin/LLMFinding interfaces, and validation loop (validateEffectType/validateDirection, Math.max(0,…), numOrNull for CIs)
3. done Grid: Rewrote src/lib/doseGrid.ts — cellEstimate/domainGrid now accept perHourStudies + corpusStudies; measured path (■) via DoseBin overlap + effectToImpact + weighted median; extrapolated fallback (△); added measuredBinCount() and measuredCellCount()
4. done App: Updated src/App.tsx — DoseAgeGrid takes perHourStudies + corpusStudies; cell render shows ■ for measured, △ for extrapolated; caption counts measured doseBin data points; legend updated
5. done Verify Part A: npx tsc -p tsconfig.app.json --noEmit passed; npm run build passed; grid shows all △/— (unchanged) because realStudies.json has no doseBins
6. done Run extraction: Deleted stale data/extract-checkpoint.json; ran CONCURRENCY=8 DEEPSEEK_API_KEY=… npx tsx scripts/extractFullText.ts → 1500 studies in 795s, output to src/data/realStudies.enriched.json
7. done Coverage report: See below
8. done Status file: This file

## Files changed
- src/types/research.ts — Added DoseBin interface and doseBins?: DoseBin[] to Finding
- scripts/extractFullText.ts — Added doseBins to SYSTEM_PROMPT (JSON schema + DOSE BINS guide), LLMDoseBin interface, doseBins parsing/validation in finding-build loop
- src/lib/doseGrid.ts — Rewritten to accept corpusStudies (Study[]) alongside perHourStudies; measured path (overlap + effectToImpact + weighted median) preferred over extrapolated fallback; added measuredBinCount(), measuredCellCount()
- src/App.tsx — Updated DoseAgeGrid props (perHourStudies + corpusStudies), cell render (■/△), caption, legend; imported measuredBinCount
- data/extract-checkpoint.json — Regenerated (checkpoint of all 1500 studies)
- src/data/realStudies.enriched.json — Generated (full enriched corpus with doseBins; NOT live — NOT swapped into realStudies.json)

## Verification
- npx tsc -p tsconfig.app.json --noEmit: PASS (zero errors)
- npm run build: PASS (built in 901ms)
- Grid with realStudies.json (no doseBins): UNCHANGED (all △/—)

### Coverage (realStudies.enriched.json)
- Studies with doseBins: 356 / 1500 (23.7%)
- Findings with doseBins: 1361 / 4919 (27.7%)
- Total doseBin data points: 1663
- Grid cells that become 'measured' (vs extrapolated/insufficient):
  - Cognitive: 14 measured · 0 extrapolated · 2 insufficient
  - Behavioral: 12 measured · 0 extrapolated · 4 insufficient
  - Sleep: 12 measured · 0 extrapolated · 4 insufficient
  - Physical: 12 measured · 0 extrapolated · 4 insufficient
  - **Total: 50 measured · 0 extrapolated · 14 insufficient (of 64 cells)**
- The doseBins completely replace extrapolation: no cell remains △; every cell with data is now ■ (measured), and only 14/64 cells are still — (insufficient).

## Blockers / notes
- none — all tasks completed successfully
- The enriched.json file (src/data/realStudies.enriched.json) is ready for review. Swapping it into src/data/realStudies.json is a separate manual step after the user reviews coverage.
- 356 studies with doseBins is a strong result — the grid is now dominated by measured category data rather than extrapolation.
