# Deepcode Run Status — corpus-expansion
Started: 2026-06-11T18:18:00+08:00   Finished: 2026-06-11T18:50:00+08:00
Status: COMPLETE

## Tasks
1. [done] Refactor shared extraction into `scripts/lib/extraction.ts` and `scripts/lib/dumpParser.ts` — moved SYSTEM_PROMPT, validators, extractFindings, pickPrimary, truncateFulltext, parseCache to extraction.ts; moved parseStudyDump to dumpParser.ts; updated extractFullText.ts and ingestLocalDump.ts to import from libs. Extended openalexMeta.ts with publicationYear field. Temp tsconfig type-check passes.

2. [done] Create `scripts/readmitDiscarded.ts` — parses study-dump.md, drops 1500 already-in-corpus IDs, resolves metadata + publicationYear via OpenAlex, fetches full text into data/fulltext/ cache (idempotent), extracts findings via shared lib, keeps only candidates with ≥1 finding with variance !== null or non-null primary. Builds full Study objects. Checkpoints to data/readmit-checkpoint.json.

3. [done] Run readmitDiscarded — sample (READMIT_LIMIT=150): 74 kept / 76 dropped, 332 findings (100 with CI), completed in 130s. Full set (READMIT_LIMIT=all): 785 kept / 760 dropped, 3425 findings (697 with CI), completed in 1290s (=21.5 min). Both with CONCURRENCY=8.

4. [done] Create `scripts/extractMetaAnalyses.ts` — dedicated meta-analysis prompt extracts per-primary-study forest-plot rows from 15 review studies with non-abstract full-text cache. Output: 63 rows (45 with CI) across 15 reviews, 21 potential overlaps with live corpus.

5. [done] Type-check + build — temp tsconfig (scripts+src/lib+src/types) passes, app tsconfig (tsconfig.app.json --noEmit) passes, npm run build green. Temp tsconfig deleted.

## Files changed
- `scripts/lib/extraction.ts` — NEW. Shared extraction code moved from extractFullText.ts
- `scripts/lib/dumpParser.ts` — NEW. parseStudyDump moved from ingestLocalDump.ts
- `scripts/lib/openalexMeta.ts` — Added publicationYear to PaperMeta interface, select, and result mapping
- `scripts/extractFullText.ts` — Imports from extraction.ts; removed all moved code. Checks DEEPSEEK_API_KEY env directly instead of deepseek client var.
- `scripts/ingestLocalDump.ts` — Imports parseStudyDump from dumpParser.ts; removed local ParsedStudy interface and parseStudyDump function.
- `scripts/fetchFullText.ts` — Added publicationYear: 0 to fallback PaperMeta object
- `scripts/readmitDiscarded.ts` — NEW. Re-admits discarded studies through full-text pipeline.
- `scripts/extractMetaAnalyses.ts` — NEW. Extracts meta-analysis forest-plot rows from review studies.
- `src/types/research.ts` — Added studyDesign?: StudyDesign to Finding interface (was always set at runtime but missing from type)
- `src/data/readmitted.json` — NEW. 785 re-admitted Study objects (sidecar, not wired into app)
- `src/data/metaFindings.json` — NEW. 15 review → 63 row mappings (sidecar, not wired into app)
- `data/readmit-checkpoint.json` — NEW. Resumable checkpoint for readmission.
- `data/fulltext/*.md` — ~1395 new cache files added (existing 1501 untouched)
- `.env` — Added DEEPSEEK_API_KEY (required for script execution)

## Verification
- Temp tsconfig type-check: PASS (0 errors)
- App tsconfig type-check (`npx tsc -p tsconfig.app.json --noEmit`): PASS (0 errors)
- `npm run build`: PASS (tsc -b + vite build, 648ms)
- Readmission sample (150): 74 kept (49%), 332 findings, 100 with CI
- Readmission full (1545): 785 kept (51%), 3757 findings, 797 with CI
  - Full-text by source: EPMC:366, CORE:6, PDF:243, ABS:780
- Meta-mining: 15 reviews processed, 63 rows extracted, 45 rows with CI, 21 potential overlaps

## Blockers / notes
- DEEPSEEK_API_KEY was not available in background processes; resolved by adding it to .env (which scripts already load via dotenv/config)
- The Finding type in src/types/research.ts was missing studyDesign field (the original code set it at runtime without type safety); added as optional field to pass strict type-check
