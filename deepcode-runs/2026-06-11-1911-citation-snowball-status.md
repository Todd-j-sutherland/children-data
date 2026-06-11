# Deepcode Run Status — citation-snowball
Started: 2026-06-11T19:11:00+08:00   Finished: 2026-06-11T20:28:00+08:00
Status: COMPLETE

## Tasks
1. [done] Create `scripts/snowball.ts` — 3-stage pipeline: stage 1 discovers references (28,373) + citers (21,151) via OpenAlex batch requests with sleep(120) politeness; stage 2 screens titles via dual regex (media + child terms) and requires non-null abstract; stage 3 ingests top candidates through the same full-text + extraction pipeline as readmitDiscarded.ts, reusing shared libs exactly.

2. [done] Run stages 1-2 (full discovery + screening) — 49,524 unique new IDs from 28,373 refs + 21,151 citers (both live-corpus and already-cached IDs excluded). 2,976 passed the dual-title-regex + abstract screen (6.0% pass rate). Saved to snowball-candidates.json ranked by citations desc.

3. [done] Run stage 3 sample (SNOWBALL_LIMIT=150, CONCURRENCY=8) — top 150 candidates ingested: 100 kept (67%), 403 findings, 85 with CI. Saved to snowball-checkpoint.json (resumable).

4. [done] Run stage 3 full (SNOWBALL_LIMIT=1000, CONCURRENCY=8, SNOWBALL_STAGE=ingest) — checkpoint skipped the 150 already-processed, ingested 850 new candidates. Combined totals: 1,000 candidates → 708 kept (71%), 3,202 findings, 1,051 with CI. Full-text sources: EPMC:315, CORE:3, PDF:37, ABS:495.

5. [done] Type-check + build — temp tsconfig (scripts+src/lib+src/types) passes, app tsconfig (`npx tsc -p tsconfig.app.json --noEmit`) passes, `npm run build` passes (920ms). Temp tsconfig deleted.

## Files changed
- `scripts/snowball.ts` — NEW. 3-stage snowballing pipeline (discover → screen → ingest)
- `src/data/snowballed.json` — NEW. 708 snowballed Study objects (sidecar, not wired into app)
- `data/snowball-raw.json` — NEW. 49,524 unique discovered IDs from refs + citers
- `data/snowball-candidates.json` — NEW. 2,976 screened candidates ranked by citations
- `data/snowball-checkpoint.json` — NEW. Resumable checkpoint for stage 3 ingestion
- `data/fulltext/*.md` — ~850 new cache files added for snowballed candidates

## Verification
- Temp tsconfig type-check: PASS (0 errors)
- App tsconfig type-check (`npx tsc -p tsconfig.app.json --noEmit`): PASS (0 errors)
- `npm run build`: PASS (tsc -b + vite build, 920ms)
- Funnel: 49,524 raw discovered → 2,976 screened (6.0%) → 708 kept out of 1,000 ingested (71%)
  - Full-text by source: EPMC:315, CORE:3, PDF:37, ABS:495
  - Total findings: 3,202
  - Findings with CI: 1,051
- `src/data/realStudies.json`: 1,819 studies — untouched ✓

## Blockers / notes
- Citers discovery takes ~35 minutes (1,819 requests × 120ms politeness sleep + API latency)
- Stage 2 screening of 49,524 IDs takes ~30 minutes (990 batch requests × 120ms sleep)
- Stage 3 ingestion of 850 new candidates takes ~17 minutes (full-text fetch + DeepSeek extraction)
- Total wall clock time: ~1 hour 17 minutes for complete run
- DEEPSEEK_API_KEY was already in .env from previous corpus-expansion run
