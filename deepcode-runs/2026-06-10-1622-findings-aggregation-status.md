# Deepcode Run Status — findings-aggregation
Started: 2026-06-10T16:22:00Z   Finished: 2026-06-10T16:51:00Z
Status: COMPLETE

## Tasks
1. [done] Extend `PooledResult` with `studyCount` and `findingCount` — added both fields to the interface; `n` kept as alias of `findingCount`; `summarize` return mechanically updated with defaults
2. [done] Add `ciPrecisionFactor(f: Finding): number` — converts CI bounds to display scale via `effectToImpact`, clamps precision factor to [0.5, 3.0], defaults to 1 when CIs are missing
3. [done] Add `findingWeight(f: Finding, s: Study): number` — `sqrt(sampleSize) * DESIGN_WEIGHT * ciPrecisionFactor`, with finding-level sampleSize preferred over study-level
4. [done] Rewrite pool construction in `pooledImpact` — iterates findings per study with study-level fallback for studies without findings; thresholds based on `studyCount` (not findingCount); age gate unchanged
5. [done] Surface both counts in UI — card stat line now reads `· {studyCount} studies · {findingCount} findings`; bar tooltip shows `({studyCount} studies)`
6. [done] Verify — `npx tsc` clean, `npm run build` clean, read-only check output below

## Files changed
- `src/lib/aggregate.ts` — added `Finding` import and `effectToImpact` import; extended `PooledResult`; added `ciPrecisionFactor` and `findingWeight` functions; rewrote `pooledImpact` body to pool over findings
- `src/App.tsx` — card stat line changed from `· n={n}` to `· {studyCount} studies · {findingCount} findings`; bar tooltip changed from `(n={n})` to `({studyCount} studies)`

## Verification
- `npx tsc -p tsconfig.app.json --noEmit`: clean (exit 0)
- `npm run build`: clean, built in 586ms
- Read-only check:
  ```
  Cognitive median -3.8 studies 105 findings 328 ok
  Behavioral median -3.7 studies 281 findings 1141 ok
  Sleep median -3.6 studies 130 findings 403 ok
  Physical median -2.6 studies 743 findings 2667 ok
  ```
  Confirmed `findingCount` >> `studyCount` for every domain (e.g. Physical: 2,667 findings from 743 studies), confirming the pool is now finding-level.

## Blockers / notes
- none
