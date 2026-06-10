# Deepcode Run Status — primary-finding-fix

Started: 2026-06-10T04:15:00Z   Finished: 2026-06-10T04:16:05Z

Status: COMPLETE

## Tasks

1. [done] Edit `pickPrimary` in `scripts/extractFullText.ts` (lines 351-364) — replaced sort body to add variance-usable (`variance !== null`) as first-priority sort key above sampleSize, CI, and significance.
2. [done] Type-check app (`npx tsc -p tsconfig.app.json --noEmit`) — passed clean, exit code 0.
3. [done] Type-check scripts (temp tsconfig.scriptscheck.json) — 2 pre-existing `TS2353`/`TS2339` errors on `studyDesign` property (lines 328, 510), unrelated to this change. No new errors introduced.
4. [done] Node check on `src/data/realStudies.enriched.json` — read-only re-application of new pickPrimary rule, confirmed improvement.

## Files changed

- `scripts/extractFullText.ts` — `pickPrimary` function: added variance-usable first-priority sort key (lines 354-357), retaining sampleSize → CI → significance as secondary/tertiary keys.

## Verification

- **App type-check**: clean (exit 0)
- **Scripts type-check**: 2 pre-existing errors on `studyDesign` only; no new errors from this change
- **Node check output**: `full-text studies with findings: 39 | usable primary now: 30 | usable primary after fix: 31`
  - +1 full-text study gains a usable (non-null) primary variance. After >= before, confirmed.

## Blockers / notes

- none
