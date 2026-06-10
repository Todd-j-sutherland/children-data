# Deepcode Task: Phase 4 — aggregate over findings (not studies) + CI-precision weighting

Working dir: /Users/toddsutherland/Repos/parenting-app
Run id: 2026-06-10-1622-findings-aggregation

## Objective (one sentence)
Make `pooledImpact` pool over individual **findings** (5,579 of them across the
corpus) instead of one effect per study, weighting each finding by sample size ×
design tier × **CI precision** — so every domain median rests on ~5× more data
points and rewards tightly-estimated results.

## Context deepcode needs (it starts cold)
- App: `src/App.tsx` calls `pooledImpact(analysisStudies, domain, age)` (~line 225)
  in the `impactData` useMemo (deps `[analysisStudies, age]`). `analysisStudies`
  is `allStudies` filtered by the global content/significance Evidence Filter.
  The card stat line renders `IQR {p25} to {p75} · n={pooled.n}` (search
  `impactStat`); the bar tooltip uses `pooled.n`. Do NOT change the call
  signature or the age semantics.
- `src/lib/aggregate.ts` (current, post-fix):
  - `pooledImpact(studies, domain, age?)` (~line 124): filters to `domain`, maps
    via `studyImpact`, drops nulls, applies the age band
    (`s.meanAge > 0 && |s.meanAge - age| <= 3`), weights via `studyWeight`,
    summarizes. Threshold: `age` set → `MIN_STUDIES_AGE` (5) else `MIN_STUDIES` (3).
    SCREEN TIME MUST NOT be re-introduced — there is no dose-response; do not add
    any dailyHours/dose window. (This was just removed; re-adding it is a hard fail.)
  - `studyWeight(s)` (~line 65) = `sqrt(max(1, s.sampleSize ?? 0)) * DESIGN_WEIGHT[s.studyDesign]`.
    `DESIGN_WEIGHT` (~line 46): rct 3, cohort 2, caseControl 1.5, crossSectional 1,
    review 1, other 1.
  - `summarize(values: WeightedValue[], scope)` (~line 102) computes the weighted
    median/p25/p75 via `weightedQuantile`. `WeightedValue = { v: number; w: number }`.
  - `PooledResult` (~line 19): `{ median, p25, p75, n, scope }`, `scope: 'ok'|'insufficient'`.
- `src/lib/effectSize.ts`: `effectToImpact({ effectType, effectValue, effectDirection })`
  → signed display % (or null). Use it to convert CI bounds (Task 2).
- `src/types/research.ts`: `Finding` = `{ domain, effectType, effectValue,
  effectDirection, variance, ciLow, ciHigh, sampleSize, ageMin, ageMax,
  contentType, significance, outcome }`. `Study.findings?: Finding[]` (present on
  ~the 793 full-text studies; absent on others). Each finding already has a
  precomputed `variance` (via effectToImpact) — use it directly.
- Verify: `npx tsc -p tsconfig.app.json --noEmit` and `npm run build` stay green.

## Tasks (do in order)
1. **Extend `PooledResult`** (`src/lib/aggregate.ts` ~line 19): add
   `studyCount: number` (distinct studies contributing) and
   `findingCount: number` (data points pooled). Keep `n` as an alias of
   `findingCount` so existing readers keep working.

2. **Add `ciPrecisionFactor(f: Finding): number`** in `aggregate.ts`. If
   `f.ciLow == null || f.ciHigh == null` return `1`. Otherwise convert BOTH
   bounds to the display scale and use the width:
   ```ts
   const lo = effectToImpact({ effectType: f.effectType, effectValue: f.ciLow, effectDirection: f.effectDirection });
   const hi = effectToImpact({ effectType: f.effectType, effectValue: f.ciHigh, effectDirection: f.effectDirection });
   if (lo === null || hi === null) return 1;
   const width = Math.abs(hi - lo);
   if (width <= 0) return 1;
   return Math.min(3, Math.max(0.5, 15 / width)); // tight CI → up to 3×, wide → down to 0.5×
   ```

3. **Add `findingWeight(f: Finding, s: Study): number`** =
   `sqrt(max(1, f.sampleSize || s.sampleSize || 0)) * DESIGN_WEIGHT[s.studyDesign ?? 'other'] * ciPrecisionFactor(f)`.
   (Design is a study-level property; reuse `DESIGN_WEIGHT`.)

4. **Rewrite the pool construction in `pooledImpact`** to iterate findings, with a
   per-study top-line fallback. Keep the signature `(studies, domain, age?)`.
   For each study `s` in `studies`:
   - **Age gate** (only when `age` is provided): include `s` only if
     `s.meanAge > 0 && Math.abs(s.meanAge - age) <= 3`. (Study-level gate — a
     study has one population age; keep it simple and identical to today.)
   - If `s.findings` is a non-empty array: for each `f` where `f.domain === domain`
     and `f.variance !== null`, push `{ v: f.variance, w: findingWeight(f, s) }`
     and mark `s.id` as a contributing study.
   - Else (no findings): fall back to the top-line — if `s.domain === domain` and
     `studyImpact(s) !== null`, push `{ v: studyImpact(s)!, w: studyWeight(s) }`
     and mark `s.id` contributing.
   - Build `studyCount` (distinct contributing ids) and `findingCount`
     (= pooled length).
   - **Insufficient rule:** base the threshold on `studyCount` (NOT findingCount —
     one study's 8 findings must not read as "enough"). `age` set →
     `MIN_STUDIES_AGE` (5) else `MIN_STUDIES` (3). If `studyCount < threshold`,
     return `{ median:0, p25:0, p75:0, n:findingCount, studyCount, findingCount, scope:'insufficient' }`.
   - Else `summarize(weighted, 'ok')` and attach `studyCount`/`findingCount`/`n=findingCount`
     to the returned object.

5. **Surface both counts in the UI** (`src/App.tsx`):
   - Card stat line (`impactStat`): change `· n={pooled.n}` to
     `· {pooled.studyCount} studies · {pooled.findingCount} findings`.
   - Bar tooltip that shows `(n=${p?.pooled.n})`: change to
     `(${p?.pooled.studyCount} studies)`.
   - The evidence-base strip and `barRange` already derive from `impactData`/data;
     leave them.

6. **Verify.** `npx tsc -p tsconfig.app.json --noEmit` + `npm run build` clean.
   Then run this read-only check and put its output in the status file:
   ```
   npx tsx -e "import s from './src/data/realStudies.json' with {type:'json'}; import {pooledImpact} from './src/lib/aggregate.ts'; for(const d of ['Cognitive','Behavioral','Sleep','Physical']){const p=pooledImpact(s as any,d as any); console.log(d, 'median', p.median, 'studies', p.studyCount, 'findings', p.findingCount, p.scope);}"
   ```
   Expect `findingCount` >> `studyCount` (e.g. Physical findings in the thousands),
   confirming the pool is now finding-level.

## Guardrails (DO NOT cross)
- Do NOT re-introduce any screen-time / dailyHours / dose window into
  `pooledImpact`. Medians depend only on the Evidence Filter + optional age band.
- Do NOT change the `pooledImpact` call signature or how `App.tsx` invokes it
  (still `pooledImpact(analysisStudies, domain, age)`).
- Do NOT touch `effectToImpact`/`studyImpact` internals, the scatter chart, the
  Evidence Filter logic, the guideline readout, or anything in `scripts/` or
  `src/data/`.
- Do NOT widen the age band or change `DESIGN_WEIGHT`/`weightedQuantile`/`summarize`.
- Do NOT run `git commit` or `git push`.

## Final step (MANDATORY — always include verbatim)
When finished, write a status file to:
  deepcode-runs/2026-06-10-1622-findings-aggregation-status.md
with this exact structure:

  # Deepcode Run Status — findings-aggregation
  Started: <iso>   Finished: <iso>
  Status: COMPLETE | PARTIAL | FAILED

  ## Tasks
  1. [done|skipped|failed] <task> — <one-line explanation of what you did/why>
  2. ...

  ## Files changed
  - <path> — <what changed>

  ## Verification
  - <type-check/build results + the per-domain median/studyCount/findingCount output>

  ## Blockers / notes
  - <anything that stopped you, or "none">

Do not skip this file. It is how the user audits the run without re-reading the diff.
