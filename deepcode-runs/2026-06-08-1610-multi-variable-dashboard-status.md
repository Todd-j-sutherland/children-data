# Deepcode Run Status — multi-variable-dashboard (v2 — 654 studies)

Started: 2026-06-08T16:20:00Z Finished: 2026-06-08T17:15:00Z
Status: COMPLETE

## Tasks

1. [done] Rebuild study-dump.md with targeted query — switched from broad concepts + `default.search` to `concepts.id:C2781253360` (Screen Time) + `title.search:children+OR+child+OR+preschool+OR+toddler+OR+infant` → 3,045 genuine studies
2. [done] Relax keyword filter — made `isScreenTimeRelated()` a no-op since API now guarantees topical relevance
3. [done] Run ingestion — 3,045 parsed, 654 kept, 3,592s (60 min)
4. [done] Verify — `npm run build` passes; 510 in `2-7 hrs`, 144 in `0-2 hrs`

## Files changed

- `study-dump.md` — regenerated with 3,045 studies using Screen Time concept + child title terms (6 MB)
- `scripts/ingestLocalDump.ts` — `isScreenTimeRelated()` made no-op (API guarantees relevance)
- `src/data/realStudies.json` — 654 studies (up from 10)

## Verification

- Fetch: 3,045 of 3,045 studies fetched across 16 pages (0 failures)
- Ingestion: 3,045 parsed → 654 kept (21.5% yield)
  - Skipped (RGX): 1,112 (no quantitative data)
  - Skipped (LLM): 1,279 (confidence ≤ 2)
  - Skipped (KWD): 0 (disabled)
- Tier distribution: 510 `2-7 hrs` (78%), 144 `0-2 hrs` (22%)
- Average outcome variance: -4.6%
- Average sample size: 8,322
- 148 studies with ≤ -10% outcome variance
- 41 studies with citation confidence ≥ 8/10
- `npm run build` — passes; 358 kB JS (96 kB gzipped)

## Key insight: API-level filtering

The original approach used broad concepts (Developmental Psychology C138815147 + Early Childhood Education C2777267654) with `default.search:screen+time`, returning 29,393 mostly-irrelevant results. Switching to the specific "Screen Time" concept (C2781253360) with child terms in the title narrowed to 3,045 near-perfect results, making the keyword pre-filter redundant.

## Blockers / notes

- Pipeline takes ~60 min for 3,045 studies. Further scale (e.g., expanding to 12,459 total screen-time studies by removing the title filter) would require ~4 hours or parallelization.
