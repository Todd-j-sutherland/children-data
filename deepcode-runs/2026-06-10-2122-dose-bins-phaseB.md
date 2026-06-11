# Deepcode Task: Phase B — extract measured dose-bin tables + feed the Dose×Age grid

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-10-2122-dose-bins-phaseB

## Objective (one sentence)
Capture real per-screen-time-category effect tables ("<1h ref · 1–2h OR 1.3 ·
2–4h OR 1.6 · 4h+ OR 2.1") from the full-text cache, store them per finding, and
make the Dose×Age grid show MEASURED cells (■) where they exist, falling back to
the current slope extrapolation (△) elsewhere.

## Background (it starts cold)
- The app shows a "Dose × Age Detail" grid (`src/lib/doseGrid.ts` +
  `DoseAgeGrid` in `src/App.tsx`). Today every cell is a LINEAR extrapolation
  (per-hour slope × hours) from `doseResponseStudies.json`, marked △, because no
  measured dose-bin data exists yet. Most cells are "—" (too few studies).
- `data/fulltext/<shortId>.md` already holds full text for ~793 studies
  (regenerable; do not commit). `scripts/extractFullText.ts` already extracts a
  `findings[]` array per study from that cache and writes
  `src/data/realStudies.enriched.json` (NEVER overwrites the live
  `src/data/realStudies.json`). It checkpoints to `data/extract-checkpoint.json`.
- `src/lib/effectSize.ts` `effectToImpact({effectType, effectValue, effectDirection})`
  → signed display % (or null). ALL conversions must use it (one source of truth).
- Env: `DEEPSEEK_API_KEY` (Part B run), `CONCURRENCY` (default 5).
- Verify: `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` stay green.

## Part A — code (no API key needed)
1. **Types** — `src/types/research.ts`. Add and export:
   ```ts
   export interface DoseBin {
     lowH: number;            // bin lower bound, hours/day (0 if open-ended low)
     highH: number;           // bin upper bound, hours/day (e.g. 99 for "4h+")
     effectType: EffectType;  // vs the study's reference/lowest bin
     effectValue: number;     // >= 0
     effectDirection: EffectDirection;
     ciLow: number | null;
     ciHigh: number | null;
     sampleSize: number;
   }
   ```
   Add `doseBins?: DoseBin[]` to the existing `Finding` interface (optional —
   backward compatible; most findings won't have it).

2. **Extraction prompt + parsing** — `scripts/extractFullText.ts`.
   - In `SYSTEM_PROMPT` (the JSON schema around lines 214–233, and a guide line),
     add an OPTIONAL `doseBins` array to each finding, described as: "If and ONLY
     if the paper reports this outcome across DISCRETE screen-time categories/bins
     (e.g. quartiles, <1h/1-2h/2+h, tertiles), list each non-reference bin with
     its hour range (lowH, highH; use 99 for an open top like '4h+'), the effect
     vs the reference bin (effectType/effectValue/effectDirection), CI, and n. If
     the paper only gives a single overall or per-hour effect, OMIT doseBins
     entirely. Do NOT invent bins."
   - Extend `interface LLMFinding` (line 267) with `doseBins?: <same shape, strings for enums>`.
   - In the finding-build loop (~lines 313–344, where each `Finding` is assembled
     and `findings.push(finding)`), parse `f.doseBins` when present: validate each
     bin with the existing `validateEffectType`/`validateDirection` helpers, coerce
     numbers (effectValue `Math.max(0, …)`, lowH/highH finite, sampleSize
     `Math.max(0, round)`), `numOrNull` for CIs, and attach `doseBins` to the
     finding only if the array is non-empty. Do not change any existing field.

3. **Grid integration** — `src/lib/doseGrid.ts`. The grid must prefer measured
   bins over the slope extrapolation.
   - Add a second input: change the public functions to accept BOTH the per-hour
     studies (existing) and the enriched corpus studies (`Study[]`, which carry
     `findings[].doseBins`). Concretely, make `domainGrid(perHourStudies, corpusStudies, domain)`
     and `cellEstimate(perHourStudies, corpusStudies, domain, ageBand, hourBin)`.
   - MEASURED path (preferred): gather `DoseBin`s from `corpusStudies` where the
     study's `findings[].domain === domain`, the study's `meanAge` is in the age
     band (`meanAge > 0 && meanAge >= lo && meanAge < hi`), and the bin's
     [lowH, highH] OVERLAPS the grid hourBin. Convert each via `effectToImpact`
     ({effectType, effectValue, effectDirection}); sample-weight
     (`sqrt(max(1, sampleSize))`); weighted-median. If ≥ 2 bins →
     `{ value, n, source: 'measured' }`.
   - EXTRAPOLATED fallback (unchanged logic): if no measured cell, use the current
     per-hour-slope estimate → `source: 'extrapolated'`.
   - Else `insufficient`. Keep the `CellEstimate` shape; `source` already supports
     `'measured'`.
   - Keep `nativeUnitNote` as-is. Update `gridStudyCount` (or add
     `measuredBinCount(corpusStudies)`) so the caption can report measured coverage.
4. **App wiring** — `src/App.tsx`. Pass the corpus into the grid:
   `<DoseAgeGrid perHourStudies={allPerHourStudies} corpusStudies={allStudies} age={age} screenTime={screenTime} />`
   (rename the existing `studies` prop accordingly). In the cell render, show ■ for
   `source==='measured'` and keep △ for `'extrapolated'`. Update the caption to
   note measured vs extrapolated counts.
5. **Verify Part A**: `npx tsc -p tsconfig.app.json --noEmit` + `npm run build`
   green. Because the live `realStudies.json` has no `doseBins` yet, the grid must
   look UNCHANGED (all cells still △/—). Confirm that (no regression).

## Part B — run extraction (needs DEEPSEEK_API_KEY)
6. Delete any stale `data/extract-checkpoint.json` first (so all studies
   reprocess against the cache). Then run
   `CONCURRENCY=8 DEEPSEEK_API_KEY=… npx tsx scripts/extractFullText.ts`.
   It writes `src/data/realStudies.enriched.json` (NOT live).
7. **Coverage report (the key question — is this worth it?):** with a node check,
   count how many studies/findings now carry `doseBins`, and how many grid cells
   become `measured` when `realStudies.enriched.json` is fed to `domainGrid`.
   Put the numbers in the status file. Do NOT swap to live — the reviewed swap of
   `enriched.json` → `realStudies.json` is a separate step the user/Claude does
   after seeing coverage.

## Guardrails (DO NOT cross)
- NEVER overwrite/delete/truncate `src/data/realStudies.json`. Output only to
  `src/data/realStudies.enriched.json` + `data/extract-checkpoint.json`.
- Convert every bin effect via `effectToImpact` — no second conversion, no
  mixing units; only oddsRatio/percent/cohensD/correlation bins feed cell values.
- Do NOT fabricate bins: only emit `doseBins` when the paper actually reports
  discrete screen-time categories. Empty/absent is correct and expected for most.
- Do NOT re-introduce any screen-time window into `pooledImpact`/`aggregate.ts`
  or change the main domain cards. This phase touches ONLY the dose grid path.
- Do NOT touch the scatter, Evidence Filter, guideline readout, or
  `scripts/fetchFullText.ts`.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-10-2122-dose-bins-phaseB-status.md
with this exact structure:

  # Deepcode Run Status — dose-bins-phaseB
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <type-check/build results>
  - <coverage: # studies with doseBins, # findings with doseBins, # grid cells that
    become 'measured' per domain, vs how many stay 'extrapolated'/'—'>

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
