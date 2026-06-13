# Deepcode Task: Comprehensive age × hours × domain chart (anchored, 4-panel)

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-13-1656-comprehensive-chart

## Objective (one sentence)
Replace the single-domain "Dose × Age Detail" grid with a professional 4-panel
small-multiples heatmap (one panel per domain) of effect severity by age-band ×
hour-bin, computed ONLY from reference-anchored dose-bins (so it shows the real
monotonic dose-response, not the debunked "recovery" artifact), n-gated and
click-through to the underlying studies.

## Why (it starts cold)
Dose-bins now carry `refLowH`/`refHighH` (the baseline each effect was measured
against — see `src/types/research.ts` DoseBin). Pooling bins with mismatched
references produced a false "recovery" at 4h+. Anchoring to a common low baseline
(`refHighH ≤ 2`) makes it monotonic across all domains (verified: Behavioral
−8.1→−11.2 at n=249, Physical −6.5→−7.5 at n=221, etc.). The current dose grid
(`measuredCellEstimate` in `src/lib/doseGrid.ts`) does NOT anchor, so it still
carries the artifact — Task 1 fixes that at the source.

## Context
- `src/lib/doseGrid.ts`: `isUsableBin(study, bin)` (~L?) gates which bins feed a
  measured cell; `measuredCellEstimate` builds each cell; `domainGrid` builds the
  4×4 (AGE_BANDS × HOUR_BINS) grid; `CellEstimate = {value, n, source}`. 1,237
  live dose-bins have a non-null `refLowH/refHighH`.
- `scripts/buildAppData.ts`: emits `grid[age] = { domains: {domain: CellEstimate[][]},
  nativeNotes, studyCount, measuredBins, cellStudyIds }` (gridMap ~L269/L286;
  cellStudyIds already collects per-cell study ids for provenance). It calls
  `domainGrid(allPerHourStudies, allStudies, domain)`.
- `src/App.tsx`: `DoseAgeGrid` component (~L159) renders ONE domain's grid for the
  selected age; `provenance`/`setProvenance` (~L236/278) already powers
  click-to-studies (a cell click sets `{label, ids, total}` and opens the panel);
  `severityColor`, `DOMAIN_COLORS`, `s` styles, `AGE_BANDS`, `HOUR_BINS`,
  `ageBandLabel`, `hourBinLabel` all exist.
- Verify: `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` green;
  appData stays < ~900 KB.

## Tasks (do in order)
1. **Anchor the dose grid (src/lib/doseGrid.ts).** In `isUsableBin`, ALSO require
   a low-baseline reference: `bin.refLowH != null && bin.refHighH != null &&
   bin.refHighH <= 2`. (Keep the existing full-text + bounded-bin checks.) Bump
   the measured-cell minimum from MIN_STUDIES_CELL to **5** distinct bins. Update
   the file's header comment to say cells are anchored to a ≤2h reference. This
   makes EVERY measured cell a like-for-like comparison; cells without ≥5 anchored
   bins fall back to per-hour-slope extrapolation or `insufficient` as today.
2. **Rebuild data.** `npm run build:data` (or full build). Confirm `grid` cells
   are now anchored; print per-domain measured-cell counts before/after for the
   status file.
3. **Build the comprehensive 4-panel chart (src/App.tsx).** Replace the existing
   single-domain `DoseAgeGrid` usage with a new `<DoseMatrix>` card:
   - Title: "Screen Time × Age — Outcome Severity by Domain". Caption (verbatim):
     "Each cell = the median effect of that screen-time band vs a low-use baseline
     (≤1–2h/day), for studies of children that age. Anchored, n-gated (≥5),
     exploratory — observational, not causal. Grey = too few studies."
   - 2×2 small-multiples, one mini-heatmap per domain (order Cognitive,
     Behavioral, Sleep, Physical; domain title in DOMAIN_COLORS). Each mini-grid:
     rows = AGE_BANDS (label `ageBandLabel`), cols = HOUR_BINS (label
     `hourBinLabel`). Cell fill = a severity scale on the cell value
     (reuse/extend `severityColor`; render `insufficient` cells as `#f1f5f9` grey
     with "—"). Cell text: the value as `-7%` (no decimals) + a tiny `n` below;
     keep text readable (white text on dark-red, slate on light).
   - Uses the CURRENTLY SELECTED age's grid? NO — the matrix shows ALL age bands
     at once (that's the point), so read every band from `grid` regardless of the
     age slider; the age slider does not drive this card. (Leave the slider
     driving the cards/guideline as-is.)
   - Shared color legend below the 2×2 (e.g. a small gradient strip −15% … 0).
   - Click a cell → `setProvenance({ label: `${domain} · ${ageBandLabel} × ${hourBinLabel}`,
     ids: grid[...].cellStudyIds[domain][ageIdx][hourIdx] ?? [], total: cell.n })`
     and open the panel (reuse the existing handler). Grey cells are not clickable.
   - Responsive: 2×2 on desktop, single column when `useIsNarrow()`.
4. **Place it** directly below the "Domain Impact Breakdown" / "Exploratory
   Trends" section and remove the old single-domain Dose×Age grid card (its data
   source `grid` is reused by the new matrix, so keep the `grid` accessor).
5. **Verify.** tsc + build green; appData/bundle sizes reported; `npm run dev` →
   curl localhost:5173 = 200; grep built JS for "Outcome Severity by Domain".
   In the status file, print the final per-domain × age-band × hour-bin value+n
   matrix that the chart renders (so its correctness can be audited without the
   browser), and confirm each domain's 2–4h→4h+ direction is monotonic where both
   cells are non-grey.

## Guardrails (DO NOT cross)
- Numbers come only from anchored dose-bins (Task 1 gate) — do not loosen the
  `refHighH ≤ 2` or n≥5 rules to fill cells; grey is the correct answer when data
  is thin. No fabrication.
- Only edit `src/lib/doseGrid.ts` (anchor gate), `scripts/buildAppData.ts` (only
  if needed for the rebuild — likely no change since domainGrid is reused), and
  `src/App.tsx` (new DoseMatrix, remove old grid card). Do NOT touch
  `realStudies.json`, `aggregate.ts`, `effectSize.ts`, extraction scripts.
- Keep all other UI (cards, trends, scatter, filters, sliders, risk readout,
  per-hour panel, provenance panel) working and unchanged.
- Reuse the existing `provenance` mechanism and `cellStudyIds` — do not invent a
  parallel one.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-13-1656-comprehensive-chart-status.md
with this exact structure:

  # Deepcode Run Status — comprehensive-chart
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - tsc/build results; appData + bundle sizes; curl 200; grep check.
  - Per-domain measured-cell counts before/after anchoring.
  - The full rendered value+n matrix per domain, and confirmation that
    non-grey 2–4h→4h+ transitions are monotonic.

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
