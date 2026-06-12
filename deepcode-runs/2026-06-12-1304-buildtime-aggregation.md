# Deepcode Task: Build-time aggregation — shrink the bundle, unblock 10k+ studies

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-12-1304-buildtime-aggregation

## Objective (one sentence)
Move all per-render aggregation off the client: a build step precomputes every
reactive view into a small `src/data/appData.json` (target < 1.5 MB) that the app
reads via lookups, and the heavy study list + findings move to a lazily-loaded
`public/studyIndex.json` fetched only when the Studies panel opens — so the JS
bundle drops from ~9.7 MB back to a few hundred KB and the corpus can keep growing.

## Why (it starts cold)
`src/App.tsx` imports the full 12 MB `src/data/realStudies.json` into the bundle
and recomputes aggregates over 20,347 findings on every render via 6 `useMemo`s:
`analysisStudies` (L316), `impactData` (L326, calls `pooledImpact`),
`perHourBreakdown` (L349), `barRange` (L397), `evidenceBase` (L409),
`filteredStudies` (L441, panel only), `scatterData` (L451), plus `<DoseAgeGrid>`
(L206/L745). The result is a 9.7 MB bundle. The filter space is SMALL and
enumerable, so all of this can be precomputed.

## The reactive inputs (enumerate these exactly)
- `contentFilter`: `All` + the 7 keys of `CONTENT_LABEL` with a non-empty label
  (`tv, tablet, mobile, computer, gaming, educational, mixed`) = **8 values**.
- `sigFilter`: `All, significant, notSignificant, unclear` = **4 values**.
- `age`: integers **0..12** = 13 values.
- `analysisStudies` = `allStudies` filtered by study-level `contentType`/
  `significance` (see L316). Cards/scatter/evidence derive from it; the dose grid
  uses the UNFILTERED corpus + age band; `perHourBreakdown` uses age only.

## Tasks (do in order)
1. **`scripts/buildAppData.ts` (new).** Import the EXISTING functions so output is
   provably identical to today's UI — do NOT reimplement aggregation:
   `pooledImpact` from `src/lib/aggregate.ts`; `domainGrid, nativeUnitNote,
   gridStudyCount, measuredBinCount, AGE_BANDS, HOUR_BINS` from
   `src/lib/doseGrid.ts`; `studyImpact` from `src/lib/effectSize.ts`. Read
   `src/data/realStudies.json` + `src/data/doseResponseStudies.json`
   (perHour filter as in App L? — `perHourEffect != null`). Precompute and write
   `src/data/appData.json`:
   - `cards`: keyed `${contentFilter}|${sigFilter}|${age}` → the 4-domain array
     the cards/bar use today (each: domain, label, pooled {median,p25,p75,
     studyCount,findingCount,scope}, impact, spread, insufficient). Mirror the
     L326 `impactData` build exactly, using `pooledImpact(analysisStudies, domain, age)`.
   - `barRange`: same key → `[lo,hi]` (mirror L397).
   - `evidence`: same key → the evidence-strip object (mirror L409:
     usable count, designs[], yearMin/Max).
   - `scatter`: keyed `${contentFilter}|${sigFilter}` → the per-domain points
     `{hours,variance,n}` (mirror L451) — **OMIT the `title`** from points to save
     space (the tooltip will show domain + values only; drop the title line).
   - `grid`: keyed by age (0..12) → `{ domains: { [domain]: CellEstimate[][] },
     nativeNotes, studyCount, measuredBins }` (mirror `<DoseAgeGrid>` L206 logic,
     which uses unfiltered corpus + perHour studies + age).
   - `perHour`: keyed by age → the `perHourBreakdown` array (mirror L349).
   - `meta`: `{ totalStudies, generatedAt }`.
   Console-report the output file size. Add an npm script `"build:data": "tsx
   scripts/buildAppData.ts"` and make `"build"` run it first:
   `"build": "tsx scripts/buildAppData.ts && tsc -b && vite build"`.
2. **`public/studyIndex.json` (lazy panel data).** In the same build script, also
   write `public/studyIndex.json`: an array of compact per-study panel rows —
   `{ id, title, domain, meanAge, dailyHours, citationScore, publicationYear,
   studyDesign, contentType, significance, impact }` where `impact = studyImpact(study)`
   (so the panel needs no findings). This is fetched at runtime, NOT bundled.
3. **Refactor `src/App.tsx` to consume precomputed data.**
   - Replace the `realStudies.json` / `doseResponseStudies.json` imports with a
     single `import appData from './data/appData.json'`.
   - Replace the 6 `useMemo`s + `<DoseAgeGrid>` data calls with lookups into
     `appData` keyed by the current `contentFilter|sigFilter|age` (and `age` for
     grid/perHour). Keep all rendering/markup identical.
   - `filteredStudies` (panel): lazy-load `studyIndex.json` via `fetch('/studyIndex.json')`
     in an effect the first time `panelOpen` becomes true; keep the existing
     domain-pill + content/sig + title-search filtering, but applied to the
     fetched index rows (they already carry contentType/significance/domain/title/impact).
     Show a "Loading studies…" state until it arrives.
   - Delete now-unused imports (`pooledImpact`, `studyImpact`, `domainGrid`, etc.
     from App — they now live only in the build script). The `DoseAgeGrid`
     component becomes a pure renderer of precomputed `grid[age]`.
4. **Verify byte-for-byte parity.** Before/after the refactor, the displayed
   numbers must be identical. Add a quick check in the status file: for 3 sample
   states — (All|All|4), (mobile|All|4), (All|significant|8) — print the 4 domain
   medians from `appData.cards` and confirm they equal
   `pooledImpact` computed live on `realStudies.json` for the same filter+age.
5. **Build + measure.** `npm run build`. Report: new JS bundle size (expect <
   ~600 KB), `appData.json` size (target < 1.5 MB), `studyIndex.json` size.
   `npx tsc -p tsconfig.app.json --noEmit` clean. Confirm the dev build renders
   (the app must not import realStudies.json anywhere anymore — grep to confirm).

## Guardrails (DO NOT cross)
- Output numbers MUST match the current app. Reuse the existing lib functions in
  the build script — do NOT reimplement `pooledImpact`/`doseGrid`/`studyImpact`.
  If parity check (Task 4) fails, STOP and report rather than papering over it.
- Do NOT change `src/lib/aggregate.ts`, `effectSize.ts`, `doseGrid.ts`, or
  `src/types/research.ts` logic. Do NOT modify `src/data/realStudies.json` or
  `doseResponseStudies.json` (read-only inputs).
- Keep all UI markup, styles, labels, slider behavior, and the screen-time→risk
  readout exactly as-is — this is a data-plumbing refactor, not a redesign.
- `appData.json` may be bundled; `studyIndex.json` must be in `public/` and
  fetched at runtime (NOT imported).
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-12-1304-buildtime-aggregation-status.md
with this exact structure:

  # Deepcode Run Status — buildtime-aggregation
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - JS bundle size before/after; appData.json + studyIndex.json sizes.
  - Parity check output for the 3 sample states (precomputed vs live).
  - tsc + build results; grep confirming App no longer imports realStudies.json.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
